import { mkdirSync } from "node:fs";
import { hostname } from "node:os";
import { join, resolve } from "node:path";

const env = process.env;

export type Root = { id: string; name: string; path: string; icon: string };

function parseRoots(raw: string | undefined, dataDir: string): Root[] {
  if (!raw) return [{ id: "home", name: "Home", path: join(dataDir, "home"), icon: "home" }];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const [id, name, path, icon] = entry.split(":");
      return { id, name, path, icon: icon || "folder" };
    });
}

const port = Number(env.PORT ?? 3000);
const dataDir = resolve(env.SPACE_DATA ?? "data");
const explicitOrigin = (env.SPACE_ORIGIN ?? "").replace(/\/+$/, "");

export const config = {
  port,
  demo: env.SPACE_DEMO === "1",
  dataDir,
  webDist: resolve(env.SPACE_WEB_DIST ?? "../web/dist"),
  catalog: resolve(env.SPACE_CATALOG ?? "../../catalog/apps.yaml"),
  hostName: (env.SPACE_HOST_NAME || hostname().split(".")[0] || "local").trim(),
  publicOrigin: explicitOrigin || `http://localhost:${port}`,
  hasExplicitOrigin: Boolean(explicitOrigin),
  privateDomain: (env.SPACE_PRIVATE_DOMAIN ?? "").replace(/^\.+/, "").trim(),
  dockerNetwork: (env.SPACE_DOCKER_NETWORK ?? "").trim(),
  secureCookies: explicitOrigin.startsWith("https://"),
  trustCloudflare: env.SPACE_TRUST_CF === "1",
  dockerSocket: env.DOCKER_SOCKET ?? "/var/run/docker.sock",
  homelabDir: resolve(env.SPACE_HOMELAB ?? join(dataDir, "stacks")),
  vmDir: resolve(env.SPACE_VM_DIR ?? join(dataDir, "vms")),
  hostExec: (env.SPACE_HOST_EXEC ?? "local") as "nsenter" | "local",
  shellUser: (env.SPACE_SHELL_USER ?? "").trim(),
  fileOwner: { uid: Number(env.SPACE_FILE_UID ?? 1000), gid: Number(env.SPACE_FILE_GID ?? 1000) },
  roots: parseRoots(env.SPACE_ROOTS, dataDir),
  machinesConfig: (env.SPACE_MACHINES ?? "").trim(),
  prometheus: env.SPACE_PROMETHEUS ?? "",
  sessionDays: 30,
};

mkdirSync(config.dataDir, { recursive: true });

export function originAllowed(origin: string | undefined, hostHeader: string | undefined): boolean {
  if (!origin) return true;
  if (config.hasExplicitOrigin) return origin === config.publicOrigin;
  try {
    const parsed = new URL(origin);
    if (hostHeader && parsed.host === hostHeader) return true;
    if (env.NODE_ENV !== "production" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) return true;
  } catch {}
  return false;
}

export function hostCommand(argv: string[]): string[] {
  if (config.hostExec === "nsenter") return ["nsenter", "-t", "1", "-m", "-u", "-i", "-n", "-p", "--", ...argv];
  return argv;
}
