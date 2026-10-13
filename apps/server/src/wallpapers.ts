import { Hono } from "hono";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { config } from "./config";
import { thumbnail } from "./thumbs";

type Entry = { id: string; name: string; file: string; credit?: string; source?: string; addedAt?: number };

const base = join(config.dataDir, "wallpapers");
const dirs = { r: join(base, "rendered"), u: join(base, "user") } as const;
for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });

function readIndex(kind: "r" | "u"): Entry[] {
  const file = join(dirs[kind], "index.json");
  if (!existsSync(file)) return [];
  try {
    return (JSON.parse(readFileSync(file, "utf8")) as Entry[]).filter((e) => existsSync(join(dirs[kind], e.file)));
  } catch {
    return [];
  }
}

function writeIndex(kind: "r" | "u", entries: Entry[]) {
  writeFileSync(join(dirs[kind], "index.json"), JSON.stringify(entries, null, 2));
}

function find(kind: string, id: string): { entry: Entry; path: string } | null {
  if (kind !== "r" && kind !== "u") return null;
  const entry = readIndex(kind).find((e) => e.id === id);
  if (!entry) return null;
  const path = join(dirs[kind], basename(entry.file));
  return existsSync(path) ? { entry, path } : null;
}

function sniff(bytes: Uint8Array): string | null {
  const hex = Buffer.from(bytes.subarray(0, 12)).toString("hex");
  if (hex.startsWith("ffd8ff")) return "jpg";
  if (hex.startsWith("89504e47")) return "png";
  if (hex.startsWith("52494646") && hex.slice(16, 24) === "57454250") return "webp";
  if (hex.slice(8, 24) === "6674797061766966") return "avif";
  return null;
}

const MIME: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", avif: "image/avif" };

function save(bytes: Uint8Array, name: string, source: string): Entry {
  const ext = sniff(bytes);
  if (!ext) throw new Error("only JPEG, PNG, WebP or AVIF images");
  const id = crypto.randomUUID().slice(0, 12);
  const file = `${id}.${ext}`;
  writeFileSync(join(dirs.u, file), bytes);
  const entry: Entry = { id, name: name.slice(0, 80) || "Wallpaper", file, source, addedAt: Date.now() };
  writeIndex("u", [entry, ...readIndex("u")]);
  return entry;
}

const view = (kind: "r" | "u") => (e: Entry) => ({
  id: `${kind}:${e.id}`,
  name: e.name,
  credit: e.credit ?? null,
  source: e.source ?? null,
  url: `/api/wallpapers/image/${kind}/${e.id}`,
  thumb: `/api/wallpapers/thumb/${kind}/${e.id}`,
});

export const wallpapers = new Hono();

wallpapers.get("/", (c) => c.json({ rendered: readIndex("r").map(view("r")), user: readIndex("u").map(view("u")) }));

wallpapers.get("/image/:kind/:id", (c) => {
  const hit = find(c.req.param("kind"), c.req.param("id"));
  if (!hit) return c.json({ error: "not found" }, 404);
  const ext = hit.path.split(".").pop()!;
  return new Response(Bun.file(hit.path), { headers: { "content-type": MIME[ext] ?? "application/octet-stream", "cache-control": "private, max-age=31536000, immutable" } });
});

wallpapers.get("/thumb/:kind/:id", async (c) => {
  const hit = find(c.req.param("kind"), c.req.param("id"));
  if (!hit) return c.json({ error: "not found" }, 404);
  const out = await thumbnail(hit.path, 480);
  if (!out) return c.json({ error: "thumbnail failed" }, 500);
  return new Response(Bun.file(out), { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=31536000, immutable" } });
});

wallpapers.post("/upload", async (c) => {
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.length > 80_000_000) return c.json({ error: "image is larger than 80 MB" }, 413);
  try {
    return c.json(view("u")(save(bytes, c.req.query("name") ?? "Upload", "upload")));
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

wallpapers.delete("/user/:id", (c) => {
  const entries = readIndex("u");
  const entry = entries.find((e) => e.id === c.req.param("id"));
  if (!entry) return c.json({ error: "not found" }, 404);
  rmSync(join(dirs.u, basename(entry.file)), { force: true });
  writeIndex("u", entries.filter((e) => e.id !== entry.id));
  return c.json({ ok: true });
});

const WH = "https://wallhaven.cc/api/v1";

wallpapers.get("/wallhaven", async (c) => {
  const params = new URLSearchParams({
    q: c.req.query("q") || "space",
    categories: "110",
    purity: "100",
    atleast: "1920x1080",
    ratios: "16x9,16x10,21x9",
    sorting: ["relevance", "toplist", "date_added", "random", "views", "favorites"].includes(c.req.query("sorting") ?? "") ? c.req.query("sorting")! : "relevance",
    page: String(Math.max(1, Number(c.req.query("page") ?? 1))),
  });
  if (params.get("sorting") === "toplist") params.set("topRange", "1y");
  const res = await fetch(`${WH}/search?${params}`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) return c.json({ error: `wallhaven: ${res.status}` }, 502);
  const data = (await res.json()) as {
    data: { id: string; thumbs: { large: string; original: string }; resolution: string; path: string; colors: string[] }[];
    meta: { current_page: number; last_page: number };
  };
  return c.json({
    page: data.meta.current_page,
    lastPage: data.meta.last_page,
    items: data.data.map((w) => ({ id: w.id, thumb: w.thumbs.large, resolution: w.resolution, colors: w.colors })),
  });
});

wallpapers.post("/wallhaven/:id", async (c) => {
  const id = c.req.param("id");
  if (!/^[a-z0-9]{4,10}$/i.test(id)) return c.json({ error: "bad id" }, 400);
  const existing = readIndex("u").find((e) => e.source === `wallhaven:${id}`);
  if (existing) return c.json(view("u")(existing));
  const meta = await fetch(`${WH}/w/${id}`, { signal: AbortSignal.timeout(10_000) });
  if (!meta.ok) return c.json({ error: `wallhaven: ${meta.status}` }, 502);
  const { data } = (await meta.json()) as { data: { path: string; resolution: string; purity: string } };
  if (data.purity !== "sfw") return c.json({ error: "only SFW wallpapers" }, 400);
  if (!/^https:\/\/w\.wallhaven\.cc\//.test(data.path)) return c.json({ error: "unexpected image host" }, 502);
  const img = await fetch(data.path, { signal: AbortSignal.timeout(60_000) });
  if (!img.ok) return c.json({ error: `download failed: ${img.status}` }, 502);
  try {
    return c.json(view("u")(save(new Uint8Array(await img.arrayBuffer()), `Wallhaven ${id}`, `wallhaven:${id}`)));
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});
