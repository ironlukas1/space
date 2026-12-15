import { useMemo } from "react";
import { appMetric, useAppsInfo, type AppInfoData, type Metric } from "../../lib/appsinfo";
import type { AppView } from "../../lib/api";
import { bytes, rate } from "../../lib/format";
import { CatalogIcon, catalogDesc, launch, useApps } from "../registry";

const ORDER = ["Media", "Downloads", "Home", "Tools", "System", "Games", "Sites"];

export default function Dashboard() {
  const apps = useApps((s) => s.apps);
  const info = useAppsInfo();
  const groups = useMemo(() => {
    const by = new Map<string, AppView[]>();
    for (const a of apps) by.set(a.category, [...(by.get(a.category) ?? []), a]);
    return [...by.entries()].sort((a, b) => (ORDER.indexOf(a[0]) + 99) % 99 - ((ORDER.indexOf(b[0]) + 99) % 99));
  }, [apps]);

  return (
    <div className="scroll-thin absolute inset-0 overflow-y-auto px-5 pt-2 pb-6">
      <div className="columns-[310px] gap-4">
        {groups.map(([cat, list]) => (
          <section key={cat} className="mb-4 break-inside-avoid">
            <h2 className="mb-2 px-1 text-[15px] font-semibold text-ink/90">{cat}</h2>
            <div className="flex flex-col gap-2.5">
              {list.map((a) => (
                <AppCard key={a.id} app={a} info={info?.apps[a.id]} metric={appMetric(info, a.containers)} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

function health(app: AppView) {
  if (app.state !== "running") return { label: app.state, cls: app.state === "partial" || app.state === "restarting" ? "text-warn bg-warn/15" : "text-bad bg-bad/15" };
  if (app.containers.some((c) => c.status.includes("(unhealthy)"))) return { label: "unhealthy", cls: "text-bad bg-bad/15" };
  if (app.containers.some((c) => c.status.includes("(healthy)"))) return { label: "healthy", cls: "text-good bg-good/15" };
  return { label: "running", cls: "text-good bg-good/10" };
}

function AppCard({ app, info, metric }: { app: AppView; info?: AppInfoData; metric: Metric | null }) {
  const h = health(app);
  return (
    <button
      onClick={() => launch(catalogDesc(app))}
      className="rounded-[18px] bg-white/[0.045] p-3 text-left shadow-[inset_0_0_0_1px_rgb(255_255_255/.06)] transition-colors hover:bg-white/[0.075]"
    >
      <div className="mb-2.5 flex items-center gap-3">
        <span className="h-9 w-9 shrink-0">
          <CatalogIcon slug={app.icon} name={app.name} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-medium">{app.name}</span>
          {app.description && <span className="block truncate text-[12px] text-ink-dim">{app.description}</span>}
        </span>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wide uppercase ${h.cls}`}>{h.label}</span>
      </div>
      {metric && (
        <div className="grid grid-cols-4 gap-1.5">
          <Tile value={`${metric.cpu < 10 ? metric.cpu.toFixed(1) : Math.round(metric.cpu)}%`} label="CPU" />
          <Tile value={bytes(metric.mem)} label="Mem" />
          <Tile value={rate(metric.rx)} label="In" />
          <Tile value={rate(metric.tx)} label="Out" />
        </div>
      )}
      <AppStats info={info} className="mt-1.5" />
    </button>
  );
}

function Tile({ value, label, tone }: { value: string | number; label: string; tone?: "good" | "warn" | "bad" }) {
  const color = tone === "bad" ? "text-bad" : tone === "warn" ? "text-warn" : tone === "good" ? "text-good" : "text-ink";
  return (
    <div className="min-w-0 rounded-[10px] bg-black/25 px-1.5 py-1.5 text-center">
      <div className={`truncate text-[13px] font-medium tabular-nums ${color}`}>{value}</div>
      <div className="truncate text-[10px] font-semibold tracking-wide text-ink-faint uppercase">{label}</div>
    </div>
  );
}

export function AppStats({ info, className = "" }: { info?: AppInfoData; className?: string }) {
  if (!info) return null;
  if ("error" in info) return <div className={`text-[11.5px] text-ink-faint ${className}`}>Couldn't read stats ({info.error})</div>;
  return (
    <div className={className}>
      {info.stats.length > 0 && (
        <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${Math.min(4, info.stats.length)}, minmax(0, 1fr))` }}>
          {info.stats.map((s) => (
            <Tile key={s.label} value={s.value} label={s.label} tone={s.tone} />
          ))}
        </div>
      )}
      {info.list && (
        <div className="mt-1.5 rounded-[10px] bg-black/20 px-2.5 py-1.5">
          <div className="text-[10px] font-semibold tracking-wide text-ink-faint uppercase">{info.list.title}</div>
          {info.list.items.map((it, i) => (
            <div key={i} className="flex items-baseline gap-2 py-0.5 text-[12px]">
              <span className="min-w-0 flex-1 truncate">{it.title}</span>
              {it.sub && <span className="shrink-0 text-[11px] text-ink-dim">{it.sub}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
