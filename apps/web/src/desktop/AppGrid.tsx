import { ExternalLink, Folder, FolderMinus, FolderPlus, Info, Pencil, Pin, PinOff, Play, RotateCw, Square, SquareArrowOutUpRight, Trash2 } from "lucide-react";
import { motion } from "motion/react";
import { api, type AppView } from "../lib/api";
import { launch, openAppInfo, useApps, type AppDesc } from "../apps/registry";
import { usePrefs } from "../lib/prefs";
import { newFolder } from "../apps/folder/actions";
import { useMenu } from "./ContextMenu";

const STATE_DOT: Record<AppView["state"], string | null> = {
  running: null,
  partial: "bg-warn",
  stopped: "bg-white/50",
  restarting: "bg-warn",
  missing: "bg-bad",
};

export function appMenu(desc: AppDesc): Parameters<ReturnType<typeof useMenu.getState>["show"]>[1] {
  const app = desc.app;
  const pins = usePrefs.getState().dock;
  const setPrefs = usePrefs.getState().set;
  const refresh = useApps.getState().refresh;
  const folders = usePrefs.getState().folders;
  const cur = folders.find((f) => f.keys.includes(desc.key));
  const moveTo = (id: string) =>
    setPrefs({ folders: usePrefs.getState().folders.map((f) => ({ ...f, keys: f.id === id ? [...f.keys.filter((k) => k !== desc.key), desc.key] : f.keys.filter((k) => k !== desc.key) })) });
  const act = (action: string) => api.post(`/apps/${app!.id}/${action}`).finally(refresh);
  if (desc.key.startsWith("folder:")) return [{ label: "Open", icon: SquareArrowOutUpRight, onClick: () => launch(desc) }];
  return [
    { label: "Open", icon: SquareArrowOutUpRight, onClick: () => launch(desc) },
    ...(desc.href ? [{ label: "Open in new tab", icon: ExternalLink, onClick: () => window.open(desc.href!, "_blank", "noopener,noreferrer") }] : []),
    ...(app
      ? [
          "sep" as const,
          { label: "Info, logs & settings", icon: Info, onClick: () => openAppInfo(app) },
          { label: "Restart", icon: RotateCw, onClick: () => act("restart") },
          app.state === "stopped"
            ? { label: "Start", icon: Play, onClick: () => act("start") }
            : { label: "Stop", icon: Square, onClick: () => act("stop"), danger: true },
        ]
      : []),
    ...(desc.shortcut
      ? [
          "sep" as const,
          { label: "Edit shortcut", icon: Pencil, onClick: () => window.dispatchEvent(new CustomEvent("space:edit-shortcut", { detail: desc.shortcut })) },
          {
            label: "Remove shortcut",
            icon: Trash2,
            danger: true,
            onClick: () =>
              setPrefs({
                shortcuts: usePrefs.getState().shortcuts.filter((s) => s.id !== desc.shortcut!.id),
                dock: pins.filter((k) => k !== desc.key),
              }),
          },
        ]
      : []),
    "sep" as const,
    ...(cur ? [{ label: "Remove from folder", icon: FolderMinus, onClick: () => moveTo("") }] : []),
    ...(folders.some((f) => f !== cur)
      ? [{ label: "Move to folder", icon: Folder, sub: folders.filter((f) => f !== cur).map((f) => ({ label: f.name, icon: Folder, onClick: () => moveTo(f.id) })) }]
      : []),
    { label: "New folder with this…", icon: FolderPlus, onClick: () => newFolder([desc.key]) },
    pins.includes(desc.key)
      ? { label: "Remove from Dock", icon: PinOff, onClick: () => setPrefs({ dock: pins.filter((k) => k !== desc.key) }) }
      : { label: "Keep in Dock", icon: Pin, onClick: () => setPrefs({ dock: [...pins, desc.key] }) },
  ];
}

export function AppTile({ desc, index = 0, size = 64 }: { desc: AppDesc; index?: number; size?: number }) {
  const showMenu = useMenu((s) => s.show);
  const reduceMotion = usePrefs((p) => p.reduceMotion);
  const dot = desc.app ? STATE_DOT[desc.app.state] : null;
  return (
    <motion.button
      initial={reduceMotion ? false : { opacity: 0, y: 14, scale: 0.9 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ delay: Math.min(index * 0.018, 0.4), type: "spring", stiffness: 300, damping: 24 }}
      whileHover={{ y: -3 }}
      whileTap={{ scale: 0.92 }}
      onClick={() => launch(desc)}
      onContextMenu={(e) => showMenu(e, appMenu(desc))}
      className="group flex w-[96px] flex-col items-center gap-2 outline-none"
    >
      <div className="relative" style={{ width: size, height: size }}>
        <span className="pointer-events-none absolute inset-x-[8%] -bottom-[14%] h-[34%] rounded-[50%] bg-[radial-gradient(closest-side,rgb(0_0_0/.5),transparent)] opacity-80 transition-opacity group-hover:opacity-60" />
        <div className="relative h-full w-full">{desc.icon}</div>
        {dot && <span className={`absolute -top-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-black/40 ${dot}`} />}
      </div>
      <span className="line-clamp-1 max-w-full px-1 text-[12px] text-ink/90 [text-shadow:0_1px_4px_rgb(0_0_0/.7)]">{desc.name}</span>
    </motion.button>
  );
}
