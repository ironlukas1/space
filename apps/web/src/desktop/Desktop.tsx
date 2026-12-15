import { FolderOpen, FolderPlus, Image, LayoutGrid, Link, LogOut, Move, Plus, SquareTerminal } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { newFolder } from "../apps/folder/actions";
import { BUILTINS, launch, useAllApps, useApps } from "../apps/registry";
import { useMenu } from "./ContextMenu";
import { ShortcutDialog } from "./ShortcutDialog";
import { AppEditDialog } from "./AppEditDialog";
import { api, type AppView } from "../lib/api";
import { greeting } from "../lib/format";
import { useMobile } from "../lib/mobile";
import { useNotify } from "../lib/notify";
import { usePrefs, type Shortcut } from "../lib/prefs";
import { setGlassFocus } from "../glass/registry";
import { useWm } from "../wm/store";
import { WindowLayer } from "../wm/WindowLayer";
import { AppPager } from "./AppPager";
import { AppTile } from "./AppGrid";
import { DragHandle, useLayer, usePositions } from "./free";
import { ContextMenuLayer } from "./ContextMenu";
import { Dock } from "./Dock";
import { Launchpad } from "./Launchpad";
import { NotificationCenter, Toasts } from "./Notifications";
import { Spotlight } from "./Spotlight";
import { TopBar } from "./TopBar";
import { Wallpaper } from "./Wallpaper";
import { DesktopWidget, WidgetBoard } from "./Widgets";
import { WidgetPicker } from "./WidgetPicker";

const ORDER = ["space", "Folders", "Shortcuts", "Media", "Downloads", "Home", "Tools", "Games", "System", "Sites", "Other"];
const catRank = (c: string) => {
  const i = ORDER.indexOf(c);
  return i === -1 ? ORDER.length : i;
};

export function Desktop({ name, onLogout }: { name: string; onLogout: () => void }) {
  const mobile = useMobile();
  const wallpaper = usePrefs((p) => p.wallpaper);
  const widgetCount = usePrefs((p) => p.desktopWidgets.length);
  const reduceMotion = usePrefs((p) => p.reduceMotion);
  const all = useAllApps();
  const showMenu = useMenu((s) => s.show);
  const refresh = useApps((s) => s.refresh);
  const pauseWhen = usePrefs((p) => p.wallpaperPause);
  const covered = useWm((s) => s.wins.some((w) => !w.minimized && (pauseWhen === "windows" || w.mode === "max")) && pauseWhen !== "never");
  const vmFocused = useWm((s) => !!s.wins.find((w) => w.id === s.focused && !w.minimized)?.key.startsWith("vm:"));
  const unread = useNotify((s) => s.items.filter((n) => !n.read).length);
  const [launchpad, setLaunchpad] = useState(false);
  const [spotlight, setSpotlight] = useState(false);
  const [center, setCenter] = useState(false);
  const [hello, setHello] = useState(greeting());
  const [shortcutDialog, setShortcutDialog] = useState<false | { edit?: Shortcut }>(false);
  const [editApp, setEditApp] = useState<AppView | null>(null);
  const [picker, setPicker] = useState(false);
  const [arranging, setArranging] = useState(false);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 10_000);
    const g = setInterval(() => setHello(greeting()), 60_000);
    useNotify.getState().load().catch(() => {});
    const disconnect = useNotify.getState().connect();
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !(document.activeElement as HTMLElement | null)?.closest?.("[data-vm-console]")) {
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
    const onEditApp = (e: Event) => setEditApp((e as CustomEvent).detail as AppView);
    const onEditWidgets = () => setPicker(true);
    const onArrange = () => {
      setPicker(false);
      setArranging(true);
    };
    addEventListener("keydown", onKey);
    addEventListener("space:open", onOpen);
    addEventListener("space:edit-widgets", onEditWidgets);
    addEventListener("space:arrange-widgets", onArrange);
    addEventListener("space:edit-shortcut", onEditShortcut);
    addEventListener("space:edit-app", onEditApp);
    return () => {
      clearInterval(t);
      clearInterval(g);
      disconnect();
      removeEventListener("keydown", onKey);
      removeEventListener("space:open", onOpen);
      removeEventListener("space:edit-widgets", onEditWidgets);
      removeEventListener("space:arrange-widgets", onArrange);
      removeEventListener("space:edit-shortcut", onEditShortcut);
      removeEventListener("space:edit-app", onEditApp);
    };
  }, []);

  useEffect(() => {
    setGlassFocus(spotlight);
    return () => setGlassFocus(false);
  }, [spotlight]);

  const positions = usePositions();
  const widgets = usePrefs((p) => p.desktopWidgets);
  const setPrefs = usePrefs((p) => p.set);
  const layerRef = useCallback((el: HTMLDivElement | null) => useLayer.setState({ el }), []);
  const visible = useMemo(
    () => all.filter((d) => !d.hidden && !d.userHidden).sort((a, b) => catRank(a.category) - catRank(b.category)),
    [all],
  );
  const tiles = useMemo(() => visible.filter((d) => !positions[`a:${d.key}`]), [visible, positions]);
  const greetingEl = (
    <motion.h1
      initial={reduceMotion ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6, ease: [0.32, 0.72, 0, 1] }}
      className="text-center text-[44px] font-semibold tracking-tight whitespace-nowrap [text-shadow:0_2px_24px_rgb(0_0_0/.45)]"
    >
      {hello}, {name}.
    </motion.h1>
  );
  const settings = BUILTINS.find((b) => b.key === "settings")!;
  const desktopMenu = (e: React.MouseEvent) => {
    if (e.defaultPrevented || mobile) return;
    showMenu(e, [
      { label: "New folder", icon: FolderPlus, onClick: () => newFolder([]) },
      { label: "Add shortcut", icon: Link, onClick: () => setShortcutDialog({}) },
      { label: "Edit widgets", icon: LayoutGrid, onClick: () => setPicker(true) },
      { label: "Arrange widgets", icon: Move, onClick: () => setArranging(true), disabled: widgetCount < 2 },
      { label: "Change wallpaper", icon: Image, onClick: () => launch(settings, { page: "wallpaper" }) },
      ...(Object.keys(usePrefs.getState().positions ?? {}).length
        ? [{ label: "Reset layout", icon: Move, onClick: () => setPrefs({ positions: {} }) }]
        : []),
      "sep",
      { label: "Open Terminal", icon: SquareTerminal, onClick: () => launch(BUILTINS.find((b) => b.key === "terminal")!) },
      { label: "Open Files", icon: FolderOpen, onClick: () => launch(BUILTINS.find((b) => b.key === "files")!) },
      "sep",
      { label: "Log out", icon: LogOut, onClick: onLogout, danger: true },
    ]);
  };

  return (
    <div className="fixed inset-0">
      <Wallpaper id={wallpaper} paused={(covered || vmFocused) && !spotlight} />
      <div className="focus-fade">
        <TopBar onSpotlight={() => setSpotlight(true)} onLogout={onLogout} onNotifications={() => setCenter((v) => !v)} unread={unread} />
      </div>

      {mobile ? (
        <>
          <div
            className="focus-fade focus-recede fixed inset-x-0 top-0 bottom-0 overflow-y-auto pt-[44px] pb-[132px] no-scrollbar"
            style={{ WebkitOverflowScrolling: "touch" }}
          >
            <div className="flex items-center justify-between px-5 pt-2 pb-2">
              <h1 className="text-[26px] font-semibold tracking-tight [text-shadow:0_2px_18px_rgb(0_0_0/.5)]">
                {hello}, {name}.
              </h1>
              <button
                aria-label="Desktop actions"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  showMenu({ clientX: r.right, clientY: r.bottom + 6 }, [
                    { label: "New folder", icon: FolderPlus, onClick: () => newFolder([]) },
                    { label: "Add shortcut", icon: Link, onClick: () => setShortcutDialog({}) },
                    { label: "Edit widgets", icon: LayoutGrid, onClick: () => setPicker(true) },
                    { label: "Change wallpaper", icon: Image, onClick: () => launch(settings, { page: "wallpaper" }) },
                  ]);
                }}
                className="glass flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink/90 active:scale-95"
              >
                <Plus size={17} />
              </button>
            </div>

            {widgets.length > 0 && (
              <div
                className="mt-1 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 no-scrollbar"
                style={{ "--wg-w": "228px", "--wg-h": "134px", "--wg-p": "15px" } as React.CSSProperties}
              >
                {widgets.map((w) => (
                  <div key={w} className="shrink-0 snap-start">
                    <DesktopWidget id={w} />
                  </div>
                ))}
              </div>
            )}

            <div className="mt-4 grid grid-cols-4 gap-x-1.5 gap-y-4 px-3">
              {visible.map((d, i) => (
                <div key={d.key} className="flex justify-center">
                  <AppTile desc={d} index={i} size={58} compact />
                </div>
              ))}
            </div>
          </div>

          <div
            aria-hidden
            className="mobile-top-fade pointer-events-none fixed inset-x-0 top-0 h-[52px]"
            style={{ zIndex: 5 }}
          />
          <div
            aria-hidden
            className="mobile-bottom-fade pointer-events-none fixed inset-x-0 bottom-0 h-[126px]"
            style={{ zIndex: 5 }}
          />
        </>
      ) : (
        <div className="focus-fade focus-recede fixed inset-x-0 top-[30px] bottom-[96px] overflow-hidden" onContextMenu={desktopMenu}>
          <div
            className={`mx-auto flex h-full flex-col items-center px-8 pb-2 ${widgetCount > 4 ? "max-w-[1340px] pt-[3vh]" : "max-w-[1240px] pt-[5vh]"}`}
            style={widgetCount > 4 ? ({ "--wg-w": "232px", "--wg-h": "138px", "--wg-p": "16px" } as React.CSSProperties) : undefined}
          >
            {!positions.greeting && <DragHandle id="greeting">{greetingEl}</DragHandle>}
            <motion.div
              initial={reduceMotion ? false : { opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1, duration: 0.6, ease: [0.32, 0.72, 0, 1] }}
              className={`flex shrink-0 flex-wrap justify-center ${widgetCount > 4 ? "mt-5 gap-x-6 gap-y-4" : "mt-8 gap-x-8 gap-y-6"}`}
            >
              <WidgetBoard arranging={arranging} onDone={() => setArranging(false)} onAdd={() => setPicker(true)} />
            </motion.div>
            <div className={`flex min-h-0 w-full flex-1 transition-opacity duration-300 ${widgetCount > 4 ? "mt-6" : "mt-10"} ${arranging ? "pointer-events-none opacity-25" : ""}`}>
              <AppPager tiles={tiles} />
            </div>
          </div>
          <div
            ref={layerRef}
            className="pointer-events-none absolute inset-0"
            style={widgetCount > 4 ? ({ "--wg-w": "232px", "--wg-h": "138px", "--wg-p": "16px" } as React.CSSProperties) : undefined}
          >
            {Object.entries(positions).map(([id, pos]) => {
              if (id === "greeting") return <DragHandle key={id} id={id} free={pos}>{greetingEl}</DragHandle>;
              if (id.startsWith("w:") && widgets.includes(id.slice(2)))
                return (
                  <DragHandle key={id} id={id} free={pos}>
                    <DesktopWidget id={id.slice(2)} />
                  </DragHandle>
                );
              const d = id.startsWith("a:") && visible.find((v) => v.key === id.slice(2));
              return d ? (
                <DragHandle key={id} id={id} free={pos}>
                  <AppTile desc={d} />
                </DragHandle>
              ) : null;
            })}
          </div>
        </div>
      )}

      <div className="focus-fade">
        <WindowLayer />
      </div>
      <div className="focus-fade">
        <Dock onLaunchpad={() => setLaunchpad(true)} />
      </div>
      <AnimatePresence>{launchpad && <Launchpad onClose={() => setLaunchpad(false)} />}</AnimatePresence>
      <AnimatePresence>{spotlight && <Spotlight onClose={() => setSpotlight(false)} />}</AnimatePresence>
      <AnimatePresence>{center && <NotificationCenter onClose={() => setCenter(false)} />}</AnimatePresence>
      <AnimatePresence>{shortcutDialog && <ShortcutDialog edit={shortcutDialog.edit} onClose={() => setShortcutDialog(false)} />}</AnimatePresence>
      <AnimatePresence>{editApp && <AppEditDialog app={editApp} onClose={() => setEditApp(null)} />}</AnimatePresence>
      <AnimatePresence>{picker && <WidgetPicker onClose={() => setPicker(false)} />}</AnimatePresence>
      <Toasts />
      <ContextMenuLayer />
    </div>
  );
}

export async function logout() {
  await api.post("/auth/logout").catch(() => {});
}
