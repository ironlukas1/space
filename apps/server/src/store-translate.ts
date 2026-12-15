import { randomBytes } from "node:crypto";
import YAML from "yaml";
import { config } from "./config";
import type { StoreSource } from "./store";

export type Translated = {
  compose: string;
  env: Record<string, string>;
  service: string;
  container: string;
  port: number;
  notes: string[];
};

type Ctx = { source: StoreSource; id: string; dir: string; shared: string; port: number | null };

const UMBREL_VARS = new Set([
  "APP_DATA_DIR", "APP_ID", "APP_SEED", "APP_PASSWORD", "DEVICE_DOMAIN_NAME", "DEVICE_HOSTNAME", "UMBREL_ROOT", "TZ", "APP_DOMAIN",
]);
const CASA_VARS = new Set(["AppID", "PUID", "PGID", "TZ"]);

export const containerFor = (id: string) => `store-${id}`;
export const hostFor = (id: string) => (config.privateDomain ? `sp-${id}.${config.privateDomain}` : config.hostName);

const secret = () => randomBytes(24).toString("hex");

function unknownVars(text: string, known: Set<string>): string[] {
  const own = new Set<string>();
  const found = new Set<string>();
  for (const m of text.matchAll(/\$\$|\$\{([A-Za-z_][A-Za-z_0-9]*)([^}]*)\}|\$([A-Za-z_][A-Za-z_0-9]*)/g)) {
    if (m[0] === "$$") continue;
    const name = m[1] ?? m[3];
    if (m[2] && /^:?[-?+]/.test(m[2])) own.add(name);
    else found.add(name);
  }
  return [...found].filter((v) => !known.has(v) && !own.has(v));
}

function pickPort(compose: any, service: string, hint: number | null): number {
  if (hint) return hint;
  const first = compose.services?.[service]?.ports?.[0];
  const target = typeof first === "object" ? first?.target : String(first ?? "").split("/")[0].split(":").pop();
  const n = Number(target);
  if (!Number.isInteger(n) || n <= 0) throw new Error("couldn't tell which port the web UI uses");
  return n;
}

function attachToNetwork(compose: any, service: string, container: string, port: number) {
  const svc = compose.services[service];
  svc.container_name = container;
  delete svc.network_mode;
  delete svc.ports;
  const net = config.dockerNetwork;
  if (net) {
    const nets = Array.isArray(svc.networks) ? Object.fromEntries(svc.networks.map((n: string) => [n, null])) : (svc.networks ?? {});
    svc.networks = { default: nets.default ?? null, [net]: null, ...nets };
    compose.networks = { ...(compose.networks ?? {}), [net]: { name: net, external: true } };
  } else {
    svc.ports = [`${port}:${port}`];
  }
}

// Umbrel compose files reach sibling services as <app>_<service>_1; Compose names them <project>-<service>-1.
function aliasUmbrelNames(compose: any, id: string) {
  for (const [name, svc] of Object.entries<any>(compose.services)) {
    if (svc.network_mode) continue;
    const nets = Array.isArray(svc.networks) ? Object.fromEntries(svc.networks.map((n: string) => [n, null])) : (svc.networks ?? {});
    const dflt = nets.default ?? {};
    svc.networks = { ...nets, default: { ...dflt, aliases: [...new Set([...(dflt.aliases ?? []), `${id}_${name}_1`])] } };
  }
}

function refuseHostAccess(compose: any, notes: string[]) {
  for (const [name, svc] of Object.entries<any>(compose.services)) {
    if (svc.privileged || svc.pid === "host" || svc.network_mode === "host" || svc.ipc === "host")
      throw new Error(`Service ${name} asks for host-level access (privileged / host network / host pid)`);
    const socket = (svc.volumes ?? []).some((v: any) => String(typeof v === "string" ? v : v.source).includes("docker.sock"));
    if (socket) notes.push(`Service ${name} can control Docker (mounts docker.sock)`);
    if (svc.devices?.length) notes.push(`Service ${name} uses devices: ${svc.devices.join(", ")}`);
  }
}

function stripPorts(compose: any, notes: string[]) {
  const dropped: string[] = [];
  for (const [name, svc] of Object.entries<any>(compose.services)) {
    if (!svc.ports?.length) continue;
    for (const p of svc.ports) dropped.push(typeof p === "object" ? `${p.published ?? ""}:${p.target}` : String(p));
    delete svc.ports;
    void name;
  }
  if (dropped.length) notes.push(`Host ports not published: ${dropped.join(", ")}`);
}

export function translateUmbrel(composeText: string, ctx: Ctx): Translated {
  const bad = unknownVars(composeText, UMBREL_VARS);
  if (bad.length) throw new Error(`Uses variables space can't provide: ${bad.join(", ")}`);
  const compose = YAML.parse(composeText);
  if (!compose?.services) throw new Error("compose file has no services");
  const proxy = compose.services.app_proxy;
  if (!proxy) throw new Error("No app_proxy service (the app serves its own port)");
  const env = Array.isArray(proxy.environment)
    ? Object.fromEntries(proxy.environment.map((e: string) => e.split(/=(.*)/s).slice(0, 2)))
    : (proxy.environment ?? {});
  const host = String(env.APP_HOST ?? "");
  const m = host.match(new RegExp(`^${ctx.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}_(.+)_1$`));
  const service = m?.[1];
  if (!service || !compose.services[service]) throw new Error(`Can't find the web service (APP_HOST=${host})`);
  const port = Number(String(env.APP_PORT ?? "").replace(/\D/g, "")) || ctx.port;
  if (!port) throw new Error("Can't tell which port the web UI uses");
  delete compose.services.app_proxy;
  for (const svc of Object.values<any>(compose.services)) {
    if (svc.depends_on) {
      const dep = svc.depends_on;
      if (Array.isArray(dep)) svc.depends_on = dep.filter((d: string) => d !== "app_proxy");
      else delete dep.app_proxy;
      if (Array.isArray(svc.depends_on) && !svc.depends_on.length) delete svc.depends_on;
    }
  }
  const notes: string[] = [];
  const container = containerFor(ctx.id);
  refuseHostAccess(compose, notes);
  stripPorts(compose, notes);
  aliasUmbrelNames(compose, ctx.id);
  attachToNetwork(compose, service, container, port);
  delete compose.version;
  return {
    compose: YAML.stringify(compose),
    env: {
      APP_ID: ctx.id,
      APP_DATA_DIR: ctx.dir,
      UMBREL_ROOT: ctx.shared,
      DEVICE_DOMAIN_NAME: hostFor(ctx.id),
      DEVICE_HOSTNAME: config.hostName,
      APP_DOMAIN: hostFor(ctx.id),
      APP_SEED: secret(),
      APP_PASSWORD: secret(),
      TZ: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    },
    service,
    container,
    port,
    notes,
  };
}

export function translateCasa(composeText: string, ctx: Ctx): Translated {
  const bad = unknownVars(composeText, CASA_VARS);
  if (bad.length) throw new Error(`Uses variables space can't provide: ${bad.join(", ")}`);
  const compose = YAML.parse(composeText);
  const x = compose?.["x-casaos"];
  const service = String(x?.main ?? "");
  if (!compose?.services?.[service]) throw new Error("Can't find the main service");
  const hint = Number(x.port_map);
  const port = pickPort(compose, service, Number.isInteger(hint) && hint > 0 ? hint : ctx.port);
  const notes: string[] = [];
  const container = containerFor(ctx.id);
  refuseHostAccess(compose, notes);
  stripPorts(compose, notes);
  const mapped = new Set<string>();
  for (const svc of Object.values<any>(compose.services)) {
    delete svc.container_name;
    delete svc.network_mode;
    svc.volumes = (svc.volumes ?? []).map((v: any) => {
      const rewrite = (src: string) => {
        if (/^\/DATA\/AppData\/[^/]+(\/|$)/.test(src)) return src.replace(/^\/DATA\/AppData\/[^/]+/, `${ctx.dir}/data`);
        if (src.startsWith("/DATA/")) {
          mapped.add(src);
          return src.replace(/^\/DATA/, ctx.shared);
        }
        return src;
      };
      if (typeof v === "string") {
        const [src, ...rest] = v.split(":");
        return [rewrite(src), ...rest].join(":");
      }
      return v.source ? { ...v, source: rewrite(v.source) } : v;
    });
    if (!svc.volumes.length) delete svc.volumes;
    delete svc["x-casaos"];
  }
  if (mapped.size) notes.push(`Shared folders are under ${ctx.shared}: ${[...mapped].join(", ")}`);
  attachToNetwork(compose, service, container, port);
  delete compose["x-casaos"];
  delete compose.name;
  return {
    compose: YAML.stringify(compose),
    env: { AppID: ctx.id, PUID: "1000", PGID: "1000", TZ: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" },
    service,
    container,
    port,
    notes,
  };
}

export type CustomRequest = {
  name: string;
  image: string;
  port: number;
  env?: { key: string; value: string }[];
  volumes?: string[];
};

const IMAGE = /^[a-z0-9][a-z0-9._:/@-]*$/i;

export const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

export function translateCustom(req: CustomRequest, ctx: Pick<Ctx, "id" | "dir">): Translated {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(ctx.id)) throw new Error("Pick a name with letters or numbers");
  if (typeof req.image !== "string" || !IMAGE.test(req.image) || req.image.length > 200) throw new Error("That doesn't look like an image name");
  if (!Number.isInteger(req.port) || req.port < 1 || req.port > 65535) throw new Error("Port must be 1-65535");
  const environment: Record<string, string> = {};
  for (const { key, value } of req.env ?? []) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error(`Bad variable name "${key}"`);
    environment[key] = String(value).replace(/\$/g, "$$$$");
  }
  const volumes: string[] = [];
  const seen = new Set<string>();
  for (const [i, path] of (req.volumes ?? []).entries()) {
    if (!/^\/[A-Za-z0-9_./-]*$/.test(path) || path.split("/").includes("..") || path === "/") throw new Error(`Bad volume path "${path}"`);
    if (seen.has(path)) throw new Error(`Volume ${path} listed twice`);
    seen.add(path);
    volumes.push(`${ctx.dir}/data/vol${i + 1}:${path}`);
  }
  const container = containerFor(ctx.id);
  const net = config.dockerNetwork;
  const svc: Record<string, unknown> = {
    image: req.image,
    container_name: container,
    restart: "unless-stopped",
    ...(Object.keys(environment).length ? { environment } : {}),
    ...(volumes.length ? { volumes } : {}),
    ...(net ? { networks: { default: null, [net]: null } } : { ports: [`${req.port}:${req.port}`] }),
  };
  return {
    compose: YAML.stringify({
      services: { app: svc },
      ...(net ? { networks: { [net]: { name: net, external: true } } } : {}),
    }),
    env: {},
    service: "app",
    container,
    port: req.port,
    notes: [],
  };
}
