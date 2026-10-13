import { Bell, Search } from "lucide-react";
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
      className="fixed inset-x-0 top-0 flex h-[30px] items-center gap-4 px-4 text-[13px]"
      style={{
        zIndex: 95000,
        background: "rgb(10 12 24 / 0.28)",
        backdropFilter: "blur(30px) saturate(1.6)",
        WebkitBackdropFilter: "blur(30px) saturate(1.6)",
        boxShadow: "inset 0 -1px 0 rgb(255 255 255 / 0.06)",
      }}
    >
      <button
        className="flex items-center gap-1.5 font-semibold tracking-tight"
        onClick={(e) =>
          showMenu({ clientX: e.currentTarget.getBoundingClientRect().left, clientY: 30 }, [
            { label: "About space", onClick: () => window.dispatchEvent(new CustomEvent("space:open", { detail: "settings" })) },
            "sep",
            { label: "Log out", onClick: onLogout },
          ])
        }
      >
        <img src="/favicon.svg" alt="" className="h-[15px] w-[15px]" />
        space
      </button>
      <span className="font-medium text-ink/90">{title}</span>
      <div className="ml-auto flex items-center gap-3.5 text-ink/85">
        <span className="tabular-nums text-ink-dim" title="CPU">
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
