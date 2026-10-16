import { connect } from "node:net";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config";
import { inspectContainer } from "./docker";

const CONTAINER = "minecraft";
const dataDir = () => join(config.homelabDir, "minecraft/data");

function rconPassword() {
  const m = readFileSync(join(dataDir(), ".rcon-cli.env"), "utf8").match(/^password=(.*)$/m);
  if (!m) throw new Error("no RCON password in .rcon-cli.env");
  return m[1].trim();
}

function packet(id: number, type: number, body: string) {
  const b = Buffer.alloc(14 + Buffer.byteLength(body));
  b.writeInt32LE(b.length - 4, 0);
  b.writeInt32LE(id, 4);
  b.writeInt32LE(type, 8);
  b.write(body, 12);
  return b;
}

export function rcon(command: string, timeoutMs = 6000): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = connect({ host: CONTAINER, port: 25575 });
    let buf = Buffer.alloc(0);
    let authed = false;
    const done = (err: Error | null, out = "") => {
      clearTimeout(timer);
      sock.destroy();
      err ? reject(err) : resolve(out);
    };
    const timer = setTimeout(() => done(new Error("server isn't answering (the game thread may be stuck)")), timeoutMs);
    sock.once("connect", () => sock.write(packet(1, 3, rconPassword())));
    sock.on("error", (e) => done(e));
    sock.on("data", (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 4 && buf.length >= 4 + buf.readInt32LE(0)) {
        const len = buf.readInt32LE(0);
        const id = buf.readInt32LE(4);
        const type = buf.readInt32LE(8);
        const body = buf.toString("utf8", 12, 4 + len - 2);
        buf = buf.subarray(4 + len);
        if (type === 2 && !authed) {
          if (id === -1) return done(new Error("RCON password rejected"));
          authed = true;
          sock.write(packet(2, 2, command));
        } else if (authed && type === 0) return done(null, body);
      }
    });
  });
}

const NAME = /^[A-Za-z0-9_.]{1,16}$/;
const names = (file: string) => {
  try {
    return (JSON.parse(readFileSync(join(dataDir(), file), "utf8")) as { name: string }[]).map((p) => p.name);
  } catch {
    return [];
  }
};

function props() {
  try {
    return Object.fromEntries(
      readFileSync(join(dataDir(), "server.properties"), "utf8")
        .split("\n")
        .filter((l) => l && !l.startsWith("#"))
        .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
    );
  } catch {
    return {} as Record<string, string>;
  }
}

export async function minecraftStatus() {
  const info = await inspectContainer(CONTAINER).catch(() => null);
  const p = props();
  const base = {
    state: (info?.State?.Status ?? "missing") as string,
    health: (info?.State?.Health?.Status ?? null) as string | null,
    startedAt: (info?.State?.StartedAt ?? null) as string | null,
    motd: p.motd ?? "",
    maxPlayers: Number(p["max-players"] ?? 0),
    whitelistOn: p["white-list"] === "true",
    whitelist: names("whitelist.json"),
    ops: names("ops.json"),
    bans: names("banned-players.json"),
  };
  if (base.state !== "running") return { ...base, responding: false, players: [] as string[], error: null };
  try {
    const out = await rcon("list", 4000);
    const players = (out.split(":")[1] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    return { ...base, responding: true, players, error: null };
  } catch (e) {
    return { ...base, responding: false, players: [] as string[], error: (e as Error).message };
  }
}

const player = (n: unknown) => {
  if (typeof n !== "string" || !NAME.test(n)) throw new Error("invalid player name");
  return n;
};

const COMMANDS: Record<string, (a: Record<string, any>) => string> = {
  save: () => "save-all flush",
  say: (a) => `say ${String(a.text ?? "").replace(/[\r\n]/g, " ").slice(0, 200)}`,
  kick: (a) => `kick ${player(a.name)}`,
  ban: (a) => `ban ${player(a.name)}`,
  pardon: (a) => `pardon ${player(a.name)}`,
  op: (a) => `op ${player(a.name)}`,
  deop: (a) => `deop ${player(a.name)}`,
  "whitelist-add": (a) => `whitelist add ${player(a.name)}`,
  "whitelist-remove": (a) => `whitelist remove ${player(a.name)}`,
  time: (a) => `time set ${["day", "noon", "night", "midnight"].includes(a.value) ? a.value : "day"}`,
  weather: (a) => `weather ${["clear", "rain", "thunder"].includes(a.value) ? a.value : "clear"}`,
  difficulty: (a) => `difficulty ${["peaceful", "easy", "normal", "hard"].includes(a.value) ? a.value : "normal"}`,
  raw: (a) => String(a.command ?? "").replace(/^\//, "").trim(),
};

export async function minecraftCommand(kind: string, args: Record<string, any>) {
  const build = COMMANDS[kind];
  if (!build) throw new Error("unknown command");
  const command = build(args);
  if (!command) throw new Error("empty command");
  return { command, output: await rcon(command, kind === "save" ? 30_000 : 8000) };
}
