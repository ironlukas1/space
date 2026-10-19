import { Bell, ExternalLink, Info, LogOut, Maximize2, Minus, RotateCw, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { pct } from "../lib/format";
import { useOverview } from "../lib/overview";
import { useWm } from "../wm/store";
import { useApps, findDesc } from "../apps/registry";
import { useMenu } from "./ContextMenu";

export function TopBar({ onSpotlight, onLogout, onNotifications, unread }: { onSpotlight: () => void; onLogout: () => void; onNotifications: () => void; unread: number }) {
  const [now, setNow] = useState(new Date());
  const focused = useWm((s) => s.wins.find((w) => w.id === s.focused));
  const apps = useApps((s) => s.apps);
  const o = useOverview();
  const showMenu = useMenu((s) => s.show);
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 10_000);
    return () => clearInterval(t);
  }, []);
  const title = focused ? (focused.key.startsWith("appinfo:") ? focused.title : (findDesc(focused.key, apps)?.name ?? focused.title)) : "";

  return (
    <div
      className="fixed inset-x-0 top-0 flex h-[30px] items-center gap-4 px-4 text-[13px] whitespace-nowrap"
      style={{
        zIndex: 95000,
        background: "linear-gradient(180deg, rgb(4 6 14 / 0.55), rgb(4 6 14 / 0.18) 70%, transparent)",
        textShadow: "0 1px 6px rgb(0 0 0 / 0.6)",
      }}
    >
      <button
        className="flex items-center gap-1.5 font-semibold tracking-tight"
        onClick={(e) =>
          showMenu({ clientX: e.currentTarget.getBoundingClientRect().left, clientY: 30 }, [
            { label: "About space", icon: Info, onClick: () => window.dispatchEvent(new CustomEvent("space:open", { detail: { key: "settings", props: { page: "about" } } })) },
            "sep",
            { label: "Log out", icon: LogOut, onClick: onLogout },
          ])
        }
      >
        <img src="/favicon.svg" alt="" className="h-[15px] w-[15px]" />
        space
      </button>
      {focused && (
        <button
          className="rounded-md px-1.5 py-0.5 font-semibold text-ink/95 hover:bg-white/10"
          onClick={(e) => {
            const wm = useWm.getState();
            const desc = findDesc(focused.key, apps);
            showMenu({ clientX: e.currentTarget.getBoundingClientRect().left, clientY: 30 }, [
              ...(desc?.href
                ? [
                    { label: "Reload", icon: RotateCw, onClick: () => wm.reload(focused.id) },
                    { label: "Open in new tab", icon: ExternalLink, onClick: () => window.open(desc.href!, "_blank", "noopener,noreferrer") },
                    "sep" as const,
                  ]
                : []),
              { label: "Minimize", icon: Minus, onClick: () => wm.minimize(focused.id) },
              { label: focused.mode === "max" ? "Restore size" : "Zoom", icon: Maximize2, onClick: () => wm.setMode(focused.id, focused.mode === "max" ? "normal" : "max") },
              "sep",
              { label: `Close ${title}`, icon: X, onClick: () => wm.close(focused.id) },
            ]);
          }}
        >
          {title}
        </button>
      )}
      <div className="ml-auto flex items-center gap-3.5 text-ink/85">
        <span className="hidden tabular-nums text-ink-dim sm:inline" title="CPU">
          CPU {pct(o?.live?.cpu.percent)}
        </span>
        <button title="Search (Ctrl K)" onClick={onSpotlight} className="hover:text-ink">
          <Search size={14} />
        </button>
        <button title="Notifications" onClick={onNotifications} className="relative hover:text-ink">
          <Bell size={14} />
          {unread > 0 && <span className="absolute -top-1 -right-1.5 h-2 w-2 rounded-full bg-bad" />}
        </button>
        <span className="tabular-nums">
          {now.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}{" "}
          {now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
        </span>
      </div>
    </div>
  );
}
