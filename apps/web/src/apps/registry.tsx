import { create } from "zustand";
import { lazy, type ComponentType, type LazyExoticComponent, type ReactNode } from "react";
import { api, type AppView } from "../lib/api";
import manifest from "../icons/manifest.json";
import { FilesIcon, MachinesIcon, MonitorIcon, SettingsIcon, TerminalIcon } from "../icons/BuiltinIcons";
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
  Component?: LazyExoticComponent<ComponentType<BuiltinProps>>;
};

export function CatalogIcon({ slug, name }: { slug: string; name: string }) {
  const src = (manifest as Record<string, string>)[slug];
  return (
    <div
      className="flex h-full w-full items-center justify-center rounded-[22%] p-[16%]"
      style={{
        background: "linear-gradient(180deg, #fbfcff 0%, #dde2ef 100%)",
        boxShadow: "inset 0 0 0 1px rgb(255 255 255 / .6), inset 0 -2px 4px rgb(0 0 0 / .08)",
      }}
    >
      {src ? (
        <img src={src} alt="" className="h-full w-full object-contain" draggable={false} />
      ) : (
        <span className="text-[40%] font-bold text-slate-700">{name[0]}</span>
      )}
    </div>
  );
}

export const BUILTINS: AppDesc[] = [
  {
    key: "files",
    name: "Files",
    category: "space",
    icon: <FilesIcon />,
    kind: "builtin",
    size: { w: 980, h: 620 },
    Component: lazy(() => import("./files/Files")),
  },
  {
    key: "monitor",
    name: "Live Monitor",
    category: "space",
    icon: <MonitorIcon />,
    kind: "builtin",
    size: { w: 1040, h: 680 },
    Component: lazy(() => import("./monitor/Monitor")),
  },
  {
    key: "terminal",
    name: "Terminal",
    category: "space",
    icon: <TerminalIcon />,
    kind: "builtin",
    size: { w: 860, h: 520 },
    Component: lazy(() => import("./terminal/Terminal")),
  },
  {
    key: "machines",
    name: "Machines",
    category: "space",
    icon: <MachinesIcon />,
    kind: "builtin",
    size: { w: 900, h: 560 },
    Component: lazy(() => import("./machines/Machines")),
  },
  {
    key: "settings",
    name: "Settings",
    category: "space",
    icon: <SettingsIcon />,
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
  icon: <SettingsIcon />,
  kind: "builtin",
  hidden: true,
  size: { w: 820, h: 600 },
  Component: AppInfoLazy,
};

export function allApps(apps: AppView[]): AppDesc[] {
  return [...BUILTINS, ...apps.map(catalogDesc)];
}

export function findDesc(key: string, apps: AppView[]): AppDesc | undefined {
  if (key === "appinfo") return APP_INFO;
  return allApps(apps).find((d) => d.key === key);
}

export function launch(desc: AppDesc, props?: Record<string, unknown>) {
  if (desc.kind === "tab" && desc.href) {
    window.open(desc.href, "_blank", "noopener");
    return;
  }
  const finalProps = desc.app && !desc.href ? { id: desc.app.id, ...props } : props;
  useWm.getState().open(desc.key, { title: desc.name, size: desc.size, props: finalProps });
  window.dispatchEvent(new CustomEvent("space:launch", { detail: desc.key }));
}

export function openAppInfo(app: AppView, tab?: string) {
  useWm.getState().open(`appinfo:${app.id}`, { title: app.name, size: APP_INFO.size, props: { id: app.id, tab } });
}
