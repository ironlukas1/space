import { readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config";
import { execIn, inspectContainer } from "./docker";

const CONTAINER = "minecraft";
const dataDir = () => join(config.homelabDir, "minecraft/data");

export async function rcon(command: string, timeoutMs = 6000): Promise<string> {
  try {
    const out = (await execIn(CONTAINER, ["rcon-cli", command], AbortSignal.timeout(timeoutMs))).replace(/\x1b\[[0-9;]*m|\[0m/g, "").trim();
    if (/^Failed to /.test(out)) throw new Error("server isn't answering (the game thread may be stuck)");
    return out;
  } catch (e) {
    if ((e as Error).name === "TimeoutError") throw new Error("server isn't answering (the game thread may be stuck)");
    throw e;
  }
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
