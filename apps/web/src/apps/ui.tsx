import type { ButtonHTMLAttributes, ReactNode } from "react";

export function Button({
  variant = "default",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "default" | "primary" | "danger" | "ghost" }) {
  const styles = {
    default: "bg-white/[0.09] hover:bg-white/[0.14] text-ink",
    primary: "bg-accent hover:bg-accent/85 text-white",
    danger: "bg-bad/15 hover:bg-bad/25 text-bad",
    ghost: "hover:bg-white/[0.08] text-ink-dim hover:text-ink",
  }[variant];
  return (
    <button
      {...props}
      className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-colors disabled:opacity-50 ${styles} ${className}`}
    />
  );
}

export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="mb-6">
      <div className="mb-2 flex items-center">
        <h3 className="text-[12px] font-semibold tracking-wider text-ink-faint uppercase">{title}</h3>
        <div className="ml-auto">{aside}</div>
      </div>
      <div className="rounded-xl bg-white/[0.045] p-4 shadow-[inset_0_0_0_1px_rgb(255_255_255/.05)]">{children}</div>
    </section>
  );
}

export function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-4 border-b border-white/[0.06] py-2.5 last:border-0 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1">
        <div className="text-[13px]">{label}</div>
        {hint && <div className="text-[12px] text-ink-faint">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-lg bg-white/[0.07] p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={`h-7 rounded-md px-3 text-[12px] font-medium transition-colors ${value === o.value ? "bg-white/[0.16] text-ink shadow" : "text-ink-dim hover:text-ink"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative h-[22px] w-[38px] rounded-full transition-colors ${checked ? "bg-good" : "bg-white/20"}`}
    >
      <span className={`absolute top-[2px] h-[18px] w-[18px] rounded-full bg-white shadow transition-all ${checked ? "left-[18px]" : "left-[2px]"}`} />
    </button>
  );
}

export function Sidebar<T extends string>({ items, value, onChange }: { items: { value: T; label: string; icon: ReactNode }[]; value: T; onChange: (v: T) => void }) {
  return (
    <nav className="flex w-[200px] shrink-0 flex-col gap-0.5 border-r border-white/[0.07] bg-black/10 p-2.5">
      {items.map((i) => (
        <button
          key={i.value}
          onClick={() => onChange(i.value)}
          className={`flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-[13px] transition-colors ${value === i.value ? "bg-white/[0.12] text-ink" : "text-ink-dim hover:bg-white/[0.05] hover:text-ink"}`}
        >
          <span className="opacity-90">{i.icon}</span>
          {i.label}
        </button>
      ))}
    </nav>
  );
}

export function StateBadge({ state }: { state: string }) {
  const color =
    state === "running" ? "bg-good/15 text-good" : state === "partial" || state === "restarting" ? "bg-warn/15 text-warn" : state === "missing" ? "bg-bad/15 text-bad" : "bg-white/10 text-ink-dim";
  return <span className={`inline-flex h-5 items-center rounded-full px-2 text-[11px] font-medium ${color}`}>{state}</span>;
}
