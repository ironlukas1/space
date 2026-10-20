import { readFileSync, statSync } from "node:fs";
import YAML from "yaml";
import { config } from "./config";
import { installedApps } from "./store";
import { containerName, listContainers, type ContainerSummary } from "./docker";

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
  const mtime = statSync(config.catalog).mtimeMs;
  if (!cached || cached.mtime !== mtime) {
    const doc = YAML.parse(readFileSync(config.catalog, "utf8")) as { apps: CatalogApp[] };
    cached = { mtime, apps: doc.apps };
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
  return [...cached.apps, ...store];
}

export function privateHost(id: string) {
  return `sp-${id}.example.com`;
}

function appState(main: ContainerSummary | undefined, all: (ContainerSummary | undefined)[]): AppState {
  if (!main) return "missing";
  if (main.State === "restarting") return "restarting";
  if (main.State !== "running") return "stopped";
  return all.every((c) => c?.State === "running") ? "running" : "partial";
}

export async function appsView(): Promise<{ apps: AppView[]; others: AppView["containers"] }> {
  const containers = await listContainers();
  const byName = new Map(containers.map((c) => [containerName(c), c]));
  const claimed = new Set<string>();
  const apps = catalog().map((app): AppView => {
    const names = [app.container, ...(app.helpers ?? [])];
    names.forEach((n) => claimed.add(n));
    const found = names.map((n) => byName.get(n));
    const main = found[0];
    return {
      ...app,
      href: app.url ?? (app.private ? `https://${privateHost(app.id)}` : null),
      open: app.open ?? (app.url || app.private ? "iframe" : "tab"),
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
