import { useEffect, useState } from "react";
import { api } from "./api";

export type Stat = { label: string; value: string | number; tone?: "good" | "warn" | "bad" };
export type AppInfoData = { stats: Stat[]; list?: { title: string; items: { title: string; sub?: string }[] } } | { error: string };
export type Metric = { cpu: number; mem: number; rx: number; tx: number };
export type AppsInfo = { apps: Record<string, AppInfoData>; metrics: Record<string, Metric> };

export function useAppsInfo(intervalMs = 10_000) {
  const [data, setData] = useState<AppsInfo | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => !document.hidden && api.get<AppsInfo>("/apps-info").then((d) => alive && setData(d)).catch(() => {});
    load();
    const t = setInterval(load, intervalMs);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [intervalMs]);
  return data;
}

export function appMetric(info: AppsInfo | null, containers: { name: string }[]): Metric | null {
  if (!info) return null;
  const rows = containers.map((c) => info.metrics[c.name]).filter(Boolean);
  if (!rows.length) return null;
  return rows.reduce((a, m) => ({ cpu: a.cpu + m.cpu, mem: a.mem + m.mem, rx: a.rx + m.rx, tx: a.tx + m.tx }), { cpu: 0, mem: 0, rx: 0, tx: 0 });
}
