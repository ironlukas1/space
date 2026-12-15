import { Cpu, Server } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../../lib/api";
import { useRuntime } from "../../lib/runtime";
import { bytes, duration, pct, rate } from "../../lib/format";
import { useHost } from "../../lib/overview";
import type { BuiltinProps } from "../registry";

type Host = { id: string; name: string; local: boolean };

function Spark({ data, max, color }: { data: number[]; max?: number; color: string }) {
  const w = 300;
  const h = 64;
  const m = max ?? Math.max(1, ...data);
  const n = 39;
  const pts = data.map((v, i) => `${(i / n) * w},${h - (v / m) * (h - 4) - 2}`);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-16 w-full" preserveAspectRatio="none">
      {data.length > 1 && (
        <>
          <polygon points={`0,${h} ${pts.join(" ")} ${((data.length - 1) / n) * w},${h}`} fill={color} opacity=".14" />
          <polyline points={pts.join(" ")} fill="none" stroke={color} strokeWidth="1.8" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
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
      <div className="mb-2 h-4 truncate text-[12px] text-ink-faint">{sub}</div>
      <Spark data={data} max={max} color={color} />
    </div>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col">
      <h3 className="mb-2 text-[12px] font-semibold tracking-wider text-ink-faint uppercase">{title}</h3>
      <div className="flex-1 rounded-xl bg-white/[0.045] p-4 shadow-[inset_0_0_0_1px_rgb(255_255_255/.05)]">{children}</div>
    </section>
  );
}

function Tile({ big, label, sub, tone = "" }: { big: string; label: string; sub?: string; tone?: string }) {
  return (
    <div className="flex min-h-[86px] flex-col items-center justify-center rounded-lg bg-white/[0.04] px-2 py-3 text-center">
      <div className={`text-[20px] font-semibold tabular-nums ${tone}`}>{big}</div>
      <div className="max-w-full truncate text-[11px] text-ink-dim">{label}</div>
      {sub && <div className="mt-0.5 max-w-full truncate text-[10.5px] text-ink-faint tabular-nums">{sub}</div>}
    </div>
  );
}

const tempTone = (v: number | null | undefined) => (v == null ? "" : v >= 85 ? "text-bad" : v >= 70 ? "text-warn" : "");
const shortGpu = (name: string) => name.replace(/^NVIDIA (GeForce )?/, "").replace(/^Intel /, "");

export default function Monitor({ props }: BuiltinProps) {
  const localHost = useRuntime((r) => r.hostName);
  const [hosts, setHosts] = useState<Host[]>([{ id: localHost, name: localHost, local: true }]);
  const [host, setHost] = useState<string>((props?.host as string) ?? localHost);
  useEffect(() => {
    api
      .get<Host[]>("/system/hosts")
      .then((list) => {
        setHosts(list);
        if (!props?.host && list[0] && !list.some((h) => h.id === host)) setHost(list[0].id);
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (props?.host) setHost(props.host as string);
  }, [props]);

  const current = hosts.find((h) => h.id === host);
  return (
    <div className="absolute inset-0 flex flex-col">
      <div className="flex shrink-0 justify-center px-4 pt-3 pb-1">
        <div className="flex rounded-full bg-black/25 p-1 shadow-[inset_0_1px_3px_rgb(0_0_0/.4),inset_0_0_0_1px_rgb(255_255_255/.06),0_1px_0_rgb(255_255_255/.05)]">
          {hosts.map((h) => (
            <HostTab key={h.id} host={h} active={host === h.id} onClick={() => setHost(h.id)} />
          ))}
        </div>
      </div>
      <HostView key={host} host={host} local={Boolean(current?.local ?? host === localHost)} />
    </div>
  );
}

function HostTab({ host, active, onClick }: { host: Host; active: boolean; onClick: () => void }) {
  const { data, error } = useHost(host.id);
  const online = !!data?.live && !error;
  const Icon = host.local ? Server : Cpu;
  return (
    <button
      onClick={onClick}
      className={`relative flex h-9 items-center gap-2 rounded-full pr-4 pl-3.5 text-[13px] font-medium transition-colors ${active ? "text-ink" : "text-ink-dim hover:text-ink"}`}
    >
      {active && (
        <motion.span
          layoutId="monitor-tab"
          className="absolute inset-0 rounded-full bg-gradient-to-b from-white/[0.22] to-white/[0.1] shadow-[0_6px_16px_-4px_rgb(0_0_0/.5),inset_0_1px_0_rgb(255_255_255/.32),inset_0_0_0_1px_rgb(255_255_255/.08)]"
          transition={{ type: "spring", stiffness: 480, damping: 36 }}
        />
      )}
      <Icon size={14} className="relative opacity-80" />
      <span className="relative">{host.name}</span>
      <span className="relative min-w-[30px] text-left text-[11.5px] text-ink-faint tabular-nums">
        {online ? pct(data!.live!.cpu.percent) : error ? "off" : "…"}
      </span>
      <span className={`relative h-1.5 w-1.5 rounded-full ${online ? "bg-good shadow-[0_0_6px_rgb(74_222_128/.8)]" : error ? "bg-bad" : "bg-white/30"}`} />
    </button>
  );
}

function HostView({ host, local }: { host: string; local: boolean }) {
  const { data: o, error, history } = useHost(host);
  const live = o?.live;

  if (!o && error) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
        <div className="text-[15px] font-semibold">{host} is not reachable</div>
        <div className="text-[13px] text-ink-dim">{error}</div>
      </div>
    );
  }
  if (!o) return <div className="flex flex-1 items-center justify-center text-[13px] text-ink-faint">Loading…</div>;

  const gpus = o.gpus;
  const mainGpu = gpus.find((g) => g.util != null);
  const temps = [
    ...(o.temps.cpu != null
      ? [
          {
            big: `${Math.round(o.temps.cpu)}°`,
            label: "CPU package",
            tone: tempTone(o.temps.cpu),
          },
        ]
      : []),
    ...(o.temps.cpuCoresMax != null
      ? [
          {
            big: `${Math.round(o.temps.cpuCoresMax)}°`,
            label: "Hottest core",
            tone: tempTone(o.temps.cpuCoresMax),
          },
        ]
      : []),
    ...o.temps.nvme.map((t, i) => ({
      big: `${Math.round(t)}°`,
      label: `NVMe ${i + 1}`,
      tone: tempTone(t),
    })),
    ...gpus
      .filter((g) => g.temp != null)
      .map((g) => ({
        big: `${Math.round(g.temp!)}°`,
        label: shortGpu(g.name),
        tone: tempTone(g.temp),
      })),
  ];

  return (
    <div className="scroll-thin min-h-0 flex-1 overflow-y-auto p-6">
      {error && <div className="mb-4 rounded-lg bg-warn/10 px-3 py-2 text-[12px] text-warn">Showing the last data: {error}</div>}
      <div className={`mb-6 grid gap-4 ${mainGpu ? "grid-cols-2 xl:grid-cols-4" : "grid-cols-3"}`}>
        <Stat
          title="CPU"
          value={pct(live?.cpu.percent, 1)}
          sub={live ? `${live.cpu.threads} threads · load ${live.load.map((l) => l.toFixed(2)).join(" ")}` : ""}
          data={history.cpu}
          max={100}
          color="#8b9cff"
        />
        <Stat title="Memory" value={bytes(live?.memory.used)} sub={live ? `of ${bytes(live.memory.total)}` : ""} data={history.mem} max={100} color="#5ff2c4" />
        <Stat
          title="Network"
          value={`↓ ${rate(live?.net.rxPerSec)}`}
          sub={`↑ ${rate(live?.net.txPerSec)}`}
          data={history.rx.map((v, i) => v + (history.tx[i] ?? 0))}
          color="#fbbf24"
        />
        {mainGpu && <Stat title="GPU" value={pct(mainGpu.util)} sub={shortGpu(mainGpu.name)} data={history.gpu} max={100} color="#f472b6" />}
      </div>

      <section className="mb-6">
        <h3 className="mb-2 text-[12px] font-semibold tracking-wider text-ink-faint uppercase">CPU cores · {o.info.cpu}</h3>
        <div className="rounded-xl bg-white/[0.045] p-4 shadow-[inset_0_0_0_1px_rgb(255_255_255/.05)]">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(22px,1fr))] gap-1">
            {live?.cpu.cores.map((c, i) => (
              <div key={i} className="relative h-14 overflow-hidden rounded bg-white/[0.06]" title={`CPU ${i}: ${c.toFixed(0)}%`}>
                <motion.div
                  className="absolute inset-x-0 bottom-0 rounded bg-accent/80"
                  initial={false}
                  animate={{ height: `${c}%` }}
                  transition={{ type: "spring", stiffness: 140, damping: 20 }}
                />
              </div>
            ))}
          </div>
        </div>
      </section>

      {(gpus.length > 0 || temps.length > 0) && (
        <div className={`mb-6 grid grid-cols-1 items-stretch gap-4 ${gpus.length > 0 && temps.length > 0 ? "lg:grid-cols-2" : ""}`}>
          {gpus.length > 0 && (
            <Panel title="GPUs">
              <div className={`grid h-full gap-3 ${gpus.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}>
                {gpus.map((g) =>
                  g.error ? (
                    <Tile key={g.name} big="!" label={g.name} sub={g.error} tone="text-warn" />
                  ) : g.vendor === "nvidia" ? (
                    <Tile
                      key={g.name}
                      big={pct(g.util)}
                      label={shortGpu(g.name)}
                      sub={`${bytes(g.memUsed)} / ${bytes(g.memTotal)} · ${g.power?.toFixed(0) ?? "–"} W`}
                    />
                  ) : (
                    <Tile key={g.name} big={g.freqMhz ? `${g.freqMhz}` : "idle"} label={shortGpu(g.name)} sub={g.freqMhz ? "MHz" : undefined} />
                  ),
                )}
              </div>
            </Panel>
          )}
          {temps.length > 0 && (
            <Panel title="Temperatures">
              <div className={`grid h-full gap-3 ${gpus.length > 0 ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-4"}`}>
                {temps.slice(0, gpus.length > 0 ? 6 : 8).map((t) => (
                  <Tile key={t.label} big={t.big} label={t.label} tone={t.tone} />
                ))}
              </div>
            </Panel>
          )}
        </div>
      )}

      {local && <Containers />}

      <section className="mb-4">
        <h3 className="mb-2 text-[12px] font-semibold tracking-wider text-ink-faint uppercase">Storage</h3>
        <div className="rounded-xl bg-white/[0.045] p-4 shadow-[inset_0_0_0_1px_rgb(255_255_255/.05)]">
          {o.storage.map((s) => (
            <div key={s.roots.join()} className="border-b border-white/[0.06] py-2.5 last:border-0 first:pt-0 last:pb-0">
              <div className="mb-1.5 flex text-[13px]">
                <span className="truncate">{s.roots.join(", ")}</span>
                <span className="ml-auto pl-3 text-ink-dim tabular-nums">
                  {bytes(s.used)} / {bytes(s.total)}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-white/80" style={{ width: `${(100 * s.used) / s.total}%` }} />
              </div>
            </div>
          ))}
        </div>
      </section>
      <div className="text-[12px] text-ink-faint">
        {o.info.hostname} · {o.info.os} · up {live ? duration(live.uptime) : "…"}
      </div>
    </div>
  );
}

function Containers() {
  const [rows, setRows] = useState<{ name: string; cpu: number; mem: number }[] | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    const load = () => !document.hidden && api.get<{ name: string; cpu: number; mem: number }[]>("/metrics/containers").then(setRows).catch(() => setRows(null));
    load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, []);
  if (!rows?.length) return null;
  const top = Math.max(1, ...rows.map((r) => r.cpu));
  const shown = all ? rows : rows.slice(0, 10);
  return (
    <section className="mb-6">
      <h3 className="mb-2 flex items-center text-[12px] font-semibold tracking-wider text-ink-faint uppercase">
        Containers · {rows.length}
        <button onClick={() => setAll((v) => !v)} className="ml-auto text-[11px] font-medium tracking-normal text-accent normal-case hover:underline">
          {all ? "Show top 10" : "Show all"}
        </button>
      </h3>
      <div className="rounded-xl bg-white/[0.045] p-2 shadow-[inset_0_0_0_1px_rgb(255_255_255/.05)]">
        {shown.map((r) => (
          <div key={r.name} className="grid grid-cols-[minmax(0,1fr)_110px_80px_80px] items-center gap-3 rounded-lg px-2 py-1.5 text-[12.5px] hover:bg-white/[0.04]">
            <span className="truncate">{r.name}</span>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
              <div className="h-full rounded-full bg-accent/80" style={{ width: `${Math.max(2, (100 * r.cpu) / top)}%` }} />
            </div>
            <span className="text-right text-ink-dim tabular-nums">{r.cpu.toFixed(1)}%</span>
            <span className="text-right text-ink-dim tabular-nums">{bytes(r.mem)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
