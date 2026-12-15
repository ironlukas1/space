import { useEffect } from "react";
import { create } from "zustand";
import { api } from "./api";

export type HaEntity = {
  id: string;
  domain: string;
  name: string;
  state: string;
  unit: string | null;
  deviceClass: string | null;
  brightness: number | null;
  changed: string;
};

export type HaConfig = { url: string; connected: boolean; entities: string[] };

type HaState = {
  config: HaConfig | null;
  states: HaEntity[];
  error: string | null;
  loadConfig: () => Promise<HaConfig>;
  poll: () => Promise<void>;
  setOptimistic: (id: string, state: string) => void;
};

export const useHa = create<HaState>((set, get) => ({
  config: null,
  states: [],
  error: null,
  loadConfig: async () => {
    const config = await api.get<HaConfig>("/ha");
    set({ config });
    return config;
  },
  poll: async () => {
    if (document.hidden) return;
    const config = get().config ?? (await get().loadConfig().catch(() => null));
    if (!config?.connected || !config.entities.length) return set({ states: [] });
    try {
      set({ states: await api.get<HaEntity[]>("/ha/states"), error: null });
    } catch (e) {
      set({ error: (e as Error).message });
    }
  },
  setOptimistic: (id, state) => set((s) => ({ states: s.states.map((e) => (e.id === id ? { ...e, state } : e)) })),
}));

let subscribers = 0;
let timer: ReturnType<typeof setInterval> | null = null;

export function useHaStates() {
  useEffect(() => {
    subscribers++;
    if (!timer) {
      useHa.getState().poll();
      timer = setInterval(() => useHa.getState().poll(), 5000);
    }
    return () => {
      subscribers--;
      if (subscribers <= 0 && timer) {
        clearInterval(timer);
        timer = null;
      }
    };
  }, []);
  return useHa();
}

export const TOGGLEABLE = new Set(["light", "switch", "fan", "input_boolean", "cover", "media_player", "script", "scene", "lock", "button"]);

export async function haToggle(e: HaEntity) {
  const action = e.domain === "button" ? "press" : "toggle";
  if (e.domain === "light" || e.domain === "switch" || e.domain === "fan" || e.domain === "input_boolean")
    useHa.getState().setOptimistic(e.id, e.state === "on" ? "off" : "on");
  await api.post("/ha/action", { entity: e.id, action });
  setTimeout(() => useHa.getState().poll(), 700);
}
