import { Hono } from "hono";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config";

const dir = join(config.dataDir, "favicons");
mkdirSync(dir, { recursive: true });

const SAFE = { "content-security-policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'", "x-content-type-options": "nosniff" };

const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36";

async function get(url: string) {
  return fetch(url, { headers: { "user-agent": UA }, redirect: "follow", signal: AbortSignal.timeout(6000) });
}

async function discover(page: URL): Promise<{ type: string; body: ArrayBuffer } | null> {
  const candidates: string[] = [];
  try {
    const res = await get(page.toString());
    const html = (await res.text()).slice(0, 200_000);
    const links = [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]);
    const pick = (re: RegExp) =>
      links
        .filter((l) => re.test(l))
        .map((l) => l.match(/href\s*=\s*["']([^"']+)["']/i)?.[1])
        .filter(Boolean) as string[];
    candidates.push(...pick(/rel\s*=\s*["'][^"']*apple-touch-icon/i), ...pick(/rel\s*=\s*["'][^"']*\bicon\b/i));
    page = new URL(res.url);
  } catch {}
  candidates.push("/favicon.svg", "/favicon.ico", "/favicon.png");
  for (const href of candidates) {
    try {
      const res = await get(new URL(href, page).toString());
      const type = res.headers.get("content-type") ?? "";
      if (!res.ok || !/^image\//.test(type)) continue;
      const body = await res.arrayBuffer();
      if (body.byteLength > 50 && body.byteLength < 2_000_000) return { type, body };
    } catch {}
  }
  return null;
}

export const favicon = new Hono();

favicon.get("/", async (c) => {
  let page: URL;
  try {
    page = new URL(c.req.query("url") ?? "");
    if (!/^https?:$/.test(page.protocol)) throw new Error();
  } catch {
    return c.text("bad url", 400);
  }
  const key = new Bun.CryptoHasher("sha1").update(page.origin).digest("hex");
  const file = join(dir, key);
  if (existsSync(file + ".json")) {
    const meta = JSON.parse(readFileSync(file + ".json", "utf8")) as { type: string | null; at: number };
    if (meta.type) return new Response(readFileSync(file), { headers: { ...SAFE, "content-type": meta.type, "cache-control": "private, max-age=86400" } });
    if (Date.now() - meta.at < 86_400_000) return c.text("no icon", 404);
  }
  const found = await discover(page);
  writeFileSync(file + ".json", JSON.stringify({ type: found?.type ?? null, at: Date.now() }));
  if (!found) return c.text("no icon", 404);
  writeFileSync(file, new Uint8Array(found.body));
  return new Response(found.body, { headers: { ...SAFE, "content-type": found.type, "cache-control": "private, max-age=86400" } });
});
