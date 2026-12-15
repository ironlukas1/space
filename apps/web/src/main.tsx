import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import "./index.css";
import { api } from "./lib/api";
import { usePrefs } from "./lib/prefs";
import { useRuntime } from "./lib/runtime";
import { Desktop, logout } from "./desktop/Desktop";
import { Login, Setup } from "./auth/AuthScreens";
import { Wallpaper } from "./desktop/Wallpaper";

type AuthState = { onboarded: boolean; authed: boolean; name: string | null; hostName?: string; privateDomain?: string | null; demo?: boolean };

function isPrivateNext(next: string, domain: string | null | undefined): boolean {
  if (!domain) return false;
  const escaped = domain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^https://sp-[a-z0-9-]+\\.${escaped}/`).test(next);
}

function App() {
  const [state, setState] = useState<AuthState | null>(null);
  const wallpaper = usePrefs((p) => p.wallpaper);
  const reduceMotion = usePrefs((p) => p.reduceMotion);

  const check = async () => {
    const s = await api.get<AuthState>("/auth/state");
    useRuntime.setState({ hostName: s.hostName || "local", privateDomain: s.privateDomain ?? null, demo: Boolean(s.demo) });
    const next = new URLSearchParams(location.search).get("next");
    if (s.authed && next && isPrivateNext(next, s.privateDomain)) {
      location.href = `/api/auth/bridge?rd=${encodeURIComponent(next)}`;
      return;
    }
    if (s.authed) await usePrefs.getState().load();
    setState(s);
  };

  useEffect(() => {
    check();
    const onUnauthorized = () => setState((s) => (s ? { ...s, authed: false } : s));
    addEventListener("space:unauthorized", onUnauthorized);
    return () => removeEventListener("space:unauthorized", onUnauthorized);
  }, []);

  let screen = null;
  if (state && !state.onboarded) screen = <Setup onDone={check} />;
  else if (state && !state.authed) screen = <Login name={state.name} onDone={check} />;
  else if (state)
    screen = (
      <Desktop
        name={state.name ?? "there"}
        onLogout={async () => {
          await logout();
          check();
        }}
      />
    );

  return (
    <MotionConfig reducedMotion={reduceMotion ? "always" : "never"}>
      {(!state || !state.authed) && <Wallpaper id={wallpaper} paused={false} />}
      {screen}
    </MotionConfig>
  );
}

addEventListener("vite:preloadError", () => {
  if (sessionStorage.getItem("space:reloaded") === location.pathname) return;
  sessionStorage.setItem("space:reloaded", location.pathname);
  location.reload();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
