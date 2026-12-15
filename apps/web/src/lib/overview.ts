import { useEffect } from "react";
import { create } from "zustand";
import { api, type Overview } from "./api";

export type History = { cpu: number[]; rx: number[]; tx: number[]; gpu: number[]; mem: number[] };
type HostState = { data: Overview | null; error: string | null; history: History };

const MAX = 40;
const empty = (): HostState => ({ data: null, error: null, history: { cpu: [], rx: [], tx: [], gpu: [], mem: [] } });
const store = create<{ hosts: Record<string, HostState> }>(() => ({ hosts: {} }));
const subs = new Map<string, number>();
const timers = new Map<string, ReturnType<typeof setInterval>>();

const push = (arr: number[], v: number | null | undefined) => (v == null ? arr : [...arr.slice(-(MAX - 1)), v]);

async function poll(host: string) {
  if (document.hidden) return;
  const prev = store.getState().hosts[host] ?? empty();
  try {
    const data = await api.get<Overview>(`/system/overview?host=${encodeURIComponent(host)}`);
    const live = data.live;
    const gpu = data.gpus.find((g) => g.vendor === "nvidia" && g.util != null)?.util;
    const history = live && live.ts !== prev.data?.live?.ts
      ? {
          cpu: push(prev.history.cpu, live.cpu.percent),
          rx: push(prev.history.rx, live.net.rxPerSec),
          tx: push(prev.history.tx, live.net.txPerSec),
          gpu: push(prev.history.gpu, gpu),
          mem: push(prev.history.mem, (100 * live.memory.used) / live.memory.total),
        }
      : prev.history;
    store.setState((s) => ({ hosts: { ...s.hosts, [host]: { data, error: null, history } } }));
  } catch (err) {
    store.setState((s) => ({ hosts: { ...s.hosts, [host]: { ...prev, error: (err as Error).message } } }));
  }
}

function subscribe(host: string) {
  subs.set(host, (subs.get(host) ?? 0) + 1);
  if (!timers.has(host)) {
    poll(host);
    timers.set(host, setInterval(() => poll(host), 3000));
  }
  return () => {
    const n = (subs.get(host) ?? 1) - 1;
    subs.set(host, n);
    if (n <= 0) {
      clearInterval(timers.get(host));
      timers.delete(host);
    }
  };
}

export function useHost(host = "local"): HostState {
  useEffect(() => subscribe(host), [host]);
  return store((s) => s.hosts[host]) ?? EMPTY;
}

const EMPTY = empty();

export function useOverview(host = "local"): Overview | null {
  return useHost(host).data;
}
