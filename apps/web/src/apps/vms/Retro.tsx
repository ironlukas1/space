import { useId } from "react";

const MONO = new Set(["/icons/freebsd.svg", "/icons/openbsd.svg", "/icons/reactos.svg", "/icons/redox.svg"]);

export function RetroComputer({ logo, color, size = 104, dim = false }: { logo: string; color: string; size?: number; dim?: boolean }) {
  const raw = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const id = `rc${raw}`;
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <div className="pointer-events-none absolute inset-[8%] rounded-full opacity-60 blur-2xl" style={{ background: dim ? "transparent" : color }} />
      <svg viewBox="0 0 100 100" className="relative h-full w-full drop-shadow-[0_10px_14px_rgb(0_0_0/.45)]" aria-hidden>
        <defs>
          <linearGradient id={`${id}-case`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fbf3df" />
            <stop offset=".55" stopColor="#efe2c2" />
            <stop offset="1" stopColor="#d8c7a0" />
          </linearGradient>
          <linearGradient id={`${id}-bezel`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#d9cba7" />
            <stop offset="1" stopColor="#f3e9d2" />
          </linearGradient>
          <radialGradient id={`${id}-screen`} cx=".5" cy=".45" r=".75">
            <stop offset="0" stopColor={dim ? "#1b1d22" : color} stopOpacity={dim ? 1 : 0.24} />
            <stop offset=".55" stopColor="#14161c" />
            <stop offset="1" stopColor="#090a0d" />
          </radialGradient>
          <linearGradient id={`${id}-glare`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#fff" stopOpacity=".16" />
            <stop offset=".45" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
        </defs>
        <rect x="9" y="6" width="82" height="84" rx="14" fill={`url(#${id}-case)`} />
        <rect x="9.5" y="6.5" width="81" height="83" rx="13.5" fill="none" stroke="#fff" strokeOpacity=".7" />
        <rect x="16" y="12" width="68" height="52" rx="9" fill={`url(#${id}-bezel)`} />
        <rect x="20" y="15.5" width="60" height="45" rx="6" fill={`url(#${id}-screen)`} />
        <rect x="20" y="15.5" width="60" height="45" rx="6" fill={`url(#${id}-glare)`} />
        <rect x="21" y="77" width="4.5" height="3" rx="1" fill={dim ? "#8a8270" : "#4ade80"} />
        <rect x="46" y="75.5" width="34" height="5" rx="2.5" fill="#cbb98f" />
        <rect x="46" y="77.2" width="34" height="1.6" rx=".8" fill="#9f8e66" />
        <rect x="9" y="86" width="82" height="4" rx="2" fill="#c7b58b" opacity=".7" />
      </svg>
      <div
        className="absolute"
        style={{
          left: `${size * 0.335}px`,
          top: `${size * 0.215}px`,
          width: `${size * 0.33}px`,
          height: `${size * 0.33}px`,
          filter: dim ? "none" : `drop-shadow(0 0 ${size * 0.05}px ${color}) drop-shadow(0 0 ${size * 0.1}px ${color}99)`,
        }}
      >
        {MONO.has(logo) || dim ? (
          <div
            className="h-full w-full"
            style={{
              background: dim ? "#5b6070" : `linear-gradient(180deg, color-mix(in srgb, ${color} 60%, white), ${color})`,
              WebkitMask: `url(${logo}) center / contain no-repeat`,
              mask: `url(${logo}) center / contain no-repeat`,
            }}
          />
        ) : (
          <img src={logo} alt="" draggable={false} className="h-full w-full object-contain" />
        )}
      </div>
    </div>
  );
}
