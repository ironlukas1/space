import { Hono, type Context, type MiddlewareHandler } from "hono";
import { guardedHosts } from "../exposure";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { getConnInfo } from "hono/bun";
import QRCode from "qrcode";
import { timingSafeEqual } from "node:crypto";
import { writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { config, originAllowed } from "../config";
import { db, kvGet, kvSet, kvDelete } from "../db";
import { newSecret, otpauthUri, verifyTotp } from "./totp";

type Account = { name: string; passwordHash: string; totpSecret: string; lastCounter: number };

const COOKIE = "space_session";
const FWD_COOKIE = "space_fwd";

// Cloudflare's published IPv4 ranges (cloudflare.com/ips-v4). Traefik replaces X-Forwarded-For with the TCP peer, so a
// request that hit the origin directly can't pass as Cloudflare and spoof CF-Connecting-IP to dodge the login lockout.
// The static list is the fallback; the live one is fetched at startup and daily.
const CF_FALLBACK = [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20",
  "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
];
const CIDR = /^(\d+\.\d+\.\d+\.\d+)\/(\d|[12]\d|3[0-2])$/;
const toRanges = (list: string[]) =>
  list.map((cidr) => {
    const [ip, bits] = cidr.split("/");
    return { net: ipv4ToInt(ip), mask: Number(bits) ? (~0 << (32 - Number(bits))) >>> 0 : 0 };
  });
let CF_V4 = toRanges(CF_FALLBACK);

export function parseCfList(text: string): string[] | null {
  const list = text.split(/\s+/).filter(Boolean);
  return list.length >= 5 && list.every((l) => CIDR.test(l)) ? list : null;
}

async function refreshCf() {
  try {
    const res = await fetch("https://www.cloudflare.com/ips-v4", { signal: AbortSignal.timeout(10_000) });
    const list = res.ok ? parseCfList(await res.text()) : null;
    if (list) CF_V4 = toRanges(list);
    else console.warn("cloudflare ips-v4: bad response, keeping the current list");
  } catch (e) {
    console.warn("cloudflare ips-v4 fetch failed, keeping the current list:", (e as Error).message);
  }
}
refreshCf();
setInterval(refreshCf, 24 * 3600_000);

function ipv4ToInt(ip: string) {
  return ip.split(".").reduce((n, o) => ((n << 8) | Number(o)) >>> 0, 0);
}

export const fromCloudflare = (ip: string) => /^\d+\.\d+\.\d+\.\d+$/.test(ip) && CF_V4.some((r) => ((ipv4ToInt(ip) & r.mask) >>> 0) === r.net);

export function clientIp(c: Context): string {
  const xff = c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim();
  if (config.trustCloudflare && xff && fromCloudflare(xff)) {
    const cf = c.req.header("cf-connecting-ip");
    if (cf) return cf;
  }
  if (xff) return xff;
  try {
    return getConnInfo(c).remote.address ?? "unknown";
  } catch {
    return "unknown";
  }
}

const sha256 = (s: string) => new Bun.CryptoHasher("sha256").update(s).digest("hex");
const randomToken = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");

export function safeEqual(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function account(): Account | undefined {
  return kvGet<Account>("account");
}

export function ensureSetupToken() {
  const tokenFile = join(config.dataDir, "setup-token.txt");
  if (account()) {
    kvDelete("setupToken");
    rmSync(tokenFile, { force: true });
    return;
  }
  let token = kvGet<string>("setupToken");
  if (!token) {
    token = randomToken();
    kvSet("setupToken", token);
  }
  writeFileSync(tokenFile, token + "\n", { mode: 0o600 });
  console.log(`[space] not set up yet: open ${config.publicOrigin}/?setup=${token}`);
}

const attempts = new Map<string, { fails: number[]; lockedUntil: number }>();
const WINDOW_MS = 5 * 60_000;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60_000;

function lockedFor(ip: string): number {
  const a = attempts.get(ip);
  return a && a.lockedUntil > Date.now() ? a.lockedUntil - Date.now() : 0;
}

function recordFail(ip: string) {
  const now = Date.now();
  const a = attempts.get(ip) ?? { fails: [], lockedUntil: 0 };
  a.fails = a.fails.filter((t) => now - t < WINDOW_MS);
  a.fails.push(now);
  if (a.fails.length >= MAX_FAILS) {
    a.lockedUntil = now + LOCK_MS;
    a.fails = [];
  }
  attempts.set(ip, a);
}

function createSession(c: Context, cookieName = COOKIE) {
  const token = randomToken();
  const now = Date.now();
  const expires = now + config.sessionDays * 86_400_000;
  db.query("INSERT INTO sessions (id, created_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?)").run(
    sha256(token),
    now,
    expires,
    clientIp(c),
    c.req.header("user-agent") ?? null,
  );
  setCookie(c, cookieName, token, {
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: "Lax",
    path: "/",
    maxAge: config.sessionDays * 86_400,
  });
}

export function sessionValid(token: string | undefined): boolean {
  if (!token) return false;
  const row = db.query("SELECT expires_at FROM sessions WHERE id = ?").get(sha256(token)) as {
    expires_at: number;
  } | null;
  return !!row && row.expires_at > Date.now();
}

export function isAuthed(c: Context): boolean {
  return sessionValid(getCookie(c, COOKIE));
}

export const requireAuth: MiddlewareHandler = async (c, next) => {
  if (!isAuthed(c)) return c.json({ error: "unauthorized" }, 401);
  await next();
};

export const csrfGuard: MiddlewareHandler = async (c, next) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    if (c.req.header("x-space") !== "1") return c.json({ error: "missing x-space header" }, 403);
    const origin = c.req.header("origin");
    if (!originAllowed(origin, c.req.header("host"))) return c.json({ error: "bad origin" }, 403);
  }
  await next();
};

export const auth = new Hono();

auth.get("/state", (c) => {
  const acc = account();
  return c.json({
    onboarded: !!acc,
    authed: isAuthed(c),
    name: acc?.name ?? null,
    hostName: config.hostName,
    privateDomain: config.privateDomain || null,
  });
});

auth.post("/setup/begin", async (c) => {
  const { token, name } = await c.req.json<{ token: string; name?: string }>();
  const expected = kvGet<string>("setupToken");
  if (account() || !expected || !safeEqual(token, expected)) return c.json({ error: "invalid setup token" }, 403);
  const secret = newSecret();
  kvSet("pendingTotp", secret);
  const uri = otpauthUri(secret, (name ?? "").trim() || "admin");
  const qr = await QRCode.toString(uri, { type: "svg", margin: 1 });
  return c.json({ secret, uri, qr });
});

auth.post("/setup/finish", async (c) => {
  const body = await c.req.json<{ token: string; name: string; password: string; code: string }>();
  const expected = kvGet<string>("setupToken");
  const secret = kvGet<string>("pendingTotp");
  if (account() || !expected || !safeEqual(body.token, expected) || !secret) return c.json({ error: "invalid setup token" }, 403);
  if (!body.name?.trim()) return c.json({ error: "name required" }, 400);
  if (!body.password || body.password.length < 10) return c.json({ error: "password must be at least 10 characters" }, 400);
  const counter = await verifyTotp(secret, body.code);
  if (counter === null) return c.json({ error: "wrong code, check the authenticator clock" }, 400);
  kvSet("account", {
    name: body.name.trim(),
    passwordHash: await Bun.password.hash(body.password, { algorithm: "argon2id" }),
    totpSecret: secret,
    lastCounter: counter,
  } satisfies Account);
  kvDelete("pendingTotp");
  ensureSetupToken();
  createSession(c);
  return c.json({ ok: true });
});

auth.post("/login", async (c) => {
  const ip = clientIp(c);
  const wait = lockedFor(ip);
  if (wait) return c.json({ error: `too many attempts, try again in ${Math.ceil(wait / 60_000)} min` }, 429);
  recordFail(ip); // reserve the slot before the first await so a parallel burst can't all pass the lock check
  const { password, code } = await c.req.json<{ password: string; code: string }>();
  const acc = account();
  if (!acc) return c.json({ error: "not set up" }, 409);
  const passOk = await Bun.password.verify(password ?? "", acc.passwordHash);
  const counter = passOk ? await verifyTotp(acc.totpSecret, code ?? "", acc.lastCounter) : null;
  if (!passOk || counter === null) {
    console.warn(`[space] failed login from ${ip}`);
    return c.json({ error: "wrong password or code" }, 401);
  }
  kvSet("account", { ...acc, lastCounter: counter });
  attempts.delete(ip);
  db.query("DELETE FROM sessions WHERE expires_at < ?").run(Date.now());
  createSession(c);
  return c.json({ ok: true });
});

auth.post("/logout", (c) => {
  for (const name of [COOKIE, FWD_COOKIE]) {
    const token = getCookie(c, name);
    if (token) db.query("DELETE FROM sessions WHERE id = ?").run(sha256(token));
    if (token || name === COOKIE) deleteCookie(c, name, { path: "/" });
  }
  return c.json({ ok: true });
});

auth.post("/password", requireAuth, async (c) => {
  const { current, next, code } = await c.req.json<{ current: string; next: string; code: string }>();
  const acc = account()!;
  if (!(await Bun.password.verify(current ?? "", acc.passwordHash))) return c.json({ error: "wrong password" }, 401);
  const counter = await verifyTotp(acc.totpSecret, code ?? "", acc.lastCounter);
  if (counter === null) return c.json({ error: "wrong code" }, 401);
  if (!next || next.length < 10) return c.json({ error: "password must be at least 10 characters" }, 400);
  kvSet("account", {
    ...acc,
    lastCounter: counter,
    passwordHash: await Bun.password.hash(next, { algorithm: "argon2id" }),
  });
  const currentToken = getCookie(c, COOKIE);
  if (currentToken) db.query("DELETE FROM sessions WHERE id != ?").run(sha256(currentToken));
  else db.query("DELETE FROM sessions").run();
  return c.json({ ok: true });
});

const PRIVATE_HOST = config.privateDomain
  ? new RegExp(`^sp-[a-z0-9-]+\\.${config.privateDomain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`)
  : null;
const guarded = (host: string) => Boolean(PRIVATE_HOST?.test(host)) || guardedHosts().has(host);
const bridgeTokens = new Map<string, { host: string; expires: number }>();

function sweepAuth() {
  const now = Date.now();
  db.query("DELETE FROM sessions WHERE expires_at < ?").run(now);
  for (const [ip, a] of attempts) {
    a.fails = a.fails.filter((t) => now - t < WINDOW_MS);
    if (a.lockedUntil <= now && a.fails.length === 0) attempts.delete(ip);
  }
  for (const [k, v] of bridgeTokens) {
    if (v.expires < now) bridgeTokens.delete(k);
  }
}
setInterval(sweepAuth, 15 * 60_000);

function originalUrl(c: Context) {
  const host = c.req.header("x-forwarded-host") ?? "";
  const uri = c.req.header("x-forwarded-uri") ?? "/";
  return { host, url: `https://${host}${uri.startsWith("/") ? uri : "/"}` };
}

auth.get("/forward", (c) => {
  const { host, url } = originalUrl(c);
  if (!guarded(host)) return c.text("forbidden", 403);
  if (sessionValid(getCookie(c, FWD_COOKIE))) return c.body(null, 200);
  const accept = c.req.header("accept") ?? "";
  if (c.req.header("x-forwarded-method") !== "GET" || !accept.includes("text/html")) return c.text("unauthorized", 401);
  return c.redirect(`${config.publicOrigin}/api/auth/bridge?rd=${encodeURIComponent(url)}`, 302);
});

auth.get("/bridge", (c) => {
  let target: URL;
  try {
    target = new URL(c.req.query("rd") ?? "");
  } catch {
    return c.text("bad redirect", 400);
  }
  if (target.protocol !== "https:" || !guarded(target.hostname)) return c.text("bad redirect", 400);
  if (!isAuthed(c)) return c.redirect(`/?next=${encodeURIComponent(target.toString())}`, 302);
  const now = Date.now();
  for (const [k, v] of bridgeTokens) if (v.expires < now) bridgeTokens.delete(k);
  const token = randomToken();
  bridgeTokens.set(token, { host: target.hostname, expires: now + 60_000 });
  const back = new URL("/__space_auth", target.origin);
  back.searchParams.set("token", token);
  back.searchParams.set("rd", target.pathname + target.search);
  return c.redirect(back.toString(), 302);
});

export function bridgeLanding(c: Context) {
  const host = (c.req.header("host") ?? "").split(":")[0];
  const token = c.req.query("token") ?? "";
  const entry = bridgeTokens.get(token);
  bridgeTokens.delete(token);
  for (const [k, v] of bridgeTokens) if (v.expires < Date.now()) bridgeTokens.delete(k);
  if (!entry || entry.host !== host || entry.expires < Date.now()) return c.text("link expired, go back and try again", 403);
  createSession(c, FWD_COOKIE);
  const rd = c.req.query("rd") ?? "/";
  return c.redirect(rd.startsWith("/") && !rd.startsWith("//") ? rd : "/", 302);
}

auth.post("/name", requireAuth, async (c) => {
  const { name } = await c.req.json<{ name: string }>();
  if (!name?.trim()) return c.json({ error: "name required" }, 400);
  kvSet("account", { ...account()!, name: name.trim() });
  return c.json({ ok: true });
});
