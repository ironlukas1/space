import { motion } from "motion/react";
import { api, type AppView } from "../lib/api";
import { launch, openAppInfo, useApps, type AppDesc } from "../apps/registry";
import { usePrefs } from "../lib/prefs";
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
  const act = (action: string) => api.post(`/apps/${app!.id}/${action}`).finally(refresh);
  return [
    { label: "Open", onClick: () => launch(desc) },
    ...(desc.href ? [{ label: "Open in new tab", onClick: () => window.open(desc.href!, "_blank", "noopener") }] : []),
    ...(app
      ? [
          "sep" as const,
          { label: "Info, logs & settings", onClick: () => openAppInfo(app) },
          { label: "Restart", onClick: () => act("restart") },
          app.state === "stopped"
            ? { label: "Start", onClick: () => act("start") }
            : { label: "Stop", onClick: () => act("stop"), danger: true },
        ]
      : []),
    ...(desc.shortcut
      ? [
          "sep" as const,
          { label: "Edit shortcut", onClick: () => window.dispatchEvent(new CustomEvent("space:edit-shortcut", { detail: desc.shortcut })) },
          {
            label: "Remove shortcut",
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
    pins.includes(desc.key)
      ? { label: "Remove from Dock", onClick: () => setPrefs({ dock: pins.filter((k) => k !== desc.key) }) }
      : { label: "Keep in Dock", onClick: () => setPrefs({ dock: [...pins, desc.key] }) },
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
      <div className="relative drop-shadow-[0_8px_14px_rgb(0_0_0/0.4)]" style={{ width: size, height: size }}>
        {desc.icon}
        {dot && <span className={`absolute -top-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-black/40 ${dot}`} />}
      </div>
      <span className="line-clamp-1 max-w-full px-1 text-[12px] text-ink/90 [text-shadow:0_1px_4px_rgb(0_0_0/.7)]">{desc.name}</span>
    </motion.button>
  );
}
