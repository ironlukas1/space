import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import YAML from "yaml";
import { catalog, privateHost } from "./apps";
import { config } from "./config";
import { exposures } from "./exposure";

const HEADER =
  `# Managed by space (${config.publicOrigin}), regenerated on space startup and every 10 minutes.\n` +
  "# Delete this file to undo everything space added to Traefik.\n";

type Router = { name: string; provider: string; rule: string; service: string; middlewares?: string[] };

async function liveRouters(): Promise<Router[] | null> {
  const api = process.env.SPACE_TRAEFIK_API;
  if (!api) return null;
  try {
    const res = await fetch(`${api}/api/http/routers?per_page=500`, { signal: AbortSignal.timeout(5000) });
    return res.ok ? ((await res.json()) as Router[]) : null;
  } catch {
    return null;
  }
}

function build(routers: Router[]) {
  const middlewares: Record<string, unknown> = {
    "space-embed": {
      headers: {
        customResponseHeaders: {
          "X-Frame-Options": "",
          "Content-Security-Policy": `frame-ancestors ${config.publicOrigin}`,
        },
      },
    },
    "space-auth": {
      forwardAuth: { address: "http://space:3000/api/auth/forward", trustForwardHeader: true },
    },
  };
  const out: Record<string, unknown> = {};
  const services: Record<string, unknown> = {
    "space-bridge": { loadBalancer: { servers: [{ url: "http://space:3000" }] } },
  };

  const exposure = exposures();
  for (const app of catalog()) {
    const mode = app.url ? (exposure[app.id] ?? "public") : "public";
    if (app.url && mode === "off") {
      out[`space-off-${app.id}`] = {
        rule: `Host(\`${new URL(app.url).host}\`)`,
        entryPoints: ["websecure"],
        priority: 1000,
        service: "space-bridge",
        tls: { certResolver: "letsencrypt" },
      };
    } else if (app.url && (mode === "space" || (app.open ?? "iframe") === "iframe")) {
      const host = new URL(app.url).host;
      const rule = `Host(\`${host}\`)`;
      const original = routers.find((r) => r.rule === rule && !r.name.startsWith("space-") && !r.name.startsWith("sp-"));
      if (!original) continue;
      const svc = original.service.includes("@") ? original.service : `${original.service}@${original.provider}`;
      let embedMw = "space-embed";
      if (app.csp) {
        embedMw = `space-embed-${app.id}`;
        middlewares[embedMw] = {
          headers: { customResponseHeaders: { "X-Frame-Options": "", "Content-Security-Policy": `${app.csp}; frame-ancestors ${config.publicOrigin}` } },
        };
      }
      const embed = (app.open ?? "iframe") === "iframe" ? [embedMw] : [];
      out[`space-embed-${app.id}`] = {
        rule,
        entryPoints: ["websecure"],
        priority: 1000,
        middlewares: [...embed, ...(mode === "space" ? ["space-auth"] : []), ...(original.middlewares ?? [])],
        service: svc,
        tls: { certResolver: "letsencrypt" },
      };
      if (mode === "space") {
        out[`space-bridge-${app.id}`] = {
          rule: `Host(\`${host}\`) && Path(\`/__space_auth\`)`,
          entryPoints: ["websecure"],
          priority: 10_000,
          service: "space-bridge",
          tls: { certResolver: "letsencrypt" },
        };
      }
    }
    if (app.private) {
      const host = privateHost(app.id);
      if (!host) continue;
      out[`sp-${app.id}`] = {
        rule: `Host(\`${host}\`)`,
        entryPoints: ["websecure"],
        middlewares: ["space-embed", "space-auth"],
        service: `sp-${app.id}`,
        tls: { certResolver: "letsencrypt" },
      };
      out[`sp-${app.id}-bridge`] = {
        rule: `Host(\`${host}\`) && Path(\`/__space_auth\`)`,
        entryPoints: ["websecure"],
        priority: 10_000,
        service: "space-bridge",
        tls: { certResolver: "letsencrypt" },
      };
      services[`sp-${app.id}`] = { loadBalancer: { servers: [{ url: `http://${app.container}:${app.private.port}` }] } };
    }
  }
  return { http: { middlewares, routers: out, services } };
}

export async function syncTraefik() {
  const dir = process.env.SPACE_TRAEFIK_DIR;
  if (!dir) return;
  if (!existsSync(dir)) return console.warn(`[space] SPACE_TRAEFIK_DIR ${dir} does not exist`);
  const routers = await liveRouters();
  if (!routers) return console.warn("[space] traefik API unreachable, leaving space-routes.yml as is");
  const path = join(dir, "space-routes.yml");
  const text = HEADER + YAML.stringify(build(routers));
  if (existsSync(path) && readFileSync(path, "utf8") === text) return;
  writeFileSync(path, text);
  console.log("[space] traefik routes updated");
}

export function startTraefikSync() {
  syncTraefik();
  setInterval(syncTraefik, 10 * 60_000);
}
