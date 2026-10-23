import YAML from "yaml";
import { kvGet, kvSet } from "./db";

export type StoreSource = "umbrel" | "casaos" | "custom";

export type StoreApp = {
  key: string;
  source: StoreSource;
  id: string;
  name: string;
  tagline: string;
  description: string;
  category: string;
  version: string;
  icon: string;
  gallery: string[];
  port: number | null;
  website: string | null;
  developer: string | null;
  supported: boolean;
  reason: string | null;
};

type Index = { apps: StoreApp[]; at: number };

const SOURCES: Record<"umbrel" | "casaos", { repo: string; branch: string }> = {
  umbrel: { repo: "getumbrel/umbrel-apps", branch: "master" },
  casaos: { repo: "IceWhaleTech/CasaOS-AppStore", branch: "main" },
};

const KV = "store:index";
const DAY = 24 * 3600_000;

let refreshing: Promise<Index> | null = null;
let lastError: string | null = null;

const raw = (src: keyof typeof SOURCES, path: string) =>
  `https://raw.githubusercontent.com/${SOURCES[src].repo}/${SOURCES[src].branch}/${path}`;

async function text(url: string): Promise<string | null> {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.text();
}

export type TreeEntry = { path: string; mode: string; type: string; size?: number };

// The unauthenticated GitHub API allows 60 requests an hour, so keep each tree for ten minutes.
const trees = new Map<string, { at: number; entries: TreeEntry[] }>();

export async function treeEntries(src: keyof typeof SOURCES): Promise<TreeEntry[]> {
  const hit = trees.get(src);
  if (hit && Date.now() - hit.at < 600_000) return hit.entries;
  const entries = await fetchTree(src);
  trees.set(src, { at: Date.now(), entries });
  return entries;
}

async function fetchTree(src: keyof typeof SOURCES): Promise<TreeEntry[]> {
  const { repo, branch } = SOURCES[src];
  const res = await fetch(`https://api.github.com/repos/${repo}/git/trees/${branch}?recursive=1`, {
    headers: { accept: "application/vnd.github+json", "user-agent": "space" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`github tree ${repo}: ${res.status}`);
  const body = (await res.json()) as { tree: TreeEntry[]; truncated?: boolean };
  if (body.truncated) throw new Error(`github tree ${repo} truncated`);
  return body.tree;
}

const tree = async (src: keyof typeof SOURCES) => (await treeEntries(src)).map((t) => t.path);

async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

const title = (s: string) => (s.toLowerCase() === "ai" ? "AI" : s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : "Other");

const first = (v: unknown): string => {
  if (typeof v === "string") return v;
  if (v && typeof v === "object") {
    const o = v as Record<string, string>;
    return o.en_US ?? o.en_GB ?? Object.values(o)[0] ?? "";
  }
  return "";
};

async function umbrelApps(): Promise<StoreApp[]> {
  const paths = await tree("umbrel");
  const ids = paths.filter((p) => /^[^/]+\/umbrel-app\.yml$/.test(p)).map((p) => p.split("/")[0]);
  const extras = new Set(paths.filter((p) => /^[^/]+\/(exports\.sh|hooks\/.+)$/.test(p)).map((p) => p.split("/")[0]));
  const gallery = "https://getumbrel.github.io/umbrel-apps-gallery";
  const apps = await pool(ids, 16, async (id): Promise<StoreApp | null> => {
    const body = await text(raw("umbrel", `${id}/umbrel-app.yml`)).catch(() => null);
    if (!body) return null;
    const m = YAML.parse(body) as Record<string, any>;
    let reason: string | null = null;
    if (m.dependencies?.length) reason = `Needs ${m.dependencies.join(", ")}`;
    else if (extras.has(id)) reason = "Uses install scripts";
    else if (m.torOnly) reason = "Tor only";
    return {
      key: `umbrel:${id}`,
      source: "umbrel",
      id,
      name: String(m.name ?? id),
      tagline: String(m.tagline ?? ""),
      description: String(m.description ?? "").replace(/\n{2,}/g, "\n\n").trim(),
      category: title(String(m.category ?? "")),
      version: String(m.version ?? ""),
      icon: `${gallery}/${id}/icon.svg`,
      gallery: ((m.gallery as string[] | undefined) ?? []).filter((g) => /^[\w.-]+$/.test(g)).map((g) => `${gallery}/${id}/${g}`),
      port: Number.isInteger(m.port) ? m.port : null,
      website: typeof m.website === "string" ? m.website : null,
      developer: typeof m.developer === "string" ? m.developer : null,
      supported: !reason,
      reason,
    };
  });
  return apps.filter((a): a is StoreApp => !!a);
}

async function casaApps(): Promise<StoreApp[]> {
  const paths = await tree("casaos");
  const dirs = paths.filter((p) => /^Apps\/[^/]+\/docker-compose\.yml$/.test(p)).map((p) => p.split("/")[1]);
  const apps = await pool(dirs, 16, async (dir): Promise<StoreApp | null> => {
    const body = await text(raw("casaos", `Apps/${dir}/docker-compose.yml`)).catch(() => null);
    if (!body) return null;
    let doc: Record<string, any>;
    try {
      doc = YAML.parse(body);
    } catch {
      return null;
    }
    const x = doc["x-casaos"] as Record<string, any> | undefined;
    if (!x) return null;
    const archs = (x.architectures as string[] | undefined) ?? [];
    const reason = archs.length && !archs.includes("amd64") ? "No amd64 build" : null;
    const port = Number(x.port_map);
    return {
      key: `casaos:${dir.toLowerCase()}`,
      source: "casaos",
      id: dir.toLowerCase(),
      name: String(x.title ? first(x.title) : doc.name ?? dir),
      tagline: first(x.tagline),
      description: first(x.description).trim(),
      category: title(String(x.category ?? "")),
      version: "",
      icon: typeof x.icon === "string" ? x.icon : "",
      gallery: ((x.screenshot_link as string[] | undefined) ?? []).filter((g) => typeof g === "string"),
      port: Number.isInteger(port) && port > 0 ? port : null,
      website: typeof x.project_url === "string" ? x.project_url : null,
      developer: typeof x.developer === "string" ? x.developer : null,
      supported: !reason,
      reason,
    };
  });
  return apps.filter((a): a is StoreApp => !!a);
}

async function build(): Promise<Index> {
  const [umbrel, casa] = await Promise.all([umbrelApps(), casaApps()]);
  const apps = [...umbrel, ...casa].sort((a, b) => a.name.localeCompare(b.name));
  if (!apps.length) throw new Error("store sources returned no apps");
  const index = { apps, at: Date.now() };
  kvSet(KV, index);
  lastError = null;
  return index;
}

export function refreshStore(): Promise<Index> {
  return (refreshing ??= build()
    .catch((e) => {
      lastError = e instanceof Error ? e.message : String(e);
      throw e;
    })
    .finally(() => {
      refreshing = null;
    }));
}

export type Installed = {
  id: string;
  key: string;
  source: StoreSource;
  name: string;
  category: string;
  tagline: string;
  icon: string;
  port: number;
  container: string;
  dir: string;
  at: number;
};

const INSTALLED = "store:installed";

export const installedApps = () => kvGet<Installed[]>(INSTALLED) ?? [];
export const saveInstalled = (list: Installed[]) => kvSet(INSTALLED, list);

export const customApp = (i: Installed): StoreApp => ({
  key: i.key,
  source: "custom",
  id: i.id,
  name: i.name,
  tagline: i.tagline,
  description: "",
  category: "Custom",
  version: "",
  icon: i.icon,
  gallery: [],
  port: i.port,
  website: null,
  developer: null,
  supported: true,
  reason: null,
});

export function storeView() {
  const index = kvGet<Index>(KV);
  if (!index || Date.now() - index.at > DAY) refreshStore().catch((e) => console.error("[space] store sync:", e));
  const custom = installedApps().filter((i) => i.source === "custom").map(customApp);
  const slim = [...(index?.apps ?? []), ...custom].map((a) => ({ ...a, description: a.description.slice(0, 200), gallery: [] }));
  return { apps: slim, installed: installedApps().map((i) => i.key), at: index?.at ?? 0, refreshing: !!refreshing, error: lastError };
}

export function findStoreApp(key: string): StoreApp | undefined {
  return kvGet<Index>(KV)?.apps.find((a) => a.key === key) ?? installedApps().filter((i) => i.source === "custom").map(customApp).find((a) => a.key === key);
}
