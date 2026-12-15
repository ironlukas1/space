import { kvGet, kvSet } from "./db";

type HaConfig = { url: string; token: string; entities: string[] };

const DEFAULT_URL = "http://192.168.100.15:8123";

export function haConfig(): HaConfig {
  return { url: DEFAULT_URL, token: "", entities: [], ...(kvGet<Partial<HaConfig>>("ha") ?? {}) };
}

export function publicHaConfig() {
  const c = haConfig();
  return { url: c.url, connected: !!c.token, entities: c.entities };
}

export function saveHaConfig(patch: Partial<HaConfig>) {
  const next = { ...haConfig(), ...patch };
  if (next.url) next.url = next.url.replace(/\/+$/, "");
  next.entities = [...new Set(next.entities ?? [])].slice(0, 24);
  kvSet("ha", next);
}

async function ha(path: string, init: RequestInit = {}, override?: { url: string; token: string }) {
  const c = override ?? haConfig();
  if (!c.token) throw new Error("Home Assistant isn't connected");
  const res = await fetch(`${c.url}/api${path}`, {
    ...init,
    headers: { authorization: `Bearer ${c.token}`, "content-type": "application/json" },
    signal: AbortSignal.timeout(6000),
  });
  if (res.status === 401) throw new Error("Home Assistant rejected the token");
  if (!res.ok) throw new Error(`Home Assistant answered ${res.status}`);
  return res.json();
}

export async function testHa(url: string, token: string) {
  const r = (await ha("/", {}, { url: url.replace(/\/+$/, ""), token })) as { message?: string };
  return r.message ?? "ok";
}

type State = { entity_id: string; state: string; attributes: Record<string, unknown>; last_changed: string };

const DOMAINS = new Set(["light", "switch", "fan", "cover", "climate", "sensor", "binary_sensor", "input_boolean", "script", "scene", "media_player", "lock", "vacuum", "button"]);

function slim(s: State) {
  const a = s.attributes;
  return {
    id: s.entity_id,
    domain: s.entity_id.split(".")[0],
    name: (a.friendly_name as string) ?? s.entity_id,
    state: s.state,
    unit: (a.unit_of_measurement as string) ?? null,
    deviceClass: (a.device_class as string) ?? null,
    brightness: typeof a.brightness === "number" ? Math.round((a.brightness / 255) * 100) : null,
    changed: s.last_changed,
  };
}

export async function allEntities() {
  const states = (await ha("/states")) as State[];
  return states.filter((s) => DOMAINS.has(s.entity_id.split(".")[0])).map(slim).sort((a, b) => a.name.localeCompare(b.name));
}

export async function entityStates(ids: string[]) {
  const states = (await ha("/states")) as State[];
  const want = new Set(ids);
  const byId = new Map(states.filter((s) => want.has(s.entity_id)).map((s) => [s.entity_id, slim(s)]));
  return ids.map((id) => byId.get(id)).filter(Boolean);
}

export async function haAction(entity: string, action: "toggle" | "turn_on" | "turn_off" | "press") {
  const domain = entity.split(".")[0];
  if (!/^[a-z_]+\.[a-z0-9_]+$/.test(entity)) throw new Error("bad entity id");
  const service =
    action === "press" ? "button/press" : domain === "script" || domain === "scene" ? `${domain}/turn_on` : action === "toggle" ? "homeassistant/toggle" : `homeassistant/${action}`;
  await ha(`/services/${service}`, { method: "POST", body: JSON.stringify({ entity_id: entity }) });
}
