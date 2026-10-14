import { chownSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import YAML, { isMap, isScalar, isSeq } from "yaml";
import { findApp, type CatalogApp } from "./apps";
import { config } from "./config";
import { inspectContainer } from "./docker";

export type Project = { name: string; dir: string; file: string; services: string[]; mainService: string | null };

const WATCHTOWER = "com.centurylinklabs.watchtower.enable";

export async function projectOf(app: CatalogApp): Promise<Project> {
  const info = await inspectContainer(app.container);
  const labels: Record<string, string> = info.Config?.Labels ?? {};
  const file = labels["com.docker.compose.project.config_files"]?.split(",")[0];
  const name = labels["com.docker.compose.project"];
  if (!file || !name) throw new Error(`${app.name} is not a compose project`);
  const abs = resolve(file);
  if (!abs.startsWith(resolve(config.homelabDir) + "/")) throw new Error(`${abs} is outside ${config.homelabDir}`);
  const services = new Set<string>();
  for (const c of [app.container, ...(app.helpers ?? [])]) {
    try {
      const s = (await inspectContainer(c)).Config?.Labels?.["com.docker.compose.service"];
      if (s) services.add(s);
    } catch {}
  }
  return { name, dir: labels["com.docker.compose.project.working_dir"] ?? dirname(abs), file: abs, services: [...services], mainService: labels["com.docker.compose.service"] ?? null };
}

export async function appProject(id: string) {
  const app = findApp(id);
  if (!app) throw new Error("unknown app");
  return { app, project: await projectOf(app) };
}

export function readProject(p: Project) {
  const envPath = join(p.dir, ".env");
  return {
    file: p.file,
    compose: readFileSync(p.file, "utf8"),
    envFile: envPath,
    env: existsSync(envPath) ? readFileSync(envPath, "utf8") : null,
    backups: backups(p.file).length,
  };
}

async function run(argv: string[], cwd: string, onLine?: (line: string) => void, timeoutMs = 600_000) {
  const env = { PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin", HOME: "/root", COMPOSE_PROGRESS: "plain", COMPOSE_ANSI: "never" };
  const proc = Bun.spawn(argv, { cwd, stdout: "pipe", stderr: "pipe", env });
  const timer = setTimeout(() => proc.kill(), timeoutMs);
  let out = "";
  const pump = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder();
    let pending = "";
    for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
      pending += decoder.decode(chunk, { stream: true });
      let i;
      while ((i = pending.indexOf("\n")) >= 0) {
        const line = pending.slice(0, i);
        pending = pending.slice(i + 1);
        out += line + "\n";
        onLine?.(line);
      }
    }
    if (pending) {
      out += pending;
      onLine?.(pending);
    }
  };
  await Promise.all([pump(proc.stdout), pump(proc.stderr)]);
  const code = await proc.exited;
  clearTimeout(timer);
  return { code, out };
}

export async function validate(p: Project, compose: string, env: string | null): Promise<string | null> {
  const stamp = `${process.pid}-${Date.now()}`;
  const tmpCompose = join(p.dir, `.space-check-${stamp}.yml`);
  const tmpEnv = join(p.dir, `.space-check-${stamp}.env`);
  try {
    YAML.parse(compose);
  } catch (e) {
    return `YAML: ${(e as Error).message}`;
  }
  writeFileSync(tmpCompose, compose, { mode: 0o600 });
  const argv = ["docker", "compose", "-p", p.name, "--project-directory", p.dir, "-f", tmpCompose];
  if (env !== null) {
    writeFileSync(tmpEnv, env, { mode: 0o600 });
    argv.push("--env-file", tmpEnv);
  }
  try {
    const r = await run([...argv, "config", "-q"], p.dir, undefined, 30_000);
    return r.code === 0 ? null : r.out.replaceAll(tmpCompose, basename(p.file)).replaceAll(tmpEnv, ".env").trim() || `docker compose config failed (${r.code})`;
  } finally {
    rmSync(tmpCompose, { force: true });
    rmSync(tmpEnv, { force: true });
  }
}

function stamp() {
  return new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
}

function backups(file: string) {
  const dir = dirname(file);
  const base = basename(file);
  return readdirSync(dir)
    .filter((n) => n.startsWith(`${base}.bak-space-`))
    .sort();
}

function writeKeepingOwner(path: string, text: string) {
  const st = existsSync(path) ? statSync(path) : null;
  const tmp = `${path}.space-tmp`;
  writeFileSync(tmp, text, { mode: st ? st.mode & 0o777 : 0o644 });
  if (st) chownSync(tmp, st.uid, st.gid);
  renameSync(tmp, path);
}

function backup(path: string) {
  if (!existsSync(path)) return;
  writeKeepingOwner(`${path}.bak-space-${stamp()}`, readFileSync(path, "utf8"));
  const old = backups(path);
  for (const name of old.slice(0, Math.max(0, old.length - 8))) rmSync(join(dirname(path), name), { force: true });
}

export async function saveProject(p: Project, next: { compose: string; env: string | null }) {
  const error = await validate(p, next.compose, next.env);
  if (error) return { ok: false as const, error };
  const current = readProject(p);
  if (current.compose !== next.compose) {
    backup(p.file);
    writeKeepingOwner(p.file, next.compose);
  }
  if (next.env !== null && current.env !== next.env) {
    backup(current.envFile);
    writeKeepingOwner(current.envFile, next.env);
  }
  return { ok: true as const };
}

export function compose(p: Project, args: string[], onLine: (line: string) => void) {
  return run(["docker", "compose", "-p", p.name, "--project-directory", p.dir, "-f", p.file, ...args], p.dir, onLine);
}

export function watchtowerEnabled(p: Project): boolean {
  if (!p.mainService) return true;
  const doc = YAML.parseDocument(readFileSync(p.file, "utf8"));
  const labels = doc.getIn(["services", p.mainService, "labels"]);
  if (isSeq(labels)) return !labels.items.some((i) => isScalar(i) && String(i.value).replace(/\s/g, "") === `${WATCHTOWER}=false`);
  if (isMap(labels)) return String(labels.get(WATCHTOWER) ?? "true") !== "false";
  return true;
}

export function setWatchtower(p: Project, enabled: boolean): string {
  if (!p.mainService) throw new Error("unknown compose service");
  const doc = YAML.parseDocument(readFileSync(p.file, "utf8"));
  const path = ["services", p.mainService, "labels"];
  let labels = doc.getIn(path);
  if (!labels) {
    if (enabled) return doc.toString();
    doc.setIn(path, doc.createNode([`${WATCHTOWER}=false`]));
    return doc.toString();
  }
  if (isSeq(labels)) {
    labels.items = labels.items.filter((i) => !(isScalar(i) && String(i.value).replace(/\s/g, "").startsWith(`${WATCHTOWER}=`)));
    if (!enabled) labels.items.push(doc.createNode(`${WATCHTOWER}=false`));
  } else if (isMap(labels)) {
    labels.delete(WATCHTOWER);
    if (!enabled) labels.set(WATCHTOWER, "false");
  }
  labels = doc.getIn(path);
  if ((isSeq(labels) || isMap(labels)) && labels.items.length === 0) doc.deleteIn(path);
  return doc.toString();
}
