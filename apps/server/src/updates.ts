import { catalog, findApp } from "./apps";
import { kvGet, kvSet } from "./db";
import { distributionDigest, inspectContainer, inspectImage } from "./docker";

export type ImageCheck = {
  container: string;
  image: string;
  current: string | null;
  remote: string | null;
  status: "current" | "available" | "local" | "unknown" | "missing";
  error?: string;
};

const TTL = 6 * 3600_000;
const remoteCache = new Map<string, { digest: string | null; ts: number; error?: string }>(
  Object.entries(kvGet<Record<string, { digest: string | null; ts: number; error?: string }>>("updateCache") ?? {}),
);

function persist() {
  kvSet("updateCache", Object.fromEntries(remoteCache));
}

async function remote(ref: string, refresh: boolean): Promise<{ digest: string | null; ts: number; error?: string }> {
  const hit = remoteCache.get(ref);
  if (hit && !refresh && Date.now() - hit.ts < TTL) return hit;
  try {
    const entry = { digest: await distributionDigest(ref), ts: Date.now() };
    remoteCache.set(ref, entry);
    return entry;
  } catch (e) {
    const entry = { digest: null, ts: Date.now(), error: String((e as Error).message ?? e).slice(0, 200) };
    remoteCache.set(ref, entry);
    return entry;
  }
}

async function checkContainer(name: string, refresh: boolean): Promise<ImageCheck> {
  let info: any;
  try {
    info = await inspectContainer(name);
  } catch {
    return { container: name, image: "", current: null, remote: null, status: "missing" };
  }
  const image: string = info.Config?.Image ?? "";
  const ref = image.includes("@") ? image : image.includes(":", image.lastIndexOf("/")) ? image : `${image}:latest`;
  const local = await inspectImage(info.Image).catch(() => null);
  const digests: string[] = (local?.RepoDigests ?? []).map((d: string) => d.split("@")[1]).filter(Boolean);
  if (!digests.length) return { container: name, image, current: null, remote: null, status: "local" };
  if (image.includes("@")) return { container: name, image, current: digests[0], remote: null, status: "current" };
  const r = await remote(ref, refresh);
  if (!r.digest) return { container: name, image, current: digests[0], remote: null, status: "unknown", error: r.error };
  return { container: name, image, current: digests[0], remote: r.digest, status: digests.includes(r.digest) ? "current" : "available" };
}

export async function checkApp(id: string, refresh = false): Promise<ImageCheck[]> {
  const app = findApp(id);
  if (!app) throw new Error("unknown app");
  const out = await Promise.all([app.container, ...(app.helpers ?? [])].map((c) => checkContainer(c, refresh)));
  persist();
  return out;
}

export async function checkAll(refresh = false) {
  const apps = catalog();
  const result: Record<string, ImageCheck[]> = {};
  let i = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (i < apps.length) {
        const app = apps[i++];
        result[app.id] = await Promise.all([app.container, ...(app.helpers ?? [])].map((c) => checkContainer(c, refresh)));
      }
    }),
  );
  persist();
  return result;
}
