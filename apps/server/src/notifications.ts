import { db } from "./db";
import { containerName, listContainers, streamEvents } from "./docker";
import { catalog } from "./apps";

export type Notification = {
  id: number;
  ts: number;
  source: string;
  level: "info" | "success" | "warning" | "error";
  title: string;
  body: string | null;
  app: string | null;
  read: number;
};

type Listener = (n: Notification) => void;
const listeners = new Set<Listener>();

export function subscribe(fn: Listener) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notify(n: Omit<Notification, "id" | "ts" | "read">) {
  const ts = Date.now();
  const dup = db
    .query("SELECT 1 FROM notifications WHERE source = ? AND title = ? AND body IS ? AND ts > ? LIMIT 1")
    .get(n.source, n.title, n.body ?? null, ts - 10 * 60_000);
  if (dup) return;
  const res = db
    .query("INSERT INTO notifications (ts, source, level, title, body, app) VALUES (?, ?, ?, ?, ?, ?)")
    .run(ts, n.source, n.level, n.title, n.body ?? null, n.app ?? null);
  db.query("DELETE FROM notifications WHERE id NOT IN (SELECT id FROM notifications ORDER BY id DESC LIMIT 500)").run();
  const full: Notification = { ...n, id: Number(res.lastInsertRowid), ts, read: 0, body: n.body ?? null, app: n.app ?? null };
  for (const fn of listeners) fn(full);
}

export function listNotifications(limit = 100): Notification[] {
  return db.query("SELECT * FROM notifications ORDER BY id DESC LIMIT ?").all(limit) as Notification[];
}

export function markAllRead() {
  db.query("UPDATE notifications SET read = 1 WHERE read = 0").run();
}

export function clearNotifications() {
  db.query("DELETE FROM notifications").run();
}

const expectedStops = new Map<string, number>();

export function expectStop(name: string) {
  expectedStops.set(name, Date.now());
}

function appFor(container: string) {
  return catalog().find((a) => a.container === container || a.helpers?.includes(container));
}

export async function watchDocker() {
  const images = new Map<string, string>();
  for (;;) {
    try {
      for (const c of await listContainers()) images.set(containerName(c), c.ImageID);
      await streamEvents(new AbortController().signal, (ev) => {
        const name: string = ev.Actor?.Attributes?.name ?? "";
        const app = appFor(name);
        const label = app?.name ?? name;
        const action: string = ev.Action ?? "";
        if (action === "die") {
          const code = Number(ev.Actor?.Attributes?.exitCode ?? 0);
          const expected = Date.now() - (expectedStops.get(name) ?? 0) < 60_000;
          if (!expected && code !== 0 && code !== 143 && code !== 137) {
            notify({ source: "docker", level: "error", title: `${label} crashed`, body: `${name} exited with code ${code}`, app: app?.id ?? null });
          }
        } else if (action === "oom") {
          notify({ source: "docker", level: "error", title: `${label} ran out of memory`, body: name, app: app?.id ?? null });
        } else if (action.startsWith("health_status: unhealthy")) {
          notify({ source: "docker", level: "warning", title: `${label} is unhealthy`, body: name, app: app?.id ?? null });
        } else if (action === "start") {
          const image = ev.Actor?.Attributes?.image ?? "";
          listContainers()
            .then((all) => {
              const c = all.find((x) => containerName(x) === name);
              if (!c) return;
              const before = images.get(name);
              images.set(name, c.ImageID);
              if (before && before !== c.ImageID) {
                notify({ source: "updates", level: "success", title: `${label} was updated`, body: image, app: app?.id ?? null });
              }
            })
            .catch(() => {});
        }
      });
    } catch (err) {
      console.warn("[space] docker events stream ended:", String(err));
    }
    await Bun.sleep(5000);
  }
}
