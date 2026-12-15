import { Ban, Crown, Hammer, Play, RotateCw, Save, Send, Square, UserMinus, UserPlus, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { duration } from "../../lib/format";
import { useNotify } from "../../lib/notify";
import { Button, Section, Segmented } from "../ui";

type Status = {
  state: string;
  health: string | null;
  startedAt: string | null;
  motd: string;
  maxPlayers: number;
  whitelistOn: boolean;
  whitelist: string[];
  ops: string[];
  bans: string[];
  responding: boolean;
  players: string[];
  error: string | null;
};

type Line = { cmd: string; out: string; bad?: boolean };

export default function Minecraft() {
  const [s, setS] = useState<Status | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [say, setSay] = useState("");
  const [name, setName] = useState("");
  const [cmd, setCmd] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const logRef = useRef<HTMLDivElement>(null);
  const toast = useNotify((st) => st.toast);

  const load = useCallback(() => api.get<Status>("/minecraft").then(setS).catch(() => {}), []);
  useEffect(() => {
    load();
    const t = setInterval(() => !document.hidden && load(), 5000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => logRef.current?.scrollTo({ top: 1e9 }), [lines]);

  const run = async (kind: string, args: Record<string, unknown> = {}, label = kind) => {
    setBusy(label);
    try {
      const r = await api.post<{ command: string; output: string }>("/minecraft/command", { kind, ...args });
      setLines((l) => [...l.slice(-200), { cmd: r.command, out: r.output || "(no output)" }]);
      load();
      return true;
    } catch (e) {
      setLines((l) => [...l.slice(-200), { cmd: kind === "raw" ? String(args.command) : kind, out: (e as Error).message, bad: true }]);
      return false;
    } finally {
      setBusy(null);
    }
  };

  const power = async (action: "start" | "stop" | "restart") => {
    if (action !== "start" && !confirm(`${action === "stop" ? "Stop" : "Restart"} the Minecraft server? Players will be disconnected.`)) return;
    setBusy(action);
    try {
      await api.post(`/apps/minecraft/${action}`);
      toast({ title: `Minecraft: ${action} done`, level: "success" });
    } catch (e) {
      toast({ title: `Minecraft: ${action} failed`, body: (e as Error).message, level: "error" });
    } finally {
      setBusy(null);
      load();
    }
  };

  if (!s) return <div className="p-6 text-[13px] text-ink-faint">Loading…</div>;
  const running = s.state === "running";
  const up = s.startedAt && running ? duration((Date.now() - Date.parse(s.startedAt)) / 1000) : null;
  const badge = !running ? ["stopped", "bg-white/10 text-ink-dim"] : s.responding ? ["online", "bg-good/15 text-good"] : ["not responding", "bg-bad/15 text-bad"];
  const ok = running && s.responding;

  return (
    <div className="scroll-thin absolute inset-0 overflow-y-auto p-6">
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="text-[20px] font-semibold">Minecraft</h2>
            <span className={`inline-flex h-5 items-center rounded-full px-2 text-[11px] font-medium ${badge[1]}`}>{badge[0]}</span>
          </div>
          <div className="text-[12px] text-ink-faint">
            {s.motd}
            {up && ` · up ${up}`}
            {ok && ` · ${s.players.length}/${s.maxPlayers} players`}
          </div>
        </div>
        {!running ? (
          <Button variant="primary" disabled={!!busy} onClick={() => power("start")}>
            <Play size={14} /> Start
          </Button>
        ) : (
          <>
            <Button disabled={!ok || !!busy} onClick={() => run("save", {}, "save")}>
              <Save size={14} /> {busy === "save" ? "Saving…" : "Save world"}
            </Button>
            <Button disabled={!!busy} onClick={() => power("restart")}>
              <RotateCw size={14} /> Restart
            </Button>
            <Button variant="danger" disabled={!!busy} onClick={() => power("stop")}>
              <Square size={14} /> Stop
            </Button>
          </>
        )}
      </div>

      {running && !s.responding && (
        <div className="mb-5 rounded-xl bg-bad/12 p-3 text-[13px] text-bad">
          The container is up but the game isn't answering RCON{s.error ? ` (${s.error})` : ""}. Controls are disabled; Restart is the way out.
        </div>
      )}

      <Section title={`Online now${ok ? ` · ${s.players.length}` : ""}`}>
        {!ok || !s.players.length ? (
          <div className="text-[13px] text-ink-faint">{ok ? "Nobody is playing." : "Unavailable."}</div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {s.players.map((p) => (
              <div key={p} className="flex items-center gap-2 text-[13px]">
                <span className="flex-1 font-medium">
                  {p} {s.ops.includes(p) && <Crown size={12} className="inline text-warn" />}
                </span>
                <Button variant="ghost" disabled={!!busy} onClick={() => run("kick", { name: p })}>
                  <UserMinus size={14} /> Kick
                </Button>
                <Button variant="ghost" disabled={!!busy} onClick={() => confirm(`Ban ${p}?`) && run("ban", { name: p })}>
                  <Ban size={14} /> Ban
                </Button>
                <Button variant="ghost" disabled={!!busy} onClick={() => run(s.ops.includes(p) ? "deop" : "op", { name: p })}>
                  <Hammer size={14} /> {s.ops.includes(p) ? "Deop" : "Op"}
                </Button>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title={`Whitelist${s.whitelistOn ? "" : " (off)"}`}>
        <div className="mb-3 flex flex-wrap gap-1.5">
          {s.whitelist.map((p) => (
            <span key={p} className="inline-flex items-center gap-1 rounded-full bg-white/[0.09] py-1 pr-1.5 pl-3 text-[12px]">
              {p}
              <button disabled={!ok || !!busy} onClick={() => run("whitelist-remove", { name: p })} className="rounded-full p-0.5 text-ink-dim hover:bg-white/15 hover:text-ink disabled:opacity-40">
                <X size={12} />
              </button>
            </span>
          ))}
          {!s.whitelist.length && <span className="text-[13px] text-ink-faint">Empty.</span>}
        </div>
        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (name.trim() && (await run("whitelist-add", { name: name.trim() }))) setName("");
          }}
        >
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Player name" maxLength={16} className="h-8 flex-1 rounded-lg bg-black/25 px-3 text-[13px] outline-none placeholder:text-ink-faint" />
          <Button type="submit" disabled={!ok || !!busy || !name.trim()}>
            <UserPlus size={14} /> Add
          </Button>
        </form>
        {s.bans.length > 0 && (
          <div className="mt-3 text-[12px] text-ink-faint">
            Banned:{" "}
            {s.bans.map((p) => (
              <button key={p} disabled={!ok || !!busy} onClick={() => run("pardon", { name: p })} title="Pardon" className="mr-2 underline decoration-dotted hover:text-ink disabled:opacity-40">
                {p}
              </button>
            ))}
          </div>
        )}
      </Section>

      <Section title="World">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          {(
            [
              ["time", "Time", ["day", "noon", "night", "midnight"]],
              ["weather", "Weather", ["clear", "rain", "thunder"]],
              ["difficulty", "Difficulty", ["peaceful", "easy", "normal", "hard"]],
            ] as const
          ).map(([kind, label, opts]) => (
            <div key={kind} className="flex items-center gap-2">
              <span className="text-[12px] text-ink-faint">{label}</span>
              <Segmented<string> value="" options={opts.map((o) => ({ value: o, label: o }))} onChange={(v) => ok && run(kind, { value: v })} />
            </div>
          ))}
        </div>
        <form
          className="mt-4 flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (say.trim() && (await run("say", { text: say }))) setSay("");
          }}
        >
          <input value={say} onChange={(e) => setSay(e.target.value)} placeholder="Broadcast a message to everyone…" className="h-8 flex-1 rounded-lg bg-black/25 px-3 text-[13px] outline-none placeholder:text-ink-faint" />
          <Button type="submit" disabled={!ok || !!busy || !say.trim()}>
            <Send size={14} /> Say
          </Button>
        </form>
      </Section>

      <Section title="Console (RCON)">
        <div ref={logRef} className="scroll-thin mb-3 h-44 overflow-y-auto rounded-lg bg-black/35 p-3 font-mono text-[12px] leading-relaxed">
          {!lines.length && <span className="text-ink-faint">Run any server command, e.g. <code>list</code>, <code>gamerule keepInventory true</code>.</span>}
          {lines.map((l, i) => (
            <div key={i}>
              <div className="text-accent">› {l.cmd}</div>
              <div className={`whitespace-pre-wrap ${l.bad ? "text-bad" : "text-ink-dim"}`}>{l.out}</div>
            </div>
          ))}
        </div>
        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (cmd.trim() && (await run("raw", { command: cmd }, "raw"))) setCmd("");
          }}
        >
          <input value={cmd} onChange={(e) => setCmd(e.target.value)} placeholder="/command" spellCheck={false} className="h-8 flex-1 rounded-lg bg-black/25 px-3 font-mono text-[13px] outline-none placeholder:text-ink-faint" />
          <Button type="submit" variant="primary" disabled={!ok || !!busy || !cmd.trim()}>
            Run
          </Button>
        </form>
      </Section>
    </div>
  );
}
