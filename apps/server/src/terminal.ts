import type { Context } from "hono";
import { upgradeWebSocket } from "hono/bun";
import { config, hostCommand, originAllowed } from "./config";
import { isAuthed } from "./auth";

function shellCommand(): string[] {
  if (config.hostExec === "nsenter") return hostCommand(config.shellUser ? ["su", "-", config.shellUser] : ["bash", "-l"]);
  return [process.env.SHELL || "bash", "-l"];
}

type Session = { proc: ReturnType<typeof Bun.spawn>; term: { write(d: string | Uint8Array): void; resize(c: number, r: number): void; close(): void } };

export const terminalSocket = upgradeWebSocket((c: Context) => {
  const origin = c.req.header("origin");
  const allowed = isAuthed(c) && originAllowed(origin, c.req.header("host"));
  const cols = Math.min(500, Math.max(20, Number(c.req.query("cols") ?? 100)));
  const rows = Math.min(200, Math.max(5, Number(c.req.query("rows") ?? 30)));
  let session: Session | null = null;

  return {
    onOpen(_evt, ws) {
      if (!allowed) {
        ws.close(4401, "unauthorized");
        return;
      }
      const proc = Bun.spawn(shellCommand(), {
        env: { ...process.env, TERM: "xterm-256color", COLORTERM: "truecolor", LANG: process.env.LANG ?? "C.UTF-8" },
        terminal: {
          cols,
          rows,
          data(_t: unknown, data: Uint8Array<ArrayBuffer>) {
            ws.send(data);
          },
        },
      } as Parameters<typeof Bun.spawn>[1]);
      const term = (proc as unknown as { terminal: Session["term"] }).terminal;
      session = { proc, term };
      proc.exited.then((code) => {
        try {
          term.close();
        } catch {}
        ws.close(1000, `exited ${code}`);
      });
    },
    onMessage(evt, _ws) {
      if (!session) return;
      const data = evt.data;
      if (typeof data === "string") {
        if (data.startsWith("\x00{")) {
          try {
            const msg = JSON.parse(data.slice(1));
            if (msg.type === "resize") session.term.resize(Math.max(20, msg.cols | 0), Math.max(5, msg.rows | 0));
          } catch {}
          return;
        }
        session.term.write(data);
      } else {
        session.term.write(new Uint8Array(data as ArrayBuffer));
      }
    },
    onClose() {
      if (!session) return;
      session.proc.kill("SIGHUP");
      try {
        session.term.close();
      } catch {}
      session = null;
    },
  };
});
