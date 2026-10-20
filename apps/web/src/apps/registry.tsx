import { create } from "zustand";
import { lazy, useMemo, useState, type ComponentType, type LazyExoticComponent, type ReactNode } from "react";
import { Lock } from "lucide-react";
import { usePrefs, type Folder, type Shortcut } from "../lib/prefs";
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
  shortcut?: Shortcut;
  props?: Record<string, unknown>;
  Component?: LazyExoticComponent<ComponentType<BuiltinProps>>;
};

export function CatalogIcon({ slug, name }: { slug: string; name: string }) {
  const [broken, setBroken] = useState(false);
  const src = /^https:\/\//.test(slug) ? slug : (manifest as Record<string, string>)[slug];
  return (
    <div className="flex h-full w-full items-center justify-center p-[7%] [container-type:size]">
      {src && !broken ? (
        <img src={src} alt="" className="h-full w-full object-contain" draggable={false} onError={() => setBroken(true)} />
      ) : (
        <span className="flex h-full w-full items-center justify-center rounded-[22%] bg-white/15 text-[50cqmin] font-bold text-white">{name[0]}</span>
      )}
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

export function catalogDesc(app: AppView): AppDesc {
  return {
    key: `app:${app.id}`,
    name: app.name,
    category: app.category,
    description: app.description,
    icon: <CatalogIcon slug={app.icon} name={app.name} />,
    kind: app.href ? app.open : "builtin",
    href: app.href,
    app,
    Component: app.href ? undefined : AppInfoLazy,
    size: app.href ? undefined : { w: 820, h: 600 },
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

export function allApps(apps: AppView[], shortcuts: Shortcut[] = usePrefs.getState().shortcuts ?? []): AppDesc[] {
  return [...BUILTINS, ...shortcuts.map(shortcutDesc), ...apps.map(catalogDesc)];
}

function FolderIcon({ folder }: { folder: Folder }) {
  const apps = useApps((s) => s.apps);
  const shortcuts = usePrefs((p) => p.shortcuts);
  const inside = useMemo(() => {
    const all = allApps(apps, shortcuts ?? []);
    return folder.keys.map((k) => all.find((d) => d.key === k)).filter((d): d is AppDesc => !!d).slice(0, 4);
  }, [apps, shortcuts, folder.keys]);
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
  return useMemo(() => {
    const boxed = new Set((folders ?? []).flatMap((f) => f.keys));
    return [...allApps(apps, shortcuts ?? []).filter((d) => !boxed.has(d.key)), ...(folders ?? []).map(folderDesc)];
  }, [apps, shortcuts, folders]);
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
