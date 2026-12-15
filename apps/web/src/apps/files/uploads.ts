import { create } from "zustand";
import { api } from "../../lib/api";

const CHUNK = 32 * 1024 * 1024;

export type UploadItem = {
  key: number;
  name: string;
  size: number;
  sent: number;
  state: "queued" | "uploading" | "done" | "error" | "cancelled";
  error?: string;
  root: string;
  path: string;
};

type State = {
  items: UploadItem[];
  add: (root: string, path: string, files: { file: File; relPath: string }[]) => void;
  cancel: (key: number) => void;
  clearDone: () => void;
};

let seq = 0;
const files = new Map<number, File>();
const aborts = new Map<number, AbortController>();
let running = 0;
const PARALLEL = 2;

export const useUploads = create<State>((set, get) => {
  const patch = (key: number, p: Partial<UploadItem>) => set((s) => ({ items: s.items.map((i) => (i.key === key ? { ...i, ...p } : i)) }));

  async function run(item: UploadItem) {
    const file = files.get(item.key)!;
    const abort = new AbortController();
    aborts.set(item.key, abort);
    patch(item.key, { state: "uploading" });
    try {
      const { id } = await api.post<{ id: string }>("/files/upload", { root: item.root, path: item.path, name: item.name, size: file.size });
      let offset = 0;
      let failures = 0;
      while (offset < file.size) {
        if (abort.signal.aborted) throw new Error("cancelled");
        const chunk = file.slice(offset, Math.min(offset + CHUNK, file.size));
        try {
          const res = await fetch(`/api/files/upload/${id}?offset=${offset}`, {
            method: "PUT",
            headers: { "x-space": "1", "content-type": "application/octet-stream" },
            body: chunk,
            signal: abort.signal,
          });
          const data = await res.json();
          if (res.status === 409 && typeof data.received === "number") {
            offset = data.received;
            continue;
          }
          if (!res.ok) throw new Error(data.error ?? res.statusText);
          offset = data.received;
          failures = 0;
          patch(item.key, { sent: offset });
        } catch (err) {
          if (abort.signal.aborted) throw new Error("cancelled");
          if (++failures > 5) throw err;
          await new Promise((r) => setTimeout(r, 1000 * failures));
          const status = await api.get<{ received: number }>(`/files/upload/${id}`);
          offset = status.received;
        }
      }
      await api.post(`/files/upload/${id}/finish`);
      patch(item.key, { state: "done", sent: file.size });
      window.dispatchEvent(new CustomEvent("space:files-changed", { detail: { root: item.root, path: item.path } }));
    } catch (err) {
      const msg = (err as Error).message;
      patch(item.key, msg === "cancelled" ? { state: "cancelled" } : { state: "error", error: msg });
    } finally {
      files.delete(item.key);
      aborts.delete(item.key);
      running--;
      pump();
    }
  }

  function pump() {
    while (running < PARALLEL) {
      const next = get().items.find((i) => i.state === "queued");
      if (!next) return;
      running++;
      patch(next.key, { state: "uploading" });
      run(next);
    }
  }

  return {
    items: [],
    add: (root, path, list) => {
      const added = list.map(({ file, relPath }) => {
        const key = ++seq;
        files.set(key, file);
        return { key, name: relPath || file.name, size: file.size, sent: 0, state: "queued" as const, root, path };
      });
      set((s) => ({ items: [...s.items, ...added] }));
      pump();
    },
    cancel: (key) => {
      aborts.get(key)?.abort();
      const item = get().items.find((i) => i.key === key);
      if (item?.state === "queued") {
        files.delete(key);
        patch(key, { state: "cancelled" });
      }
    },
    clearDone: () => set((s) => ({ items: s.items.filter((i) => i.state === "queued" || i.state === "uploading") })),
  };
});

export async function collectDropped(dt: DataTransfer): Promise<{ file: File; relPath: string }[]> {
  const out: { file: File; relPath: string }[] = [];
  const entries = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean) as FileSystemEntry[];
  if (!entries.length) return [...dt.files].map((file) => ({ file, relPath: file.name }));
  const walk = async (e: FileSystemEntry, prefix: string): Promise<void> => {
    if (e.isFile) {
      const file = await new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej));
      out.push({ file, relPath: prefix + file.name });
    } else if (e.isDirectory) {
      const reader = (e as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const child of batch) await walk(child, `${prefix}${e.name}/`);
      }
    }
  };
  for (const e of entries) await walk(e, "");
  return out;
}
