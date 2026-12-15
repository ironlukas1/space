import { ExternalLink, EyeOff, Folder, FolderMinus, FolderPlus, Info, Pencil, Pin, PinOff, Play, RotateCw, Square, SquareArrowOutUpRight, Trash2 } from "lucide-react";
import { motion } from "motion/react";
import { useRef } from "react";
import { api, type AppView } from "../lib/api";
import { launch, openAppInfo, useApps, type AppDesc } from "../apps/registry";
import { usePrefs } from "../lib/prefs";
import { newFolder } from "../apps/folder/actions";
import { useMenu } from "./ContextMenu";
import { useDropHover } from "./free";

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
          { label: "Edit app…", icon: Pencil, onClick: () => window.dispatchEvent(new CustomEvent("space:edit-app", { detail: app })) },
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
    ...(desc.key !== "settings"
      ? [
          {
            label: "Hide from desktop",
            icon: EyeOff,
            onClick: () => {
              const hidden = usePrefs.getState().hiddenApps ?? [];
              if (!hidden.includes(desc.key)) setPrefs({ hiddenApps: [...hidden, desc.key] });
            },
          },
        ]
      : []),
  ];
}

export function AppTile({ desc, index = 0, size = 64, compact = false }: { desc: AppDesc; index?: number; size?: number; compact?: boolean }) {
  const showMenu = useMenu((s) => s.show);
  const reduceMotion = usePrefs((p) => p.reduceMotion);
  const dropTarget = useDropHover(desc.key);
  const dot = desc.app ? STATE_DOT[desc.app.state] : null;
  const tip = desc.description && desc.description !== "Found on the host, not in the catalog yet" ? `${desc.name} — ${desc.description}` : desc.name;
  const press = useRef<{ timer: number; x: number; y: number; fired: boolean } | null>(null);

  const clearPress = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };

  return (
    <motion.button
      initial={reduceMotion ? false : { opacity: 0, y: 14, scale: 0.9 }}
      animate={{ opacity: 1, y: 0, scale: dropTarget ? 1.08 : 1 }}
      transition={{ delay: dropTarget ? 0 : Math.min(index * 0.014, 0.35), type: "spring", stiffness: 320, damping: 24 }}
      whileHover={compact ? undefined : { y: -3 }}
      whileTap={{ scale: 0.92 }}
      title={tip}
      onPointerDown={(e) => {
        if (e.pointerType !== "touch") return;
        const x = e.clientX;
        const y = e.clientY;
        const timer = window.setTimeout(() => {
          if (press.current) press.current.fired = true;
          showMenu({ clientX: x, clientY: y }, appMenu(desc));
        }, 480);
        press.current = { timer, x, y, fired: false };
      }}
      onPointerMove={(e) => {
        if (!press.current) return;
        if (Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 8) clearPress();
      }}
      onPointerUp={clearPress}
      onPointerCancel={clearPress}
      onClick={(e) => {
        if (press.current?.fired) {
          e.preventDefault();
          clearPress();
          return;
        }
        launch(desc);
      }}
      onContextMenu={(e) => showMenu(e, appMenu(desc))}
      className={`group flex ${compact ? "w-full max-w-[88px]" : "w-[98px]"} flex-col items-center gap-1.5 outline-none`}
    >
      <div
        data-drop-key={desc.key}
        className={`relative rounded-[24%] transition-shadow ${dropTarget ? "bg-white/15 ring-2 ring-white/80 shadow-[0_0_24px_rgb(139_156_255/.55)]" : ""}`}
        style={{ width: size, height: size }}
      >
        <span className="pointer-events-none absolute inset-x-[8%] -bottom-[14%] h-[34%] rounded-[50%] bg-[radial-gradient(closest-side,rgb(0_0_0/.5),transparent)] opacity-80 transition-opacity group-hover:opacity-60" />
        <div className="relative h-full w-full">{desc.icon}</div>
        {dot && <span className={`absolute -top-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-black/40 ${dot}`} />}
      </div>
      <span className={`line-clamp-2 max-w-full px-1 text-center ${compact ? "text-[11px]" : "text-[12px]"} leading-[1.2] text-ink/92 [text-shadow:0_1px_5px_rgb(0_0_0/.8)]`}>
        {desc.name}
      </span>
    </motion.button>
  );
}
