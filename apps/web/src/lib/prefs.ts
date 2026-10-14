import { create } from "zustand";
import { api } from "./api";
import { isWallpaperId, type WallpaperId } from "../desktop/Wallpaper";

export type Shortcut = { id: string; name: string; url: string; openIn: "tab" | "window" };

export type Prefs = {
  wallpaper: WallpaperId;
  glass: "liquid" | "frosted";
  reduceMotion: boolean;
  dock: string[];
  desktopWidgets: string[];
  shortcuts: Shortcut[];
  iconPack: string;
  iconHue: number;
};

const defaults: Prefs = {
  wallpaper: "saturn",
  glass: "liquid",
  reduceMotion: false,
  dock: ["files", "app:jellyfin", "app:immich", "app:homeassistant", "monitor", "terminal", "settings"],
  desktopWidgets: ["storage", "memory", "system"],
  shortcuts: [],
  iconPack: "default",
  iconHue: 260,
};

const LOCAL = "space:prefs";

function local(): Partial<Prefs> {
  try {
    return JSON.parse(localStorage.getItem(LOCAL) ?? "{}");
  } catch {
    return {};
  }
}

export const usePrefs = create<Prefs & { loaded: boolean; set: (patch: Partial<Prefs>) => void; load: () => Promise<void> }>(
  (set, get) => ({
    ...defaults,
    ...local(),
    loaded: false,
    set: (patch) => {
      set(patch);
      const { loaded: _l, set: _s, load: _ld, ...prefs } = { ...get(), ...patch };
      try {
        localStorage.setItem(LOCAL, JSON.stringify(prefs));
      } catch {}
      api.put("/prefs", prefs).catch(() => {});
    },
    load: async () => {
      const remote = await api.get<Partial<Prefs> | null>("/prefs").catch(() => null);
      const merged = { ...defaults, ...local(), ...(remote ?? {}) };
      if (!isWallpaperId(merged.wallpaper)) merged.wallpaper = defaults.wallpaper;
      set({ ...merged, loaded: true });
    },
  }),
);
