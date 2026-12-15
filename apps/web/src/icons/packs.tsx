import { useId, type ReactNode } from "react";
import { usePrefs } from "../lib/prefs";
import { DashboardIcon, FilesIcon, LaunchpadIcon, MachinesIcon, MonitorIcon, SettingsIcon, StoreIcon, TerminalIcon, VmIcon } from "./BuiltinIcons";

export type IconApp = "files" | "monitor" | "dashboard" | "terminal" | "machines" | "settings" | "launchpad" | "store" | "vm";

export const ICON_APPS: IconApp[] = ["files", "dashboard", "monitor", "terminal", "machines", "vm", "store", "settings", "launchpad"];

export const ICON_PACKS: { id: string; name: string; hint: string }[] = [
  { id: "default", name: "Original", hint: "The colourful set space ships with" },
  { id: "clear", name: "Clear", hint: "Frosted glass tiles with white glyphs" },
  { id: "midnight", name: "Midnight", hint: "Dark tiles, glowing colour glyphs" },
  { id: "aurora", name: "Aurora", hint: "Vivid gradients, white glyphs" },
  { id: "graphite", name: "Graphite", hint: "Quiet greys" },
  { id: "neon", name: "Neon", hint: "Black tiles with neon outlines" },
  { id: "custom", name: "Custom", hint: "Your own colour" },
];

const DEFAULTS: Record<IconApp, () => ReactNode> = {
  files: FilesIcon,
  monitor: MonitorIcon,
  dashboard: DashboardIcon,
  terminal: TerminalIcon,
  machines: MachinesIcon,
  settings: SettingsIcon,
  launchpad: LaunchpadIcon,
  store: StoreIcon,
  vm: VmIcon,
};

const ACCENT: Record<IconApp, [string, string]> = {
  files: ["#ffa3c4", "#c04ad8"],
  monitor: ["#62f5c8", "#14a888"],
  dashboard: ["#ffc98a", "#e8701e"],
  terminal: ["#86f5ad", "#24b26b"],
  machines: ["#a5abff", "#5b5fd6"],
  settings: ["#d7deef", "#8792b3"],
  launchpad: ["#ffd07a", "#ff7a7a"],
  store: ["#7cc2ff", "#3d6bff"],
  vm: ["#ffd9a3", "#e09a48"],
};

const AURORA: Record<IconApp, [string, string]> = {
  files: ["#ff6a88", "#8f3cff"],
  monitor: ["#00e0b0", "#0062ff"],
  dashboard: ["#ffb347", "#e0245e"],
  terminal: ["#3ee08f", "#0b6e63"],
  machines: ["#8b93ff", "#4338ca"],
  settings: ["#ffc24a", "#f2581c"],
  launchpad: ["#26d6f0", "#6a4cf5"],
  store: ["#5aa8ff", "#1d4ed8"],
  vm: ["#ff9fb0", "#d61d4e"],
};

function Glyph({ app, c, c2 }: { app: IconApp; c: string; c2: string }) {
  switch (app) {
    case "files":
      return (
        <>
          <path d="M12 21a4 4 0 0 1 4-4h9l4 4h19a4 4 0 0 1 4 4v18a4 4 0 0 1-4 4H16a4 4 0 0 1-4-4z" fill={c} opacity=".5" />
          <path d="M10 28a4 4 0 0 1 4-4h36a4 4 0 0 1 4 4l-1.6 15.5a4 4 0 0 1-4 3.5H15.6a4 4 0 0 1-4-3.5z" fill={c} />
        </>
      );
    case "monitor":
      return <path d="M10 36h8l4.5-11 7 20 6.5-25 5 16h13" fill="none" stroke={c} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />;
    case "dashboard":
      return (
        <>
          <rect x="13" y="13" width="17" height="21" rx="4" fill={c} />
          <rect x="34" y="13" width="17" height="12" rx="4" fill={c} opacity=".7" />
          <rect x="13" y="38" width="17" height="13" rx="4" fill={c} opacity=".7" />
          <rect x="34" y="29" width="17" height="22" rx="4" fill={c} />
          <path d="M17 28l4-5 3 3 3-5" fill="none" stroke={c2} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case "terminal":
      return (
        <>
          <path d="M17 22l10 9-10 9" fill="none" stroke={c} strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M31 42h16" stroke={c} strokeWidth="4.5" strokeLinecap="round" opacity=".75" />
        </>
      );
    case "machines":
      return (
        <>
          {[15, 27.5, 40].map((y) => (
            <g key={y}>
              <rect x="13" y={y} width="38" height="9.5" rx="3.5" fill={c} />
              <circle cx="19.5" cy={y + 4.75} r="1.9" fill={c2} />
              <rect x="34" y={y + 3.75} width="11" height="2" rx="1" fill={c2} />
            </g>
          ))}
        </>
      );
    case "settings":
      return (
        <>
          {[20, 32, 44].map((y, i) => (
            <g key={y}>
              <rect x="13" y={y - 2} width="38" height="4" rx="2" fill={c} opacity=".6" />
              <circle cx={[24, 40, 30][i]} cy={y} r="5.5" fill={c} stroke={c2} strokeWidth="2" />
            </g>
          ))}
        </>
      );
    case "launchpad":
      return (
        <>
          {[0, 1, 2].flatMap((r) => [0, 1, 2].map((col) => <rect key={`${r}${col}`} x={14.5 + col * 12.5} y={14.5 + r * 12.5} width="9.5" height="9.5" rx="3" fill={c} opacity={(r + col) % 2 ? 0.7 : 1} />))}
        </>
      );
    case "store":
      return (
        <>
          <path d="M18 26h28l-3 19a4 4 0 0 1-4 3.4H25a4 4 0 0 1-4-3.4z" fill={c} />
          <path d="M25 26v-3a7 7 0 0 1 14 0v3" fill="none" stroke={c} strokeWidth="3.5" strokeLinecap="round" />
        </>
      );
    case "vm":
      return (
        <>
          <rect x="12" y="15" width="40" height="28" rx="5" fill="none" stroke={c} strokeWidth="4" />
          <path d="M24 49h16" stroke={c} strokeWidth="4" strokeLinecap="round" />
          <rect x="27" y="24" width="10" height="10" rx="2" fill={c} opacity=".7" />
        </>
      );
  }
}

export function PackIcon({ pack, app, hue = 260 }: { pack: string; app: IconApp; hue?: number }) {
  const raw = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const id = `pk${raw}`;
  if (pack === "default" || !ICON_PACKS.some((p) => p.id === pack)) {
    const D = DEFAULTS[app];
    return <D />;
  }
  const [a1, a2] = ACCENT[app];
  let bg: [string, string];
  let glyph: ReactNode;
  let extra: ReactNode = null;
  let rim = 0.18;

  if (pack === "clear") {
    bg = ["rgb(255 255 255 / .34)", "rgb(255 255 255 / .1)"];
    rim = 0.55;
    glyph = <Glyph app={app} c="#fff" c2="rgb(120 130 170 / .9)" />;
    extra = <rect x="2" y="2" width="60" height="60" rx="14" fill={`url(#${id}-glow)`} />;
  } else if (pack === "midnight") {
    bg = ["#22252f", "#0b0c11"];
    glyph = <Glyph app={app} c={`url(#${id}-fg)`} c2="#0d0f15" />;
  } else if (pack === "aurora") {
    bg = AURORA[app];
    rim = 0.3;
    glyph = <Glyph app={app} c="#fff" c2={AURORA[app][1]} />;
  } else if (pack === "graphite") {
    bg = ["#8d93a1", "#454a56"];
    rim = 0.25;
    glyph = <Glyph app={app} c="#f4f6fb" c2="#4b505c" />;
  } else if (pack === "neon") {
    bg = ["#0d0f17", "#05060a"];
    rim = 0.12;
    glyph = (
      <g filter={`url(#${id}-neon)`}>
        <Glyph app={app} c={a1} c2="#05060a" />
      </g>
    );
  } else {
    bg = [`hsl(${hue} 85% 66%)`, `hsl(${(hue + 40) % 360} 75% 38%)`];
    rim = 0.3;
    glyph = <Glyph app={app} c="#fff" c2={`hsl(${(hue + 40) % 360} 70% 40%)`} />;
  }

  return (
    <svg viewBox="0 0 64 64" className="h-full w-full" aria-hidden>
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2=".4" y2="1">
          <stop offset="0" stopColor={bg[0]} />
          <stop offset="1" stopColor={bg[1]} />
        </linearGradient>
        <linearGradient id={`${id}-fg`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={a1} />
          <stop offset="1" stopColor={a2} />
        </linearGradient>
        <radialGradient id={`${id}-glow`} cx=".5" cy="1" r=".9">
          <stop offset="0" stopColor={a2} stopOpacity=".55" />
          <stop offset="1" stopColor={a2} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}-shine`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity={pack === "clear" ? ".45" : ".28"} />
          <stop offset=".5" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <filter id={`${id}-neon`} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="2.2" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="14" fill={`url(#${id}-bg)`} />
      {extra}
      {glyph}
      <rect x="2" y="2" width="60" height="60" rx="14" fill={`url(#${id}-shine)`} />
      <rect x="2.5" y="2.5" width="59" height="59" rx="13.5" fill="none" stroke={pack === "neon" ? a1 : "#fff"} strokeOpacity={rim} />
    </svg>
  );
}

export function BuiltinIcon({ app }: { app: IconApp }) {
  const pack = usePrefs((p) => p.iconPack);
  const hue = usePrefs((p) => p.iconHue);
  return <PackIcon pack={pack} app={app} hue={hue} />;
}
