import { create } from "zustand";
import { api } from "./api";
import { useRuntime } from "./runtime";
import { isWallpaperId, type WallpaperId } from "../desktop/Wallpaper";

export type Shortcut = { id: string; name: string; url: string; openIn: "tab" | "window" };

export type AppOverride = { name?: string; icon?: string; url?: string; openIn?: "iframe" | "tab" };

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
  appOverrides: Record<string, AppOverride>;
  hiddenApps: string[];
  showWidgetLabels: boolean;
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
  dock: ["files", "monitor", "terminal", "store", "settings"],
  desktopWidgets: ["storage", "memory", "system"],
  shortcuts: [],
  folders: [],
  positions: {},
  appOverrides: {},
  hiddenApps: [],
  showWidgetLabels: false,
  iconPack: "default",
  iconHue: 260,
  weather: { name: "London", lat: 51.5072, lon: -0.1276 },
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
      const merged = useRuntime.getState().demo
        ? { ...defaults, ...(remote ?? {}), ...local() }
        : { ...defaults, ...local(), ...(remote ?? {}) };
      if (!isWallpaperId(merged.wallpaper)) merged.wallpaper = defaults.wallpaper;
      if (!["liquid", "frosted", "lowpower"].includes(merged.glass)) merged.glass = defaults.glass;
      merged.folders = Array.isArray(merged.folders) ? merged.folders : [];
      merged.vmStream = { ...defaults.vmStream, ...(merged.vmStream ?? {}) };
      merged.appOverrides = merged.appOverrides && typeof merged.appOverrides === "object" ? merged.appOverrides : {};
      merged.hiddenApps = Array.isArray(merged.hiddenApps) ? merged.hiddenApps : [];
      merged.showWidgetLabels = typeof merged.showWidgetLabels === "boolean" ? merged.showWidgetLabels : defaults.showWidgetLabels;
      set({ ...merged, loaded: true });
    },
  }),
);
