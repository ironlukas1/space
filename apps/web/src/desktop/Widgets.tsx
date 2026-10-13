import { Cpu, HardDrive, MemoryStick, Thermometer, Zap } from "lucide-react";
import { motion } from "motion/react";
import type { ReactNode } from "react";
import { LiquidGlass } from "../glass/LiquidGlass";
import { bytes, pct } from "../lib/format";
import { useOverview } from "../lib/overview";

function Widget({ label, children, onClick }: { label: string; children: ReactNode; onClick?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2">
      <motion.div whileHover={{ y: -2 }} transition={{ type: "spring", stiffness: 400, damping: 25 }} onClick={onClick} className="cursor-default">
        <LiquidGlass radius={24} bezel={24} refraction={1} frost={1.7} chroma={0.15} shadow={0.45} tint={[0.06, 0.08, 0.14, 0.22]} className="h-[150px] w-[270px] overflow-hidden p-5">
          {children}
        </LiquidGlass>
      </motion.div>
      <span className="text-[12px] text-ink/85 [text-shadow:0_1px_4px_rgb(0_0_0/.6)]">{label}</span>
    </div>
  );
}

function Bar({ value }: { value: number }) {
  return (
    <div className="h-[6px] w-full overflow-hidden rounded-full bg-white/12">
      <motion.div
        className="h-full rounded-full bg-white"
        initial={false}
        animate={{ width: `${Math.max(2, Math.min(100, value))}%` }}
        transition={{ type: "spring", stiffness: 120, damping: 20 }}
      />
    </div>
  );
}

export function StorageWidget({ onOpen }: { onOpen?: () => void }) {
  const o = useOverview();
  const main = o?.storage[0];
  return (
    <Widget label="Storage" onClick={onOpen}>
      <div className="relative flex h-full flex-col">
        <div className="text-[13px] text-ink-dim">Storage</div>
        <div className="mt-1.5 flex items-baseline gap-1.5">
          <span className="text-[26px] font-semibold tracking-tight">{bytes(main?.used)}</span>
          <span className="text-[13px] text-ink-faint">/ {bytes(main?.total)}</span>
        </div>
        <div className="mt-auto mb-3 text-[13px] text-ink-dim">{main ? `${bytes(main.free)} left` : "…"}</div>
        <Bar value={main ? (100 * main.used) / main.total : 0} />
      </div>
    </Widget>
  );
}

export function MemoryWidget({ onOpen }: { onOpen?: () => void }) {
  const m = useOverview()?.live?.memory;
  return (
    <Widget label="Memory" onClick={onOpen}>
      <div className="relative flex h-full flex-col">
        <div className="text-[13px] text-ink-dim">Memory</div>
        <div className="mt-1.5 flex items-baseline gap-1.5">
          <span className="text-[26px] font-semibold tracking-tight">{bytes(m?.used)}</span>
          <span className="text-[13px] text-ink-faint">/ {bytes(m?.total)}</span>
        </div>
        <div className="mt-auto mb-3 text-[13px] text-ink-dim">{m ? `${bytes(m.available)} available` : "…"}</div>
        <Bar value={m ? (100 * m.used) / m.total : 0} />
      </div>
    </Widget>
  );
}

function Pill({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="flex h-full flex-1 flex-col items-center justify-center gap-1.5 rounded-[18px] bg-white/[0.07] shadow-[inset_0_1px_0_rgb(255_255_255/.12)]">
      <div className="text-ink/90">{icon}</div>
      <div className="text-[12px] text-ink-dim">{label}</div>
      <div className="text-[13px] font-semibold tabular-nums">{value}</div>
    </div>
  );
}

export function SystemWidget({ onOpen }: { onOpen?: () => void }) {
  const o = useOverview();
  const nvidia = o?.gpus.find((g) => g.vendor === "nvidia" && !g.error);
  const intel = o?.gpus.find((g) => g.vendor === "intel");
  return (
    <Widget label="Live Usage" onClick={onOpen}>
      <div className="flex h-full gap-2.5 p-0">
        <Pill icon={<Cpu size={18} />} label="CPU" value={pct(o?.live?.cpu.percent, 1)} />
        {nvidia ? (
          <Pill icon={<Zap size={18} />} label="GPU" value={pct(nvidia.util)} />
        ) : (
          <Pill icon={<Zap size={18} />} label="iGPU" value={intel?.freqMhz ? `${intel.freqMhz} MHz` : "idle"} />
        )}
        <Pill icon={<Thermometer size={18} />} label="Temp" value={o?.temps.cpu != null ? `${Math.round(o.temps.cpu)}°C` : "–"} />
      </div>
    </Widget>
  );
}

export const WIDGETS: Record<string, { name: string; Component: (p: { onOpen?: () => void }) => ReactNode; icon: ReactNode }> = {
  storage: { name: "Storage", Component: StorageWidget, icon: <HardDrive size={16} /> },
  memory: { name: "Memory", Component: MemoryWidget, icon: <MemoryStick size={16} /> },
  system: { name: "Live Usage", Component: SystemWidget, icon: <Cpu size={16} /> },
};
