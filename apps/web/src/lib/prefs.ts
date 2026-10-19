import { create } from "zustand";
import { api } from "./api";
import { isWallpaperId, type WallpaperId } from "../desktop/Wallpaper";

export type Shortcut = { id: string; name: string; url: string; openIn: "tab" | "window" };

export type Folder = { id: string; name: string; keys: string[]; locked: boolean };

export type VmStreamPrefs = { engine: "video" | "vnc"; codec: "auto" | "h264" | "h265" | "av1" | "vp9"; kbps: number; stats: boolean; fit: boolean; muted: boolean };

export type Prefs = {
  wallpaper: WallpaperId;
  glass: "liquid" | "frosted" | "lowpower";
  wallpaperPause: "windows" | "maximized" | "never";
  vmStream: VmStreamPrefs;
  reduceMotion: boolean;
  dock: string[];
  desktopWidgets: string[];
  shortcuts: Shortcut[];
  folders: Folder[];
  positions: Record<string, { x: number; y: number }>;
  iconPack: string;
  iconHue: number;
  weather: { name: string; lat: number; lon: number };
};

const defaults: Prefs = {
  wallpaper: "saturn",
  glass: "liquid",
  wallpaperPause: "windows",
  vmStream: { engine: "video", codec: "auto", kbps: 12000, stats: false, fit: true, muted: false },
  reduceMotion: false,
  dock: ["files", "app:jellyfin", "app:immich", "app:homeassistant", "monitor", "terminal", "settings"],
  desktopWidgets: ["storage", "memory", "system"],
  shortcuts: [],
  folders: [],
  positions: {},
  iconPack: "default",
  iconHue: 260,
  weather: { name: "Bratislava", lat: 48.1486, lon: 17.1077 },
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
      if (!["liquid", "frosted", "lowpower"].includes(merged.glass)) merged.glass = defaults.glass;
      const gone = ["app:whisparr", "app:wanted"];
      merged.folders = merged.folders.map((f) => ({ ...f, keys: f.keys.filter((k) => !gone.includes(k)) })).filter((f) => !(f.id === "private" && !f.keys.length));
      merged.vmStream = { ...defaults.vmStream, ...(merged.vmStream ?? {}) };
      set({ ...merged, loaded: true });
    },
  }),
);
