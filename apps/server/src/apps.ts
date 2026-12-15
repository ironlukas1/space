import { existsSync, readFileSync, statSync } from "node:fs";
import YAML from "yaml";
import { config } from "./config";
import { installedApps } from "./store";
import { containerName, listContainers, type ContainerSummary } from "./docker";
import { ensureIconIndex, matchDashboardIcon } from "./icons";

export type CatalogApp = {
  id: string;
  name: string;
  category: string;
  description?: string;
  project: string;
  container: string;
  helpers?: string[];
  url?: string;
  private?: { port: number };
  open?: "iframe" | "tab";
  csp?: string;
  icon: string;
};

export type AppState = "running" | "partial" | "stopped" | "restarting" | "missing";

export type AppView = CatalogApp & {
  href: string | null;
  open: "iframe" | "tab";
  state: AppState;
  containers: { name: string; state: string; status: string; image: string }[];
  composeFile: string | null;
};

let cached: { mtime: number; apps: CatalogApp[] } | null = null;

export function catalog(): CatalogApp[] {
  if (!existsSync(config.catalog)) {
    cached = { mtime: 0, apps: [] };
  } else {
    const mtime = statSync(config.catalog).mtimeMs;
    if (!cached || cached.mtime !== mtime) {
      const doc = YAML.parse(readFileSync(config.catalog, "utf8")) as { apps?: CatalogApp[] } | null;
      cached = { mtime, apps: Array.isArray(doc?.apps) ? doc.apps : [] };
    }
  }
  const store = installedApps().map(
    (i): CatalogApp => ({
      id: i.id,
      name: i.name,
      category: i.category,
      description: i.tagline,
      project: `store-${i.id}`,
      container: i.container,
      private: { port: i.port },
      icon: i.icon,
    }),
  );
  const taken = new Set([...cached.apps, ...store].map((a) => a.id));
  return [...cached.apps, ...store, ...discovered.filter((a) => !taken.has(a.id))];
}

// Containers no catalog entry claims become one app per compose project, refreshed on every appsView poll.
let discovered: CatalogApp[] = [];

function discover(containers: ContainerSummary[]): CatalogApp[] {
  const claimed = new Set<string>();
  for (const a of [...cached!.apps, ...installedApps().map((i) => ({ container: i.container, helpers: [] as string[] }))]) {
    [a.container, ...(a.helpers ?? [])].forEach((n) => claimed.add(n));
  }
  const byProject = new Map<string, ContainerSummary[]>();
  for (const c of containers) {
    const project = c.Labels["com.docker.compose.project"];
    if (!project || claimed.has(containerName(c))) continue;
    byProject.set(project, [...(byProject.get(project) ?? []), c]);
  }
  const hostOf = (c: ContainerSummary) => {
    const key = Object.keys(c.Labels).find((k) => /^traefik\.http\.routers\..+\.rule$/.test(k));
    return key ? /Host\(`([^`]+)`\)/.exec(c.Labels[key])?.[1] : undefined;
  };
  return [...byProject].map(([project, cs]): CatalogApp => {
    const main = cs.find(hostOf) ?? cs[0];
    const host = hostOf(main);
    const ordered = [main, ...cs.filter((c) => c !== main)];
    const matched = matchDashboardIcon({
      project,
      containers: ordered.map((c) => ({ name: containerName(c), image: c.Image })),
    });
    const url = host ? `https://${host}` : undefined;
    return {
      id: project,
      name: project.replace(/[-_]+/g, " ").replace(/\b\w/g, (m) => m.toUpperCase()),
      category: "Other",
      description: "Found on the host, not in the catalog yet",
      project,
      container: containerName(main),
      helpers: cs.filter((c) => c !== main).map(containerName),
      url,
      open: "tab",
      icon: matched ?? (url ? `favicon:${url}` : ""),
    };
  });
}

export function privateHost(id: string) {
  return config.privateDomain ? `sp-${id}.${config.privateDomain}` : "";
}

function appState(main: ContainerSummary | undefined, all: (ContainerSummary | undefined)[]): AppState {
  if (!main) return "missing";
  if (main.State === "restarting") return "restarting";
  if (main.State !== "running") return "stopped";
  return all.every((c) => c?.State === "running") ? "running" : "partial";
}

function privateHref(app: CatalogApp, main: ContainerSummary | undefined, reqHost?: string): string | null {
  if (!app.private) return null;
  const host = privateHost(app.id);
  if (host) return `https://${host}`;
  const pubPort = main?.Ports?.find((p) => p.PublicPort && p.PrivatePort === app.private!.port)?.PublicPort ?? app.private.port;
  const hostname = (reqHost ?? new URL(config.publicOrigin).host).replace(/:\d+$/, "");
  return `http://${hostname}:${pubPort}`;
}

export async function appsView(reqHost?: string): Promise<{ apps: AppView[]; others: AppView["containers"] }> {
  const [containers] = await Promise.all([listContainers(), Promise.race([ensureIconIndex(), Bun.sleep(400)])]);
  catalog();
  discovered = discover(containers);
  const byName = new Map(containers.map((c) => [containerName(c), c]));
  const claimed = new Set<string>();
  const apps = catalog().map((app): AppView => {
    const names = [app.container, ...(app.helpers ?? [])];
    names.forEach((n) => claimed.add(n));
    const found = names.map((n) => byName.get(n));
    const main = found[0];
    const href = app.url ?? privateHref(app, main, reqHost);
    return {
      ...app,
      href,
      open: app.open ?? (app.url || (app.private && config.privateDomain) ? "iframe" : "tab"),
      state: appState(main, found),
      containers: names.map((n, i) => ({
        name: n,
        state: found[i]?.State ?? "missing",
        status: found[i]?.Status ?? "not found",
        image: found[i]?.Image ?? "",
      })),
      composeFile: main?.Labels["com.docker.compose.project.config_files"]?.split(",")[0] ?? null,
    };
  });
  const others = containers
    .filter((c) => !claimed.has(containerName(c)))
    .map((c) => ({ name: containerName(c), state: c.State, status: c.Status, image: c.Image }));
  return { apps, others };
}

export function findApp(id: string): CatalogApp | undefined {
  return catalog().find((a) => a.id === id);
}
