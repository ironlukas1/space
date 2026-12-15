import { create } from "zustand";

export const useRuntime = create<{ hostName: string; privateDomain: string | null; demo: boolean }>(() => ({
  hostName: "local",
  privateDomain: null,
  demo: false,
}));
