import { Hono } from "hono";
import { stream } from "hono/streaming";
import {
  appendFileSync,
  chownSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  type Stats,
} from "node:fs";
import { lstat, readdir, realpath, rm, stat } from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { config, type Root } from "./config";
import { thumbKind, thumbnail } from "./thumbs";

const TRASH = ".space-trash";
const UPLOADS = ".space-uploads";
const HIDDEN = new Set([TRASH, UPLOADS]);
const asRoot = typeof process.getuid === "function" && process.getuid() === 0;

class FsError extends Error {
  constructor(
    public status: 400 | 403 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

function root(id: string): Root & { real: string } {
  const r = config.roots.find((x) => x.id === id);
  if (!r) throw new FsError(404, "unknown location");
  if (!existsSync(r.path)) throw new FsError(404, `${r.name} is not available`);
  return { ...r, real: realpathSync(r.path) };
}

function inside(real: string, base: string) {
  return real === base || real.startsWith(base + sep);
}

export function resolveIn(rootId: string, rel: string, mustExist = true): { abs: string; root: ReturnType<typeof root> } {
  const r = root(rootId);
  const abs = resolve(r.real, "." + sep + (rel ?? ""));
  if (!inside(abs, r.real)) throw new FsError(403, "path escapes its location");
  if (mustExist) {
    if (!existsSync(abs)) throw new FsError(404, "not found");
    if (!inside(realpathSync(abs), r.real)) throw new FsError(403, "link points outside its location");
  } else if (!inside(realpathSync(dirname(abs)), r.real)) {
    throw new FsError(403, "path escapes its location");
  }
  return { abs, root: r };
}

function validName(name: string) {
  if (!name || name === "." || name === ".." || name.includes("/") || name.includes("\0") || name.length > 255)
    throw new FsError(400, "invalid name");
  return name;
}

function own(path: string) {
  if (!asRoot) return;
  try {
    chownSync(path, config.fileOwner.uid, config.fileOwner.gid);
  } catch {}
}

function ownTree(path: string) {
  if (!asRoot) return;
  own(path);
  try {
    if (lstatSync(path).isDirectory()) for (const e of readdirSync(path)) ownTree(join(path, e));
  } catch {}
}

function freeName(dir: string, name: string) {
  if (!existsSync(join(dir, name))) return name;
  const ext = extname(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  for (let i = 1; ; i++) {
    const candidate = `${stem} (${i})${ext}`;
    if (!existsSync(join(dir, candidate))) return candidate;
  }
}

function entry(dir: string, name: string) {
  const full = join(dir, name);
  let st: Stats;
  let link = false;
  try {
    const l = lstatSync(full);
    link = l.isSymbolicLink();
    st = link ? statSync(full) : l;
  } catch {
    return { name, type: "broken" as const, size: 0, mtime: 0, link: true };
  }
  return {
    name,
    type: st.isDirectory() ? ("dir" as const) : ("file" as const),
    size: st.isDirectory() ? 0 : st.size,
    mtime: st.mtimeMs,
    link,
  };
}

async function entryAsync(dir: string, name: string) {
  const full = join(dir, name);
  let st: Stats;
  let link = false;
  try {
    const l = await lstat(full);
    link = l.isSymbolicLink();
    st = link ? await stat(full) : l;
  } catch {
    return { name, type: "broken" as const, size: 0, mtime: 0, link: true };
  }
  return {
    name,
    type: st.isDirectory() ? ("dir" as const) : ("file" as const),
    size: st.isDirectory() ? 0 : st.size,
    mtime: st.mtimeMs,
    link,
  };
}

function moveAcross(from: string, to: string) {
  try {
    renameSync(from, to);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EXDEV") throw err;
    cpSync(from, to, { recursive: true, preserveTimestamps: true });
    rmSync(from, { recursive: true, force: true });
  }
}

const MIME: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
  ".avif": "image/avif", ".svg": "image/svg+xml", ".bmp": "image/bmp", ".ico": "image/x-icon", ".heic": "image/heic",
  ".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm", ".mkv": "video/x-matroska", ".mov": "video/quicktime",
  ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".flac": "audio/flac", ".wav": "audio/wav", ".ogg": "audio/ogg", ".opus": "audio/ogg",
  ".pdf": "application/pdf", ".json": "application/json", ".txt": "text/plain", ".md": "text/markdown",
};

export function mimeOf(name: string) {
  return MIME[extname(name).toLowerCase()] ?? "application/octet-stream";
}

export const files = new Hono();

files.onError((err, c) => {
  if (err instanceof FsError) return c.json({ error: err.message }, err.status);
  const code = (err as NodeJS.ErrnoException).code;
  if (code === "EACCES" || code === "EPERM") return c.json({ error: "permission denied" }, 403);
  if (code === "ENOENT") return c.json({ error: "not found" }, 404);
  if (code === "EEXIST" || code === "ENOTEMPTY") return c.json({ error: "already exists" }, 409);
  console.error("[files]", err);
  return c.json({ error: String((err as Error).message ?? err) }, 500);
});

files.get("/roots", (c) =>
  c.json(config.roots.map((r) => ({ id: r.id, name: r.name, icon: r.icon, available: existsSync(r.path) }))),
);

files.get("/list", (c) => {
  const { abs } = resolveIn(c.req.query("root")!, c.req.query("path") ?? "");
  const showHidden = c.req.query("hidden") === "1";
  const names = readdirSync(abs).filter((n) => !HIDDEN.has(n) && (showHidden || !n.startsWith(".")));
  return c.json({ entries: names.map((n) => entry(abs, n)) });
});

files.get("/raw", async (c) => {
  const { abs } = resolveIn(c.req.query("root")!, c.req.query("path") ?? "");
  const st = statSync(abs);
  if (st.isDirectory()) throw new FsError(400, "is a directory");
  const name = basename(abs);
  const headers: Record<string, string> = {
    "content-type": mimeOf(name),
    "accept-ranges": "bytes",
    "cache-control": "private, max-age=60",
    "content-disposition": `${c.req.query("download") ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(name)}`,
    "x-content-type-options": "nosniff",
  };
  if (mimeOf(name) !== "application/pdf")
    headers["content-security-policy"] = "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'";
  const range = c.req.header("range")?.match(/^bytes=(\d*)-(\d*)$/);
  const file = Bun.file(abs);
  if (range && st.size > 0) {
    let start = range[1] ? Number(range[1]) : st.size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : st.size - 1;
    start = Math.max(0, start);
    end = Math.min(end, st.size - 1);
    if (start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${st.size}` } });
    return new Response(file.slice(start, end + 1), {
      status: 206,
      headers: { ...headers, "content-range": `bytes ${start}-${end}/${st.size}`, "content-length": String(end - start + 1) },
    });
  }
  return new Response(file, { headers: { ...headers, "content-length": String(st.size) } });
});

files.get("/thumb", async (c) => {
  const { abs } = resolveIn(c.req.query("root")!, c.req.query("path") ?? "");
  if (!thumbKind(abs)) throw new FsError(400, "no thumbnail for this type");
  const size = Math.min(640, Math.max(64, Number(c.req.query("size")) || 320));
  const out = await thumbnail(abs, size);
  if (!out) throw new FsError(404, "thumbnail failed");
  return new Response(Bun.file(out), { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=604800" } });
});

files.get("/zip", (c) => {
  const rootId = c.req.query("root")!;
  const dirRel = c.req.query("path") ?? "";
  const names = (c.req.queries("name") ?? []).map(validName);
  const { abs: dir } = resolveIn(rootId, dirRel);
  for (const n of names) resolveIn(rootId, join(dirRel, n));
  const label = names.length === 1 ? names[0] : basename(dir) || "files";
  c.header("content-type", "application/zip");
  c.header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(label)}.zip`);
  return stream(c, async (s) => {
    const proc = Bun.spawn(["zip", "-q", "-r", "-", "--", ...names], { cwd: dir, stdout: "pipe", stderr: "ignore" });
    s.onAbort(() => proc.kill());
    for await (const chunk of proc.stdout) await s.write(chunk);
  });
});

files.post("/mkdir", async (c) => {
  const { root: rootId, path, name } = await c.req.json<{ root: string; path: string; name: string }>();
  const { abs: dir } = resolveIn(rootId, path);
  const target = join(dir, validName(name));
  if (existsSync(target)) throw new FsError(409, "already exists");
  mkdirSync(target);
  own(target);
  return c.json({ ok: true });
});

files.post("/rename", async (c) => {
  const { root: rootId, path, name } = await c.req.json<{ root: string; path: string; name: string }>();
  const { abs, root: r } = resolveIn(rootId, path);
  if (abs === r.real) throw new FsError(400, "cannot modify root directory");
  const target = join(dirname(abs), validName(name));
  if (existsSync(target)) throw new FsError(409, "a file with that name already exists");
  renameSync(abs, target);
  return c.json({ ok: true });
});

files.post("/transfer", async (c) => {
  const body = await c.req.json<{ root: string; path: string; names: string[]; toRoot: string; toPath: string; copy: boolean }>();
  const { abs: toDir } = resolveIn(body.toRoot, body.toPath);
  for (const name of body.names.map(validName)) {
    const { abs: from } = resolveIn(body.root, join(body.path, name));
    if (inside(toDir, from)) throw new FsError(400, `can't put ${name} inside itself`);
    const target = join(toDir, freeName(toDir, name));
    if (body.copy) cpSync(from, target, { recursive: true, preserveTimestamps: true });
    else if (dirname(from) === toDir) continue;
    else moveAcross(from, target);
    ownTree(target);
  }
  return c.json({ ok: true });
});

type TrashMeta = { id: string; name: string; from: string; deletedAt: number; size: number; type: "dir" | "file" };

function trashDir(r: ReturnType<typeof root>) {
  const dir = join(r.real, TRASH);
  if (!existsSync(dir)) {
    mkdirSync(dir);
    own(dir);
  }
  return dir;
}

files.post("/trash", async (c) => {
  const { root: rootId, path, names } = await c.req.json<{ root: string; path: string; names: string[] }>();
  for (const name of names.map(validName)) {
    const { abs, root: r } = resolveIn(rootId, join(path ?? "", name));
    if (abs === r.real) throw new FsError(400, "cannot modify root directory");
    const dir = trashDir(r);
    const id = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
    const e = entry(dirname(abs), name);
    renameSync(abs, join(dir, id));
    const meta: TrashMeta = { id, name, from: relative(r.real, dirname(abs)), deletedAt: Date.now(), size: e.size, type: e.type === "dir" ? "dir" : "file" };
    writeFileSync(join(dir, `${id}.json`), JSON.stringify(meta));
  }
  return c.json({ ok: true });
});

function trashList(r: ReturnType<typeof root>): TrashMeta[] {
  const dir = join(r.real, TRASH);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      try {
        return JSON.parse(readFileSync(join(dir, f), "utf8")) as TrashMeta;
      } catch {
        return null;
      }
    })
    .filter((m): m is TrashMeta => !!m && existsSync(join(dir, m.id)))
    .sort((a, b) => b.deletedAt - a.deletedAt);
}

files.get("/trash", (c) => c.json(trashList(root(c.req.query("root")!))));

files.post("/trash/restore", async (c) => {
  const { root: rootId, ids } = await c.req.json<{ root: string; ids: string[] }>();
  const r = root(rootId);
  const dir = join(r.real, TRASH);
  for (const meta of trashList(r).filter((m) => ids.includes(m.id))) {
    const toDir = resolve(r.real, meta.from);
    if (!inside(toDir, r.real)) continue;
    mkdirSync(toDir, { recursive: true });
    renameSync(join(dir, meta.id), join(toDir, freeName(toDir, meta.name)));
    rmSync(join(dir, `${meta.id}.json`), { force: true });
  }
  return c.json({ ok: true });
});

files.post("/trash/empty", async (c) => {
  const { root: rootId, ids } = await c.req.json<{ root: string; ids?: string[] }>();
  const r = root(rootId);
  const dir = join(r.real, TRASH);
  for (const meta of trashList(r).filter((m) => !ids || ids.includes(m.id))) {
    rmSync(join(dir, meta.id), { recursive: true, force: true });
    rmSync(join(dir, `${meta.id}.json`), { force: true });
  }
  return c.json({ ok: true });
});

type Upload = { id: string; root: string; path: string; name: string; size: number; received: number; temp: string; updatedAt: number };
const uploads = new Map<string, Upload>();
const UPLOAD_TTL_MS = 6 * 3600_000;

function sweepUploads() {
  const cutoff = Date.now() - UPLOAD_TTL_MS;
  for (const [id, u] of uploads) {
    if (u.updatedAt < cutoff) {
      try {
        rmSync(u.temp, { force: true });
      } catch {}
      uploads.delete(id);
    }
  }
}
setInterval(sweepUploads, 30 * 60_000);

async function sweepOrphanedUploads() {
  const cutoff = Date.now() - UPLOAD_TTL_MS;
  for (const r of config.roots) {
    try {
      const base = await realpath(r.path);
      const dir = join(base, UPLOADS);
      const names = await readdir(dir);
      for (const name of names) {
        const full = join(dir, name);
        try {
          const st = await lstat(full);
          if (st.isFile() && st.mtimeMs < cutoff) await rm(full, { force: true });
        } catch {}
      }
    } catch {}
  }
}
sweepOrphanedUploads().catch(() => {});

files.post("/upload", async (c) => {
  const { root: rootId, path, name, size } = await c.req.json<{ root: string; path: string; name: string; size: number }>();
  if (!Number.isInteger(size) || size < 0) throw new FsError(400, "invalid size");
  const relName = name.split("/").map(validName).join("/");
  const { abs: dir, root: r } = resolveIn(rootId, path);
  const tmpDir = join(r.real, UPLOADS);
  mkdirSync(tmpDir, { recursive: true });
  const id = crypto.randomUUID();
  const temp = join(tmpDir, id);
  writeFileSync(temp, "");
  uploads.set(id, { id, root: rootId, path: relative(r.real, dir), name: relName, size, received: 0, temp, updatedAt: Date.now() });
  return c.json({ id });
});

files.get("/upload/:id", (c) => {
  const u = uploads.get(c.req.param("id"));
  if (!u) throw new FsError(404, "upload not found");
  return c.json({ received: u.received, size: u.size });
});

files.put("/upload/:id", async (c) => {
  const u = uploads.get(c.req.param("id"));
  if (!u) throw new FsError(404, "upload not found");
  const offset = Number(c.req.query("offset"));
  if (offset !== u.received) return c.json({ error: "offset mismatch", received: u.received }, 409);
  const chunk = new Uint8Array(await c.req.arrayBuffer());
  if (u.received + chunk.length > u.size) throw new FsError(400, "more data than announced");
  appendFileSync(u.temp, chunk);
  u.received += chunk.length;
  u.updatedAt = Date.now();
  return c.json({ received: u.received });
});

files.post("/upload/:id/finish", (c) => {
  const u = uploads.get(c.req.param("id"));
  if (!u) throw new FsError(404, "upload not found");
  if (u.received !== u.size) throw new FsError(400, "upload incomplete");
  const { abs: base, root: r } = resolveIn(u.root, u.path);
  const parts = u.name.split("/");
  let dir = base;
  for (const part of parts.slice(0, -1)) {
    dir = join(dir, part);
    if (!existsSync(dir)) {
      mkdirSync(dir);
      own(dir);
    }
  }
  if (!inside(realpathSync(dir), r.real)) throw new FsError(403, "path escapes its location");
  const target = join(dir, freeName(dir, parts.at(-1)!));
  moveAcross(u.temp, target);
  own(target);
  uploads.delete(u.id);
  return c.json({ ok: true, name: basename(target) });
});

files.delete("/upload/:id", (c) => {
  const u = uploads.get(c.req.param("id"));
  if (u) {
    rmSync(u.temp, { force: true });
    uploads.delete(u.id);
  }
  return c.json({ ok: true });
});

files.get("/text", (c) => {
  const { abs } = resolveIn(c.req.query("root")!, c.req.query("path") ?? "");
  const st = statSync(abs);
  if (st.size > 2_000_000) throw new FsError(400, "file is too large to edit here");
  return c.json({ content: readFileSync(abs, "utf8"), mtime: st.mtimeMs });
});

files.put("/text", async (c) => {
  const { root: rootId, path, content, mtime } = await c.req.json<{ root: string; path: string; content: string; mtime?: number }>();
  const { abs } = resolveIn(rootId, path, false);
  if (mtime && existsSync(abs) && Math.abs(statSync(abs).mtimeMs - mtime) > 1) throw new FsError(409, "the file changed on disk since you opened it");
  const fresh = !existsSync(abs);
  writeFileSync(abs, content);
  if (fresh) own(abs);
  return c.json({ ok: true, mtime: statSync(abs).mtimeMs });
});

let recentCache: { ts: number; items: unknown[] } | null = null;

files.get("/recent", async (c) => {
  if (recentCache && Date.now() - recentCache.ts < 30_000) return c.json(recentCache.items);
  const found: { root: string; path: string; name: string; size: number; mtime: number }[] = [];
  const deadline = Date.now() + 3000;
  for (const r of config.roots.filter((x) => x.id === "home" || x.id === "home2")) {
    if (Date.now() >= deadline) break;
    let base: string;
    try {
      base = await realpath(r.path);
    } catch {
      continue;
    }
    const queue: [string, number][] = [[base, 0]];
    let scanned = 0;
    while (queue.length && scanned < 20_000 && Date.now() < deadline) {
      const [dir, depth] = queue.shift()!;
      let items;
      try {
        items = await readdir(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const d of items) {
        if (scanned >= 20_000 || Date.now() >= deadline) break;
        scanned++;
        const n = d.name;
        if (n.startsWith(".") || n === "node_modules") continue;
        if (d.isDirectory()) {
          if (depth < 4) queue.push([join(dir, n), depth + 1]);
        } else if (d.isFile()) {
          try {
            const st = await lstat(join(dir, n));
            found.push({ root: r.id, path: relative(base, dir), name: n, size: st.size, mtime: st.mtimeMs });
          } catch {}
        } else {
          const e = await entryAsync(dir, n);
          if (e.type === "dir" && !e.link && depth < 4) queue.push([join(dir, n), depth + 1]);
          else if (e.type === "file") found.push({ root: r.id, path: relative(base, dir), name: n, size: e.size, mtime: e.mtime });
        }
      }
    }
  }
  const items = found.sort((a, b) => b.mtime - a.mtime).slice(0, 8);
  recentCache = { ts: Date.now(), items };
  return c.json(items);
});

files.get("/search", async (c) => {
  const rootId = c.req.query("root")!;
  const q = (c.req.query("q") ?? "").toLowerCase().trim();
  if (q.length < 2) return c.json([]);
  const { abs: start, root: r } = resolveIn(rootId, c.req.query("path") ?? "");
  const results: { path: string; name: string; type: string; size: number; mtime: number }[] = [];
  const queue = [start];
  const deadline = Date.now() + 3000;
  let scanned = 0;
  while (queue.length && results.length < 200 && scanned < 60_000 && Date.now() < deadline) {
    const dir = queue.shift()!;
    let items;
    try {
      items = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const d of items) {
      if (results.length >= 200 || scanned >= 60_000 || Date.now() >= deadline) break;
      scanned++;
      const n = d.name;
      if (HIDDEN.has(n) || n === "node_modules" || n === ".git") continue;
      const matched = n.toLowerCase().includes(q);
      if (d.isDirectory()) {
        if (matched) results.push({ ...(await entryAsync(dir, n)), path: relative(r.real, dir), name: n });
        queue.push(join(dir, n));
      } else if (d.isFile() || d.isSymbolicLink()) {
        if (matched) results.push({ ...(await entryAsync(dir, n)), path: relative(r.real, dir), name: n });
      } else {
        const e = await entryAsync(dir, n);
        if (matched) results.push({ ...e, path: relative(r.real, dir), name: n });
        if (e.type === "dir" && !e.link) queue.push(join(dir, n));
      }
    }
  }
  return c.json(results);
});

const SKIP = new Set([...HIDDEN, "node_modules", ".git", ".cache", "proc", "sys"]);

async function searchRoot(r: Root, q: string, limit: number, deadline: number) {
  const base = realpathSync(r.path);
  const out: { root: string; rootName: string; path: string; name: string; type: "dir" | "file" }[] = [];
  const queue = [base];
  let scanned = 0;
  while (queue.length && out.length < limit && scanned < 150_000 && Date.now() < deadline) {
    const dir = queue.shift()!;
    let items;
    try {
      items = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const d of items) {
      scanned++;
      if (SKIP.has(d.name)) continue;
      const isDir = d.isDirectory();
      if (d.name.toLowerCase().includes(q)) out.push({ root: r.id, rootName: r.name, path: relative(base, dir), name: d.name, type: isDir ? "dir" : "file" });
      if (isDir) queue.push(join(dir, d.name));
    }
  }
  return out;
}

files.get("/search-all", async (c) => {
  const q = (c.req.query("q") ?? "").toLowerCase().trim();
  if (q.length < 2) return c.json([]);
  const limit = Math.min(100, Number(c.req.query("limit") ?? 40));
  const deadline = Date.now() + 1500;
  const roots = config.roots.filter((r) => r.id !== "nas" && existsSync(r.path));
  const found = (await Promise.all(roots.map((r) => searchRoot(r, q, limit, deadline)))).flat();
  const score = (f: (typeof found)[number]) => (f.name.toLowerCase().startsWith(q) ? 0 : 1) + f.path.split("/").filter(Boolean).length * 0.1;
  return c.json(found.sort((a, b) => score(a) - score(b)).slice(0, limit));
});
