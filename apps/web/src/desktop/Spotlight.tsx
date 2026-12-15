import { Command } from "cmdk";
import { AnimatePresence, motion } from "motion/react";
import { AppWindow, Check, ChevronDown, Folder, Info, Play, RotateCw, Search, Settings2, Sparkles, Square, Zap, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BUILTINS, launch, openAppInfo, useAllApps, useApps } from "../apps/registry";
import { kindOf, KindIcon } from "../apps/files/types";
import { LiquidGlass } from "../glass/LiquidGlass";
import { api } from "../lib/api";
import { useNotify } from "../lib/notify";
import { usePrefs } from "../lib/prefs";

const VERB = { restart: "Restarting", stop: "Stopping", start: "Starting" } as const;

type Scope = "all" | "apps" | "files" | "settings" | "actions";
const SCOPES: { id: Scope; label: string; icon: LucideIcon }[] = [
  { id: "all", label: "Everywhere", icon: Sparkles },
  { id: "apps", label: "Apps", icon: AppWindow },
  { id: "files", label: "Files", icon: Folder },
  { id: "settings", label: "Settings", icon: Settings2 },
  { id: "actions", label: "Actions", icon: Zap },
];

const SETTINGS: { page: string; label: string; keywords: string }[] = [
  { page: "wallpaper", label: "Wallpaper", keywords: "background image scene blender wallhaven" },
  { page: "desktop", label: "Widgets", keywords: "desktop arrange rearrange move" },
  { page: "appearance", label: "App icons", keywords: "icon pack theme style" },
  { page: "appearance", label: "Appearance", keywords: "glass liquid frosted motion animations" },
  { page: "desktop", label: "Dock", keywords: "desktop pin" },
  { page: "updates", label: "Updates", keywords: "update upgrade watchtower images pull" },
  { page: "homeassistant", label: "Home Assistant", keywords: "ha smart home lights token entities" },
  { page: "account", label: "Account", keywords: "name password totp two factor" },
  { page: "notifications", label: "Notifications", keywords: "webhooks alertmanager uptime kuma" },
  { page: "about", label: "About & versions", keywords: "rollback version update system" },
];

type FileHit = { root: string; rootName: string; path: string; name: string; type: "dir" | "file" | "broken" };

export function Spotlight({ onClose }: { onClose: () => void }) {
  const apps = useApps((s) => s.apps);
  const refresh = useApps((s) => s.refresh);
  const toast = useNotify((s) => s.toast);
  const dock = usePrefs((p) => p.dock);
  const all = useAllApps();
  const list = useMemo(() => all.filter((d) => !d.hidden), [all]);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<Scope>("all");
  const [scopeOpen, setScopeOpen] = useState(false);
  const [files, setFiles] = useState<FileHit[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const settings = BUILTINS.find((b) => b.key === "settings")!;
  const filesApp = BUILTINS.find((b) => b.key === "files")!;
  const q = query.trim();
  const show = (s: Scope) => scope === "all" || scope === s;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") scopeOpen ? setScopeOpen(false) : onClose();
      if (e.key === "Tab") {
        e.preventDefault();
        const i = SCOPES.findIndex((s) => s.id === scope);
        setScope(SCOPES[(i + (e.shiftKey ? SCOPES.length - 1 : 1)) % SCOPES.length].id);
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [scope, scopeOpen]);

  useEffect(() => {
    if (!show("files") || q.length < 2) return setFiles([]);
    let stale = false;
    const t = setTimeout(() => {
      api
        .get<FileHit[]>(`/files/search-all?limit=${scope === "files" ? 40 : 6}&q=${encodeURIComponent(q)}`)
        .then((r) => !stale && setFiles(r))
        .catch(() => !stale && setFiles([]));
    }, 220);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [q, scope]);

  const run = (fn: () => void) => {
    onClose();
    fn();
  };
  const act = (id: string, name: string, action: "restart" | "stop" | "start") =>
    (action !== "stop" || confirm(`Stop ${name}?`)) &&
    run(() => {
      toast({ title: `${VERB[action]} ${name}…`, level: "info" });
      api
        .post(`/apps/${id}/${action}`)
        .then(() => toast({ title: `${name}: ${action} done`, level: "success" }))
        .catch((e) => toast({ title: `${name}: ${action} failed`, body: String(e.message ?? e), level: "error" }))
        .finally(refresh);
    });

  const suggested = useMemo(() => {
    const keys = ["files", "monitor", "machines", ...dock.filter((k) => k.startsWith("app:"))];
    return keys.map((k) => list.find((d) => d.key === k && !d.userHidden)).filter(Boolean).slice(0, 6) as typeof list;
  }, [list, dock]);
  const appItems = q ? list : scope === "apps" ? list.filter((d) => !d.userHidden) : suggested;
  const settingItems = q || scope === "settings" ? SETTINGS : SETTINGS.slice(0, 3);
  const current = SCOPES.find((s) => s.id === scope)!;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.18 } }}
      className="spot-backdrop fixed inset-0 flex flex-col items-center px-3 pt-[6vh] sm:pt-[9vh]"
      style={{ zIndex: 150000 }}
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <motion.img
        src="/favicon.svg"
        alt=""
        initial={{ y: 14, scale: 0.8, opacity: 0 }}
        animate={{ y: 0, scale: 1, opacity: 1 }}
        exit={{ y: 8, scale: 0.9, opacity: 0 }}
        transition={{ type: "spring", stiffness: 300, damping: 24, delay: 0.04 }}
        className="pointer-events-none mb-6 hidden h-[68px] w-[68px] drop-shadow-[0_10px_30px_rgb(120_130_255/.45)] sm:block"
      />
      <motion.div
        initial={{ y: 18, scale: 0.96, opacity: 0 }}
        animate={{ y: 0, scale: 1, opacity: 1 }}
        exit={{ y: 10, scale: 0.97, opacity: 0, transition: { duration: 0.16 } }}
        transition={{ type: "spring", stiffness: 380, damping: 30 }}
        className="w-full max-w-[680px]"
      >
        <LiquidGlass focusLayer radius={28} bezel={26} refraction={1} frost={1.1} chroma={0.28} magnify={0.025} shadow={0.55} tint={[0.03, 0.04, 0.08, 0.32]} className="w-full p-2 sm:p-2.5">
          <Command
            loop
            label="Spotlight"
            shouldFilter
            filter={(value, search) => {
              const v = value.toLowerCase();
              const words = search.toLowerCase().split(/\s+/).filter(Boolean);
              if (!words.every((w) => v.includes(w))) return 0;
              return v.split(" ")[1]?.startsWith(words[0]) ? 1 : 0.6;
            }}
            className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-ink-faint [&_[cmdk-group-heading]]:uppercase"
          >
            <div className="relative flex h-[52px] items-center gap-3 rounded-[21px] bg-white/[0.07] pr-1.5 pl-4 shadow-[inset_0_1px_0_rgb(255_255_255/.1),inset_0_0_0_1px_rgb(255_255_255/.06)]">
              <Search size={18} className="shrink-0 text-ink-dim" />
              <Command.Input
                ref={input}
                autoFocus
                value={query}
                onValueChange={setQuery}
                placeholder={scope === "all" ? "Search apps, files, settings and actions" : `Search ${current.label.toLowerCase()}`}
                className="h-full w-full bg-transparent text-[16px] outline-none placeholder:text-ink-faint"
              />
              <button
                onClick={() => setScopeOpen((v) => !v)}
                className="flex h-[38px] shrink-0 items-center gap-2 rounded-[15px] bg-white/[0.08] pr-2.5 pl-3 text-[13px] font-medium text-ink/90 shadow-[inset_0_1px_0_rgb(255_255_255/.1)] hover:bg-white/[0.13]"
              >
                <current.icon size={14} className="text-accent" />
                {current.label}
                <ChevronDown size={14} className={`text-ink-dim transition-transform ${scopeOpen ? "rotate-180" : ""}`} />
              </button>
              <AnimatePresence>
                {scopeOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: -6, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -4, scale: 0.98, transition: { duration: 0.1 } }}
                    transition={{ type: "spring", stiffness: 500, damping: 34 }}
                    className="glass-menu absolute top-[48px] right-0 z-10 w-[200px] rounded-[18px] p-1.5"
                    style={{ transformOrigin: "top right" }}
                  >
                    {SCOPES.map((s) => (
                      <button
                        key={s.id}
                        onClick={() => {
                          setScope(s.id);
                          setScopeOpen(false);
                          input.current?.focus();
                        }}
                        className="flex h-9 w-full items-center gap-2.5 rounded-[12px] px-2.5 text-left text-[13px] hover:bg-white/[0.1]"
                      >
                        <s.icon size={15} className="text-ink-dim" />
                        {s.label}
                        {s.id === scope && <Check size={14} className="ml-auto text-ink-dim" />}
                      </button>
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            <Command.List className="scroll-thin max-h-[min(470px,54vh)] overflow-y-auto px-0.5 pt-2 pb-0.5">
              <Command.Empty className="px-3 py-8 text-center text-[13px] text-ink-dim">No results{scope !== "all" ? ` in ${current.label}` : ""}</Command.Empty>
              {show("apps") && (
                <Command.Group heading={q || scope === "apps" ? "Apps" : "Suggestions"}>
                  {appItems.map((d) => (
                    <Item key={d.key} value={`app ${d.name} ${d.description ?? ""} ${d.category}`} icon={<span className="block h-9 w-9">{d.icon}</span>} onSelect={() => run(() => launch(d))}>
                      {d.name}
                      {d.app && d.app.state !== "running" && <span className="ml-2 text-[12px] text-warn">{d.app.state}</span>}
                    </Item>
                  ))}
                </Command.Group>
              )}
              {show("files") && files.length > 0 && (
                <Command.Group heading="Files">
                  {files.map((f) => (
                    <Item
                      key={`${f.root}:${f.path}/${f.name}`}
                      value={`file ${f.name} ${f.rootName} ${f.path} ${q}`}
                      icon={<KindIcon kind={kindOf(f)} size={30} />}
                      suffix={`in ${f.path ? `${f.rootName}/${f.path}` : f.rootName}`}
                      onSelect={() =>
                        run(() => launch(filesApp, f.type === "dir" ? { root: f.root, path: f.path ? `${f.path}/${f.name}` : f.name } : { root: f.root, path: f.path, select: f.name }))
                      }
                    >
                      {f.name}
                    </Item>
                  ))}
                </Command.Group>
              )}
              {show("settings") && (
                <Command.Group heading="Settings">
                  {settingItems.map((s) => (
                    <Item key={s.label} value={`settings ${s.label} ${s.keywords}`} icon={<span className="block h-9 w-9">{settings.icon}</span>} suffix="in Settings" onSelect={() => run(() => launch(settings, { page: s.page }))}>
                      {s.label}
                    </Item>
                  ))}
                </Command.Group>
              )}
              {show("actions") && (q || scope === "actions") && (
                <Command.Group heading="Actions">
                  {apps.filter((a) => a.state !== "missing").flatMap((a) => [
                    <Item key={`r${a.id}`} value={`restart ${a.name}`} icon={<ActionIcon icon={RotateCw} />} suffix={a.name} onSelect={() => act(a.id, a.name, "restart")}>
                      Restart {a.name}
                    </Item>,
                    a.state === "stopped" ? (
                      <Item key={`s${a.id}`} value={`start ${a.name}`} icon={<ActionIcon icon={Play} />} suffix={a.name} onSelect={() => act(a.id, a.name, "start")}>
                        Start {a.name}
                      </Item>
                    ) : (
                      <Item key={`s${a.id}`} value={`stop ${a.name}`} icon={<ActionIcon icon={Square} />} suffix={a.name} onSelect={() => act(a.id, a.name, "stop")}>
                        Stop {a.name}
                      </Item>
                    ),
                    <Item key={`i${a.id}`} value={`logs info ${a.name}`} icon={<ActionIcon icon={Info} />} suffix={a.name} onSelect={() => run(() => openAppInfo(a, "logs"))}>
                      Logs of {a.name}
                    </Item>,
                  ])}
                </Command.Group>
              )}
            </Command.List>
          </Command>
        </LiquidGlass>
      </motion.div>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { delay: 0.2 } }} exit={{ opacity: 0 }} className="pointer-events-none mt-4 text-[12px] text-ink-faint">
        Tab switches where to search · Esc closes
      </motion.div>
    </motion.div>
  );
}

function ActionIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className="flex h-9 w-9 items-center justify-center rounded-[11px] bg-white/[0.09] shadow-[inset_0_1px_0_rgb(255_255_255/.12)]">
      <Icon size={16} className="text-ink/85" />
    </span>
  );
}

function Item({ children, value, icon, suffix, onSelect }: { children: ReactNode; value: string; icon: ReactNode; suffix?: string; onSelect: () => void }) {
  return (
    <Command.Item
      value={value}
      onSelect={onSelect}
      className="flex h-[54px] cursor-default items-center gap-3.5 rounded-[17px] px-3 text-[15px] transition-colors data-[selected=true]:bg-white/[0.11] data-[selected=true]:shadow-[inset_0_1px_0_rgb(255_255_255/.08)]"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center">{icon}</span>
      <span className="min-w-0 truncate">{children}</span>
      {suffix && <span className="min-w-0 shrink truncate text-[14px] text-ink-faint">{suffix}</span>}
    </Command.Item>
  );
}
