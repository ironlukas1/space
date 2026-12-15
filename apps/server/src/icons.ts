import { Hono } from "hono";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config";

const CDN = "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons";
const DIR = join(config.dataDir, "icons");
const META_FILE = join(DIR, "metadata.json");
const DAY = 24 * 3600_000;
const SAFE = { "content-security-policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'", "x-content-type-options": "nosniff" };

mkdirSync(DIR, { recursive: true });

type MetaEntry = {
  base?: "svg" | "png" | "webp";
  aliases?: string[];
  categories?: string[];
  colors?: { light?: string; dark?: string };
};

type IconRecord = {
  slug: string;
  base: "svg" | "png" | "webp";
  file: string; // filename without ext (prefers light variant on dark backgrounds)
  aliases: string[];
  categories: string[];
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

let records: IconRecord[] = [];
let byExact = new Map<string, IconRecord>();
let byCompact = new Map<string, IconRecord>();
let loadedAt = 0;
let loading: Promise<void> | null = null;

function indexMeta(raw: Record<string, MetaEntry>) {
  const list: IconRecord[] = [];
  const exact = new Map<string, IconRecord>();
  const comp = new Map<string, IconRecord>();

  for (const [slug, entry] of Object.entries(raw)) {
    if (!/^[a-z0-9-]+$/i.test(slug)) continue;
    const base = entry.base === "png" || entry.base === "webp" ? entry.base : "svg";
    const file = entry.colors?.light || slug;
    const rec: IconRecord = {
      slug,
      base,
      file,
      aliases: Array.isArray(entry.aliases) ? entry.aliases.map(String) : [],
      categories: Array.isArray(entry.categories) ? entry.categories.map(String) : [],
    };
    list.push(rec);
    exact.set(slug.toLowerCase(), rec);
    comp.set(compact(slug), rec);
    for (const a of rec.aliases) {
      const k = norm(a);
      if (k && !exact.has(k)) exact.set(k, rec);
      const c = compact(a);
      if (c && !comp.has(c)) comp.set(c, rec);
    }
  }
  records = list;
  byExact = exact;
  byCompact = comp;
}

function loadDiskMeta(): boolean {
  if (!existsSync(META_FILE)) return false;
  try {
    const raw = JSON.parse(readFileSync(META_FILE, "utf8")) as Record<string, MetaEntry>;
    indexMeta(raw);
    loadedAt = statSync(META_FILE).mtimeMs;
    return true;
  } catch {
    return false;
  }
}

export function ensureIconIndex(): Promise<void> {
  if (records.length && Date.now() - loadedAt < DAY) return Promise.resolve();
  if (!records.length) loadDiskMeta();
  if (records.length && Date.now() - loadedAt < DAY) return Promise.resolve();
  if (loading) return loading;
  loading = (async () => {
    try {
      const res = await fetch(`${CDN}/metadata.json`, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) return;
      const text = await res.text();
      const raw = JSON.parse(text) as Record<string, MetaEntry>;
      indexMeta(raw);
      loadedAt = Date.now();
      writeFileSync(META_FILE, text);
    } catch {
      // Offline or CDN unreachable — keep whatever disk cache we already loaded.
    } finally {
      loading = null;
    }
  })();
  return loading;
}

// Kick off background warmup on startup without blocking boot.
loadDiskMeta();
void ensureIconIndex();

// Generic helper/infra/stack words that shouldn't override an app's real identity.
const GENERIC = new Set([
  "app", "web", "api", "server", "client", "frontend", "backend", "worker", "proxy", "nginx", "caddy", "traefik",
  "postgres", "postgresql", "mysql", "mariadb", "redis", "valkey", "mongo", "mongodb", "sqlite", "db", "database",
  "alpine", "ubuntu", "debian", "busybox", "node", "python", "golang", "docker", "sandbox", "prod", "dev", "staging",
  "monitoring", "media", "infra", "infrastructure", "homelab", "personal", "websites", "automation", "tools",
  "services", "stack", "ops", "misc", "other", "admin", "internal", "local", "test", "demo",
]);

function extractCandidates(raw: string): string[] {
  const out: string[] = [];
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return out;
  const n = norm(cleaned);
  if (n && !GENERIC.has(n)) out.push(n);
  // Split compound names like "n8n-sandbox" or "open-webui-main" into meaningful parts.
  const parts = n.split("-").filter((p) => p.length >= 2 && !GENERIC.has(p));
  if (parts.length >= 2) {
    out.push(parts.join("-"));
    out.push(parts[0]);
    if (parts.length >= 3) out.push(`${parts[0]}-${parts[1]}`);
  }
  return out;
}

function imageCandidates(image: string): string[] {
  if (!image) return [];
  // Strip digest (@sha256:...) and tag (:latest)
  const noTag = image.split("@")[0].replace(/:[^/]+$/, "");
  const segs = noTag.split("/").filter(Boolean);
  const out: string[] = [];
  const repo = segs.at(-1);
  const org = segs.length >= 2 && !segs.at(-2)!.includes(".") ? segs.at(-2) : undefined;
  if (repo) out.push(...extractCandidates(repo));
  if (org && repo) out.push(...extractCandidates(`${org}-${repo}`));
  if (org) out.push(...extractCandidates(org));
  return out;
}

/**
 * Given a discovered compose project's metadata, try to match a dashboard-icons slug.
 */
export function matchDashboardIcon(input: { project: string; containers: { name: string; image: string }[] }): string | null {
  if (!records.length) return null;
  const candidates: string[] = [
    ...extractCandidates(input.project),
    ...input.containers.flatMap((c) => extractCandidates(c.name)),
    ...input.containers.flatMap((c) => imageCandidates(c.image)),
  ];
  const seen = new Set<string>();
  for (const cand of candidates) {
    if (!cand || cand.length < 2 || seen.has(cand)) continue;
    seen.add(cand);
    const hit = byExact.get(cand) ?? byCompact.get(compact(cand));
    if (hit) return hit.slug;
  }
  return null;
}

const MIME: Record<string, string> = {
  svg: "image/svg+xml",
  png: "image/png",
  webp: "image/webp",
};

// Standalone <img> SVGs resolve `currentColor` to black, making monochrome icons invisible on dark glass.
function fixSvgContrast(type: string, body: Uint8Array): Uint8Array {
  if (type !== MIME.svg) return body;
  const text = new TextDecoder().decode(body);
  if (!/currentColor/i.test(text)) return body;
  return new TextEncoder().encode(text.replace(/currentColor/gi, "#eef2ff"));
}

async function fetchAndCache(slug: string): Promise<{ type: string; body: Uint8Array } | null> {
  const safe = slug.toLowerCase();
  if (!/^[a-z0-9-]+$/.test(safe) || safe.length > 80) return null;

  const baseFile = join(DIR, safe);
  const metaPath = `${baseFile}.meta.json`;
  if (existsSync(metaPath)) {
    try {
      const meta = JSON.parse(readFileSync(metaPath, "utf8")) as { type: string | null; at: number };
      if (meta.type && existsSync(baseFile)) {
        const raw = new Uint8Array(readFileSync(baseFile));
        const fixed = fixSvgContrast(meta.type, raw);
        if (fixed !== raw) writeFileSync(baseFile, fixed);
        return { type: meta.type, body: fixed };
      }
      if (!meta.type && Date.now() - meta.at < DAY) return null;
    } catch {}
  }

  await ensureIconIndex();
  const rec = byExact.get(safe);
  const attempts: { url: string; type: string }[] = [];
  if (rec) {
    attempts.push({ url: `${CDN}/${rec.base}/${rec.file}.${rec.base}`, type: MIME[rec.base] });
    if (rec.file !== rec.slug) attempts.push({ url: `${CDN}/${rec.base}/${rec.slug}.${rec.base}`, type: MIME[rec.base] });
  } else {
    attempts.push(
      { url: `${CDN}/svg/${safe}-light.svg`, type: MIME.svg },
      { url: `${CDN}/svg/${safe}.svg`, type: MIME.svg },
      { url: `${CDN}/png/${safe}-light.png`, type: MIME.png },
      { url: `${CDN}/png/${safe}.png`, type: MIME.png },
    );
  }

  for (const a of attempts) {
    try {
      const res = await fetch(a.url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) continue;
      const raw = new Uint8Array(await res.arrayBuffer());
      if (raw.byteLength < 20 || raw.byteLength > 2_000_000) continue;
      const buf = fixSvgContrast(a.type, raw);
      writeFileSync(baseFile, buf);
      writeFileSync(metaPath, JSON.stringify({ type: a.type, at: Date.now() }));
      return { type: a.type, body: buf };
    } catch {}
  }

  writeFileSync(metaPath, JSON.stringify({ type: null, at: Date.now() }));
  return null;
}

export const icons = new Hono();

icons.get("/search", async (c) => {
  await ensureIconIndex();
  const q = (c.req.query("q") ?? "").trim().toLowerCase();
  const qNorm = norm(q);
  const qComp = compact(q);
  const limit = Math.min(60, Math.max(1, Number(c.req.query("limit") ?? 48) || 48));

  if (!q) {
    return c.json(
      records.slice(0, limit).map((r) => ({ slug: r.slug, aliases: r.aliases.slice(0, 3) })),
    );
  }

  const scored: { rec: IconRecord; score: number }[] = [];
  for (const r of records) {
    let score = 0;
    const s = r.slug.toLowerCase();
    const sc = compact(s);
    if (s === qNorm || sc === qComp) score = 100;
    else if (s.startsWith(qNorm) || sc.startsWith(qComp)) score = 80;
    else if (s.includes(qNorm) || (qComp.length >= 2 && sc.includes(qComp))) score = 55;
    else if (r.aliases.some((a) => a.toLowerCase().includes(q) || (qComp.length >= 2 && compact(a).includes(qComp)))) score = 45;
    else if (r.categories.some((cat) => cat.toLowerCase().includes(q))) score = 20;
    if (score > 0) scored.push({ rec: r, score });
  }
  scored.sort((a, b) => b.score - a.score || a.rec.slug.length - b.rec.slug.length);
  return c.json(scored.slice(0, limit).map((x) => ({ slug: x.rec.slug, aliases: x.rec.aliases.slice(0, 3) })));
});

icons.get("/:slug", async (c) => {
  const slug = c.req.param("slug");
  const hit = await fetchAndCache(slug);
  if (!hit) return c.text("icon not found", 404);
  return new Response(hit.body, {
    headers: {
      ...SAFE,
      "content-type": hit.type,
      "cache-control": "private, max-age=604800",
    },
  });
});
