import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { catalog } from "./apps";
import { config } from "./config";
import { containerAction, inspectContainer } from "./docker";
import { exposures } from "./exposure";

const DB = process.env.SPACE_KUMA_DB ?? join(config.homelabDir, "monitoring/data/uptime-kuma/kuma.db");
const CONTAINER = process.env.SPACE_KUMA_CONTAINER ?? "uptime-kuma";
const ACCEPT = JSON.stringify(["200-299", "300-399", "401", "403"]);

type Wanted = { id: string; name: string; url: string };

function wanted(): Wanted[] {
  const exp = exposures();
  const out: Wanted[] = [];
  for (const app of catalog()) {
    if (app.private) out.push({ id: app.id, name: app.name, url: `http://${app.container}:${app.private.port}` });
    else if (app.url && exp[app.id] !== "off") out.push({ id: app.id, name: app.name, url: app.url });
  }
  return out;
}

function existing(db: Database) {
  return db.query<{ url: string | null; name: string }, []>("select url, name from monitor").all();
}

export function kumaStatus() {
  if (!existsSync(DB)) return { available: false, watched: 0, total: 0, missing: [] as string[] };
  const db = new Database(DB, { readonly: true });
  try {
    const have = new Set(existing(db).map((m) => m.url?.replace(/\/$/, "")));
    const want = wanted();
    const missing = want.filter((w) => !have.has(w.url.replace(/\/$/, "")));
    return { available: true, watched: want.length - missing.length, total: want.length, missing: missing.map((m) => m.name) };
  } finally {
    db.close();
  }
}

export async function syncKuma() {
  const status = kumaStatus();
  if (!status.available) throw new Error("Uptime Kuma's database isn't where space expects it");
  if (!status.missing.length) return { added: 0 };
  const running = (await inspectContainer(CONTAINER).catch(() => null))?.State?.Running === true;
  if (running) await containerAction(CONTAINER, "stop");
  try {
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
    for (const ext of ["", "-wal", "-shm"]) if (existsSync(DB + ext)) copyFileSync(DB + ext, `${DB}.bak-space-${stamp}${ext}`);
    const old = readdirSync(dirname(DB))
      .filter((f) => /^kuma\.db\.bak-space-\d{8}-\d{6}$/.test(f))
      .sort()
      .slice(0, -3);
    for (const f of old) for (const ext of ["", "-wal", "-shm"]) rmSync(join(dirname(DB), f + ext), { force: true });
    const db = new Database(DB);
    try {
      const have = new Set(existing(db).map((m) => m.url?.replace(/\/$/, "")));
      const user = db.query<{ id: number }, []>("select id from user where active = 1 order by id limit 1").get();
      const notifications = db.query<{ id: number }, []>("select id from notification where is_default = 1 and active = 1").all();
      const insert = db.prepare(
        `insert into monitor (name, active, user_id, interval, url, type, maxretries, retry_interval, accepted_statuscodes_json, method, timeout, http_body_encoding, description, expiry_notification)
         values (?, 1, ?, 60, ?, 'http', 2, 60, ?, 'GET', 48, 'json', 'Added by space', 1)`,
      );
      const link = db.prepare("insert into monitor_notification (monitor_id, notification_id) values (?, ?)");
      let added = 0;
      db.transaction(() => {
        for (const w of wanted()) {
          if (have.has(w.url.replace(/\/$/, ""))) continue;
          const id = Number(insert.run(w.name, user?.id ?? 1, w.url, ACCEPT).lastInsertRowid);
          for (const n of notifications) link.run(id, n.id);
          added++;
        }
      })();
      return { added };
    } finally {
      db.close();
    }
  } finally {
    if (running) await containerAction(CONTAINER, "start");
  }
}
