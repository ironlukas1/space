import { catalog } from "./apps";
import { kvGet, kvSet } from "./db";

export type Exposure = "public" | "space" | "off";

export function exposures(): Record<string, Exposure> {
  return kvGet<Record<string, Exposure>>("exposure") ?? {};
}

export function exposureOf(id: string): Exposure {
  return exposures()[id] ?? "public";
}

export function setExposure(id: string, value: Exposure) {
  const all = exposures();
  if (value === "public") delete all[id];
  else all[id] = value;
  kvSet("exposure", all);
}

function hostsWith(value: Exposure): Set<string> {
  const all = exposures();
  const out = new Set<string>();
  for (const app of catalog()) if (app.url && all[app.id] === value) out.add(new URL(app.url).host);
  return out;
}

export const guardedHosts = () => hostsWith("space");
export const offHosts = () => hostsWith("off");
