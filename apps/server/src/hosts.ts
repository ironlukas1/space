import { config } from "./config";
import { gpus, liveStats, localLlm, storage, systemInfo, temperatures } from "./system";

type Agent = { id: string; url: string };

const agents: Agent[] = (process.env.SPACE_AGENTS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean)
  .map((s) => {
    const [id, url] = s.split("=");
    return { id, url };
  });

const token = process.env.SPACE_AGENT_TOKEN ?? "";
const cache = new Map<string, { ts: number; data: unknown }>();

export function hosts() {
  return [{ id: config.hostName, name: config.hostName, local: true }, ...agents.map((a) => ({ id: a.id, name: a.id, local: false }))];
}

export function agentList() {
  return agents;
}

export async function overview(host: string): Promise<{ status: number; body: unknown }> {
  if (!host || host === "local" || host === config.hostName) {
    const [gpuList, llm] = await Promise.all([gpus(), localLlm()]);
    return { status: 200, body: { info: systemInfo(), live: liveStats(), temps: temperatures(), gpus: gpuList, storage: storage(), llm } };
  }
  const agent = agents.find((a) => a.id === host);
  if (!agent) return { status: 404, body: { error: "unknown host" } };
  const hit = cache.get(host);
  if (hit && Date.now() - hit.ts < 1500) return { status: 200, body: hit.data };
  try {
    const res = await fetch(`${agent.url}/stats`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return { status: 502, body: { error: `${host} agent answered ${res.status}` } };
    const data = await res.json();
    cache.set(host, { ts: Date.now(), data });
    return { status: 200, body: data };
  } catch {
    return { status: 502, body: { error: `${host} is offline or its agent isn't running` } };
  }
}
