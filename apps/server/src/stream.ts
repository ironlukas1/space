import type { Context } from "hono";
import { upgradeWebSocket } from "hono/bun";
import { lookup } from "node:dns/promises";
import { config, originAllowed } from "./config";
import { isAuthed } from "./auth";
import { consoleTarget, streamerBin as BIN } from "./vms";

const STUN = process.env.SPACE_STUN ?? "stun.cloudflare.com:3478";
const HIGH_WATER = 2 * 1024 * 1024;

let stunCache: { at: number; addr: string } | null = null;

async function stunAddr() {
  if (stunCache && Date.now() - stunCache.at < 3600_000) return stunCache.addr;
  const [host, port = "3478"] = STUN.split(":");
  const { address } = await lookup(host, { family: 4 });
  stunCache = { at: Date.now(), addr: `${address}:${port}` };
  return stunCache.addr;
}

function frame(type: number, payload: Uint8Array) {
  const out = new Uint8Array(5 + payload.length);
  out[0] = type;
  new DataView(out.buffer).setUint32(1, payload.length);
  out.set(payload, 5);
  return out;
}

export const streamSocket = upgradeWebSocket((c: Context) => {
  const origin = c.req.header("origin");
  const allowed = isAuthed(c) && originAllowed(origin, c.req.header("host"));
  const name = c.req.param("name") ?? "";
  let proc: ReturnType<typeof Bun.spawn<"pipe", "pipe", "inherit">> | null = null;
  let closed = false;
  let dropping = false;
  const pending: Uint8Array[] = [];
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  const toChild = (data: Uint8Array) => {
    if (!proc) return pending.push(data);
    proc.stdin.write(data);
    proc.stdin.flush();
  };

  return {
    async onOpen(_evt, ws) {
      if (!allowed) return ws.close(4401, "unauthorized");
      try {
        const target = await consoleTarget(name);
        if (closed) return;
        const stun = await stunAddr().catch(() => "");
        if (closed) return;
        const argv = [BIN, ...("dbus" in target ? ["--dbus", target.dbus] : ["--vnc", target.vnc]), ...(stun ? ["--stun", stun] : [])];
        const cmd = config.hostExec === "nsenter" ? ["nsenter", "-t", "1", "-n", "--", ...argv] : argv;
        proc = Bun.spawn(cmd, { stdin: "pipe", stdout: "pipe", stderr: "inherit" });
        if (closed) {
          proc.kill();
          return;
        }
        for (const p of pending.splice(0)) toChild(p);
        const raw = ws.raw as unknown as { getBufferedAmount(): number };
        (async () => {
          let buf = new Uint8Array(0);
          for await (const chunk of proc!.stdout) {
            if (closed) break;
            if (buf.length) {
              const merged = new Uint8Array(buf.length + chunk.length);
              merged.set(buf);
              merged.set(chunk, buf.length);
              buf = merged;
            } else buf = chunk;
            let off = 0;
            while (buf.length - off >= 5) {
              const len = new DataView(buf.buffer, buf.byteOffset + off + 1, 4).getUint32(0);
              if (buf.length - off < 5 + len) break;
              const type = buf[off];
              const payload = buf.subarray(off + 5, off + 5 + len);
              off += 5 + len;
              if (type === 1) ws.send(dec.decode(payload));
              else {
                const backlog = raw.getBufferedAmount();
                if (dropping && backlog < HIGH_WATER / 4 && payload[0] === 1) dropping = false;
                if (!dropping && backlog > HIGH_WATER) {
                  dropping = true;
                  toChild(frame(1, enc.encode(JSON.stringify({ t: "idr" }))));
                }
                if (!dropping) ws.send(payload.slice());
              }
            }
            buf = off === buf.length ? new Uint8Array(0) : buf.slice(off);
          }
          if (!closed) ws.close(1000, "stream ended");
        })().catch(() => {
          if (!closed) ws.close(1011, "stream error");
        });
      } catch (e) {
        if (!closed) ws.close(4404, String((e as Error).message).slice(0, 100));
      }
    },
    onMessage(evt) {
      if (closed) return;
      const d = evt.data;
      const bytes = typeof d === "string" ? enc.encode(d) : d instanceof ArrayBuffer ? new Uint8Array(d) : new Uint8Array(d as unknown as ArrayBufferLike);
      toChild(frame(1, bytes));
    },
    onClose() {
      closed = true;
      proc?.kill();
    },
  };
});
