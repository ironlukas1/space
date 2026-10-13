import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

const env = process.env;

export type Root = { id: string; name: string; path: string; icon: string };

function parseRoots(raw: string | undefined): Root[] {
  if (!raw) return [{ id: "home", name: "Home", path: resolve("data/home"), icon: "home" }];
  return raw.split(",").map((entry) => {
    const [id, name, path, icon] = entry.split(":");
    return { id, name, path, icon: icon || "folder" };
  });
}

export const config = {
  port: Number(env.PORT ?? 3000),
  dataDir: resolve(env.SPACE_DATA ?? "data"),
  webDist: resolve(env.SPACE_WEB_DIST ?? "../web/dist"),
  catalog: resolve(env.SPACE_CATALOG ?? "../../catalog/apps.yaml"),
  publicOrigin: env.SPACE_ORIGIN ?? "http://localhost:5173",
  secureCookies: (env.SPACE_ORIGIN ?? "").startsWith("https://"),
  trustCloudflare: env.SPACE_TRUST_CF === "1",
  dockerSocket: env.DOCKER_SOCKET ?? "/var/run/docker.sock",
  homelabDir: env.SPACE_HOMELAB ?? "/home/admin/homelab",
  hostExec: (env.SPACE_HOST_EXEC ?? "local") as "nsenter" | "local",
  shellUser: env.SPACE_SHELL_USER ?? "ocino",
  fileOwner: { uid: Number(env.SPACE_FILE_UID ?? 1000), gid: Number(env.SPACE_FILE_GID ?? 1000) },
  roots: parseRoots(env.SPACE_ROOTS),
  prometheus: env.SPACE_PROMETHEUS ?? "",
  sessionDays: 30,
};

mkdirSync(config.dataDir, { recursive: true });

export function hostCommand(argv: string[]): string[] {
  if (config.hostExec === "nsenter") return ["nsenter", "-t", "1", "-m", "-u", "-i", "-n", "-p", "--", ...argv];
  return argv;
}
