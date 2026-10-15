import type { ReactNode } from "react";

function Tile({ id, from, to, children }: { id: string; from: string; to: string; children: ReactNode }) {
  return (
    <svg viewBox="0 0 64 64" className="h-full w-full" aria-hidden>
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={from} />
          <stop offset="1" stopColor={to} />
        </linearGradient>
        <linearGradient id={`${id}-shine`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".35" />
          <stop offset=".5" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="14" fill={`url(#${id}-bg)`} />
      {children}
      <rect x="2" y="2" width="60" height="60" rx="14" fill={`url(#${id}-shine)`} />
      <rect x="2.5" y="2.5" width="59" height="59" rx="13.5" fill="none" stroke="#fff" strokeOpacity=".18" />
    </svg>
  );
}

export const FilesIcon = () => (
  <Tile id="files" from="#ff8a8a" to="#7b3fe4">
    <path d="M12 22a4 4 0 0 1 4-4h10l4 4h18a4 4 0 0 1 4 4v20a4 4 0 0 1-4 4H16a4 4 0 0 1-4-4z" fill="#ffd1dc" opacity=".9" />
    <path d="M10 28a4 4 0 0 1 4-4h36a4 4 0 0 1 4 4l-2 18a4 4 0 0 1-4 4H16a4 4 0 0 1-4-4z" fill="url(#files-fold)" />
    <defs>
      <linearGradient id="files-fold" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#ff9db0" />
        <stop offset="1" stopColor="#c04ad8" />
      </linearGradient>
    </defs>
  </Tile>
);

export const TerminalIcon = () => (
  <Tile id="term" from="#2b2f3a" to="#0c0e14">
    <path d="M17 22l10 9-10 9" fill="none" stroke="#7ef0a6" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M31 42h16" stroke="#e8ecf5" strokeWidth="4.5" strokeLinecap="round" />
  </Tile>
);

export const MonitorIcon = () => (
  <Tile id="mon" from="#1d5b52" to="#062420">
    <path d="M10 38h9l4-12 7 20 6-26 5 18h13" fill="none" stroke="#5ff2c4" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
  </Tile>
);

export const SettingsIcon = () => (
  <Tile id="set" from="#8e98b8" to="#4a5372">
    {[20, 32, 44].map((y, i) => (
      <g key={y}>
        <rect x="14" y={y - 2} width="36" height="4" rx="2" fill="#e6e9f5" opacity=".9" />
        <circle cx={[24, 40, 30][i]} cy={y} r="5.5" fill="#fff" stroke="#3a4260" strokeWidth="2" />
      </g>
    ))}
  </Tile>
);

export const StoreIcon = () => (
  <Tile id="store" from="#3d8bff" to="#1638c9">
    <path d="M18 26h28l-3 20a4 4 0 0 1-4 3H25a4 4 0 0 1-4-3z" fill="#fff" />
    <path d="M25 26v-3a7 7 0 0 1 14 0v3" fill="none" stroke="#fff" strokeWidth="3.5" />
  </Tile>
);

export const VmIcon = () => (
  <Tile id="vm" from="#f6ead2" to="#d9c7a3">
    <rect x="13" y="15" width="38" height="28" rx="5" fill="#2a2d33" />
    <rect x="17" y="19" width="30" height="20" rx="3" fill="#1c3b52" />
    <rect x="28" y="25" width="3.5" height="3.5" fill="#5cc4ff" />
    <rect x="32.5" y="25" width="3.5" height="3.5" fill="#5cc4ff" />
    <rect x="28" y="29.5" width="3.5" height="3.5" fill="#5cc4ff" />
    <rect x="32.5" y="29.5" width="3.5" height="3.5" fill="#5cc4ff" />
    <rect x="22" y="46" width="20" height="4" rx="2" fill="#b9a784" />
  </Tile>
);

export const MachinesIcon = () => (
  <Tile id="mach" from="#5b5fd6" to="#26286e">
    {[16, 28, 40].map((y) => (
      <g key={y}>
        <rect x="14" y={y} width="36" height="9" rx="3" fill="#e9eaff" opacity=".92" />
        <circle cx="20" cy={y + 4.5} r="1.8" fill="#4ade80" />
        <rect x="34" y={y + 3.5} width="11" height="2" rx="1" fill="#5b5fd6" />
      </g>
    ))}
  </Tile>
);

export const LaunchpadIcon = () => (
  <Tile id="lp" from="#4b5165" to="#1d2130">
    {[0, 1, 2].flatMap((r) =>
      [0, 1, 2].map((c) => (
        <circle
          key={`${r}${c}`}
          cx={20 + c * 12}
          cy={20 + r * 12}
          r="4.2"
          fill={["#ff7a7a", "#ffc46b", "#7ee08a", "#6bc8ff", "#9d8bff", "#ff8ad8", "#5ef2d6", "#ffe36b", "#ff9f6b"][r * 3 + c]}
        />
      )),
    )}
  </Tile>
);

export const DashboardIcon = () => (
  <Tile id="dash" from="#ffb35c" to="#c2410c">
    <rect x="13" y="13" width="17" height="21" rx="4" fill="#fff4e6" />
    <rect x="34" y="13" width="17" height="12" rx="4" fill="#ffe1bd" />
    <rect x="13" y="38" width="17" height="13" rx="4" fill="#ffe1bd" />
    <rect x="34" y="29" width="17" height="22" rx="4" fill="#fff4e6" />
    <path d="M17 28l4-5 3 3 3-5" fill="none" stroke="#e8701e" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    <rect x="38" y="41" width="9" height="2.6" rx="1.3" fill="#e8701e" />
    <rect x="38" y="35" width="6" height="2.6" rx="1.3" fill="#f59e4b" />
  </Tile>
);
