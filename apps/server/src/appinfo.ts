import { Database } from "bun:sqlite";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import YAML from "yaml";
import { catalog } from "./apps";
import { config } from "./config";
import { inspectContainer } from "./docker";

export type Stat = { label: string; value: string | number; tone?: "good" | "warn" | "bad" };
export type Info = { stats: Stat[]; list?: { title: string; items: { title: string; sub?: string }[] } };
type Widget = { type: string; url: string; key?: string; custom?: { state: string; label?: string }[] };

const HOMEPAGE = join(config.homelabDir, "dashboard/config/services.yaml");
const KUMA_DB = join(config.homelabDir, "monitoring/data/uptime-kuma/kuma.db");
const PROM = process.env.SPACE_PROMETHEUS;

let widgetCache: { mtime: number; at: number; widgets: Map<string, Widget> } | null = null;

async function homepageWidgets() {
  if (!existsSync(HOMEPAGE)) return new Map<string, Widget>();
  const mtime = statSync(HOMEPAGE).mtimeMs;
  if (widgetCache?.mtime === mtime && Date.now() - widgetCache.at < 600_000) return widgetCache.widgets;
  const env = new Map<string, string>();
  for (const line of ((await inspectContainer("homepage").catch(() => null))?.Config?.Env ?? []) as string[]) {
    const i = line.indexOf("=");
    if (line.startsWith("HOMEPAGE_VAR_")) env.set(line.slice(0, i), line.slice(i + 1));
  }
  const fill = (v: string | undefined) => v?.replace(/\{\{\s*(HOMEPAGE_VAR_\w+)\s*\}\}/g, (_, k) => env.get(k) ?? "");
  const widgets = new Map<string, Widget>();
  try {
    const doc = YAML.parse(readFileSync(HOMEPAGE, "utf8")) as Record<string, Record<string, { widget?: Widget }>[]>[];
    for (const group of doc ?? [])
      for (const services of Object.values(group))
        for (const svc of services ?? [])
          for (const def of Object.values(svc))
            if (def?.widget?.type && def.widget.url) widgets.set(def.widget.type, { ...def.widget, url: fill(def.widget.url)!, key: fill(def.widget.key) });
  } catch {}
  widgetCache = { mtime, at: Date.now(), widgets };
  return widgets;
}

async function get<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`${res.status}`);
  return (await res.json()) as T;
}

const n = (v: number) => v.toLocaleString("en-GB");
const gb = (bytes: number) => (bytes >= 1e12 ? `${(bytes / 1e12).toFixed(1)} TB` : `${(bytes / 1e9).toFixed(1)} GB`);
const minutes = (t: string | undefined) => (t ? t.replace(/^00:/, "").replace(/\.\d+$/, "") : "");

type Provider = (w: Widget | undefined) => Promise<Info | null>;

const providers: Record<string, Provider> = {
  async jellyfin(w) {
    if (!w?.key) return null;
    const h = { headers: { Authorization: `MediaBrowser Token="${w.key}"` } };
    const [counts, sessions] = await Promise.all([
      get<Record<string, number>>(`${w.url}/Items/Counts`, h),
      get<{ UserName?: string; NowPlayingItem?: { Name: string; SeriesName?: string; RunTimeTicks?: number }; PlayState?: { PositionTicks?: number; IsPaused?: boolean } }[]>(
        `${w.url}/Sessions?activeWithinSeconds=600`,
        h,
      ),
    ]);
    const playing = sessions.filter((s) => s.NowPlayingItem);
    return {
      stats: [
        { label: "Movies", value: n(counts.MovieCount ?? 0) },
        { label: "Series", value: n(counts.SeriesCount ?? 0) },
        { label: "Episodes", value: n(counts.EpisodeCount ?? 0) },
        { label: "Songs", value: n(counts.SongCount ?? 0) },
      ],
      list: {
        title: playing.length ? `Playing now` : "Nothing playing",
        items: playing.map((s) => {
          const it = s.NowPlayingItem!;
          const pct = it.RunTimeTicks ? Math.round(((s.PlayState?.PositionTicks ?? 0) / it.RunTimeTicks) * 100) : null;
          return { title: it.SeriesName ? `${it.SeriesName}: ${it.Name}` : it.Name, sub: `${s.UserName ?? ""}${pct != null ? ` · ${pct}%` : ""}${s.PlayState?.IsPaused ? " · paused" : ""}` };
        }),
      },
    };
  },
  async radarr(w) {
    if (!w?.key) return null;
    const h = { headers: { "X-Api-Key": w.key } };
    const [movies, queue] = await Promise.all([
      get<{ monitored: boolean; hasFile: boolean; isAvailable?: boolean }[]>(`${w.url}/api/v3/movie`, h),
      get<{ totalCount: number }>(`${w.url}/api/v3/queue/status`, h),
    ]);
    const missing = movies.filter((m) => !m.hasFile);
    return {
      stats: [
        { label: "Wanted", value: n(missing.filter((m) => m.monitored && m.isAvailable !== false).length) },
        { label: "Missing", value: n(missing.length), tone: missing.length ? "warn" : undefined },
        { label: "Queued", value: n(queue.totalCount ?? 0) },
        { label: "Movies", value: n(movies.length) },
      ],
    };
  },
  async sonarr(w) {
    if (!w?.key) return null;
    const h = { headers: { "X-Api-Key": w.key } };
    const [wanted, queue, series] = await Promise.all([
      get<{ totalRecords: number }>(`${w.url}/api/v3/wanted/missing?pageSize=1`, h),
      get<{ totalRecords: number; records: { title?: string; status?: string; trackedDownloadState?: string; timeleft?: string; series?: { title: string }; episode?: { seasonNumber: number; episodeNumber: number } }[] }>(
        `${w.url}/api/v3/queue?pageSize=8&includeSeries=true&includeEpisode=true`,
        h,
      ),
      get<unknown[]>(`${w.url}/api/v3/series`, h),
    ]);
    return {
      stats: [
        { label: "Wanted", value: n(wanted.totalRecords ?? 0) },
        { label: "Queued", value: n(queue.totalRecords ?? 0) },
        { label: "Series", value: n(series.length) },
      ],
      list: queue.records?.length
        ? {
            title: "Download queue",
            items: queue.records.map((r) => ({
              title: r.series && r.episode ? `${r.series.title} S${String(r.episode.seasonNumber).padStart(2, "0")}E${String(r.episode.episodeNumber).padStart(2, "0")}` : (r.title ?? ""),
              sub: `${r.trackedDownloadState ?? r.status ?? ""}${r.timeleft ? ` · ${minutes(r.timeleft)} left` : ""}`,
            })),
          }
        : undefined,
    };
  },
  async prowlarr(w) {
    if (!w?.key) return null;
    const h = { headers: { "X-Api-Key": w.key } };
    const [indexers, stats] = await Promise.all([
      get<{ enable: boolean }[]>(`${w.url}/api/v1/indexer`, h),
      get<{ indexers?: { numberOfGrabs?: number; numberOfQueries?: number; numberOfFailedQueries?: number }[] }>(`${w.url}/api/v1/indexerstats`, h).catch(() => ({ indexers: [] })),
    ]);
    const sum = (k: "numberOfGrabs" | "numberOfQueries" | "numberOfFailedQueries") => (stats.indexers ?? []).reduce((a, i) => a + (i[k] ?? 0), 0);
    return {
      stats: [
        { label: "Indexers", value: `${indexers.filter((i) => i.enable).length}/${indexers.length}` },
        { label: "Grabs", value: n(sum("numberOfGrabs")) },
        { label: "Queries", value: n(sum("numberOfQueries")) },
        { label: "Failed", value: n(sum("numberOfFailedQueries")), tone: sum("numberOfFailedQueries") ? "warn" : undefined },
      ],
    };
  },
  async homeassistant(w) {
    if (!w?.key || !w.custom?.length) return null;
    const states = await Promise.all(
      w.custom.map((c) =>
        get<{ state: string; attributes: { unit_of_measurement?: string; friendly_name?: string } }>(`${w.url}/api/states/${c.state}`, { headers: { Authorization: `Bearer ${w.key}` } })
          .then((s) => ({ label: c.label ?? s.attributes.friendly_name ?? c.state, value: `${s.state}${s.attributes.unit_of_measurement ? ` ${s.attributes.unit_of_measurement}` : ""}` }))
          .catch(() => ({ label: c.label ?? c.state, value: "?" })),
      ),
    );
    return { stats: states };
  },
  async tdarr() {
    const s = await get<{ table1Count?: number; table2Count?: number; table3Count?: number; table4Count?: number; table5Count?: number; table6Count?: number; sizeDiff?: number }>(
      "http://tdarr-server:8266/api/v2/cruddb",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ data: { collection: "StatisticsJSONDB", mode: "getById", docID: "statistics" } }) },
    );
    return {
      stats: [
        { label: "Queue", value: n((s.table1Count ?? 0) + (s.table4Count ?? 0)) },
        { label: "Done", value: n((s.table2Count ?? 0) + (s.table5Count ?? 0)) },
        { label: "Errors", value: n((s.table3Count ?? 0) + (s.table6Count ?? 0)), tone: (s.table3Count ?? 0) + (s.table6Count ?? 0) ? "warn" : undefined },
        { label: "Saved", value: gb((s.sizeDiff ?? 0) * 1e9) },
      ],
    };
  },
  async traefik() {
    const o = await get<{ http: { routers: { total: number; warnings: number; errors: number }; services: { total: number } } }>(
      `${process.env.SPACE_TRAEFIK_API ?? "http://traefik:8080"}/api/overview`,
    );
    return {
      stats: [
        { label: "Routers", value: n(o.http.routers.total) },
        { label: "Services", value: n(o.http.services.total) },
        { label: "Warnings", value: n(o.http.routers.warnings), tone: o.http.routers.warnings ? "warn" : undefined },
        { label: "Errors", value: n(o.http.routers.errors), tone: o.http.routers.errors ? "bad" : undefined },
      ],
    };
  },
  async prometheus() {
    if (!PROM) return null;
    const t = await get<{ data: { activeTargets: { health: string }[] } }>(`${PROM}/api/v1/targets?state=active`);
    const up = t.data.activeTargets.filter((x) => x.health === "up").length;
    return { stats: [{ label: "Targets up", value: `${up}/${t.data.activeTargets.length}`, tone: up < t.data.activeTargets.length ? "warn" : "good" }] };
  },
  async alertmanager() {
    const a = await get<{ status: { state: string }; labels: { alertname?: string; severity?: string } }[]>("http://alertmanager:9093/api/v2/alerts?active=true&silenced=false");
    const firing = a.filter((x) => x.status.state === "active");
    return {
      stats: [{ label: "Firing", value: n(firing.length), tone: firing.length ? "bad" : "good" }],
      list: firing.length ? { title: "Firing alerts", items: firing.slice(0, 6).map((x) => ({ title: x.labels.alertname ?? "alert", sub: x.labels.severity })) } : undefined,
    };
  },
  async uptime() {
    if (!existsSync(KUMA_DB)) return null;
    const db = new Database(KUMA_DB, { readonly: true });
    try {
      const rows = db
        .query<{ name: string; status: number | null }, []>(
          `select m.name, (select status from heartbeat h where h.monitor_id = m.id order by h.time desc limit 1) as status from monitor m where m.active = 1`,
        )
        .all();
      const down = rows.filter((r) => r.status === 0);
      return {
        stats: [
          { label: "Up", value: n(rows.filter((r) => r.status === 1).length), tone: "good" },
          { label: "Down", value: n(down.length), tone: down.length ? "bad" : undefined },
          { label: "Monitors", value: n(rows.length) },
        ],
        list: down.length ? { title: "Down", items: down.map((r) => ({ title: r.name })) } : undefined,
      };
    } finally {
      db.close();
    }
  },
};

type Metric = { cpu: number; mem: number; rx: number; tx: number };

async function promVector(query: string) {
  if (!PROM) return [] as { metric: { name: string }; value: [number, string] }[];
  const r = await get<{ data: { result: { metric: { name: string }; value: [number, string] }[] } }>(`${PROM}/api/v1/query?query=${encodeURIComponent(query)}`);
  return r.data.result;
}

async function metrics(): Promise<Record<string, Metric>> {
  const [cpu, mem, rx, tx] = await Promise.all([
    promVector(`sum by (name) (rate(container_cpu_usage_seconds_total{name!=""}[2m])) * 100`),
    promVector(`sum by (name) (container_memory_working_set_bytes{name!=""})`),
    promVector(`sum by (name) (rate(container_network_receive_bytes_total{name!=""}[2m]))`),
    promVector(`sum by (name) (rate(container_network_transmit_bytes_total{name!=""}[2m]))`),
  ]).catch(() => [[], [], [], []]);
  const out: Record<string, Metric> = {};
  const put = (rows: { metric: { name: string }; value: [number, string] }[], k: keyof Metric) => {
    for (const r of rows) (out[r.metric.name] ??= { cpu: 0, mem: 0, rx: 0, tx: 0 })[k] = Number(r.value[1]);
  };
  put(cpu, "cpu");
  put(mem, "mem");
  put(rx, "rx");
  put(tx, "tx");
  return out;
}

let cache: { at: number; data: Promise<{ apps: Record<string, Info | { error: string }>; metrics: Record<string, Metric> }> } | null = null;

export function appsInfo() {
  if (cache && Date.now() - cache.at < 15_000) return cache.data;
  const data = (async () => {
    const widgets = await homepageWidgets();
    const ids = catalog()
      .map((a) => a.id)
      .filter((id) => providers[id]);
    const [results, m] = await Promise.all([
      Promise.all(ids.map((id) => providers[id](widgets.get(id)).catch((e) => ({ error: String((e as Error).message ?? e) })))),
      metrics(),
    ]);
    const apps: Record<string, Info | { error: string }> = {};
    ids.forEach((id, i) => {
      if (results[i]) apps[id] = results[i]!;
    });
    return { apps, metrics: m };
  })();
  cache = { at: Date.now(), data };
  return data;
}
