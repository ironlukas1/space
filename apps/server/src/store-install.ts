import { chownSync, existsSync, lstatSync, mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { findApp } from "./apps";
import { compose, type Project } from "./compose";
import { config } from "./config";
import { customApp, findStoreApp, installedApps, saveInstalled, treeEntries, type StoreApp } from "./store";
import { containerFor, slug, translateCasa, translateCustom, translateUmbrel, type CustomRequest, type Translated } from "./store-translate";
import { syncTraefik } from "./traefik";

const RAW = { umbrel: "getumbrel/umbrel-apps/master", casaos: "IceWhaleTech/CasaOS-AppStore/main" } as const;
const MAX_FILES = 200;
const MAX_FILE = 5_000_000;
const MAX_TOTAL = 30_000_000;

const storeRoot = () => join(config.homelabDir, "store");
const sharedDir = () => join(storeRoot(), "_shared");
const projectDir = (id: string) => join(storeRoot(), id);

export type Job = { key: string; state: "running" | "done" | "error"; lines: string[]; error: string | null; at: number };
const jobs = new Map<string, Job>();

export const listJobs = () => [...jobs.values()];

type Prepared = { translated: Translated; files: { path: string; data: Uint8Array }[] };

async function download(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const data = new Uint8Array(await res.arrayBuffer());
  if (data.length > MAX_FILE) throw new Error(`file too large: ${url}`);
  return data;
}

function safeRelative(rel: string) {
  return rel.length > 0 && !rel.startsWith("/") && rel.split("/").every((p) => p && p !== "." && p !== "..");
}

async function prepare(app: StoreApp): Promise<Prepared> {
  if (app.source === "custom") throw new Error("Custom apps are installed from the Custom app form");
  if (!app.supported) throw new Error(app.reason ?? "Not supported");
  if (!/^[a-z0-9][a-z0-9-]*$/.test(app.id)) throw new Error(`Unsupported app id "${app.id}"`);
  const dir = projectDir(app.id);
  const ctx = { source: app.source, id: app.id, dir, shared: sharedDir(), port: app.port };
  const entries = (await treeEntries(app.source)).filter((e) => e.type === "blob" && (e.mode === "100644" || e.mode === "100755"));

  if (app.source === "casaos") {
    const entry = entries.find((e) => /^Apps\/[^/]+\/docker-compose\.yml$/.test(e.path) && e.path.split("/")[1].toLowerCase() === app.id);
    if (!entry) throw new Error("App folder not found upstream");
    const text = new TextDecoder().decode(await download(`https://raw.githubusercontent.com/${RAW.casaos}/${entry.path}`));
    return { translated: translateCasa(text, ctx), files: [] };
  }

  const prefix = `${app.id}/`;
  const mine = entries.filter((e) => e.path.startsWith(prefix));
  const composeEntry = mine.find((e) => e.path === `${prefix}docker-compose.yml`);
  if (!composeEntry) throw new Error("docker-compose.yml not found upstream");
  const extra = mine.filter((e) => e.path !== composeEntry.path && e.path !== `${prefix}umbrel-app.yml`);
  if (extra.length > MAX_FILES || extra.reduce((n, e) => n + (e.size ?? 0), 0) > MAX_TOTAL) throw new Error("App ships too many files");
  const text = new TextDecoder().decode(await download(`https://raw.githubusercontent.com/${RAW.umbrel}/${composeEntry.path}`));
  const translated = translateUmbrel(text, ctx);
  const files: Prepared["files"] = [];
  for (const e of extra) {
    const rel = e.path.slice(prefix.length);
    if (!safeRelative(rel)) throw new Error(`Unsafe path in app: ${rel}`);
    files.push({ path: rel, data: await download(`https://raw.githubusercontent.com/${RAW.umbrel}/${e.path}`) });
  }
  return { translated, files };
}

function checkFree(app: StoreApp) {
  if (findApp(app.id)) throw new Error(`"${app.id}" is already on your desktop`);
  if (existsSync(projectDir(app.id))) throw new Error(`${projectDir(app.id)} already exists`);
}

export async function preview(key: string) {
  const app = findStoreApp(key);
  if (!app) throw new Error("unknown app");
  const { translated, files } = await prepare(app);
  return {
    compose: translated.compose,
    env: Object.keys(translated.env),
    files: files.map((f) => f.path),
    port: translated.port,
    container: translated.container,
    notes: translated.notes,
    blocked: findApp(app.id) || existsSync(projectDir(app.id)) ? "Already installed or the name is taken" : null,
  };
}

function chownTree(path: string) {
  const st = lstatSync(path);
  if (st.isSymbolicLink()) return;
  try {
    chownSync(path, config.fileOwner.uid, config.fileOwner.gid);
  } catch {}
  if (st.isDirectory()) for (const name of readdirSync(path)) chownTree(join(path, name));
}

function write(path: string, data: string | Uint8Array, mode = 0o644) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data, { mode });
}

async function bindSources(project: Project): Promise<string[]> {
  let json = "";
  const res = await compose(project, ["config", "--format", "json"], (l) => (json += l + "\n"));
  if (res.code) throw new Error(res.out.trim().split("\n").pop() || "compose config failed");
  const doc = JSON.parse(json);
  const out: string[] = [];
  for (const svc of Object.values<any>(doc.services ?? {})) {
    for (const v of svc.volumes ?? []) if (v.type === "bind" && typeof v.source === "string") out.push(v.source);
  }
  return out;
}

async function run(app: StoreApp, job: Job, prep?: Prepared) {
  const log = (line: string) => {
    job.lines.push(line);
    if (job.lines.length > 300) job.lines.shift();
  };
  const dir = projectDir(app.id);
  checkFree(app);
  log("Fetching app files");
  const { translated, files } = prep ?? (await prepare(app));
  const project: Project = { name: `store-${app.id}`, dir, file: join(dir, "docker-compose.yml"), services: [translated.service], mainService: translated.service };
  try {
    log("Writing project");
    for (const f of files) write(join(dir, f.path), f.data);
    write(join(dir, "docker-compose.yml"), translated.compose);
    write(join(dir, ".env"), Object.entries(translated.env).map(([k, v]) => `${k}=${v}`).join("\n") + "\n", 0o600);
    mkdirSync(join(dir, "data"), { recursive: true });
    const roots = [resolve(dir), resolve(sharedDir())];
    const created: string[] = [];
    for (const src of await bindSources(project)) {
      const abs = resolve(src);
      if (roots.some((r) => abs === r || abs.startsWith(r + "/")) && !existsSync(abs)) {
        const first = mkdirSync(abs, { recursive: true });
        if (first) created.push(first);
      }
    }
    chownTree(dir);
    // Only dirs this install created: existing shared data keeps whatever owner its app gave it.
    for (const p of created) if (!p.startsWith(resolve(dir) + "/")) chownTree(p);
    log("Starting containers");
    const up = await compose(project, ["up", "-d", "--remove-orphans"], log);
    if (up.code) throw new Error(up.out.trim().split("\n").slice(-3).join(" ").slice(0, 300) || "docker compose up failed");
  } catch (e) {
    await compose(project, ["down"], () => {}).catch(() => {});
    mkdirSync(join(storeRoot(), ".failed"), { recursive: true });
    if (existsSync(dir)) renameSync(dir, join(storeRoot(), ".failed", `${app.id}-${Date.now()}`));
    throw e;
  }
  saveInstalled([
    ...installedApps().filter((i) => i.id !== app.id),
    {
      id: app.id,
      key: app.key,
      source: app.source,
      name: app.name,
      category: app.category,
      tagline: app.tagline,
      icon: app.icon,
      port: translated.port,
      container: containerFor(app.id),
      dir,
      at: Date.now(),
    },
  ]);
  syncTraefik().catch(() => {});
}

export function install(key: string): Job {
  const app = findStoreApp(key);
  if (!app) throw new Error("unknown app");
  const running = jobs.get(key);
  if (running?.state === "running") return running;
  checkFree(app);
  const job: Job = { key, state: "running", lines: [], error: null, at: Date.now() };
  jobs.set(key, job);
  run(app, job)
    .then(() => {
      job.state = "done";
    })
    .catch((e) => {
      job.state = "error";
      job.error = e instanceof Error ? e.message : String(e);
    });
  return job;
}

export function installCustom(req: CustomRequest): Job {
  if (!req || typeof req !== "object") throw new Error("bad request");
  const id = slug(String(req.name ?? ""));
  const dir = projectDir(id || "x");
  const translated = translateCustom(req, { id, dir });
  const app = customApp({ id, key: `custom:${id}`, source: "custom", name: String(req.name).trim().slice(0, 60) || id, category: "Custom", tagline: req.image, icon: "", port: translated.port, container: translated.container, dir, at: Date.now() });
  const running = jobs.get(app.key);
  if (running?.state === "running") return running;
  checkFree(app);
  const job: Job = { key: app.key, state: "running", lines: [], error: null, at: Date.now() };
  jobs.set(app.key, job);
  run(app, job, { translated, files: [] })
    .then(() => {
      job.state = "done";
    })
    .catch((e) => {
      job.state = "error";
      job.error = e instanceof Error ? e.message : String(e);
    });
  return job;
}

export async function uninstall(id: string, purge: boolean) {
  const item = installedApps().find((i) => i.id === id);
  if (!item) throw new Error("not installed from the store");
  const project: Project = { name: `store-${id}`, dir: item.dir, file: join(item.dir, "docker-compose.yml"), services: [], mainService: null };
  const down = existsSync(project.file) ? await compose(project, ["down", "--remove-orphans"], () => {}) : { code: 0, out: "" };
  if (down.code) throw new Error(down.out.trim().split("\n").pop() || "docker compose down failed");
  if (purge && existsSync(item.dir)) {
    mkdirSync(join(storeRoot(), ".removed"), { recursive: true });
    renameSync(item.dir, join(storeRoot(), ".removed", `${id}-${Date.now()}`));
  }
  saveInstalled(installedApps().filter((i) => i.id !== id));
  jobs.delete(item.key);
  syncTraefik().catch(() => {});
}
