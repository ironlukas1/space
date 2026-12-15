import { AnimatePresence, motion } from "motion/react";
import { ExternalLink, Info, RotateCw } from "lucide-react";
import { Component, Suspense, useEffect, useState, type ReactNode } from "react";
import { APP_INFO, CatalogIcon, findDesc, openAppInfo, useApps, type AppDesc } from "../apps/registry";
import { useWm, type Win } from "./store";
import { Window, WinButton } from "./Window";

export function WindowLayer() {
  const wins = useWm((s) => s.wins);
  const interacting = useWm((s) => s.interacting);
  const apps = useApps((s) => s.apps);

  useEffect(() => {
    const onBlur = () =>
      setTimeout(() => {
        const active = document.activeElement;
        if (active?.tagName !== "IFRAME") return;
        const id = active.closest<HTMLElement>("[data-win-id]")?.dataset.winId;
        if (id) useWm.getState().focus(id);
      });
    addEventListener("blur", onBlur);
    return () => removeEventListener("blur", onBlur);
  }, []);

  return (
    <>
      <AnimatePresence>
        {wins.map((win) => {
          const desc = resolve(win, apps);
          if (!desc) return null;
          return <AppWindow key={win.id} win={win} desc={desc} />;
        })}
      </AnimatePresence>
      {interacting && <div className="fixed inset-0" style={{ zIndex: 100000, cursor: "inherit" }} />}
    </>
  );
}

function resolve(win: Win, apps: ReturnType<typeof useApps.getState>["apps"]): AppDesc | undefined {
  if (win.key.startsWith("appinfo:")) {
    const app = apps.find((a) => a.id === win.key.slice(8));
    return { ...APP_INFO, key: win.key, icon: app ? <CatalogIcon slug={app.icon} name={app.name} /> : APP_INFO.icon };
  }
  return findDesc(win.key, apps);
}

function AppWindow({ win, desc }: { win: Win; desc: AppDesc }) {
  const toolbar =
    desc.kind === "iframe" && desc.href ? (
      <>
        <WinButton title="Reload" onClick={() => useWm.getState().reload(win.id)}>
          <RotateCw size={14} />
        </WinButton>
        <WinButton title="Open in new tab" onClick={() => window.open(desc.href!, "_blank", "noopener,noreferrer")}>
          <ExternalLink size={14} />
        </WinButton>
        {desc.app && (
          <WinButton title="App info, logs and settings" onClick={() => openAppInfo(desc.app!)}>
            <Info size={14} />
          </WinButton>
        )}
      </>
    ) : null;

  return (
    <Window win={win} icon={desc.icon} toolbar={toolbar}>
      {desc.kind === "iframe" && desc.href ? (
        <AppFrame key={win.reloadToken} href={desc.href} desc={desc} />
      ) : desc.Component ? (
        <Boundary key={win.reloadToken}>
          <Suspense fallback={<Loading icon={desc.icon} />}>
            <desc.Component winId={win.id} props={win.props} />
          </Suspense>
        </Boundary>
      ) : null}
    </Window>
  );
}

function AppFrame({ href, desc }: { href: string; desc: AppDesc }) {
  const [loaded, setLoaded] = useState(false);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 12_000);
    return () => clearTimeout(t);
  }, []);
  const down = desc.app && desc.app.state !== "running" && desc.app.state !== "partial";
  const external = !!desc.shortcut; // a site the user added: no top navigation, no clipboard
  return (
    <div className="absolute inset-0 bg-[#0b0d16]">
      <iframe
        src={href}
        title={desc.name}
        onLoad={() => setLoaded(true)}
        className="h-full w-full border-0"
        style={{ opacity: loaded ? 1 : 0, transition: "opacity .35s" }}
        allow={external ? "fullscreen; autoplay; picture-in-picture" : "fullscreen; clipboard-read; clipboard-write; autoplay; encrypted-media; picture-in-picture; web-share"}
        sandbox={external ? "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads" : undefined}
        referrerPolicy="same-origin"
      />
      <AnimatePresence>
        {!loaded && (
          <motion.div exit={{ opacity: 0 }} className="absolute inset-0 flex flex-col items-center justify-center gap-5">
            <Loading icon={desc.icon} />
            {(slow || down) && (
              <div className="text-center text-[13px] text-ink-dim">
                {down ? `${desc.name} is ${desc.app!.state}.` : "Still loading."}{" "}
                <button className="text-accent hover:underline" onClick={() => window.open(href, "_blank", "noopener,noreferrer")}>
                  Open in a new tab
                </button>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-8 text-center">
        <div className="text-[15px] font-semibold">This app crashed</div>
        <code className="max-w-full text-[12px] break-words text-ink-dim select-text">{this.state.error.message}</code>
        <button className="mt-2 text-[13px] text-accent hover:underline" onClick={() => this.setState({ error: null })}>
          Try again
        </button>
      </div>
    );
  }
}

export function Loading({ icon }: { icon: React.ReactNode }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-5">
      <motion.div
        className="h-[72px] w-[72px]"
        animate={{ scale: [1, 1.05, 1] }}
        transition={{ repeat: Infinity, duration: 1.6, ease: "easeInOut" }}
      >
        {icon}
      </motion.div>
      <div className="h-1 w-32 overflow-hidden rounded-full bg-white/10">
        <motion.div
          className="h-full w-1/3 rounded-full bg-white/70"
          animate={{ x: ["-100%", "300%"] }}
          transition={{ repeat: Infinity, duration: 1.1, ease: "easeInOut" }}
        />
      </div>
    </div>
  );
}
