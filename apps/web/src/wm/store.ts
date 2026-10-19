import { create } from "zustand";

export type Rect = { x: number; y: number; w: number; h: number };
export type WinMode = "normal" | "max" | "left" | "right";

export type Win = Rect & {
  id: string;
  key: string;
  title: string;
  z: number;
  mode: WinMode;
  minimized: boolean;
  props?: Record<string, unknown>;
  reloadToken: number;
};

export const TOPBAR_H = 30;
export const DOCK_RESERVE = 96;

export function workArea() {
  return { x: 8, y: TOPBAR_H + 8, w: innerWidth - 16, h: innerHeight - TOPBAR_H - DOCK_RESERVE - 8 };
}

export function rectFor(win: Win): Rect {
  const a = workArea();
  if (win.mode === "max") return a;
  if (win.mode === "left") return { x: a.x, y: a.y, w: a.w / 2 - 4, h: a.h };
  if (win.mode === "right") return { x: a.x + a.w / 2 + 4, y: a.y, w: a.w / 2 - 4, h: a.h };
  return win;
}

type State = {
  wins: Win[];
  focused: string | null;
  topZ: number;
  interacting: boolean;
  open: (key: string, opts: { title: string; size?: { w: number; h: number }; props?: Record<string, unknown>; multi?: boolean }) => string;
  close: (id: string) => void;
  focus: (id: string) => void;
  minimize: (id: string) => void;
  restore: (id: string) => void;
  setMode: (id: string, mode: WinMode) => void;
  setRect: (id: string, rect: Rect) => void;
  setTitle: (id: string, title: string) => void;
  reload: (id: string) => void;
  setInteracting: (v: boolean) => void;
};

let seq = 0;
const LAYOUT = "space:layout";

function savedRects(): Record<string, Rect> {
  try {
    return JSON.parse(localStorage.getItem(LAYOUT) ?? "{}");
  } catch {
    return {};
  }
}

function remember(key: string, rect: Rect) {
  try {
    localStorage.setItem(LAYOUT, JSON.stringify({ ...savedRects(), [key]: rect }));
  } catch {}
}

function clampRect(r: Rect): Rect {
  const a = workArea();
  const w = Math.min(Math.max(r.w, 360), a.w);
  const h = Math.min(Math.max(r.h, 240), a.h);
  return {
    w,
    h,
    x: Math.min(Math.max(r.x, a.x - w + 120), a.x + a.w - 120),
    y: Math.min(Math.max(r.y, a.y), a.y + a.h - 40),
  };
}

export const useWm = create<State>((set, get) => ({
  wins: [],
  focused: null,
  topZ: 10,
  interacting: false,

  open: (key, opts) => {
    const existing = get().wins.find((w) => w.key === key);
    if (existing && !opts.multi) {
      if (opts.props) set((s) => ({ wins: s.wins.map((w) => (w.id === existing.id ? { ...w, props: opts.props } : w)) }));
      get().restore(existing.id);
      return existing.id;
    }
    const a = workArea();
    const size = opts.size ?? { w: Math.round(a.w * 0.72), h: Math.round(a.h * 0.86) };
    const cascade = (get().wins.length % 6) * 28;
    const saved = savedRects()[key];
    const rect = clampRect(
      saved ?? {
        w: size.w,
        h: size.h,
        x: Math.round(a.x + (a.w - size.w) / 2 + cascade),
        y: Math.round(a.y + (a.h - size.h) / 2 + cascade),
      },
    );
    const id = `w${++seq}`;
    const z = get().topZ + 1;
    set((s) => ({
      wins: [...s.wins, { id, key, title: opts.title, ...rect, z, mode: "normal", minimized: false, props: opts.props, reloadToken: 0 }],
      focused: id,
      topZ: z,
    }));
    return id;
  },

  close: (id) =>
    set((s) => {
      const wins = s.wins.filter((w) => w.id !== id);
      const next = wins.filter((w) => !w.minimized).sort((a, b) => b.z - a.z)[0];
      return { wins, focused: s.focused === id ? (next?.id ?? null) : s.focused };
    }),

  focus: (id) => {
    if (get().focused === id && get().wins.find((w) => w.id === id)?.z === get().topZ) return;
    const z = get().topZ + 1;
    set((s) => ({ wins: s.wins.map((w) => (w.id === id ? { ...w, z } : w)), focused: id, topZ: z }));
  },

  minimize: (id) =>
    set((s) => {
      const wins = s.wins.map((w) => (w.id === id ? { ...w, minimized: true } : w));
      const next = wins.filter((w) => !w.minimized).sort((a, b) => b.z - a.z)[0];
      return { wins, focused: next?.id ?? null };
    }),

  restore: (id) => {
    set((s) => ({ wins: s.wins.map((w) => (w.id === id ? { ...w, minimized: false } : w)) }));
    get().focus(id);
  },

  setMode: (id, mode) => set((s) => ({ wins: s.wins.map((w) => (w.id === id ? { ...w, mode } : w)) })),

  setRect: (id, rect) =>
    set((s) => ({
      wins: s.wins.map((w) => {
        if (w.id !== id) return w;
        const r = clampRect(rect);
        remember(w.key, r);
        return { ...w, ...r, mode: "normal" };
      }),
    })),

  setTitle: (id, title) => set((s) => ({ wins: s.wins.map((w) => (w.id === id ? { ...w, title } : w)) })),

  reload: (id) => set((s) => ({ wins: s.wins.map((w) => (w.id === id ? { ...w, reloadToken: w.reloadToken + 1 } : w)) })),

  setInteracting: (v) => set({ interacting: v }),
}));

addEventListener("resize", () =>
  useWm.setState((s) => ({
    wins: s.wins.map((w) => {
      if (w.mode !== "normal") return w;
      const a = workArea();
      const c = clampRect(w);
      return { ...w, ...c, x: Math.max(a.x, Math.min(c.x, a.x + a.w - c.w)), y: Math.max(a.y, Math.min(c.y, a.y + a.h - c.h)) };
    }),
  })),
);

export const dockRects = new Map<string, DOMRect>();
