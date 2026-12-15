import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, utimesSync } from "node:fs";
import { extname, join } from "node:path";
import { config } from "./config";

const dir = join(config.dataDir, "thumbs");
mkdirSync(dir, { recursive: true });

const IMAGE = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".avif", ".heic", ".heif", ".tif", ".tiff"]);
const VIDEO = new Set([".mp4", ".m4v", ".mkv", ".webm", ".mov", ".avi", ".ts", ".wmv"]);

export function thumbKind(name: string): "image" | "video" | "pdf" | null {
  const ext = extname(name).toLowerCase();
  if (IMAGE.has(ext)) return "image";
  if (VIDEO.has(ext)) return "video";
  if (ext === ".pdf") return "pdf";
  return null;
}

let running = 0;
const waiting: (() => void)[] = [];
const inflight = new Map<string, Promise<string | null>>();

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= 3) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

async function run(argv: string[], timeoutMs = 30_000) {
  const proc = Bun.spawn(argv, { stdout: "ignore", stderr: "pipe" });
  const timer = setTimeout(() => proc.kill(), timeoutMs);
  const code = await proc.exited;
  clearTimeout(timer);
  return code === 0;
}

async function generate(abs: string, out: string, size: number): Promise<boolean> {
  const kind = thumbKind(abs);
  const tmp = `${out}.tmp.jpg`;
  const scale = `scale=${size}:${size}:force_original_aspect_ratio=decrease`;
  let ok = false;
  if (kind === "image") {
    ok = await run(["ffmpeg", "-v", "error", "-y", "-i", abs, "-vf", scale, "-frames:v", "1", "-q:v", "4", tmp]);
  } else if (kind === "video") {
    ok =
      (await run(["ffmpeg", "-v", "error", "-y", "-ss", "8", "-i", abs, "-vf", `thumbnail=40,${scale}`, "-frames:v", "1", "-q:v", "4", tmp], 45_000)) &&
      existsSync(tmp);
    if (!ok) ok = await run(["ffmpeg", "-v", "error", "-y", "-i", abs, "-vf", scale, "-frames:v", "1", "-q:v", "4", tmp], 45_000);
  } else if (kind === "pdf") {
    const prefix = `${out}.tmp`;
    ok = await run(["pdftoppm", "-jpeg", "-jpegopt", "quality=80", "-f", "1", "-l", "1", "-singlefile", "-scale-to", String(size), abs, prefix]);
  }
  if (ok && existsSync(tmp)) {
    renameSync(tmp, out);
    return true;
  }
  rmSync(tmp, { force: true });
  return false;
}

export async function thumbnail(abs: string, size = 320): Promise<string | null> {
  const st = statSync(abs);
  const key = new Bun.CryptoHasher("sha1").update(`${abs}|${st.size}|${st.mtimeMs}|${size}`).digest("hex");
  const out = join(dir, `${key}.jpg`);
  if (existsSync(out)) {
    const now = new Date();
    if (Date.now() - statSync(out).mtimeMs > 86400_000) utimesSync(out, now, now);
    return out;
  }
  if (existsSync(`${out}.fail`)) return null;
  let job = inflight.get(key);
  if (!job) {
    job = slot(async () => {
      const ok = await generate(abs, out, size).catch(() => false);
      if (!ok) Bun.write(`${out}.fail`, "");
      return ok ? out : null;
    }).finally(() => inflight.delete(key));
    inflight.set(key, job);
  }
  return job;
}

const MAX_AGE = 60 * 86400_000;
const MAX_BYTES = 2 * 1024 ** 3;

export function pruneThumbs() {
  const files = readdirSync(dir)
    .map((name) => {
      const path = join(dir, name);
      try {
        const st = statSync(path);
        return { path, size: st.size, mtime: st.mtimeMs, fail: name.endsWith(".fail") };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => a!.mtime - b!.mtime) as { path: string; size: number; mtime: number; fail: boolean }[];
  let total = files.reduce((n, f) => n + f.size, 0);
  const over = total > MAX_BYTES;
  let removed = 0;
  for (const f of files) {
    const stale = Date.now() - f.mtime > (f.fail ? 7 * 86400_000 : MAX_AGE);
    if (!stale && !(over && total > MAX_BYTES * 0.75)) continue;
    rmSync(f.path, { force: true });
    total -= f.size;
    removed++;
  }
  if (removed) console.log(`[space] pruned ${removed} cached thumbnails`);
}

export function startThumbPruning() {
  pruneThumbs();
  setInterval(pruneThumbs, 24 * 3600_000);
}
