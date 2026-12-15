import { motion } from "motion/react";
import "@xterm/xterm/css/xterm.css";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal as XTerm } from "@xterm/xterm";
import { Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useRuntime } from "../../lib/runtime";
import type { BuiltinProps } from "../registry";

const THEME = {
  background: "#0b0d16",
  foreground: "#e6e9f5",
  cursor: "#8b9cff",
  cursorAccent: "#0b0d16",
  selectionBackground: "#8b9cff55",
  black: "#1b1e2b",
  red: "#ff7a90",
  green: "#7ef0a6",
  yellow: "#ffd479",
  blue: "#7aa7ff",
  magenta: "#c99bff",
  cyan: "#6be3f2",
  white: "#d7dbea",
  brightBlack: "#5a6078",
  brightRed: "#ff9aab",
  brightGreen: "#a5f7c2",
  brightYellow: "#ffe2a3",
  brightBlue: "#a3c2ff",
  brightMagenta: "#ddbcff",
  brightCyan: "#9cf0f8",
  brightWhite: "#ffffff",
};

let tabSeq = 0;

export default function Terminal(_: BuiltinProps) {
  const hostName = useRuntime((r) => r.hostName);
  const [tabs, setTabs] = useState<{ id: number; title: string }[]>(() => [{ id: ++tabSeq, title: hostName }]);
  const [active, setActive] = useState(tabs[0].id);

  const add = () => {
    const id = ++tabSeq;
    setTabs((t) => [...t, { id, title: hostName }]);
    setActive(id);
  };
  const close = (id: number) =>
    setTabs((t) => {
      const next = t.filter((x) => x.id !== id);
      return next.length ? next : [{ id: ++tabSeq, title: hostName }];
    });

  useEffect(() => {
    if (!tabs.some((t) => t.id === active)) setActive(tabs.at(-1)!.id);
  }, [tabs]);

  return (
    <div className="absolute inset-0 flex flex-col bg-[#0b0d16]">
      <div className="flex h-11 shrink-0 items-center gap-1.5 px-2.5">
        <div className="flex min-w-0 rounded-full bg-black/30 p-[3px] shadow-[inset_0_1px_3px_rgb(0_0_0/.45),inset_0_0_0_1px_rgb(255_255_255/.06)]">
          {tabs.map((t) => (
            <div
              key={t.id}
              onClick={() => setActive(t.id)}
              className={`group relative flex h-7 max-w-[200px] min-w-[120px] cursor-default items-center gap-2 rounded-full px-3 text-[12px] transition-colors ${active === t.id ? "text-ink" : "text-ink-dim hover:text-ink"}`}
            >
              {active === t.id && (
                <motion.span
                  layoutId="term-tab"
                  className="absolute inset-0 rounded-full bg-gradient-to-b from-white/[0.2] to-white/[0.09] shadow-[0_4px_12px_-3px_rgb(0_0_0/.5),inset_0_1px_0_rgb(255_255_255/.28)]"
                  transition={{ type: "spring", stiffness: 480, damping: 36 }}
                />
              )}
              <span className="relative h-1.5 w-1.5 shrink-0 rounded-full bg-good/80" />
              <span className="relative truncate">{t.title}</span>
              <button
                className="relative ml-auto opacity-0 group-hover:opacity-100"
                onClick={(e) => {
                  e.stopPropagation();
                  close(t.id);
                }}
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
        <button
          onClick={add}
          title="New tab"
          className="flex h-8 w-8 items-center justify-center rounded-full text-ink-dim hover:bg-white/[0.08] hover:text-ink"
        >
          <Plus size={14} />
        </button>
      </div>
      <div className="relative min-h-0 flex-1">
        {tabs.map((t) => (
          <Session
            key={t.id}
            visible={active === t.id}
            onTitle={(title) => setTabs((all) => all.map((x) => (x.id === t.id ? { ...x, title } : x)))}
            onExit={() => close(t.id)}
          />
        ))}
      </div>
    </div>
  );
}

function Session({ visible, onTitle, onExit }: { visible: boolean; onTitle: (t: string) => void; onExit: () => void }) {
  const el = useRef<HTMLDivElement>(null);
  const termRef = useRef<{ term: XTerm; fit: FitAddon } | null>(null);

  useEffect(() => {
    const term = new XTerm({
      fontFamily: '"JetBrains Mono", "Fira Code", ui-monospace, Menlo, monospace',
      fontSize: 13,
      lineHeight: 1.15,
      cursorBlink: true,
      scrollback: 10_000,
      theme: THEME,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());
    term.open(el.current!);
    fit.fit();
    termRef.current = { term, fit };

    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${location.host}/api/terminal?cols=${term.cols}&rows=${term.rows}`);
    ws.binaryType = "arraybuffer";
    const enc = new TextEncoder();
    let exited = false;
    ws.onmessage = (e) => term.write(typeof e.data === "string" ? e.data : new Uint8Array(e.data));
    ws.onclose = (e) => {
      if (e.code === 1000 && e.reason.startsWith("exited")) {
        exited = true;
        onExit();
        return;
      }
      term.write(`\r\n\x1b[90m[connection closed${e.reason ? `: ${e.reason}` : ""}]\x1b[0m\r\n`);
    };
    const subs = [
      term.onData((d) => ws.readyState === WebSocket.OPEN && ws.send(enc.encode(d))),
      term.onBinary((d) => ws.readyState === WebSocket.OPEN && ws.send(Uint8Array.from(d, (c) => c.charCodeAt(0)))),
      term.onResize(({ cols, rows }) => ws.readyState === WebSocket.OPEN && ws.send("\x00" + JSON.stringify({ type: "resize", cols, rows }))),
      term.onTitleChange((t) => t && onTitle(t.slice(0, 40))),
    ];

    const ro = new ResizeObserver(() => {
      if (el.current && el.current.offsetWidth > 0) fit.fit();
    });
    ro.observe(el.current!);

    return () => {
      ro.disconnect();
      subs.forEach((s) => s.dispose());
      if (!exited) ws.close();
      term.dispose();
    };
  }, []);

  useEffect(() => {
    if (!visible || !termRef.current) return;
    requestAnimationFrame(() => {
      termRef.current?.fit.fit();
      termRef.current?.term.focus();
    });
  }, [visible]);

  return <div ref={el} className="absolute inset-0 px-2 pt-1.5" style={{ visibility: visible ? "visible" : "hidden" }} />;
}
