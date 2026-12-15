import { Activity, Bot, Cpu, ExternalLink, Gamepad2, Power, Server, Umbrella, type LucideIcon } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { bytes, duration, pct } from "../../lib/format";
import { useNotify } from "../../lib/notify";
import { BUILTINS, launch } from "../registry";
import { Button } from "../ui";

type Machine = {
  id: string;
  name: string;
  role: string;
  ip: string;
  kind: "server" | "ai" | "umbrel" | "pc";
  local?: boolean;
  url?: string | null;
  urlLabel?: string | null;
  online: boolean;
  latency: number | null;
  monitor: boolean;
  switch: { entity: string; state: string } | null;
  stats: {
    cpu: number | null;
    memUsed: number | null;
    memTotal: number | null;
    uptime: number | null;
    cpuName: string | null;
    gpu: { name: string; util: number | null; temp: number | null; memUsed: number | null; memTotal: number | null } | null;
    llm: { model: string; state: string }[] | null;
  } | null;
};

const KIND: Record<Machine["kind"], { icon: LucideIcon; from: string; to: string }> = {
  server: { icon: Server, from: "#7c8cff", to: "#3b3fb6" },
  ai: { icon: Bot, from: "#5ff2c4", to: "#0d7a6a" },
  umbrel: { icon: Umbrella, from: "#c084fc", to: "#6d28d9" },
  pc: { icon: Gamepad2, from: "#fb923c", to: "#b4380e" },
};

export default function Machines() {
  const [list, setList] = useState<Machine[] | null>(null);
  const [pending, setPending] = useState<Partial<Record<string, "waking" | "stopping">>>({});
  const toast = useNotify((s) => s.toast);

  useEffect(() => {
    const load = () => !document.hidden && api.get<Machine[]>("/machines").then(setList).catch(() => {});
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!list) return;
    setPending((p) => {
      const next = { ...p };
      for (const m of list) if ((p[m.id] === "waking" && m.online) || (p[m.id] === "stopping" && !m.online)) delete next[m.id];
      return next;
    });
  }, [list]);

  const power = async (m: Machine, on: boolean) => {
    if (!on && !confirm(`Shut down ${m.name}?`)) return;
    try {
      await api.post(`/machines/${m.id}/power`, { on });
      setPending((p) => ({ ...p, [m.id]: on ? "waking" : "stopping" }));
      toast({ title: on ? `Waking ${m.name}…` : `Shutting down ${m.name}…`, body: on ? "Wake-on-LAN sent through Home Assistant." : undefined, level: "info" });
    } catch (e) {
      toast({ title: `${m.name}: ${(e as Error).message}`, level: "error" });
    }
  };

  const monitor = BUILTINS.find((b) => b.key === "monitor")!;

  return (
    <div className="scroll-thin absolute inset-0 overflow-y-auto p-5">
      {!list && <div className="text-[13px] text-ink-faint">Looking for machines…</div>}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {list?.map((m, i) => {
          const k = KIND[m.kind];
          const s = m.stats;
          const state = pending[m.id] ?? (m.online ? "online" : "offline");
          return (
            <motion.div
              key={m.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.04 }}
              className="relative overflow-hidden rounded-[22px] bg-white/[0.045] p-5 shadow-[inset_0_1px_0_rgb(255_255_255/.08),inset_0_0_0_1px_rgb(255_255_255/.05)]"
            >
              <div className="pointer-events-none absolute -top-16 -right-16 h-44 w-44 rounded-full opacity-25 blur-3xl" style={{ background: k.from }} />
              <div className="relative flex items-start gap-4">
                <div
                  className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[16px] shadow-[inset_0_1px_0_rgb(255_255_255/.35),0_8px_20px_-6px_rgb(0_0_0/.6)]"
                  style={{ background: `linear-gradient(160deg, ${k.from}, ${k.to})`, opacity: m.online ? 1 : 0.55 }}
                >
                  <k.icon size={26} className="text-white" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[17px] font-semibold">{m.name}</span>
                    <span
                      className={`h-2 w-2 rounded-full ${state === "online" ? "bg-good shadow-[0_0_8px_rgb(74_222_128/.8)]" : state === "offline" ? "bg-white/25" : "animate-pulse bg-warn"}`}
                    />
                    <span className="text-[12px] text-ink-dim">
                      {state === "waking" ? "waking up…" : state === "stopping" ? "shutting down…" : state}
                      {m.online && m.latency ? ` · ${m.latency} ms` : ""}
                    </span>
                  </div>
                  <div className="text-[12.5px] text-ink-dim">{m.role}</div>
                  <div className="text-[11.5px] text-ink-faint">
                    {m.ip}
                    {s?.cpuName ? ` · ${s.cpuName.replace(/\(R\)|\(TM\)|CPU|@.*$/g, "").replace(/\s+/g, " ").trim()}` : ""}
                  </div>
                </div>
              </div>

              {s && m.online ? (
                <div className="relative mt-4 grid grid-cols-3 gap-2">
                  <Meter label="CPU" value={s.cpu} text={pct(s.cpu)} />
                  <Meter label="Memory" value={s.memUsed && s.memTotal ? (100 * s.memUsed) / s.memTotal : null} text={s.memUsed ? bytes(s.memUsed) : "–"} />
                  {s.gpu ? (
                    <Meter label={`GPU${s.gpu.temp != null ? ` · ${s.gpu.temp}°` : ""}`} value={s.gpu.util} text={pct(s.gpu.util)} />
                  ) : (
                    <Meter label="Uptime" value={null} text={s.uptime ? duration(s.uptime) : "–"} />
                  )}
                </div>
              ) : (
                <div className="relative mt-4 rounded-[14px] bg-black/20 px-3 py-2.5 text-[12px] text-ink-faint">
                  {m.online ? (m.kind === "pc" ? "Online. No stats agent on this PC." : "Online.") : "Asleep or switched off."}
                </div>
              )}

              {s?.llm && s.llm.length > 0 && (
                <div className="relative mt-2 flex items-center gap-2 rounded-[12px] bg-white/[0.05] px-3 py-2 text-[12px]">
                  <Cpu size={13} className="text-accent" />
                  <span className="text-ink-dim">Loaded model</span>
                  <span className="truncate font-medium">{s.llm.map((x) => x.model).join(", ")}</span>
                </div>
              )}

              <div className="relative mt-4 flex flex-wrap gap-2">
                {m.monitor && m.online && (
                  <Button onClick={() => launch(monitor, { host: m.id })}>
                    <Activity size={14} /> Live Monitor
                  </Button>
                )}
                {m.url && m.online && (
                  <Button onClick={() => window.open(m.url!, "_blank", "noopener,noreferrer")}>
                    <ExternalLink size={14} /> {m.urlLabel || "Open"}
                  </Button>
                )}
                {m.switch && !m.online && (
                  <Button variant="primary" disabled={!!pending[m.id]} onClick={() => power(m, true)}>
                    <Power size={14} /> Wake
                  </Button>
                )}
                {m.switch && m.online && (
                  <Button variant="danger" disabled={!!pending[m.id]} onClick={() => power(m, false)}>
                    <Power size={14} /> Shut down
                  </Button>
                )}
                {!m.switch && !m.local && <span className="self-center text-[11.5px] text-ink-faint">Connect Home Assistant in Settings to wake and shut down.</span>}
              </div>
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}

function Meter({ label, value, text }: { label: string; value: number | null; text: string }) {
  return (
    <div className="rounded-[14px] bg-black/20 px-3 py-2.5">
      <div className="text-[11px] text-ink-faint">{label}</div>
      <div className="text-[15px] font-semibold tabular-nums">{text}</div>
      <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/10">
        <motion.div className="h-full rounded-full bg-white/80" initial={false} animate={{ width: `${Math.min(100, Math.max(2, value ?? 0))}%` }} />
      </div>
    </div>
  );
}
