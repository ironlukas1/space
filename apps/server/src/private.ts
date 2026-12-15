import { kvDelete, kvGet, kvSet } from "./db";

const key = (id: string) => `folder-pin:${id}`;
const fails = new Map<string, number[]>();

function checkId(id: string) {
  if (!/^[a-z0-9-]{1,40}$/.test(id)) throw new Error("bad folder id");
  return id;
}

export const pinIsSet = (id: string) => kvGet<string>(key(checkId(id))) !== undefined;

export async function verifyPin(id: string, pin: string) {
  const hash = kvGet<string>(key(checkId(id)));
  if (!hash) return true;
  const recent = (fails.get(id) ?? []).filter((t) => Date.now() - t < 60_000);
  fails.set(id, recent);
  if (recent.length >= 5) throw new Error("too many wrong PINs, wait a minute");
  const stamp = Date.now();
  recent.push(stamp); // reserve before the await so parallel guesses count
  const ok = await Bun.password.verify(pin, hash);
  if (ok) fails.set(id, (fails.get(id) ?? []).filter((t) => t !== stamp));
  return ok;
}

export async function setPin(id: string, pin: string | null, current?: string) {
  if (pinIsSet(id) && !(await verifyPin(id, current ?? ""))) throw new Error("wrong current PIN");
  if (pin === null) return kvDelete(key(id));
  if (!/^\d{4,8}$/.test(pin)) throw new Error("PIN must be 4 to 8 digits");
  kvSet(key(id), await Bun.password.hash(pin, { algorithm: "argon2id" }));
}
