import { Hono } from "hono";
import { serveStatic, websocket } from "hono/bun";
import { terminalSocket } from "./terminal";
import { streamSSE } from "hono/streaming";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config";
import { kvGet, kvSet } from "./db";
import { auth, bridgeLanding, csrfGuard, ensureSetupToken, requireAuth } from "./auth";
import { startTraefikSync } from "./traefik";
import { appsView, findApp } from "./apps";
import { containerAction, streamLogs } from "./docker";
import { liveStats } from "./system";
import { hosts, overview } from "./hosts";
import { files } from "./files";
import { versions } from "./versions";
import { wallpapers } from "./wallpapers";
import { favicon } from "./favicon";
import {
  clearNotifications,
  expectStop,
  listNotifications,
  markAllRead,
  notify,
  subscribe,
  watchDocker,
  type Notification,
} from "./notifications";

const app = new Hono();

app.use("/api/*", csrfGuard);
app.route("/api/auth", auth);
app.get("/api/health", (c) => c.json({ ok: true }));
app.get("/api/terminal", terminalSocket);
app.get("/__space_auth", bridgeLanding);

function hookToken(): string {
  let token = kvGet<string>("hookToken");
  if (!token) {
    token = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
    kvSet("hookToken", token);
  }
  return token;
}

app.post("/hooks/:token/:source{alertmanager|uptime|generic}", async (c) => {
  if (c.req.param("token") !== hookToken()) return c.json({ error: "bad token" }, 403);
  const body = await c.req.json().catch(() => ({}));
  const source = c.req.param("source");
  if (source === "alertmanager") {
    for (const alert of body.alerts ?? []) {
      const resolved = alert.status === "resolved";
      notify({
        source: "alertmanager",
        level: resolved ? "success" : alert.labels?.severity === "critical" ? "error" : "warning",
        title: `${resolved ? "Resolved: " : ""}${alert.annotations?.summary ?? alert.labels?.alertname ?? "Alert"}`,
        body: alert.annotations?.description ?? null,
        app: null,
      });
    }
  } else if (source === "uptime") {
    const up = body.heartbeat?.status === 1;
    notify({
      source: "uptime",
      level: up ? "success" : "error",
      title: `${body.monitor?.name ?? "Monitor"} is ${up ? "up" : "down"}`,
      body: body.heartbeat?.msg ?? body.msg ?? null,
      app: null,
    });
  } else {
    notify({ source: "webhook", level: body.level ?? "info", title: String(body.title ?? "Notification"), body: body.body ?? null, app: null });
  }
  return c.json({ ok: true });
});

const api = new Hono();
api.use("*", requireAuth);

api.get("/apps", async (c) => c.json(await appsView()));

api.post("/apps/:id/:action{start|stop|restart}", async (c) => {
  const app = findApp(c.req.param("id"));
  if (!app) return c.json({ error: "unknown app" }, 404);
  const action = c.req.param("action") as "start" | "stop" | "restart";
  const names = [app.container, ...(app.helpers ?? [])];
  const ordered = action === "stop" ? [...names].reverse() : names;
  for (const name of ordered) {
    if (action !== "start") expectStop(name);
    await containerAction(name, action);
  }
  return c.json({ ok: true });
});

api.get("/apps/:id/logs", (c) => {
  const app = findApp(c.req.param("id"));
  if (!app) return c.json({ error: "unknown app" }, 404);
  const container = c.req.query("container") ?? app.container;
  if (![app.container, ...(app.helpers ?? [])].includes(container)) return c.json({ error: "not part of app" }, 400);
  return streamSSE(c, async (stream) => {
    const abort = new AbortController();
    stream.onAbort(() => abort.abort());
    const ping = setInterval(() => stream.writeSSE({ event: "ping", data: "" }), 25_000);
    try {
      await streamLogs(container, { tail: 500, follow: true, signal: abort.signal }, (kind, text) =>
        stream.writeSSE({ event: kind, data: text }),
      );
    } catch (err) {
      if (!abort.signal.aborted) await stream.writeSSE({ event: "error", data: String(err) });
    } finally {
      clearInterval(ping);
    }
  });
});

api.route("/files", files);
api.route("/system/versions", versions);
api.route("/wallpapers", wallpapers);
api.route("/favicon", favicon);

api.get("/notifications", (c) => c.json(listNotifications()));
api.post("/notifications/read", (c) => {
  markAllRead();
  return c.json({ ok: true });
});
api.post("/notifications/clear", (c) => {
  clearNotifications();
  return c.json({ ok: true });
});
api.get("/notifications/stream", (c) =>
  streamSSE(c, async (stream) => {
    const queue: Notification[] = [];
    let wake: (() => void) | null = null;
    const off = subscribe((n) => {
      queue.push(n);
      wake?.();
    });
    let open = true;
    stream.onAbort(() => {
      open = false;
      off();
      wake?.();
    });
    while (open) {
      while (queue.length) await stream.writeSSE({ event: "notification", data: JSON.stringify(queue.shift()) });
      await Promise.race([new Promise<void>((r) => (wake = r)), Bun.sleep(25_000)]);
      wake = null;
      if (open && !queue.length) await stream.writeSSE({ event: "ping", data: "" });
    }
  }),
);
api.get("/hooks", (c) => {
  const base = `http://space:${config.port}/hooks/${hookToken()}`;
  return c.json({ alertmanager: `${base}/alertmanager`, uptime: `${base}/uptime`, generic: `${base}/generic` });
});

api.get("/prefs", (c) => c.json(kvGet("prefs") ?? null));
api.put("/prefs", async (c) => {
  const prefs = await c.req.json();
  if (typeof prefs !== "object" || prefs === null || JSON.stringify(prefs).length > 64_000)
    return c.json({ error: "bad prefs" }, 400);
  kvSet("prefs", prefs);
  return c.json({ ok: true });
});

api.get("/system/live", (c) => c.json(liveStats()));
api.get("/system/hosts", (c) => c.json(hosts()));
api.get("/system/overview", async (c) => {
  const r = await overview(c.req.query("host") ?? "max");
  return c.json(r.body as object, r.status as 200);
});

app.route("/api", api);

if (existsSync(config.webDist)) {
  app.use("/*", serveStatic({ root: config.webDist }));
  app.get("*", serveStatic({ path: join(config.webDist, "index.html") }));
}

ensureSetupToken();
startTraefikSync();
watchDocker();
console.log(`[space] listening on :${config.port}`);

export default { port: config.port, fetch: app.fetch, websocket, idleTimeout: 120 };
