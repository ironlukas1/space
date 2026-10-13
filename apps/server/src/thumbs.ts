import { existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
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
  if (existsSync(out)) return out;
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
