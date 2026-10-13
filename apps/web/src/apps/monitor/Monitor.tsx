import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { bytes, duration, pct, rate } from "../../lib/format";
import { useOverview } from "../../lib/overview";
import { Section } from "../ui";

function useHistory(value: number | null | undefined, size = 60) {
  const [hist, setHist] = useState<number[]>([]);
  const last = useRef<number | null>(null);
  useEffect(() => {
    if (value == null || value === last.current) return;
    last.current = value;
    setHist((h) => [...h.slice(-(size - 1)), value]);
  }, [value]);
  return hist;
}

function Spark({ data, max, color }: { data: number[]; max?: number; color: string }) {
  const w = 300;
  const h = 64;
  const m = max ?? Math.max(1, ...data);
  const pts = data.map((v, i) => `${(i / Math.max(1, 59)) * w},${h - (v / m) * (h - 4) - 2}`);
  const line = pts.join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-16 w-full" preserveAspectRatio="none">
      {data.length > 1 && (
        <>
          <polygon points={`0,${h} ${line} ${((data.length - 1) / 59) * w},${h}`} fill={color} opacity=".14" />
          <polyline points={line} fill="none" stroke={color} strokeWidth="1.8" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        </>
      )}
    </svg>
  );
}

function Stat({ title, value, sub, data, max, color }: { title: string; value: string; sub?: string; data: number[]; max?: number; color: string }) {
  return (
    <div className="rounded-xl bg-white/[0.045] p-4 shadow-[inset_0_0_0_1px_rgb(255_255_255/.05)]">
      <div className="text-[12px] text-ink-dim">{title}</div>
      <div className="mt-0.5 text-[22px] font-semibold tabular-nums">{value}</div>
      <div className="mb-2 h-4 text-[12px] text-ink-faint">{sub}</div>
      <Spark data={data} max={max} color={color} />
    </div>
  );
}

export default function Monitor() {
  const o = useOverview();
  const live = o?.live;
  const cpu = useHistory(live?.cpu.percent);
  const mem = useHistory(live ? (100 * live.memory.used) / live.memory.total : null);
  const rx = useHistory(live?.net.rxPerSec);
  const tx = useHistory(live?.net.txPerSec);
  const dr = useHistory(live?.disk.readPerSec);
  const dw = useHistory(live?.disk.writePerSec);

  return (
    <div className="scroll-thin absolute inset-0 overflow-y-auto p-6">
      <div className="mb-6 grid grid-cols-2 gap-4 xl:grid-cols-4">
        <Stat title="CPU" value={pct(live?.cpu.percent, 1)} sub={live ? `${live.cpu.threads} threads · load ${live.load.map((l) => l.toFixed(2)).join(" ")}` : ""} data={cpu} max={100} color="#8b9cff" />
        <Stat title="Memory" value={bytes(live?.memory.used)} sub={live ? `of ${bytes(live.memory.total)}` : ""} data={mem} max={100} color="#5ff2c4" />
        <Stat title="Network" value={`↓ ${rate(live?.net.rxPerSec)}`} sub={`↑ ${rate(live?.net.txPerSec)}`} data={rx.map((v, i) => v + (tx[i] ?? 0))} color="#fbbf24" />
        <Stat title="Disk" value={`R ${rate(live?.disk.readPerSec)}`} sub={`W ${rate(live?.disk.writePerSec)}`} data={dr.map((v, i) => v + (dw[i] ?? 0))} color="#f472b6" />
      </div>

      <Section title={`CPU cores · ${o?.info.cpu ?? ""}`}>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(36px,1fr))] gap-1.5">
          {live?.cpu.cores.map((c, i) => (
            <div key={i} className="flex flex-col items-center gap-1">
              <div className="relative h-16 w-full overflow-hidden rounded-md bg-white/[0.06]">
                <motion.div className="absolute inset-x-0 bottom-0 rounded-md bg-accent/80" initial={false} animate={{ height: `${c}%` }} transition={{ type: "spring", stiffness: 140, damping: 20 }} />
              </div>
              <span className="text-[10px] text-ink-faint tabular-nums">{i}</span>
            </div>
          ))}
        </div>
      </Section>

      <div className="grid grid-cols-1 gap-x-4 lg:grid-cols-2">
        <Section title="GPUs">
          {o?.gpus.map((g) => (
            <div key={g.name} className="border-b border-white/[0.06] py-2 last:border-0 first:pt-0 last:pb-0">
              <div className="text-[13px] font-medium">{g.name}</div>
              {g.error ? (
                <div className="text-[12px] text-warn">{g.error}</div>
              ) : (
                <div className="text-[12px] text-ink-dim tabular-nums">
                  {[
                    g.util != null && `${g.util}% busy`,
                    g.memUsed != null && `${bytes(g.memUsed)} / ${bytes(g.memTotal)}`,
                    g.temp != null && `${g.temp}°C`,
                    g.power != null && `${g.power.toFixed(0)} W`,
                    g.freqMhz != null && (g.freqMhz ? `${g.freqMhz} MHz` : "idle"),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              )}
            </div>
          ))}
        </Section>
        <Section title="Temperatures">
          <div className="grid grid-cols-2 gap-3 text-center">
            <Temp label="CPU package" v={o?.temps.cpu} />
            <Temp label="Hottest core" v={o?.temps.cpuCoresMax} />
            {o?.temps.nvme.map((t, i) => <Temp key={i} label={`NVMe ${i + 1}`} v={t} />)}
          </div>
        </Section>
      </div>

      <Section title="Storage">
        {o?.storage.map((s) => (
          <div key={s.roots.join()} className="border-b border-white/[0.06] py-2.5 last:border-0 first:pt-0 last:pb-0">
            <div className="mb-1.5 flex text-[13px]">
              <span>{s.roots.join(", ")}</span>
              <span className="ml-auto text-ink-dim tabular-nums">
                {bytes(s.used)} / {bytes(s.total)}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
              <div className="h-full rounded-full bg-white/80" style={{ width: `${(100 * s.used) / s.total}%` }} />
            </div>
          </div>
        ))}
      </Section>
      <div className="text-[12px] text-ink-faint">Up {live ? duration(live.uptime) : "…"}</div>
    </div>
  );
}

function Temp({ label, v }: { label: string; v: number | null | undefined }) {
  const color = v == null ? "" : v >= 85 ? "text-bad" : v >= 70 ? "text-warn" : "text-ink";
  return (
    <div className="rounded-lg bg-white/[0.04] py-3">
      <div className={`text-[20px] font-semibold tabular-nums ${color}`}>{v != null ? `${Math.round(v)}°` : "–"}</div>
      <div className="text-[11px] text-ink-faint">{label}</div>
    </div>
  );
}
