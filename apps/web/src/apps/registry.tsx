import { create } from "zustand";
import { lazy, useEffect, useMemo, useState, type ComponentType, type LazyExoticComponent, type ReactNode } from "react";
import { Lock } from "lucide-react";
import { usePrefs, type AppOverride, type Folder, type Shortcut } from "../lib/prefs";
import { api, type AppView } from "../lib/api";
import manifest from "../icons/manifest.json";
import { BuiltinIcon } from "../icons/packs";
import { useWm } from "../wm/store";

export type BuiltinProps = { winId: string; props?: Record<string, unknown> };

export type AppDesc = {
  key: string;
  name: string;
  category: string;
  description?: string;
  icon: ReactNode;
  kind: "builtin" | "iframe" | "tab";
  href?: string | null;
  app?: AppView;
  size?: { w: number; h: number };
  hidden?: boolean;
  userHidden?: boolean;
  shortcut?: Shortcut;
  props?: Record<string, unknown>;
  Component?: LazyExoticComponent<ComponentType<BuiltinProps>>;
};

function iconSrc(slug: string): string | null {
  if (!slug) return null;
  if (slug.startsWith("favicon:")) return `/api/favicon?url=${encodeURIComponent(slug.slice(8))}`;
  if (/^(https?:\/\/|\/)/.test(slug)) return slug;
  const local = (manifest as Record<string, string>)[slug];
  if (local) return local;
  if (/^[a-z0-9-]+$/i.test(slug)) return `/api/icons/${slug.toLowerCase()}`;
  return null;
}

function monogramHue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
  return h;
}

export function CatalogIcon({ slug, name }: { slug: string; name: string }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [slug]);
  const src = iconSrc(slug);
  const isFavicon = slug.startsWith("favicon:");
  const hue = monogramHue(name || slug || "a");
  if (src && !broken) {
    return isFavicon ? (
      <div className="flex h-full w-full items-center justify-center rounded-[24%] bg-white/[0.12] p-[18%] shadow-[inset_0_1px_0_rgb(255_255_255/.2),inset_0_0_0_1px_rgb(255_255_255/.08)]">
        <img src={src} alt="" className="h-full w-full object-contain" draggable={false} onError={() => setBroken(true)} />
      </div>
    ) : (
      <div className="flex h-full w-full items-center justify-center p-[7%] [container-type:size]">
        <img src={src} alt="" className="h-full w-full object-contain" draggable={false} onError={() => setBroken(true)} />
      </div>
    );
  }
  return (
    <div className="flex h-full w-full items-center justify-center p-[7%] [container-type:size]">
      <span
        className="flex h-full w-full items-center justify-center rounded-[24%] text-[46cqmin] font-semibold text-white shadow-[inset_0_1px_0_rgb(255_255_255/.28),inset_0_0_0_1px_rgb(255_255_255/.1)]"
        style={{ background: `linear-gradient(155deg, hsl(${hue} 65% 56% / 0.85), hsl(${(hue + 28) % 360} 62% 38% / 0.9))` }}
      >
        {(name[0] ?? "?").toUpperCase()}
      </span>
    </div>
  );
}

export const BUILTINS: AppDesc[] = [
  {
    key: "store",
    name: "App Store",
    category: "space",
    icon: <BuiltinIcon app="store" />,
    kind: "builtin",
    size: { w: 1040, h: 680 },
    Component: lazy(() => import("./store/Store")),
  },
  {
    key: "files",
    name: "Files",
    category: "space",
    icon: <BuiltinIcon app="files" />,
    kind: "builtin",
    size: { w: 980, h: 620 },
    Component: lazy(() => import("./files/Files")),
  },
  {
    key: "dashboard",
    name: "Dashboard",
    category: "space",
    icon: <BuiltinIcon app="dashboard" />,
    kind: "builtin",
    size: { w: 1280, h: 800 },
    Component: lazy(() => import("./dashboard/Dashboard")),
  },
  {
    key: "monitor",
    name: "Live Monitor",
    category: "space",
    icon: <BuiltinIcon app="monitor" />,
    kind: "builtin",
    size: { w: 1040, h: 680 },
    Component: lazy(() => import("./monitor/Monitor")),
  },
  {
    key: "terminal",
    name: "Terminal",
    category: "space",
    icon: <BuiltinIcon app="terminal" />,
    kind: "builtin",
    size: { w: 860, h: 520 },
    Component: lazy(() => import("./terminal/Terminal")),
  },
  {
    key: "vms",
    name: "Virtual Machines",
    category: "space",
    icon: <BuiltinIcon app="vm" />,
    kind: "builtin",
    size: { w: 1040, h: 680 },
    Component: lazy(() => import("./vms/VMs")),
  },
  {
    key: "machines",
    name: "Machines",
    category: "space",
    icon: <BuiltinIcon app="machines" />,
    kind: "builtin",
    size: { w: 900, h: 560 },
    Component: lazy(() => import("./machines/Machines")),
  },
  {
    key: "settings",
    name: "Settings",
    category: "space",
    icon: <BuiltinIcon app="settings" />,
    kind: "builtin",
    size: { w: 900, h: 620 },
    Component: lazy(() => import("./settings/Settings")),
  },
];

type AppsState = {
  apps: AppView[];
  others: AppView["containers"];
  loaded: boolean;
  refresh: () => Promise<void>;
};

export const useApps = create<AppsState>((set) => ({
  apps: [],
  others: [],
  loaded: false,
  refresh: async () => {
    const data = await api.get<{ apps: AppView[]; others: AppView["containers"] }>("/apps");
    set({ apps: data.apps, others: data.others, loaded: true });
  },
}));

export function catalogDesc(
  app: AppView,
  overrides: Record<string, AppOverride> = usePrefs.getState().appOverrides ?? {},
  hiddenApps: string[] = usePrefs.getState().hiddenApps ?? [],
): AppDesc {
  const key = `app:${app.id}`;
  const ov = overrides[key];
  const name = ov?.name?.trim() || app.name;
  const icon = ov?.icon?.trim() || app.icon;
  const href = ov?.url !== undefined ? (ov.url.trim() || null) : app.href;
  const open = ov?.openIn ?? app.open;
  return {
    key,
    name,
    category: app.category,
    description: app.description,
    icon: <CatalogIcon slug={icon} name={name} />,
    kind: href ? open : "builtin",
    href,
    app,
    userHidden: hiddenApps.includes(key),
    Component: href ? undefined : AppInfoLazy,
    size: href ? undefined : { w: 820, h: 600 },
  };
}

const AppInfoLazy = lazy(() => import("./appinfo/AppInfo"));

export const APP_INFO: AppDesc = {
  key: "appinfo",
  name: "App",
  category: "space",
  icon: <BuiltinIcon app="settings" />,
  kind: "builtin",
  hidden: true,
  size: { w: 820, h: 600 },
  Component: AppInfoLazy,
};

export function ShortcutIcon({ url, name }: { url: string; name: string }) {
  return (
    <div className="flex h-full w-full items-center justify-center rounded-[24%] bg-white/[0.12] p-[20%] shadow-[inset_0_1px_0_rgb(255_255_255/.2),inset_0_0_0_1px_rgb(255_255_255/.08)]">
      <img
        src={`/api/favicon?url=${encodeURIComponent(url)}`}
        alt=""
        draggable={false}
        className="h-full w-full object-contain"
        onError={(e) => {
          const el = e.currentTarget;
          el.replaceWith(Object.assign(document.createElement("span"), { textContent: name[0]?.toUpperCase() ?? "?", className: "text-[1.6em] font-semibold text-white" }));
        }}
      />
    </div>
  );
}

export function shortcutDesc(s: Shortcut): AppDesc {
  return {
    key: `link:${s.id}`,
    name: s.name,
    category: "Shortcuts",
    description: s.url,
    icon: <ShortcutIcon url={s.url} name={s.name} />,
    kind: s.openIn === "window" ? "iframe" : "tab",
    href: s.url,
    shortcut: s,
  };
}

export function allApps(
  apps: AppView[],
  shortcuts: Shortcut[] = usePrefs.getState().shortcuts ?? [],
  overrides: Record<string, AppOverride> = usePrefs.getState().appOverrides ?? {},
  hiddenApps: string[] = usePrefs.getState().hiddenApps ?? [],
): AppDesc[] {
  const hiddenSet = new Set(hiddenApps);
  return [
    ...BUILTINS.map((b) => (hiddenSet.has(b.key) ? { ...b, userHidden: true } : b)),
    ...shortcuts.map((s) => {
      const d = shortcutDesc(s);
      return hiddenSet.has(d.key) ? { ...d, userHidden: true } : d;
    }),
    ...apps.map((a) => catalogDesc(a, overrides, hiddenApps)),
  ];
}

function FolderIcon({ folder }: { folder: Folder }) {
  const apps = useApps((s) => s.apps);
  const shortcuts = usePrefs((p) => p.shortcuts);
  const overrides = usePrefs((p) => p.appOverrides);
  const hiddenApps = usePrefs((p) => p.hiddenApps);
  const inside = useMemo(() => {
    const all = allApps(apps, shortcuts ?? [], overrides ?? {}, hiddenApps ?? []);
    return folder.keys.map((k) => all.find((d) => d.key === k)).filter((d): d is AppDesc => !!d).slice(0, 4);
  }, [apps, shortcuts, overrides, hiddenApps, folder.keys]);
  return (
    <div className="relative grid h-full w-full grid-cols-2 gap-[6%] rounded-[24%] bg-white/[0.16] p-[12%] shadow-[inset_0_1px_0_rgb(255_255_255/.3),inset_0_0_0_1px_rgb(255_255_255/.1)]">
      {folder.locked ? (
        <div className="col-span-2 row-span-2 flex items-center justify-center text-white/90">
          <Lock className="h-1/2 w-1/2" strokeWidth={2.2} />
        </div>
      ) : (
        inside.map((d) => <div key={d.key}>{d.icon}</div>)
      )}
    </div>
  );
}

const FolderApp = lazy(() => import("./folder/Folder"));

export function folderDesc(f: Folder): AppDesc {
  return {
    key: `folder:${f.id}`,
    name: f.name,
    category: "Folders",
    icon: <FolderIcon folder={f} />,
    kind: "builtin",
    size: { w: 640, h: 440 },
    props: { id: f.id },
    Component: FolderApp,
  };
}

export function useAllApps(): AppDesc[] {
  const apps = useApps((s) => s.apps);
  const shortcuts = usePrefs((p) => p.shortcuts);
  const folders = usePrefs((p) => p.folders);
  const overrides = usePrefs((p) => p.appOverrides);
  const hiddenApps = usePrefs((p) => p.hiddenApps);
  return useMemo(() => {
    const boxed = new Set((folders ?? []).flatMap((f) => f.keys));
    return [...allApps(apps, shortcuts ?? [], overrides ?? {}, hiddenApps ?? []).filter((d) => !boxed.has(d.key)), ...(folders ?? []).map(folderDesc)];
  }, [apps, shortcuts, folders, overrides, hiddenApps]);
}

export const VM_CONSOLE: AppDesc = {
  key: "vm",
  name: "VM",
  category: "space",
  icon: <BuiltinIcon app="vm" />,
  kind: "builtin",
  hidden: true,
  size: { w: 1120, h: 720 },
  Component: lazy(() => import("./vms/Console")),
};

export function findDesc(key: string, apps: AppView[]): AppDesc | undefined {
  if (key === "appinfo") return APP_INFO;
  if (key.startsWith("folder:")) {
    const f = usePrefs.getState().folders.find((x) => x.id === key.slice(7));
    return f && folderDesc(f);
  }
  if (key.startsWith("vm:")) return { ...VM_CONSOLE, key, name: key.slice(3) };
  return allApps(apps).find((d) => d.key === key);
}

export function launch(desc: AppDesc, props?: Record<string, unknown>) {
  if (desc.kind === "tab" && desc.href) {
    window.open(desc.href, "_blank", "noopener,noreferrer");
    return;
  }
  const finalProps = desc.app && !desc.href ? { id: desc.app.id, ...props } : { ...desc.props, ...props };
  useWm.getState().open(desc.key, { title: desc.name, size: desc.size, props: finalProps });
  window.dispatchEvent(new CustomEvent("space:launch", { detail: desc.key }));
}

export function openAppInfo(app: AppView, tab?: string) {
  useWm.getState().open(`appinfo:${app.id}`, { title: app.name, size: APP_INFO.size, props: { id: app.id, tab } });
}
