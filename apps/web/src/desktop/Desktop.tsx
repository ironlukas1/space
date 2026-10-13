import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { BUILTINS, launch, useAllApps, useApps } from "../apps/registry";
import { useMenu } from "./ContextMenu";
import { ShortcutDialog } from "./ShortcutDialog";
import { api } from "../lib/api";
import { greeting } from "../lib/format";
import { useNotify } from "../lib/notify";
import { usePrefs, type Shortcut } from "../lib/prefs";
import { useWm } from "../wm/store";
import { WindowLayer } from "../wm/WindowLayer";
import { AppTile } from "./AppGrid";
import { ContextMenuLayer } from "./ContextMenu";
import { Dock } from "./Dock";
import { Launchpad } from "./Launchpad";
import { NotificationCenter, Toasts } from "./Notifications";
import { Spotlight } from "./Spotlight";
import { TopBar } from "./TopBar";
import { Wallpaper } from "./Wallpaper";
import { WIDGETS } from "./Widgets";

const ORDER = ["space", "Shortcuts", "Media", "Downloads", "Home", "Tools", "Games", "System", "Sites"];

export function Desktop({ name, onLogout }: { name: string; onLogout: () => void }) {
  const wallpaper = usePrefs((p) => p.wallpaper);
  const widgets = usePrefs((p) => p.desktopWidgets);
  const reduceMotion = usePrefs((p) => p.reduceMotion);
  const all = useAllApps();
  const showMenu = useMenu((s) => s.show);
  const refresh = useApps((s) => s.refresh);
  const covered = useWm((s) => s.wins.some((w) => !w.minimized && w.mode === "max"));
  const unread = useNotify((s) => s.items.filter((n) => !n.read).length);
  const [launchpad, setLaunchpad] = useState(false);
  const [spotlight, setSpotlight] = useState(false);
  const [center, setCenter] = useState(false);
  const [hello, setHello] = useState(greeting());
  const [shortcutDialog, setShortcutDialog] = useState<false | { edit?: Shortcut }>(false);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 10_000);
    const g = setInterval(() => setHello(greeting()), 60_000);
    useNotify.getState().load().catch(() => {});
    const disconnect = useNotify.getState().connect();
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSpotlight((v) => !v);
      }
      if (e.key === "F4" || (e.altKey && e.key === "F1")) {
        e.preventDefault();
        setLaunchpad((v) => !v);
      }
    };
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent).detail as string | { key: string; props?: Record<string, unknown> };
      const { key, props } = typeof detail === "string" ? { key: detail, props: undefined } : detail;
      const desc = BUILTINS.find((b) => b.key === key);
      if (desc) launch(desc, props);
    };
    const onEditShortcut = (e: Event) => setShortcutDialog({ edit: (e as CustomEvent).detail as Shortcut });
    addEventListener("keydown", onKey);
    addEventListener("space:open", onOpen);
    addEventListener("space:edit-shortcut", onEditShortcut);
    return () => {
      clearInterval(t);
      clearInterval(g);
      disconnect();
      removeEventListener("keydown", onKey);
      removeEventListener("space:open", onOpen);
      removeEventListener("space:edit-shortcut", onEditShortcut);
    };
  }, []);

  const tiles = useMemo(
    () =>
      all.filter((d) => !d.hidden).sort((a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category)),
    [all],
  );
  const settings = BUILTINS.find((b) => b.key === "settings")!;
  const desktopMenu = (e: React.MouseEvent) => {
    if (e.defaultPrevented) return;
    showMenu(e, [
      { label: "Add shortcut", onClick: () => setShortcutDialog({}) },
      { label: "Edit widgets", onClick: () => launch(settings, { page: "desktop" }) },
      { label: "Change wallpaper", onClick: () => launch(settings, { page: "wallpaper" }) },
      "sep",
      { label: "Open Terminal", onClick: () => launch(BUILTINS.find((b) => b.key === "terminal")!) },
      { label: "Open Files", onClick: () => launch(BUILTINS.find((b) => b.key === "files")!) },
      "sep",
      { label: "Log out", onClick: onLogout, danger: true },
    ]);
  };
  const monitor = BUILTINS.find((b) => b.key === "monitor")!;

  return (
    <div className="fixed inset-0">
      <Wallpaper id={wallpaper} paused={covered} />
      <TopBar onSpotlight={() => setSpotlight(true)} onLogout={onLogout} onNotifications={() => setCenter((v) => !v)} unread={unread} />

      <div className="no-scrollbar fixed inset-x-0 top-[30px] bottom-[96px] overflow-y-auto" onContextMenu={desktopMenu}>
        <div className="mx-auto flex max-w-[1180px] flex-col items-center px-8 pt-[6vh] pb-10">
          <motion.h1
            initial={reduceMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease: [0.32, 0.72, 0, 1] }}
            className="text-center text-[44px] font-semibold tracking-tight [text-shadow:0_2px_24px_rgb(0_0_0/.45)]"
          >
            {hello}, {name}.
          </motion.h1>
          <motion.div
            initial={reduceMotion ? false : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1, duration: 0.6, ease: [0.32, 0.72, 0, 1] }}
            className="mt-9 flex flex-wrap justify-center gap-8"
          >
            {widgets.map((w) => {
              const W = WIDGETS[w]?.Component;
              return W ? <W key={w} onOpen={() => launch(monitor)} /> : null;
            })}
          </motion.div>
          <div className="mt-12 grid w-full grid-cols-[repeat(auto-fill,minmax(104px,1fr))] justify-items-center gap-y-7">
            {tiles.map((d, i) => (
              <AppTile key={d.key} desc={d} index={i} />
            ))}
          </div>
        </div>
      </div>

      <WindowLayer />
      <Dock onLaunchpad={() => setLaunchpad(true)} />
      <AnimatePresence>{launchpad && <Launchpad onClose={() => setLaunchpad(false)} />}</AnimatePresence>
      <AnimatePresence>{spotlight && <Spotlight onClose={() => setSpotlight(false)} />}</AnimatePresence>
      <AnimatePresence>{center && <NotificationCenter onClose={() => setCenter(false)} />}</AnimatePresence>
      <AnimatePresence>{shortcutDialog && <ShortcutDialog edit={shortcutDialog.edit} onClose={() => setShortcutDialog(false)} />}</AnimatePresence>
      <Toasts />
      <ContextMenuLayer />
    </div>
  );
}

export async function logout() {
  await api.post("/auth/logout").catch(() => {});
}
