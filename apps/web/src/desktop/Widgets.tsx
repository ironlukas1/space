import {
  Bell,
  Blinds,
  CircleDot,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Cpu,
  Download,
  Droplet,
  Fan,
  Gauge,
  FileText,
  Film,
  Image as ImageIcon,
  Lightbulb,
  Lock,
  Minus,
  Moon,
  Play,
  Power,
  Plus,
  Sun,
  Thermometer,
  ToggleRight,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { create } from "zustand";
import { BUILTINS, launch, useApps } from "../apps/registry";
import { kindOf, KindIcon } from "../apps/files/types";
import { BuiltinIcon } from "../icons/packs";
import { LiquidGlass } from "../glass/LiquidGlass";
import { api } from "../lib/api";
import { bytes, pct, rate } from "../lib/format";
import { useMobile } from "../lib/mobile";
import { useNotify } from "../lib/notify";
import { useHost, useOverview } from "../lib/overview";
import { usePrefs } from "../lib/prefs";
import { haToggle, TOGGLEABLE, useHaStates, type HaEntity } from "../lib/ha";
import { DragHandle, useLayer, usePositions } from "./free";

const builtin = (key: string) => BUILTINS.find((b) => b.key === key)!;
const open = (key: string, props?: Record<string, unknown>) => launch(builtin(key), props);
const shortGpu = (name: string) => name.replace(/^NVIDIA (GeForce )?/, "").replace(/^Intel /, "");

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

function Big({ label, value, unit, foot, bar }: { label: string; value: string; unit?: string; foot: string; bar?: number }) {
  return (
    <div className="flex h-full flex-col">
      <div className="text-[13px] text-ink-dim">{label}</div>
      <div className="mt-1.5 flex items-baseline gap-1.5">
        <span className="text-[26px] font-semibold tracking-tight tabular-nums">{value}</span>
        {unit && <span className="truncate text-[13px] text-ink-faint">{unit}</span>}
      </div>
      <div className="mt-auto mb-3 truncate text-[13px] text-ink-dim">{foot}</div>
      {bar !== undefined && <Bar value={bar} />}
    </div>
  );
}

function Pill({ icon, label, value, dot }: { icon: ReactNode; label: string; value: string; dot?: string }) {
  return (
    <div className="relative flex h-full min-w-0 flex-1 flex-col items-center justify-center gap-1.5 rounded-[18px] bg-white/[0.07] px-1 shadow-[inset_0_1px_0_rgb(255_255_255/.12)]">
      {dot && <span className={`absolute top-2.5 right-2.5 h-2 w-2 rounded-full ${dot}`} />}
      <div className="text-ink/90">{icon}</div>
      <div className="max-w-full truncate text-[12px] text-ink-dim">{label}</div>
      <div className="max-w-full truncate text-[13px] font-semibold tabular-nums">{value}</div>
    </div>
  );
}

function Spark({ data, max }: { data: number[]; max?: number }) {
  const m = max ?? Math.max(1, ...data);
  return (
    <div className="flex h-10 items-end gap-[3px]">
      {Array.from({ length: 24 }, (_, i) => data[data.length - 24 + i]).map((v, i) => (
        <div key={i} className="flex-1 rounded-sm bg-white/80" style={{ height: `${v == null ? 4 : Math.max(4, (100 * v) / m)}%`, opacity: v == null ? 0.15 : 0.35 + (0.65 * i) / 23 }} />
      ))}
    </div>
  );
}

function StorageBody() {
  const s = useOverview()?.storage[0];
  return <Big label="Storage" value={bytes(s?.used)} unit={`/ ${bytes(s?.total)}`} foot={s ? `${bytes(s.free)} left` : "…"} bar={s ? (100 * s.used) / s.total : 0} />;
}

function MemoryBody() {
  const m = useOverview()?.live?.memory;
  return <Big label="Memory" value={bytes(m?.used)} unit={`/ ${bytes(m?.total)}`} foot={m ? `${bytes(m.available)} available` : "…"} bar={m ? (100 * m.used) / m.total : 0} />;
}

function SystemBody() {
  const o = useOverview();
  const nvidia = o?.gpus.find((g) => g.vendor === "nvidia" && !g.error);
  return (
    <div className="flex h-full gap-2.5">
      <Pill icon={<Cpu size={18} />} label="CPU" value={pct(o?.live?.cpu.percent, 1)} />
      <Pill icon={<Zap size={18} />} label="GPU" value={nvidia ? pct(nvidia.util) : "–"} />
      <Pill icon={<Thermometer size={18} />} label="Temp" value={o?.temps.cpu != null ? `${Math.round(o.temps.cpu)}°C` : "–"} />
    </div>
  );
}

function CpuBody() {
  const { data, history } = useHost();
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-baseline">
        <span className="text-[13px] text-ink-dim">CPU</span>
        <span className="ml-auto text-[12px] text-ink-faint">{data?.live ? `${data.live.cpu.threads} threads` : ""}</span>
      </div>
      <div className="mt-1 text-[26px] font-semibold tabular-nums">{pct(data?.live?.cpu.percent, 1)}</div>
      <div className="mt-auto">
        <Spark data={history.cpu} max={100} />
      </div>
    </div>
  );
}

function NetworkBody() {
  const { data, history } = useHost();
  return (
    <div className="flex h-full flex-col">
      <div className="text-[13px] text-ink-dim">Network</div>
      <div className="mt-1 text-[22px] font-semibold tabular-nums">↓ {rate(data?.live?.net.rxPerSec)}</div>
      <div className="text-[12px] text-ink-faint tabular-nums">↑ {rate(data?.live?.net.txPerSec)}</div>
      <div className="mt-auto">
        <Spark data={history.rx.map((v, i) => v + (history.tx[i] ?? 0))} />
      </div>
    </div>
  );
}

function GpuBody() {
  const g = useOverview()?.gpus.find((x) => x.vendor === "nvidia" && !x.error);
  return (
    <Big
      label={g ? shortGpu(g.name) : "GPU"}
      value={g ? pct(g.util) : "–"}
      unit={g?.temp != null ? `${g.temp}°C · ${g.power?.toFixed(0) ?? "–"} W` : undefined}
      foot={g ? `${bytes(g.memUsed)} of ${bytes(g.memTotal)} VRAM` : "No NVIDIA GPU"}
      bar={g?.memUsed && g.memTotal ? (100 * g.memUsed) / g.memTotal : 0}
    />
  );
}

type Recent = { root: string; path: string; name: string; size: number; mtime: number };
const useRecents = create<{ items: Recent[]; ts: number }>(() => ({ items: [], ts: 0 }));

function RecentsBody() {
  const items = useRecents((s) => s.items);
  useEffect(() => {
    if (Date.now() - useRecents.getState().ts < 30_000) return;
    api.get<Recent[]>("/files/recent").then((items) => useRecents.setState({ items, ts: Date.now() })).catch(() => {});
  }, []);
  return (
    <div className="flex h-full flex-col">
      <div className="mb-1.5 text-[13px] text-ink-dim">Recents</div>
      {items.length === 0 && <div className="text-[12px] text-ink-faint">Nothing yet</div>}
      {items.slice(0, 3).map((f) => (
        <button
          key={`${f.path}/${f.name}`}
          onClick={(e) => {
            e.stopPropagation();
            open("files", { root: f.root, path: f.path });
          }}
          className="flex h-[30px] items-center gap-2.5 rounded-md text-left hover:bg-white/[0.06]"
        >
          <span className="flex w-5 justify-center">
            <KindIcon kind={kindOf({ name: f.name, type: "file" })} size={20} />
          </span>
          <span className="truncate text-[13px]">{f.name.replace(/\.[^.]+$/, "")}</span>
          <span className="shrink-0 text-[10px] tracking-wide text-ink-faint uppercase">{f.name.includes(".") ? f.name.split(".").pop() : ""}</span>
        </button>
      ))}
    </div>
  );
}

const FOLDERS: { name: string; path: string; icon: LucideIcon }[] = [
  { name: "Downloads", path: "Downloads", icon: Download },
  { name: "Pictures", path: "Pictures", icon: ImageIcon },
  { name: "Videos", path: "Videos", icon: Film },
  { name: "Documents", path: "Documents", icon: FileText },
];

function FoldersBody() {
  return (
    <div className="grid h-full grid-cols-2 gap-2">
      {FOLDERS.map(({ name, path, icon: Icon }) => (
        <button
          key={name}
          onClick={(e) => {
            e.stopPropagation();
            open("files", { root: "home", path });
          }}
          className="flex items-center gap-2 rounded-xl bg-white/[0.07] px-2.5 text-left shadow-[inset_0_1px_0_rgb(255_255_255/.1)] hover:bg-white/[0.12]"
        >
          <span className="flex h-7 w-8 shrink-0 items-center justify-center rounded-md bg-gradient-to-b from-[#9b7bff] to-[#6d4cf0]">
            <Icon size={14} className="text-white" />
          </span>
          <span className="truncate text-[12px] font-medium">{name}</span>
        </button>
      ))}
    </div>
  );
}

function MachinePill({ host }: { host: string }) {
  const { data, error } = useHost(host);
  const online = !!data && !error;
  const nvidia = data?.gpus.find((g) => g.vendor === "nvidia" && !g.error);
  const mem = data?.live ? (100 * data.live.memory.used) / data.live.memory.total : null;
  return (
    <Pill
      icon={<span className="text-[13px] font-semibold">{host}</span>}
      label={!online ? "offline" : nvidia ? `GPU ${pct(nvidia.util)}` : `RAM ${pct(mem)}`}
      value={online ? `CPU ${pct(data?.live?.cpu.percent)}` : "–"}
      dot={online ? "bg-good" : "bg-bad"}
    />
  );
}

const useHostIds = create<{ ids: string[] }>(() => ({ ids: ["local"] }));

function MachinesBody() {
  const ids = useHostIds((s) => s.ids);
  useEffect(() => {
    api.get<{ id: string }[]>("/system/hosts").then((h) => useHostIds.setState({ ids: h.map((x) => x.id).slice(0, 3) })).catch(() => {});
  }, []);
  return (
    <div className="flex h-full gap-2.5">
      {ids.map((h) => (
        <MachinePill key={h} host={h} />
      ))}
    </div>
  );
}

function useNow(ms = 1000) {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

function ClockBody() {
  const now = useNow();
  return (
    <div className="flex h-full flex-col">
      <div className="text-[13px] text-ink-dim">{now.toLocaleDateString("en-GB", { weekday: "long" })}</div>
      <div className="mt-1 text-[42px] leading-none font-semibold tracking-tight tabular-nums">
        {now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
        <span className="ml-1 text-[18px] text-ink-faint">{String(now.getSeconds()).padStart(2, "0")}</span>
      </div>
      <div className="mt-auto text-[13px] text-ink-dim">{now.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}</div>
    </div>
  );
}

type Weather = { temp: number; code: number; day: boolean; hi: number; lo: number; wind: number; ts: number; at: string };
const useWeather = create<{ w: Weather | null }>(() => ({ w: null }));

function weatherIcon(code: number, day: boolean): [LucideIcon, string] {
  if (code === 0) return day ? [Sun, "Clear"] : [Moon, "Clear"];
  if (code <= 2) return [CloudSun, "Partly cloudy"];
  if (code === 3) return [Cloud, "Overcast"];
  if (code <= 48) return [CloudFog, "Fog"];
  if (code <= 57) return [CloudDrizzle, "Drizzle"];
  if (code <= 67 || (code >= 80 && code <= 82)) return [CloudRain, "Rain"];
  if (code <= 77 || code === 85 || code === 86) return [CloudSnow, "Snow"];
  return [CloudLightning, "Thunderstorm"];
}

function WeatherBody() {
  const cached = useWeather((s) => s.w);
  const place = usePrefs((p) => p.weather);
  const at = `${place.lat},${place.lon}`;
  const w = cached?.at === at ? cached : null;
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const load = () =>
      fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&current=temperature_2m,weather_code,is_day,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1`,
      )
        .then((r) => r.json())
        .then((d) => {
          useWeather.setState({
            w: {
              temp: d.current.temperature_2m,
              code: d.current.weather_code,
              day: !!d.current.is_day,
              hi: d.daily.temperature_2m_max[0],
              lo: d.daily.temperature_2m_min[0],
              wind: d.current.wind_speed_10m,
              ts: Date.now(),
              at,
            },
          });
          setFailed(false);
          timer = setTimeout(load, 600_000);
        })
        .catch(() => {
          setFailed(true);
          timer = setTimeout(load, 60_000);
        });
    const fresh = useWeather.getState().w;
    if (fresh?.at === at && Date.now() - fresh.ts < 600_000) timer = setTimeout(load, 600_000 - (Date.now() - fresh.ts));
    else load();
    return () => clearTimeout(timer);
  }, [at]);
  const [Icon, label] = w ? weatherIcon(w.code, w.day) : [Cloud, failed ? "Weather unavailable" : "…"];
  return (
    <div className="flex h-full flex-col">
      <div className="text-[13px] text-ink-dim">{place.name}</div>
      <div className="mt-1 flex items-center gap-3">
        <span className="text-[34px] leading-none font-semibold tabular-nums">{w ? `${Math.round(w.temp)}°` : "–"}</span>
        <Icon size={30} className="text-ink/90" />
      </div>
      <div className="mt-auto text-[13px] text-ink-dim">{label}</div>
      <div className="text-[12px] text-ink-faint tabular-nums">{w ? `H ${Math.round(w.hi)}° · L ${Math.round(w.lo)}° · ${Math.round(w.wind)} km/h` : ""}</div>
    </div>
  );
}

function AppsBody() {
  const apps = useApps((s) => s.apps);
  const running = apps.filter((a) => a.state === "running").length;
  const attention = apps.filter((a) => a.state !== "running");
  return (
    <div className="flex h-full flex-col">
      <div className="text-[13px] text-ink-dim">Apps</div>
      <div className="mt-1 flex items-baseline gap-1.5">
        <span className="text-[26px] font-semibold tabular-nums">{running}</span>
        <span className="text-[13px] text-ink-faint">/ {apps.length} running</span>
      </div>
      <div className="mt-auto truncate text-[12px] text-ink-dim">
        {attention.length ? `${attention.map((a) => a.name).slice(0, 3).join(", ")} ${attention.length === 1 ? "needs" : "need"} attention` : "Everything is up"}
      </div>
      <div className="mt-2 flex gap-[3px]">
        {apps.map((a) => (
          <span
            key={a.id}
            title={`${a.name}: ${a.state}`}
            className={`h-1.5 flex-1 rounded-full ${a.state === "running" ? "bg-good/80" : a.state === "partial" || a.state === "restarting" ? "bg-warn" : "bg-bad"}`}
          />
        ))}
      </div>
    </div>
  );
}

function NotificationsBody() {
  const items = useNotify((s) => s.items);
  return (
    <div className="flex h-full flex-col">
      <div className="mb-1.5 flex items-center text-[13px] text-ink-dim">
        Notifications
        <Bell size={13} className="ml-auto" />
      </div>
      {items.length === 0 && <div className="text-[12px] text-ink-faint">Nothing new</div>}
      {items.slice(0, 3).map((n) => (
        <div key={n.id} className="flex h-[28px] items-center gap-2">
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${n.level === "error" ? "bg-bad" : n.level === "warning" ? "bg-warn" : n.level === "success" ? "bg-good" : "bg-accent"}`} />
          <span className="truncate text-[12.5px]">{n.title}</span>
        </div>
      ))}
    </div>
  );
}

function haIcon(e: HaEntity): LucideIcon {
  if (e.domain === "light") return Lightbulb;
  if (e.domain === "fan") return Fan;
  if (e.domain === "cover") return Blinds;
  if (e.domain === "media_player") return Play;
  if (e.domain === "lock") return Lock;
  if (e.domain === "script" || e.domain === "scene" || e.domain === "button") return Zap;
  if (e.domain === "binary_sensor") return CircleDot;
  if (e.deviceClass === "temperature") return Thermometer;
  if (e.deviceClass === "humidity") return Droplet;
  if (e.domain === "sensor") return Gauge;
  if (e.domain === "switch" && /pc|computer|server|workstation|box/i.test(e.id + e.name)) return Power;
  return ToggleRight;
}

function HomeBody() {
  const { config, states, error } = useHaStates();
  const goSettings = (e: React.MouseEvent) => {
    e.stopPropagation();
    open("settings", { page: "homeassistant" });
  };
  if (!config) return <div className="text-[12px] text-ink-faint">…</div>;
  if (!config.connected || !config.entities.length)
    return (
      <div className="flex h-full flex-col">
        <div className="text-[13px] text-ink-dim">Home</div>
        <div className="mt-auto text-[12px] text-ink-faint">{config.connected ? "Pin lights and switches to see them here." : "Connect Home Assistant to control your home."}</div>
        <button onClick={goSettings} className="mt-2 h-8 rounded-full bg-white/[0.1] text-[12px] font-medium hover:bg-white/[0.16]">
          {config.connected ? "Pin entities" : "Connect"}
        </button>
      </div>
    );
  return (
    <div className="grid h-full grid-cols-3 grid-rows-2 gap-1.5">
      {states.slice(0, 6).map((e) => {
        const Icon = haIcon(e);
        const on = ["on", "open", "playing", "unlocked", "home"].includes(e.state);
        const toggle = TOGGLEABLE.has(e.domain);
        const value = toggle ? (e.domain === "light" && on && e.brightness != null ? `${e.brightness}%` : e.state) : `${e.state}${e.unit ? ` ${e.unit}` : ""}`;
        return (
          <button
            key={e.id}
            title={e.name}
            onClick={(ev) => {
              ev.stopPropagation();
              if (toggle) haToggle(e).catch((err) => useNotify.getState().toast({ title: `Couldn't toggle ${e.name}`, body: String(err.message ?? err), level: "error" }));
            }}
            className={`flex min-w-0 flex-col justify-between rounded-[12px] px-2 py-1.5 text-left transition-colors ${on ? "bg-white/[0.22] shadow-[inset_0_1px_0_rgb(255_255_255/.3)]" : "bg-white/[0.07] hover:bg-white/[0.11]"} ${toggle ? "" : "cursor-default"}`}
          >
            <Icon size={15} className={on ? (e.domain === "light" ? "text-[#ffd36b]" : "text-white") : "text-ink-dim"} />
            <span className="block w-full truncate text-[10.5px] leading-tight text-ink/90">{e.name}</span>
            <span className="block w-full truncate text-[10px] leading-tight text-ink-faint">{value}</span>
          </button>
        );
      })}
      {error && <div className="col-span-3 truncate text-[11px] text-warn">{error}</div>}
    </div>
  );
}

function ClockGlyph() {
  return (
    <svg viewBox="0 0 64 64" className="h-full w-full">
      <rect x="2" y="2" width="60" height="60" rx="14" fill="#f5f6fa" />
      <circle cx="32" cy="32" r="21" fill="none" stroke="#1d2130" strokeWidth="3" />
      <path d="M32 18v14l9 6" stroke="#1d2130" strokeWidth="4" strokeLinecap="round" fill="none" />
    </svg>
  );
}

export type WidgetDef = { name: string; group: string; Body: () => ReactNode; onOpen?: () => void };

export const MAX_WIDGETS = 8;

export const WIDGET_GROUPS: { name: string; icon: ReactNode }[] = [
  { name: "Live Usage", icon: <BuiltinIcon app="monitor" /> },
  { name: "Files", icon: <BuiltinIcon app="files" /> },
  { name: "Machines", icon: <BuiltinIcon app="machines" /> },
  { name: "Time & weather", icon: <ClockGlyph /> },
  { name: "Home", icon: <img src="/icons/home-assistant.svg" alt="" className="h-full w-full" /> },
  { name: "space", icon: <img src="/favicon.svg" alt="" className="h-full w-full" /> },
];

export const WIDGETS: Record<string, WidgetDef> = {
  storage: { name: "Storage", group: "Live Usage", Body: StorageBody, onOpen: () => open("monitor") },
  memory: { name: "Memory", group: "Live Usage", Body: MemoryBody, onOpen: () => open("monitor") },
  system: { name: "Live Usage", group: "Live Usage", Body: SystemBody, onOpen: () => open("monitor") },
  cpu: { name: "CPU", group: "Live Usage", Body: CpuBody, onOpen: () => open("monitor") },
  network: { name: "Network", group: "Live Usage", Body: NetworkBody, onOpen: () => open("monitor") },
  gpu: { name: "GPU", group: "Live Usage", Body: GpuBody, onOpen: () => open("monitor") },
  recents: { name: "Recents", group: "Files", Body: RecentsBody, onOpen: () => open("files") },
  folders: { name: "Folders", group: "Files", Body: FoldersBody },
  machines: { name: "Machines", group: "Machines", Body: MachinesBody, onOpen: () => open("machines") },
  clock: { name: "Clock", group: "Time & weather", Body: ClockBody },
  weather: { name: "Weather", group: "Time & weather", Body: WeatherBody },
  home: { name: "Home", group: "Home", Body: HomeBody },
  apps: { name: "Apps", group: "space", Body: AppsBody },
  notifications: { name: "Notifications", group: "space", Body: NotificationsBody },
};

export function DesktopWidget({ id }: { id: string }) {
  const def = WIDGETS[id];
  const showLabels = usePrefs((p) => p.showWidgetLabels);
  if (!def) return null;
  return (
    <div className="flex flex-col items-center gap-2">
      <motion.div whileHover={{ y: -2 }} transition={{ type: "spring", stiffness: 400, damping: 25 }} onClick={def.onOpen} className="cursor-default">
        <WidgetGlass>
          <def.Body />
        </WidgetGlass>
      </motion.div>
      {showLabels && <span className="text-[12px] text-ink/85 [text-shadow:0_1px_4px_rgb(0_0_0/.6)]">{def.name}</span>}
    </div>
  );
}

function WidgetGlass({ children }: { children: ReactNode }) {
  const mobile = useMobile();
  return (
    <LiquidGlass
      cssOnly={mobile}
      radius={24}
      bezel={22}
      refraction={1}
      frost={1.7}
      chroma={0.25}
      magnify={0.03}
      shadow={0.45}
      tint={[0.04, 0.06, 0.12, 0.34]}
      className="widget-glass h-[var(--wg-h,150px)] w-[var(--wg-w,270px)] overflow-hidden p-[var(--wg-p,20px)] [text-shadow:0_1px_6px_rgb(0_0_0/.42)]"
    >
      {children}
    </LiquidGlass>
  );
}

export function WidgetBoard({ arranging, onDone, onAdd }: { arranging: boolean; onDone: () => void; onAdd: () => void }) {
  const saved = usePrefs((p) => p.desktopWidgets);
  const setPrefs = usePrefs((p) => p.set);
  const [order, setOrder] = useState(saved);
  const positions = usePositions();
  const refs = useRef(new Map<string, HTMLDivElement>());
  const lastSwap = useRef(0);
  const dragging = useRef(false);
  const swapped = useRef(false);
  const latest = useRef(order);
  latest.current = order;

  useEffect(() => {
    if (!dragging.current) setOrder(saved);
  }, [saved]);

  useEffect(() => {
    if (!arranging) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onDone();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [arranging]);

  const commit = (next: string[]) => {
    setOrder(next);
    setPrefs({ desktopWidgets: next });
  };

  const onDrag = (id: string, x: number, y: number) => {
    if (performance.now() - lastSwap.current < 260) return;
    for (const [other, el] of refs.current) {
      if (other === id) continue;
      const r = el.getBoundingClientRect();
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
      lastSwap.current = performance.now();
      swapped.current = true;
      setOrder((o) => {
        const next = o.filter((w) => w !== id);
        next.splice(o.indexOf(other), 0, id);
        return next;
      });
      break;
    }
  };

  if (!arranging) {
    return (
      <>
        {order.filter((w) => !positions[`w:${w}`]).map((w) => (
          <DragHandle key={w} id={`w:${w}`}>
            <DesktopWidget id={w} />
          </DragHandle>
        ))}
      </>
    );
  }

  return (
    <>
      {order.map((id) => {
        const def = WIDGETS[id];
        if (!def || positions[`w:${id}`]) return null;
        return (
          <motion.div
            key={id}
            layout
            drag
            dragSnapToOrigin
            dragElastic={1}
            dragMomentum={false}
            onDragStart={() => {
              dragging.current = true;
              swapped.current = false;
            }}
            onDrag={(_, info) => onDrag(id, info.point.x, info.point.y)}
            onDragEnd={(_, info) => {
              dragging.current = false;
              const el = refs.current.get(id);
              const layer = useLayer.getState().el;
              if (swapped.current || !el || !layer || Math.hypot(info.offset.x, info.offset.y) < 24) {
                setPrefs({ desktopWidgets: latest.current });
                return;
              }
              const r = el.getBoundingClientRect();
              const a = layer.getBoundingClientRect();
              const x = Math.min(0.96, Math.max(0, (r.left - a.left) / a.width));
              const y = Math.min(0.96, Math.max(0, (r.top - a.top) / a.height));
              setPrefs({ positions: { ...usePrefs.getState().positions, [`w:${id}`]: { x, y } } });
            }}
            whileDrag={{ scale: 1.05, zIndex: 20 }}
            transition={{ type: "spring", stiffness: 420, damping: 34 }}
            className="relative flex cursor-grab flex-col items-center gap-2 active:cursor-grabbing"
            ref={(el: HTMLDivElement | null) => {
              if (el) refs.current.set(id, el);
              else refs.current.delete(id);
            }}
          >
            <div className="pointer-events-none relative">
              <WidgetGlass>
                <def.Body />
              </WidgetGlass>
              <div className="absolute inset-0 rounded-[24px] shadow-[inset_0_0_0_1.5px_rgb(255_255_255/.28)]" />
            </div>
            <button
              aria-label={`Remove ${def.name}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => commit(order.filter((w) => w !== id))}
              className="absolute -top-2.5 -left-2.5 flex h-7 w-7 items-center justify-center rounded-full bg-[#3a3f52] text-white shadow-[0_4px_12px_rgb(0_0_0/.5),inset_0_1px_0_rgb(255_255_255/.2)] hover:bg-[#4a5068]"
            >
              <Minus size={15} strokeWidth={3} />
            </button>
            <span className="text-[12px] text-ink/85 [text-shadow:0_1px_4px_rgb(0_0_0/.6)]">{def.name}</span>
          </motion.div>
        );
      })}
      {order.length < MAX_WIDGETS && (
        <motion.button
          layout
          onClick={onAdd}
          className="flex h-[var(--wg-h,150px)] w-[var(--wg-w,270px)] flex-col items-center justify-center gap-2 rounded-[24px] border-[1.5px] border-dashed border-white/25 text-[13px] text-ink-dim transition-colors hover:border-white/45 hover:bg-white/[0.04] hover:text-ink"
        >
          <Plus size={22} />
          Add widget
        </motion.button>
      )}
      <motion.div
        initial={{ y: -16, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        className="glass-menu fixed top-[42px] left-1/2 z-[95001] flex -translate-x-1/2 items-center gap-1 rounded-full p-1.5 pl-4"
      >
        <span className="mr-2 text-[13px] text-ink-dim">Drag onto a widget to swap, or drop anywhere to place</span>
        <button onClick={onAdd} className="h-8 rounded-full px-3.5 text-[13px] font-medium hover:bg-white/[0.1]">
          Add
        </button>
        <button onClick={onDone} className="h-8 rounded-full bg-accent px-4 text-[13px] font-semibold text-white shadow-[inset_0_1px_0_rgb(255_255_255/.3)] hover:bg-accent/85">
          Done
        </button>
      </motion.div>
    </>
  );
}

export function PreviewWidget({ id, selected, onClick }: { id: string; selected: boolean; onClick: () => void }) {
  const def = WIDGETS[id];
  return (
    <div role="button" tabIndex={0} onClick={onClick} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onClick()} className="group relative cursor-pointer text-left">
      <div
        className={`pointer-events-none h-[150px] w-[270px] overflow-hidden rounded-[24px] bg-white/[0.06] p-5 shadow-[inset_0_1px_0_rgb(255_255_255/.1),inset_0_0_0_1px_rgb(255_255_255/.06)] transition ${selected ? "ring-2 ring-accent" : "group-hover:bg-white/[0.09]"}`}
      >
        <def.Body />
      </div>
      {selected && (
        <span className="absolute -top-2 -right-2 flex h-6 w-6 items-center justify-center rounded-full bg-accent text-white shadow-lg">
          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5">
            <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      )}
      <div className="mt-2 text-center text-[12px] text-ink-dim">{def.name}</div>
    </div>
  );
}
