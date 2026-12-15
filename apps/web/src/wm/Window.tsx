import { ChevronLeft, X } from "lucide-react";
import { motion, useAnimationControls } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMobile } from "../lib/mobile";
import { usePrefs } from "../lib/prefs";
import { dockRects, rectFor, useWm, workArea, type Rect, type Win } from "./store";

type Edge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
const EDGES: { edge: Edge; className: string; cursor: string }[] = [
  { edge: "n", className: "top-[-3px] left-3 right-3 h-[6px]", cursor: "ns-resize" },
  { edge: "s", className: "bottom-[-3px] left-3 right-3 h-[6px]", cursor: "ns-resize" },
  { edge: "e", className: "right-[-3px] top-3 bottom-3 w-[6px]", cursor: "ew-resize" },
  { edge: "w", className: "left-[-3px] top-3 bottom-3 w-[6px]", cursor: "ew-resize" },
  { edge: "ne", className: "right-[-4px] top-[-4px] h-3 w-3", cursor: "nesw-resize" },
  { edge: "nw", className: "left-[-4px] top-[-4px] h-3 w-3", cursor: "nwse-resize" },
  { edge: "se", className: "right-[-4px] bottom-[-4px] h-3 w-3", cursor: "nwse-resize" },
  { edge: "sw", className: "left-[-4px] bottom-[-4px] h-3 w-3", cursor: "nesw-resize" },
];

type Snap = "left" | "right" | "max" | null;

export function Window({
  win,
  icon,
  toolbar,
  children,
}: {
  win: Win;
  icon: ReactNode;
  toolbar?: ReactNode;
  children: ReactNode;
}) {
  const mobile = useMobile();
  const { focus, close, minimize, setMode, setRect, setInteracting } = useWm.getState();
  const focused = useWm((s) => s.focused === win.id);
  const reduceMotion = usePrefs((p) => p.reduceMotion);
  const el = useRef<HTMLDivElement>(null);
  const controls = useAnimationControls();
  const [snapPreview, setSnapPreview] = useState<Snap>(null);
  const rect = rectFor(win);
  const mounted = useRef(false);

  useEffect(() => {
    if (mobile) return;
    const dock = dockRects.get(win.key);
    const r = rectFor(win);
    if (win.minimized) {
      const dx = dock ? dock.x + dock.width / 2 - (r.x + r.w / 2) : 0;
      const dy = dock ? dock.y + dock.height / 2 - (r.y + r.h / 2) : innerHeight;
      controls.start({
        x: dx,
        y: dy,
        scale: 0.08,
        opacity: 0,
        transition: reduceMotion ? { duration: 0 } : { duration: 0.42, ease: [0.32, 0.72, 0, 1] },
        transitionEnd: { visibility: "hidden" },
      });
    } else {
      const fromDock = mounted.current;
      controls.set({ visibility: "visible" });
      controls.start({
        x: 0,
        y: 0,
        scale: 1,
        opacity: 1,
        transition: reduceMotion
          ? { duration: 0 }
          : fromDock
            ? { duration: 0.42, ease: [0.32, 0.72, 0, 1] }
            : { type: "spring", stiffness: 380, damping: 30, mass: 0.8 },
      });
    }
    mounted.current = true;
  }, [win.minimized]);

  function startDrag(e: React.PointerEvent) {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    focus(win.id);
    const node = el.current!;
    const start = { px: e.clientX, py: e.clientY };
    let base: Rect = rectFor(win);
    let moved = false;
    let snap: Snap = null;
    setInteracting(true);
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - start.px;
      const dy = ev.clientY - start.py;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      if (!moved && win.mode !== "normal") {
        const ratio = (start.px - base.x) / base.w;
        const restored = { ...win };
        base = { x: ev.clientX - restored.w * ratio, y: base.y, w: restored.w, h: restored.h };
        start.px = ev.clientX;
        start.py = ev.clientY;
        setMode(win.id, "normal");
      }
      moved = true;
      const x = base.x + (ev.clientX - start.px);
      const y = Math.max(workArea().y, base.y + (ev.clientY - start.py));
      node.style.left = `${x}px`;
      node.style.top = `${y}px`;
      node.style.width = `${base.w}px`;
      node.style.height = `${base.h}px`;
      snap = ev.clientY <= workArea().y - 4 ? "max" : ev.clientX <= 4 ? "left" : ev.clientX >= innerWidth - 4 ? "right" : null;
      setSnapPreview(snap);
    };
    const onUp = () => {
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerup", onUp);
      setInteracting(false);
      setSnapPreview(null);
      if (!moved) return;
      if (snap) setMode(win.id, snap);
      else setRect(win.id, { x: parseFloat(node.style.left), y: parseFloat(node.style.top), w: base.w, h: base.h });
    };
    addEventListener("pointermove", onMove);
    addEventListener("pointerup", onUp);
  }

  function startResize(edge: Edge, e: React.PointerEvent) {
    e.stopPropagation();
    focus(win.id);
    const node = el.current!;
    const base = rectFor(win);
    const start = { x: e.clientX, y: e.clientY };
    setInteracting(true);
    let next = base;
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      let { x, y, w, h } = base;
      if (edge.includes("e")) w = base.w + dx;
      if (edge.includes("s")) h = base.h + dy;
      if (edge.includes("w")) {
        w = Math.max(360, base.w - dx);
        x = base.x + base.w - w;
      }
      if (edge.includes("n")) {
        h = Math.max(240, base.h - dy);
        y = Math.max(workArea().y, base.y + base.h - h);
        h = base.y + base.h - y;
      }
      w = Math.max(360, w);
      h = Math.max(240, h);
      next = { x, y, w, h };
      Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
    };
    const onUp = () => {
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerup", onUp);
      setInteracting(false);
      setRect(win.id, next);
    };
    addEventListener("pointermove", onMove);
    addEventListener("pointerup", onUp);
  }

  const toggleMax = () => setMode(win.id, win.mode === "max" ? "normal" : "max");

  if (mobile) {
    if (win.minimized) return null;
    return (
      <motion.div
        ref={el}
        data-win-id={win.id}
        data-minimized="0"
        initial={reduceMotion ? false : { y: "100%", opacity: 0.7 }}
        animate={{ y: 0, opacity: 1 }}
        exit={reduceMotion ? undefined : { y: "100%", opacity: 0.5, transition: { duration: 0.2 } }}
        transition={{ type: "spring", stiffness: 360, damping: 34 }}
        onPointerDownCapture={() => focus(win.id)}
        className="win-surface fixed inset-x-0 top-[40px] bottom-0 flex flex-col overflow-hidden rounded-t-[24px] shadow-[0_-10px_40px_rgb(0_0_0/.7),inset_0_1px_0_rgb(255_255_255/.14)]"
        style={{ zIndex: win.z, paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="relative flex h-12 shrink-0 items-center justify-between border-b border-white/[0.06] px-2.5">
          <button
            onClick={() => close(win.id)}
            className="flex h-9 items-center gap-0.5 rounded-full pr-3 pl-1.5 text-[14px] font-medium text-accent active:bg-white/10"
          >
            <ChevronLeft size={18} />
            Home
          </button>
          <div className="pointer-events-none absolute inset-x-24 flex items-center justify-center gap-2 text-[14px] font-semibold text-ink">
            <span className="h-4 w-4 shrink-0 overflow-hidden rounded-[4px]">{icon}</span>
            <span className="truncate">{win.title}</span>
          </div>
          <div className="flex items-center gap-1">
            {toolbar && <div className="toolbar-group">{toolbar}</div>}
            <button
              aria-label="Close"
              onClick={() => close(win.id)}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.08] text-ink-dim active:bg-white/15"
            >
              <X size={15} />
            </button>
          </div>
        </div>
        <div data-win-content className="relative min-h-0 flex-1 overflow-hidden">
          {children}
        </div>
      </motion.div>
    );
  }

  const a = workArea();
  const preview =
    snapPreview === "max"
      ? a
      : snapPreview === "left"
        ? { x: a.x, y: a.y, w: a.w / 2 - 4, h: a.h }
        : snapPreview === "right"
          ? { x: a.x + a.w / 2 + 4, y: a.y, w: a.w / 2 - 4, h: a.h }
          : null;

  return (
    <>
      {preview && (
        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          className="glass pointer-events-none fixed rounded-2xl"
          style={{ left: preview.x, top: preview.y, width: preview.w, height: preview.h, zIndex: win.z - 1, background: "rgb(140 160 255 / 0.12)" }}
        />
      )}
      <motion.div
        ref={el}
        data-win-id={win.id}
        data-minimized={win.minimized ? "1" : "0"}
        initial={reduceMotion ? false : { opacity: 0, scale: 0.92, y: 16 }}
        animate={controls}
        exit={reduceMotion ? undefined : { opacity: 0, scale: 0.94, transition: { duration: 0.16 } }}
        onPointerDownCapture={() => focus(win.id)}
        className="win-surface fixed flex flex-col overflow-hidden rounded-[22px]"
        style={{
          left: rect.x,
          top: rect.y,
          width: rect.w,
          height: rect.h,
          zIndex: win.z,
          boxShadow: focused
            ? "0 40px 100px -24px rgb(0 0 0 / .8), 0 12px 30px -12px rgb(0 0 0 / .45), 0 0 0 1px rgb(255 255 255 / .13), inset 0 1px 0 rgb(255 255 255 / .14)"
            : "0 20px 50px -20px rgb(0 0 0 / .6), 0 0 0 1px rgb(255 255 255 / .08), inset 0 1px 0 rgb(255 255 255 / .06)",
          transformOrigin: "center",
          transition: "box-shadow .2s",
        }}
      >
        <div
          onPointerDown={startDrag}
          onDoubleClick={toggleMax}
          onMouseDown={(e) => e.button === 1 && e.preventDefault()}
          onAuxClick={(e) => e.button === 1 && !(e.target as HTMLElement).closest("button,input") && close(win.id)}
          className="relative flex h-12 shrink-0 cursor-default items-center gap-3 px-3"
        >
          {toolbar && <div className="toolbar-group relative z-[1]">{toolbar}</div>}
          <div className="pointer-events-none absolute inset-x-0 flex items-center justify-center gap-2 text-[13px] font-medium text-ink/90">
            <span className="h-4 w-4 overflow-hidden rounded-[4px]">{icon}</span>
            <span className={focused ? "" : "text-ink-dim"}>{win.title}</span>
          </div>
          <div className="group relative z-[1] mr-1.5 ml-auto flex items-center gap-2">
            <TrafficLight color="#febc2e" label="Minimize" glyph="–" onClick={() => minimize(win.id)} dim={!focused} />
            <TrafficLight color="#28c840" label="Zoom" glyph="+" onClick={toggleMax} dim={!focused} />
            <TrafficLight color="#ff5f57" label="Close" glyph="×" onClick={() => close(win.id)} dim={!focused} />
          </div>
        </div>
        <div data-win-content className="relative min-h-0 flex-1">{children}</div>
        {win.mode === "normal" &&
          EDGES.map(({ edge, className, cursor }) => (
            <div key={edge} onPointerDown={(e) => startResize(edge, e)} className={`absolute ${className}`} style={{ cursor, zIndex: 5 }} />
          ))}
      </motion.div>
    </>
  );
}

function TrafficLight({ color, label, glyph, onClick, dim }: { color: string; label: string; glyph: string; onClick: () => void; dim: boolean }) {
  return (
    <button
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex h-3 w-3 items-center justify-center rounded-full text-[9px] leading-none font-bold text-black/0 transition-colors group-hover:text-black/60"
      style={{ background: dim ? "rgb(255 255 255 / 0.18)" : color, boxShadow: "inset 0 0 0 0.5px rgb(0 0 0 / .25)" }}
    >
      {glyph}
    </button>
  );
}

export function WinButton({ title, onClick, children }: { title: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      title={title}
      aria-label={title}
      onClick={onClick}
      className="flex h-7 w-7 items-center justify-center rounded-full text-ink-dim transition-colors hover:bg-white/10 hover:text-ink"
    >
      {children}
    </button>
  );
}
