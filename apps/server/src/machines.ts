import { existsSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { config } from "./config";
import { entityStates, haAction, haConfig } from "./ha";
import { agentList, hosts, overview } from "./hosts";
import { swr } from "./swr";

export type Machine = {
  id: string;
  name: string;
  role: string;
  ip: string;
  agent: boolean;
  haSwitch?: string;
  probePorts: number[];
  kind: "server" | "ai" | "umbrel" | "pc";
  url?: string;
  urlLabel?: string;
  local?: boolean;
};

function loadMachines(): Machine[] {
  const raw = config.machinesConfig;
  if (raw) {
    try {
      const text = raw.startsWith("[") ? raw : existsSync(raw) ? readFileSync(raw, "utf8") : "";
      if (text) {
        const parsed = JSON.parse(text) as Machine[];
        if (Array.isArray(parsed) && parsed.length) return parsed;
      }
    } catch (e) {
      console.warn("[space] failed to load SPACE_MACHINES:", (e as Error).message);
    }
  }
  return [
    { id: config.hostName, name: config.hostName, role: "This server", ip: "127.0.0.1", agent: true, probePorts: [], kind: "server", local: true },
    ...agentList().map((a): Machine => {
      let host = "";
      let port = 9101;
      try {
        const u = new URL(a.url);
        host = u.hostname;
        port = Number(u.port) || (u.protocol === "https:" ? 443 : 80);
      } catch {}
      return { id: a.id, name: a.id, role: "Remote agent", ip: host || a.url, agent: true, probePorts: [port, 22], kind: "server" };
    }),
  ];
}

function probe(ip: string, port: number, timeout = 900): Promise<number | null> {
  return new Promise((resolve) => {
    const start = performance.now();
    const sock = connect({ host: ip, port, timeout });
    const done = (ok: boolean) => {
      sock.destroy();
      resolve(ok ? Math.round(performance.now() - start) : null);
    };
    sock.once("connect", () => done(true));
    sock.once("timeout", () => done(false));
    sock.once("error", (e: NodeJS.ErrnoException) => done(e.code === "ECONNREFUSED"));
  });
}

async function reachable(m: Machine) {
  if (m.local || m.id === config.hostName) return 0;
  if (!m.probePorts?.length) return 0;
  const results = await Promise.all(m.probePorts.map((p) => probe(m.ip, p)));
  const hit = results.find((r) => r !== null);
  return hit ?? null;
}

export const machines = swr(readMachines, 4000);

async function readMachines() {
  const list = loadMachines();
  const agentIds = new Set(hosts().map((h) => h.id));
  const ha = haConfig();
  const switches = ha.token
    ? await entityStates(list.map((m) => m.haSwitch).filter(Boolean) as string[]).catch(() => [])
    : [];
  const swState = new Map(switches.map((s) => [s!.id, s!.state]));
  return Promise.all(
    list.map(async (m) => {
      const latency = await reachable(m);
      const stats = m.agent && agentIds.has(m.id) && latency !== null ? await overview(m.id).catch(() => null) : null;
      const body = stats?.status === 200 ? (stats.body as Record<string, any>) : null;
      return {
        id: m.id,
        name: m.name,
        role: m.role,
        ip: m.ip,
        kind: m.kind,
        local: Boolean(m.local || m.id === config.hostName),
        url: m.url ?? null,
        urlLabel: m.urlLabel ?? null,
        online: latency !== null,
        latency,
        monitor: agentIds.has(m.id),
        switch: m.haSwitch && swState.has(m.haSwitch) ? { entity: m.haSwitch, state: swState.get(m.haSwitch) } : null,
        stats: body
          ? {
              cpu: body.live?.cpu?.percent ?? null,
              memUsed: body.live?.memory?.used ?? null,
              memTotal: body.live?.memory?.total ?? null,
              uptime: body.live?.uptime ?? null,
              gpu: (body.gpus ?? []).find((g: any) => g.vendor === "nvidia" && !g.error) ?? null,
              cpuName: body.info?.cpu ?? null,
              llm: (body.llm ?? null) as { model: string; state: string }[] | null,
            }
          : null,
      };
    }),
  );
}

export async function machinePower(id: string, on: boolean) {
  const m = loadMachines().find((x) => x.id === id);
  if (!m?.haSwitch) throw new Error("this machine can't be powered from space");
  await haAction(m.haSwitch, on ? "turn_on" : "turn_off");
  machines.invalidate();
}
