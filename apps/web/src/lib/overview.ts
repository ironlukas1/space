import { useEffect } from "react";
import { create } from "zustand";
import { api, type Overview } from "./api";

const store = create<{ data: Overview | null; subscribers: number }>(() => ({ data: null, subscribers: 0 }));

let timer: ReturnType<typeof setInterval> | null = null;

async function poll() {
  if (document.hidden) return;
  try {
    store.setState({ data: await api.get<Overview>("/system/overview") });
  } catch {}
}

export function useOverview(): Overview | null {
  useEffect(() => {
    store.setState((s) => ({ subscribers: s.subscribers + 1 }));
    if (!timer) {
      poll();
      timer = setInterval(poll, 3000);
    }
    return () => {
      store.setState((s) => ({ subscribers: s.subscribers - 1 }));
      if (store.getState().subscribers <= 0 && timer) {
        clearInterval(timer);
        timer = null;
      }
    };
  }, []);
  return store((s) => s.data);
}
