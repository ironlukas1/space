import { useId, useState } from "react";

export type Series = [number, number][];

export function AreaChart({ data, color, format, max, height = 120 }: { data: Series; color: string; format: (v: number) => string; max?: number; height?: number }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [hover, setHover] = useState<number | null>(null);
  const w = 600;
  const h = height;
  if (data.length < 2) return <div className="flex items-center justify-center text-[12px] text-ink-faint" style={{ height }}>No data yet</div>;
  const t0 = data[0][0];
  const t1 = data[data.length - 1][0];
  const top = Math.max(max ?? 0, ...data.map((d) => d[1])) * (max ? 1 : 1.15) || 1;
  const x = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * w;
  const y = (v: number) => h - (v / top) * (h - 6) - 2;
  const pts = data.map(([t, v]) => `${x(t).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const point = hover !== null ? data[hover] : null;
  const span = t1 - t0;
  const fmtTime = (t: number) =>
    new Date(t * 1000).toLocaleString("en-GB", span > 2 * 86400 ? { weekday: "short", hour: "2-digit", minute: "2-digit" } : { hour: "2-digit", minute: "2-digit" });
  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${w} ${h}`}
        preserveAspectRatio="none"
        className="w-full"
        style={{ height }}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const tx = t0 + ((e.clientX - r.left) / r.width) * span;
          let best = 0;
          for (let i = 1; i < data.length; i++) if (Math.abs(data[i][0] - tx) < Math.abs(data[best][0] - tx)) best = i;
          setHover(best);
        }}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity=".32" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1="0" x2={w} y1={h * f} y2={h * f} stroke="rgb(255 255 255 / .05)" vectorEffect="non-scaling-stroke" />
        ))}
        <polygon points={`0,${h} ${pts} ${w},${h}`} fill={`url(#${id}-fill)`} />
        <polyline points={pts} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        {point && <line x1={x(point[0])} x2={x(point[0])} y1="0" y2={h} stroke="rgb(255 255 255 / .35)" vectorEffect="non-scaling-stroke" />}
      </svg>
      <div className="pointer-events-none absolute top-1 right-1 text-[11px] text-ink-faint tabular-nums">{format(top / (max ? 1 : 1.15))}</div>
      {point && (
        <div
          className="pointer-events-none absolute -top-8 rounded-md bg-[#1a1d2b]/95 px-2 py-1 text-[11px] whitespace-nowrap tabular-nums shadow-lg"
          style={{ left: `clamp(0px, calc(${(x(point[0]) / w) * 100}% - 50px), calc(100% - 110px))` }}
        >
          <span className="font-semibold">{format(point[1])}</span> <span className="text-ink-faint">{fmtTime(point[0])}</span>
        </div>
      )}
      <div className="mt-1 flex justify-between text-[10.5px] text-ink-faint tabular-nums">
        <span>{fmtTime(t0)}</span>
        <span>{fmtTime(t1)}</span>
      </div>
    </div>
  );
}

export function Console({ lines, className = "" }: { lines: string[]; className?: string }) {
  return (
    <div
      ref={(el) => {
        if (el) el.scrollTop = el.scrollHeight;
      }}
      className={`scroll-thin overflow-y-auto rounded-xl bg-black/45 px-3 py-2.5 font-mono text-[11.5px] leading-[1.55] whitespace-pre-wrap text-ink/85 select-text shadow-[inset_0_0_0_1px_rgb(255_255_255/.06)] ${className}`}
    >
      {lines.map((l, i) => (
        <div key={i} className={l.startsWith("$ ") ? "text-accent" : /error|failed/i.test(l) ? "text-[#ffb4b4]" : ""}>
          {l}
        </div>
      ))}
    </div>
  );
}
