import { create } from "zustand";
import { api } from "./api";

export type Level = "info" | "success" | "warning" | "error";

export type Notification = {
  id: number;
  ts: number;
  source: string;
  level: Level;
  title: string;
  body: string | null;
  app: string | null;
  read: number;
};

export type Toast = { id: number; title: string; body?: string | null; level: Level };

type State = {
  items: Notification[];
  toasts: Toast[];
  toast: (t: Omit<Toast, "id">) => void;
  dismiss: (id: number) => void;
  load: () => Promise<void>;
  markRead: () => void;
  clear: () => void;
  connect: () => () => void;
};

let toastSeq = 0;

export const useNotify = create<State>((set, get) => ({
  items: [],
  toasts: [],
  toast: (t) => {
    const id = ++toastSeq;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { ...t, id }] }));
    setTimeout(() => get().dismiss(id), t.level === "error" ? 9000 : 4500);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  load: async () => set({ items: await api.get<Notification[]>("/notifications") }),
  markRead: () => {
    set((s) => ({ items: s.items.map((n) => ({ ...n, read: 1 })) }));
    api.post("/notifications/read").catch(() => {});
  },
  clear: () => {
    set({ items: [] });
    api.post("/notifications/clear").catch(() => {});
  },
  connect: () => {
    let es: EventSource | null = null;
    let closed = false;
    const open = () => {
      es = new EventSource("/api/notifications/stream");
      es.addEventListener("notification", (e) => {
        const n = JSON.parse((e as MessageEvent).data) as Notification;
        set((s) => ({ items: [n, ...s.items].slice(0, 200) }));
        get().toast({ title: n.title, body: n.body, level: n.level });
      });
      es.onerror = () => {
        es?.close();
        if (!closed) setTimeout(open, 5000);
      };
    };
    open();
    return () => {
      closed = true;
      es?.close();
    };
  },
}));
