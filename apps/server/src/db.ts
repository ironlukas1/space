import { Database } from "bun:sqlite";
import { join } from "node:path";
import { config } from "./config";

export const db = new Database(join(config.dataDir, "space.sqlite"), { create: true, strict: true });
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");

const migrations = [
  `CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
   CREATE TABLE sessions (
     id TEXT PRIMARY KEY,
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL,
     ip TEXT,
     user_agent TEXT
   );
   CREATE TABLE notifications (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     ts INTEGER NOT NULL,
     source TEXT NOT NULL,
     level TEXT NOT NULL,
     title TEXT NOT NULL,
     body TEXT,
     app TEXT,
     read INTEGER NOT NULL DEFAULT 0
   );`,
];

const version = (db.query("PRAGMA user_version").get() as { user_version: number }).user_version;
for (let i = version; i < migrations.length; i++) {
  db.transaction(() => {
    db.exec(migrations[i]);
    db.exec(`PRAGMA user_version = ${i + 1}`);
  })();
}

export function kvGet<T>(key: string): T | undefined {
  const row = db.query("SELECT value FROM kv WHERE key = ?").get(key) as { value: string } | null;
  return row ? (JSON.parse(row.value) as T) : undefined;
}

export function kvSet(key: string, value: unknown) {
  db.query("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    key,
    JSON.stringify(value),
  );
}

export function kvDelete(key: string) {
  db.query("DELETE FROM kv WHERE key = ?").run(key);
}
