import { usePrefs } from "../../lib/prefs";

export function newFolder(keys: string[]) {
  const name = prompt("Folder name")?.trim();
  if (!name) return;
  const { folders, set } = usePrefs.getState();
  const id = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 28) || "folder"}-${Math.random().toString(36).slice(2, 6)}`;
  set({ folders: [...folders.map((f) => ({ ...f, keys: f.keys.filter((k) => !keys.includes(k)) })), { id, name, keys, locked: false }] });
}
