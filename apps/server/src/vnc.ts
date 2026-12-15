import type { Context } from "hono";
import { upgradeWebSocket } from "hono/bun";
import type { Socket } from "bun";
import { originAllowed } from "./config";
import { isAuthed } from "./auth";
import { vncSocketPath } from "./vms";

export const vncSocket = upgradeWebSocket((c: Context) => {
  const origin = c.req.header("origin");
  const allowed = isAuthed(c) && originAllowed(origin, c.req.header("host"));
  const name = c.req.param("name") ?? "";
  let sock: Socket | null = null;
  let closed = false;
  const pending: Uint8Array[] = [];

  return {
    async onOpen(_evt, ws) {
      if (!allowed) return ws.close(4401, "unauthorized");
      try {
        const path = await vncSocketPath(name);
        if (closed) return;
        const connected = await Bun.connect({
          unix: path,
          socket: {
            data(_s, data) {
              if (!closed) ws.send(data as unknown as Uint8Array<ArrayBuffer>);
            },
            close() {
              if (!closed) ws.close(1000, "console closed");
            },
            error() {
              if (!closed) ws.close(1011, "console error");
            },
          },
        });
        if (closed) {
          connected.end();
          return;
        }
        sock = connected;
        for (const p of pending.splice(0)) sock.write(p);
      } catch (e) {
        if (!closed) ws.close(4404, String((e as Error).message).slice(0, 100));
      }
    },
    onMessage(evt) {
      if (closed) return;
      const d = evt.data;
      const bytes = typeof d === "string" ? new TextEncoder().encode(d) : d instanceof ArrayBuffer ? new Uint8Array(d) : new Uint8Array(d as unknown as ArrayBufferLike);
      if (sock) sock.write(bytes);
      else pending.push(bytes);
    },
    onClose() {
      closed = true;
      sock?.end();
    },
  };
});
