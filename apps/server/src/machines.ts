import { swr } from "./swr";
import { connect } from "node:net";
import { entityStates, haAction, haConfig } from "./ha";
import { hosts, overview } from "./hosts";

export type Machine = { id: string; name: string; role: string; ip: string; agent: boolean; haSwitch?: string; probePorts: number[]; kind: "server" | "ai" | "umbrel" | "pc" };

const MACHINES: Machine[] = [
  { id: "max", name: "max", role: "Homelab · 5070 Ti", ip: "192.168.100.15", agent: true, probePorts: [22], kind: "server" },
  { id: "p620", name: "p620", role: "AI box · RTX 3090", ip: "192.168.100.68", agent: true, haSwitch: "switch.p620", probePorts: [22, 9101], kind: "ai" },
  { id: "dell", name: "dell", role: "umbrelOS 2.0", ip: "192.168.100.59", agent: true, haSwitch: "switch.ai_box", probePorts: [80, 22], kind: "umbrel" },
  { id: "petko", name: "Petko", role: "Gaming PC", ip: "192.168.100.23", agent: false, haSwitch: "switch.herny_pocitac_petko", probePorts: [22, 3389, 445, 11434], kind: "pc" },
  { id: "filipko", name: "Filipko", role: "Gaming PC", ip: "192.168.100.7", agent: false, haSwitch: "switch.herny_pocitac_filipko", probePorts: [22, 3389, 445], kind: "pc" },
];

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
  if (m.id === "max") return 0;
  const results = await Promise.all(m.probePorts.map((p) => probe(m.ip, p)));
  const hit = results.find((r) => r !== null);
  return hit ?? null;
}

export const machines = swr(readMachines, 4000);

async function readMachines() {
  const agentIds = new Set(hosts().map((h) => h.id));
  const ha = haConfig();
  const switches = ha.token
    ? await entityStates(MACHINES.map((m) => m.haSwitch).filter(Boolean) as string[]).catch(() => [])
    : [];
  const swState = new Map(switches.map((s) => [s!.id, s!.state]));
  return Promise.all(
    MACHINES.map(async (m) => {
      const latency = await reachable(m);
      const stats = m.agent && agentIds.has(m.id) && latency !== null ? await overview(m.id).catch(() => null) : null;
      const body = stats?.status === 200 ? (stats.body as Record<string, any>) : null;
      return {
        id: m.id,
        name: m.name,
        role: m.role,
        ip: m.ip,
        kind: m.kind,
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
  const m = MACHINES.find((x) => x.id === id);
  if (!m?.haSwitch) throw new Error("this machine can't be powered from space");
  await haAction(m.haSwitch, on ? "turn_on" : "turn_off");
  machines.invalidate();
}
