import { Hono, type Context } from "hono";
import { serveStatic, websocket } from "hono/bun";
import { terminalSocket } from "./terminal";
import { streamSSE } from "hono/streaming";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config";
import { demoApi, demoTerminalSocket } from "./demo";
import { kvGet, kvSet } from "./db";
import { auth, bridgeLanding, csrfGuard, ensureSetupToken, requireAuth, safeEqual } from "./auth";
import { startTraefikSync } from "./traefik";
import { appsView, findApp } from "./apps";
import { containerAction, streamLogs } from "./docker";
import { liveStats } from "./system";
import { hosts, overview } from "./hosts";
import { files } from "./files";
import { versions } from "./versions";
import { wallpapers } from "./wallpapers";
import { favicon } from "./favicon";
import { icons } from "./icons";
import { appProject, compose, readProject, saveProject, setWatchtower, validate, watchtowerEnabled, type Project } from "./compose";
import { checkAll, checkApp } from "./updates";
import { appMetrics, hostHistory, topContainers } from "./metrics";
import { exposures, offHosts, setExposure, type Exposure } from "./exposure";
import { allEntities, entityStates, haAction, haConfig, publicHaConfig, saveHaConfig, testHa } from "./ha";
import { machinePower, machines } from "./machines";
import { pinIsSet, setPin, verifyPin } from "./private";
import { minecraftCommand, minecraftStatus } from "./minecraft";
import { startThumbPruning } from "./thumbs";
import { syncTraefik } from "./traefik";
import { createVm, deleteVm, diskSize, dismissJob, hostCapacity, listVms, screenshot, snapshotAction, snapshots, updateVm, vmAction, vmLogin, vmsAvailable } from "./vms";
import { catalogView } from "./vm-catalog";
import { vncSocket } from "./vnc";
import { streamSocket } from "./stream";
import { kumaStatus, syncKuma } from "./kuma";
import { appsInfo } from "./appinfo";
import { findStoreApp, refreshStore, storeView } from "./store";
import { install, installCustom, listJobs, preview, uninstall } from "./store-install";
import { hubSearch, hubTags } from "./hub";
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

const offPage = (host: string) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Turned off</title>
<body style="margin:0;height:100vh;display:grid;place-items:center;background:#05060d;color:#e5e9ff;font:15px system-ui,sans-serif;text-align:center">
<div><div style="font-size:20px;font-weight:600;margin-bottom:6px">${host.replace(/[^a-z0-9.-]/gi, "")} is turned off</div>
<div style="opacity:.6">Its public address was switched off in space. Turn it back on in the app's settings there.</div></div></body>`;

app.use("*", async (c, next) => {
  await next();
  if (!c.res.headers.has("x-content-type-options")) c.res.headers.set("x-content-type-options", "nosniff");
  if (!c.res.headers.has("referrer-policy")) c.res.headers.set("referrer-policy", "same-origin");
  if (!c.res.headers.has("x-frame-options")) c.res.headers.set("x-frame-options", "SAMEORIGIN");
});

app.use("*", async (c, next) => {
  const host = (c.req.header("host") ?? "").split(":")[0];
  if (host && offHosts().has(host)) return c.html(offPage(host), 503);
  return next();
});

app.use("/api/*", csrfGuard);
if (config.demo) {
  app.get("/api/terminal", demoTerminalSocket);
  app.route("/api", demoApi);
} else {
  app.route("/api/auth", auth);
  app.get("/api/health", (c) => c.json({ ok: true }));
}
app.onError((e, c) => {
  const bad = e instanceof SyntaxError;
  if (!bad) console.error("[space]", c.req.method, c.req.path, e);
  return c.json({ error: bad ? "invalid JSON" : e.message || "server error" }, bad ? 400 : 500);
});
if (!config.demo) {
  app.get("/api/terminal", terminalSocket);
  app.get("/api/vms/:name/vnc", vncSocket);
  app.get("/api/vms/:name/stream", streamSocket);
  app.get("/__space_auth", bridgeLanding);
}

function hookToken(): string {
  let token = kvGet<string>("hookToken");
  if (!token) {
    token = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
    kvSet("hookToken", token);
  }
  return token;
}

app.post("/hooks/:token/:source{alertmanager|uptime|generic}", async (c) => {
  if (!safeEqual(c.req.param("token"), hookToken())) return c.json({ error: "bad token" }, 403);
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

api.get("/apps", async (c) => c.json(await appsView(c.req.header("host"))));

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

const fail = (c: Context, e: unknown) => c.json({ error: (e as Error).message ?? String(e) }, 400);
const busy = new Set<string>();

function streamCompose(c: Context, project: Project, steps: string[][]) {
  if (busy.has(project.name)) return c.json({ error: `${project.name} is already busy` }, 409);
  busy.add(project.name);
  return streamSSE(c, async (stream) => {
    const send = (event: string, data: string) => stream.writeSSE({ event, data }).catch(() => {});
    const ping = setInterval(() => send("ping", ""), 20_000);
    let code = 0;
    try {
      for (const args of steps) {
        send("line", `$ docker compose ${args.join(" ")}`);
        code = (await compose(project, args, (l) => send("line", l))).code;
        if (code !== 0) break;
      }
    } catch (e) {
      code = -1;
      send("line", String(e));
    } finally {
      clearInterval(ping);
      busy.delete(project.name);
    }
    await send("done", JSON.stringify({ code }));
  });
}

api.get("/apps/:id/compose", async (c) => {
  try {
    const { project } = await appProject(c.req.param("id"));
    return c.json({ ...readProject(project), project: project.name, services: project.services, watchtower: watchtowerEnabled(project) });
  } catch (e) {
    return fail(c, e);
  }
});

api.post("/apps/:id/compose/validate", async (c) => {
  try {
    const { project } = await appProject(c.req.param("id"));
    const body = await c.req.json<{ compose: string; env: string | null }>();
    return c.json({ error: await validate(project, body.compose, body.env) });
  } catch (e) {
    return fail(c, e);
  }
});

api.put("/apps/:id/compose", async (c) => {
  try {
    const { project } = await appProject(c.req.param("id"));
    const body = await c.req.json<{ compose: string; env: string | null }>();
    const r = await saveProject(project, body);
    return r.ok ? c.json({ ok: true }) : c.json({ error: r.error }, 422);
  } catch (e) {
    return fail(c, e);
  }
});

api.post("/apps/:id/compose/apply", async (c) => {
  try {
    const { project } = await appProject(c.req.param("id"));
    return streamCompose(c, project, [["up", "-d"]]);
  } catch (e) {
    return fail(c, e);
  }
});

api.put("/apps/:id/watchtower", async (c) => {
  try {
    const { project } = await appProject(c.req.param("id"));
    const { enabled } = await c.req.json<{ enabled: boolean }>();
    const r = await saveProject(project, { compose: setWatchtower(project, enabled), env: null });
    if (!r.ok) return c.json({ error: r.error }, 422);
    const out: string[] = [];
    const run = await compose(project, ["up", "-d", project.mainService!], (l) => out.push(l));
    return run.code === 0 ? c.json({ ok: true }) : c.json({ error: out.slice(-6).join("\n") }, 500);
  } catch (e) {
    return fail(c, e);
  }
});

api.get("/apps/:id/updates", async (c) => {
  try {
    return c.json(await checkApp(c.req.param("id"), c.req.query("refresh") === "1"));
  } catch (e) {
    return fail(c, e);
  }
});

api.post("/apps/:id/update", async (c) => {
  try {
    const { project } = await appProject(c.req.param("id"));
    if (!project.services.length) return c.json({ error: "no compose services found" }, 400);
    return streamCompose(c, project, [
      ["pull", ...project.services],
      ["up", "-d", ...project.services],
    ]);
  } catch (e) {
    return fail(c, e);
  }
});

api.get("/store", (c) => c.json(storeView()));
api.get("/store/app", (c) => {
  const app = findStoreApp(c.req.query("key") ?? "");
  return app ? c.json(app) : c.json({ error: "unknown app" }, 404);
});
api.get("/store/preview", async (c) => {
  try {
    return c.json(await preview(c.req.query("key") ?? ""));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});
api.get("/store/jobs", (c) => c.json(listJobs()));
api.post("/store/install", async (c) => {
  const { key } = await c.req.json<{ key?: string }>();
  if (typeof key !== "string" || !findStoreApp(key)) return c.json({ error: "unknown app" }, 400);
  try {
    return c.json(install(key));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});
api.get("/store/hub/search", async (c) => {
  try {
    return c.json(await hubSearch(c.req.query("q") ?? ""));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  }
});
api.get("/store/hub/tags", async (c) => c.json(await hubTags(c.req.query("image") ?? "").catch(() => [])));
api.post("/store/custom/install", async (c) => {
  const body = await c.req.json();
  try {
    return c.json(installCustom(body));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});
api.post("/store/uninstall", async (c) => {
  const { id, purge } = await c.req.json<{ id?: string; purge?: boolean }>();
  if (typeof id !== "string") return c.json({ error: "bad id" }, 400);
  try {
    await uninstall(id, purge === true);
    return c.json({ ok: true });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});
api.post("/store/refresh", (c) => {
  refreshStore().catch(() => {});
  return c.json({ ok: true });
});

api.get("/updates", async (c) => c.json(await checkAll(c.req.query("refresh") === "1")));

api.get("/kuma", (c) => c.json(kumaStatus()));
api.get("/apps-info", async (c) => c.json(await appsInfo()));
api.post("/kuma/sync", async (c) => {
  try {
    return c.json(await syncKuma());
  } catch (e) {
    return fail(c, e);
  }
});

api.get("/apps/:id/metrics", async (c) => {
  try {
    return c.json(await appMetrics(c.req.param("id"), c.req.query("range") ?? "1h"));
  } catch (e) {
    return fail(c, e);
  }
});
api.get("/metrics/containers", async (c) => {
  try {
    return c.json(await topContainers());
  } catch (e) {
    return fail(c, e);
  }
});
api.get("/metrics/host", async (c) => {
  try {
    return c.json(await hostHistory(c.req.query("range") ?? "24h"));
  } catch (e) {
    return fail(c, e);
  }
});

api.get("/exposure", (c) => c.json(exposures()));
api.put("/apps/:id/exposure", async (c) => {
  const { mode } = await c.req.json<{ mode: Exposure }>();
  if (!["public", "space", "off"].includes(mode)) return c.json({ error: "bad mode" }, 400);
  setExposure(c.req.param("id"), mode);
  await syncTraefik();
  return c.json({ ok: true });
});

api.get("/ha", (c) => c.json(publicHaConfig()));
api.put("/ha", async (c) => {
  const body = await c.req.json<{ url?: string; token?: string; entities?: string[] }>();
  try {
    if (body.token !== undefined && body.token !== "") await testHa(body.url ?? haConfig().url, body.token);
    saveHaConfig({
      ...(body.url !== undefined ? { url: body.url } : {}),
      ...(body.token !== undefined ? { token: body.token } : {}),
      ...(body.entities !== undefined ? { entities: body.entities } : {}),
    });
    return c.json(publicHaConfig());
  } catch (e) {
    return fail(c, e);
  }
});
api.get("/ha/entities", async (c) => {
  try {
    return c.json(await allEntities());
  } catch (e) {
    return fail(c, e);
  }
});
api.get("/ha/states", async (c) => {
  try {
    const ids = c.req.query("ids")?.split(",").filter(Boolean) ?? haConfig().entities;
    return c.json(await entityStates(ids));
  } catch (e) {
    return fail(c, e);
  }
});
api.post("/ha/action", async (c) => {
  try {
    const { entity, action } = await c.req.json<{ entity: string; action: "toggle" | "turn_on" | "turn_off" | "press" }>();
    if (typeof entity !== "string" || !entity.includes(".")) throw new Error("bad entity");
    await haAction(entity, action);
    return c.json({ ok: true });
  } catch (e) {
    return fail(c, e);
  }
});

api.get("/machines", async (c) => c.json(await machines()));
api.post("/machines/:id/power", async (c) => {
  try {
    const { on } = await c.req.json<{ on: boolean }>();
    await machinePower(c.req.param("id"), on);
    return c.json({ ok: true });
  } catch (e) {
    return fail(c, e);
  }
});

api.get("/folders/:id/pin", (c) => c.json({ set: pinIsSet(c.req.param("id")) }));
api.post("/folders/:id/verify", async (c) => {
  try {
    const { pin } = await c.req.json<{ pin: string }>();
    return (await verifyPin(c.req.param("id"), String(pin))) ? c.json({ ok: true }) : c.json({ error: "wrong PIN" }, 401);
  } catch (e) {
    return fail(c, e);
  }
});
api.post("/folders/:id/pin", async (c) => {
  try {
    const { pin, current } = await c.req.json<{ pin: string | null; current?: string }>();
    await setPin(c.req.param("id"), pin === null ? null : String(pin), current);
    return c.json({ ok: true });
  } catch (e) {
    return fail(c, e);
  }
});

api.get("/minecraft", async (c) => c.json(await minecraftStatus()));
api.post("/minecraft/command", async (c) => {
  try {
    const { kind, ...args } = await c.req.json<{ kind: string } & Record<string, unknown>>();
    return c.json(await minecraftCommand(kind, args));
  } catch (e) {
    return fail(c, e);
  }
});

const vmGuard = async <T,>(c: Context, fn: () => Promise<T>) => {
  if (!vmsAvailable()) return c.json({ error: "VM storage isn't mounted" }, 503);
  try {
    return c.json((await fn()) ?? { ok: true });
  } catch (e) {
    return fail(c, e);
  }
};

api.get("/vms", (c) => vmGuard(c, listVms));
api.get("/vms/host", (c) => vmGuard(c, hostCapacity));
api.get("/vms/catalog", (c) => c.json(catalogView()));
api.get("/vms/:name/login", (c) => vmGuard(c, () => vmLogin(c.req.param("name"))));
api.post("/vms", async (c) => {
  const body = await c.req.json();
  return vmGuard(c, () => createVm(body));
});
api.post("/vms/:name/:action{start|shutdown|reboot|reset|destroy|suspend|resume|ctrl-alt-del}", (c) =>
  vmGuard(c, async () => {
    await vmAction(c.req.param("name"), c.req.param("action") as Parameters<typeof vmAction>[1]);
    return { ok: true };
  }),
);
api.patch("/vms/:name", async (c) => {
  const body = await c.req.json();
  return vmGuard(c, async () => {
    await updateVm(c.req.param("name"), body);
    return { ok: true };
  });
});
api.delete("/vms/:name", (c) =>
  vmGuard(c, async () => {
    await deleteVm(c.req.param("name"), c.req.query("disks") === "1");
    return { ok: true };
  }),
);
api.post("/vms/:name/dismiss", (c) => {
  dismissJob(c.req.param("name"));
  return c.json({ ok: true });
});
api.get("/vms/:name/disk", (c) => vmGuard(c, () => diskSize(c.req.param("name"))));
api.get("/vms/:name/snapshots", (c) => vmGuard(c, () => snapshots(c.req.param("name"))));
api.post("/vms/:name/snapshots", async (c) => {
  const { action, snapshot } = await c.req.json<{ action: "create" | "apply" | "delete"; snapshot: string }>();
  return vmGuard(c, async () => {
    await snapshotAction(c.req.param("name"), action, snapshot);
    return { ok: true };
  });
});
api.get("/vms/:name/screenshot", async (c) => {
  const path = await screenshot(c.req.param("name"));
  if (!path) return c.body(null, 404);
  return new Response(Bun.file(path), { headers: { "content-type": "image/jpeg", "cache-control": "no-store" } });
});

api.route("/files", files);
api.route("/system/versions", versions);
api.route("/wallpapers", wallpapers);
api.route("/favicon", favicon);
api.route("/icons", icons);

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
  if (typeof prefs !== "object" || prefs === null || Array.isArray(prefs) || JSON.stringify(prefs).length > 64_000)
    return c.json({ error: "bad prefs" }, 400);
  kvSet("prefs", prefs);
  return c.json({ ok: true });
});

api.get("/system/live", (c) => c.json(liveStats()));
api.get("/system/hosts", (c) => c.json(hosts()));
api.get("/system/overview", async (c) => {
  const r = await overview(c.req.query("host") ?? config.hostName);
  return c.json(r.body as object, r.status as 200);
});

if (!config.demo) app.route("/api", api);

if (existsSync(config.webDist)) {
  app.use("*", async (c, next) => {
    await next();
    if (c.res.status !== 200 || c.req.path.startsWith("/api/")) return;
    if (c.req.path.startsWith("/assets/")) c.res.headers.set("cache-control", "public, max-age=31536000, immutable");
    else if (c.res.headers.get("content-type")?.startsWith("text/html")) c.res.headers.set("cache-control", "no-cache");
    else c.res.headers.set("cache-control", "public, max-age=86400");
  });
  app.use("/*", serveStatic({ root: config.webDist }));
  app.get("*", serveStatic({ path: join(config.webDist, "index.html") }));
}

if (config.demo) {
  console.log(`[space] DEMO MODE enabled — listening on :${config.port} (no Docker/host access)`);
} else {
  ensureSetupToken();
  startTraefikSync();
  watchDocker();
  startThumbPruning();
  console.log(`[space] listening on :${config.port}`);
}

export default { port: config.port, fetch: app.fetch, websocket, idleTimeout: 120 };
