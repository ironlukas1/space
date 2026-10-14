import { findApp } from "./apps";
import { config } from "./config";

const RANGES: Record<string, { seconds: number; step: number }> = {
  "1h": { seconds: 3600, step: 30 },
  "6h": { seconds: 6 * 3600, step: 120 },
  "24h": { seconds: 86400, step: 480 },
  "7d": { seconds: 7 * 86400, step: 3600 },
};

type Series = [number, number][];

async function prom(path: string, params: Record<string, string>) {
  if (!config.prometheus) throw new Error("Prometheus isn't configured");
  const res = await fetch(`${config.prometheus}/api/v1/${path}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(8000) });
  const body = (await res.json()) as { status: string; error?: string; data: { result: { metric: Record<string, string>; values?: [number, string][]; value?: [number, string] }[] } };
  if (body.status !== "success") throw new Error(body.error ?? "Prometheus query failed");
  return body.data.result;
}

async function range(query: string, r: string): Promise<Series> {
  const { seconds, step } = RANGES[r] ?? RANGES["1h"];
  const end = Math.floor(Date.now() / 1000);
  const result = await prom("query_range", { query, start: String(end - seconds), end: String(end), step: String(step) });
  return (result[0]?.values ?? []).map(([t, v]) => [t, Number(v)]);
}

const escape = (s: string) => s.replace(/[\\.+*?^$()[\]{}|]/g, "\\\\$&");

export async function appMetrics(id: string, r = "1h") {
  const app = findApp(id);
  if (!app) throw new Error("unknown app");
  const names = [app.container, ...(app.helpers ?? [])].map(escape).join("|");
  const sel = `{name=~"${names}"}`;
  const window = r === "1h" ? "2m" : r === "6h" ? "5m" : "10m";
  const [cpu, mem, rx, tx] = await Promise.all([
    range(`sum(rate(container_cpu_usage_seconds_total${sel}[${window}])) * 100`, r),
    range(`sum(container_memory_working_set_bytes${sel})`, r),
    range(`sum(rate(container_network_receive_bytes_total${sel}[${window}]))`, r),
    range(`sum(rate(container_network_transmit_bytes_total${sel}[${window}]))`, r),
  ]);
  return { cpu, mem, rx, tx };
}

export async function topContainers() {
  const [cpu, mem] = await Promise.all([
    prom("query", { query: `sum by (name) (rate(container_cpu_usage_seconds_total{name!=""}[2m])) * 100` }),
    prom("query", { query: `sum by (name) (container_memory_working_set_bytes{name!=""})` }),
  ]);
  const rows = new Map<string, { name: string; cpu: number; mem: number }>();
  for (const r of cpu) rows.set(r.metric.name, { name: r.metric.name, cpu: Number(r.value?.[1] ?? 0), mem: 0 });
  for (const r of mem) {
    const row = rows.get(r.metric.name) ?? { name: r.metric.name, cpu: 0, mem: 0 };
    row.mem = Number(r.value?.[1] ?? 0);
    rows.set(r.metric.name, row);
  }
  return [...rows.values()].sort((a, b) => b.cpu - a.cpu);
}

export async function hostHistory(r = "24h") {
  const window = r === "1h" ? "2m" : "10m";
  const [cpu, mem] = await Promise.all([
    range(`100 - avg(rate(node_cpu_seconds_total{mode="idle"}[${window}])) * 100`, r),
    range(`(1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes) * 100`, r),
  ]);
  return { cpu, mem };
}
