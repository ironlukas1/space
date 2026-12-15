import { ArrowDownToLine, Bell, Check, Home, Image, Info, Monitor, Palette, RotateCw, Search, User } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { WallpaperPage } from "./WallpaperPage";
import { ICON_APPS, ICON_PACKS, PackIcon } from "../../icons/packs";
import { MAX_WIDGETS } from "../../desktop/Widgets";
import { api } from "../../lib/api";
import { duration } from "../../lib/format";
import { useNotify } from "../../lib/notify";
import { useOverview } from "../../lib/overview";
import { usePrefs } from "../../lib/prefs";
import { Button, Row, Section, Segmented, Sidebar, Toggle } from "../ui";
import { allApps, CatalogIcon, openAppInfo, useApps, type BuiltinProps } from "../registry";
import { useHa, type HaEntity } from "../../lib/ha";

type Page = "wallpaper" | "appearance" | "desktop" | "updates" | "homeassistant" | "account" | "notifications" | "about";

export default function Settings({ props }: BuiltinProps) {
  const [page, setPage] = useState<Page>((props?.page as Page) ?? "wallpaper");
  useEffect(() => {
    if (props?.page) setPage(props.page as Page);
  }, [props]); // the object itself, so launching the same page again still navigates after the user moved away
  return (
    <div className="absolute inset-0 flex flex-col md:flex-row">
      <Sidebar
        value={page}
        onChange={setPage}
        items={[
          { value: "wallpaper", label: "Wallpaper", icon: <Image size={15} /> },
          { value: "appearance", label: "Appearance", icon: <Palette size={15} /> },
          { value: "desktop", label: "Desktop & Dock", icon: <Monitor size={15} /> },
          { value: "updates", label: "Updates", icon: <ArrowDownToLine size={15} /> },
          { value: "homeassistant", label: "Home Assistant", icon: <Home size={15} /> },
          { value: "account", label: "Account", icon: <User size={15} /> },
          { value: "notifications", label: "Notifications", icon: <Bell size={15} /> },
          { value: "about", label: "About", icon: <Info size={15} /> },
        ]}
      />
      <div className="scroll-thin min-h-0 min-w-0 flex-1 overflow-y-auto p-4 md:p-6">
        {page === "wallpaper" && <WallpaperPage />}
        {page === "appearance" && <Appearance />}
        {page === "desktop" && <DesktopPage />}
        {page === "updates" && <UpdatesPage />}
        {page === "homeassistant" && <HomeAssistantPage />}
        {page === "account" && <Account />}
        {page === "notifications" && <Notifications />}
        {page === "about" && <About />}
      </div>
    </div>
  );
}

function Appearance() {
  const prefs = usePrefs();
  return (
    <>
      <Section title="Glass">
        <Row label="Glass style" hint="Liquid renders real refraction of the wallpaper. Frosted is a plain blur. Low power drops blur and stops the wallpaper animation, for slow GPUs and battery.">
          <Segmented
            value={prefs.glass}
            onChange={(glass) => prefs.set({ glass })}
            options={[
              { value: "liquid", label: "Liquid" },
              { value: "frosted", label: "Frosted" },
              { value: "lowpower", label: "Low power" },
            ]}
          />
        </Row>
        <Row label="Pause the wallpaper" hint="Freezes the animated wallpaper so open apps get the GPU. A VM console in front always pauses it.">
          <Segmented
            value={prefs.wallpaperPause}
            onChange={(wallpaperPause) => prefs.set({ wallpaperPause })}
            options={[
              { value: "windows", label: "With any window" },
              { value: "maximized", label: "When maximized" },
              { value: "never", label: "Never" },
            ]}
          />
        </Row>
        <Row label="Reduce motion" hint="Turns off window and dock animations.">
          <Toggle checked={prefs.reduceMotion} onChange={(reduceMotion) => prefs.set({ reduceMotion })} />
        </Row>
      </Section>
      <Section title="App icons">
        <p className="mb-3 text-[12px] text-ink-dim">Icon packs for space's own apps: Files, Live Monitor, Terminal, Machines, Settings and Launchpad.</p>
        <div className="grid grid-cols-1 gap-2.5 xl:grid-cols-2">
          {ICON_PACKS.map((p) => {
            const active = prefs.iconPack === p.id;
            return (
              <button
                key={p.id}
                onClick={() => prefs.set({ iconPack: p.id })}
                className={`rounded-[16px] p-3 text-left transition ${active ? "bg-accent/15 shadow-[inset_0_0_0_1.5px_var(--color-accent)]" : "bg-white/[0.04] hover:bg-white/[0.07]"}`}
              >
                <div className="mb-2.5 flex gap-2">
                  {ICON_APPS.map((app) => (
                    <span key={app} className="h-10 w-10">
                      <PackIcon pack={p.id} app={app} hue={prefs.iconHue} />
                    </span>
                  ))}
                </div>
                <div className="text-[13px] font-medium">{p.name}</div>
                <div className="text-[12px] text-ink-faint">{p.hint}</div>
              </button>
            );
          })}
        </div>
        {prefs.iconPack === "custom" && (
          <Row label="Custom colour" hint="Drag to pick the hue of the generated pack.">
            <input
              type="range"
              min={0}
              max={359}
              value={prefs.iconHue}
              onChange={(e) => usePrefs.setState({ iconHue: Number(e.target.value) })}
              onPointerUp={(e) => prefs.set({ iconHue: Number((e.target as HTMLInputElement).value) })}
              onKeyUp={(e) => prefs.set({ iconHue: Number((e.target as HTMLInputElement).value) })}
              className="hue-slider w-[220px]"
            />
          </Row>
        )}
      </Section>
    </>
  );
}

function DesktopPage() {
  const showWidgetLabels = usePrefs((p) => p.showWidgetLabels);
  const hiddenApps = usePrefs((p) => p.hiddenApps);
  const shortcuts = usePrefs((p) => p.shortcuts);
  const overrides = usePrefs((p) => p.appOverrides);
  const set = usePrefs((p) => p.set);
  const apps = useApps((s) => s.apps);

  const hiddenList = useMemo(() => {
    if (!hiddenApps?.length) return [];
    const all = allApps(apps, shortcuts ?? [], overrides ?? {}, hiddenApps);
    return hiddenApps.map((k) => all.find((d) => d.key === k)).filter((d): d is NonNullable<typeof d> => !!d);
  }, [apps, shortcuts, overrides, hiddenApps]);

  return (
    <>
      <Section title="Widgets">
        <Row label="Desktop widgets" hint={`Pick up to ${MAX_WIDGETS}. Also on the desktop's right-click menu.`}>
          <Button variant="primary" onClick={() => window.dispatchEvent(new Event("space:edit-widgets"))}>
            Edit widgets
          </Button>
        </Row>
        <Row label="Arrange widgets" hint="Drag widgets into a new order right on the desktop, or remove them.">
          <Button onClick={() => window.dispatchEvent(new Event("space:arrange-widgets"))}>Arrange</Button>
        </Row>
        <Row label="Widget labels" hint="Show each widget's name underneath its glass card.">
          <Toggle checked={showWidgetLabels} onChange={(v) => set({ showWidgetLabels: v })} />
        </Row>
        <WeatherRow />
        <p className="mt-3 text-[12px] text-ink-faint">Dock & apps: right-click any app to customize its name/icon, hide it, or pin it to the Dock.</p>
      </Section>
      <Section title="Hidden apps">
        {!hiddenList.length ? (
          <p className="text-[12px] text-ink-faint">No hidden apps. Right-click any app on the desktop and choose Hide from desktop to declutter background stacks.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {hiddenList.map((d) => (
              <div key={d.key} className="flex items-center gap-3 rounded-xl bg-white/[0.04] px-3 py-2">
                <div className="h-8 w-8 shrink-0">{d.icon}</div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium">{d.name}</div>
                  {d.description && <div className="truncate text-[11px] text-ink-faint">{d.description}</div>}
                </div>
                <Button onClick={() => set({ hiddenApps: hiddenApps.filter((k) => k !== d.key) })}>Show</Button>
              </div>
            ))}
            {hiddenList.length > 1 && (
              <div className="mt-1 flex justify-end">
                <Button variant="ghost" onClick={() => set({ hiddenApps: [] })}>
                  Show all
                </Button>
              </div>
            )}
          </div>
        )}
      </Section>
    </>
  );
}

function WeatherRow() {
  const place = usePrefs((p) => p.weather);
  const set = usePrefs((p) => p.set);
  const toast = useNotify((s) => s.toast);
  const [q, setQ] = useState("");
  const find = async () => {
    try {
      const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q.trim())}&count=1`).then((x) => x.json());
      const hit = r.results?.[0];
      if (!hit) return toast({ title: `No place called “${q.trim()}”`, level: "info" });
      set({ weather: { name: hit.name, lat: hit.latitude, lon: hit.longitude } });
      setQ("");
    } catch (e) {
      toast({ title: "Couldn't look that up", body: (e as Error).message, level: "error" });
    }
  };
  return (
    <Row label="Weather location" hint={`Showing ${place.name}. Type a city to change it.`}>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) find();
        }}
      >
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="City" className="h-8 w-[140px] rounded-lg bg-white/[0.08] px-3 text-[13px] outline-none focus:ring-2 focus:ring-accent/60" />
        <Button type="submit" disabled={!q.trim()}>
          Set
        </Button>
      </form>
    </Row>
  );
}

function Account() {
  const toast = useNotify((s) => s.toast);
  const [name, setName] = useState("");
  const [pw, setPw] = useState({ current: "", next: "", code: "" });
  useEffect(() => {
    api.get<{ name: string }>("/auth/state").then((s) => setName(s.name ?? ""));
  }, []);
  return (
    <>
      <Section title="Name">
        <div className="flex gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} className="h-8 flex-1 rounded-lg bg-white/[0.08] px-3 text-[13px] outline-none focus:ring-2 focus:ring-accent/60" />
          <Button
            variant="primary"
            onClick={() =>
              api
                .post("/auth/name", { name })
                .then(() => toast({ title: "Name saved. Reload to see the new greeting.", level: "success" }))
                .catch((e) => toast({ title: e.message, level: "error" }))
            }
          >
            Save
          </Button>
        </div>
      </Section>
      <Section title="Change password">
        <div className="flex flex-col gap-2">
          {(["current", "next", "code"] as const).map((k) => (
            <input
              key={k}
              type={k === "code" ? "text" : "password"}
              placeholder={{ current: "Current password", next: "New password (10+ characters)", code: "6-digit code" }[k]}
              value={pw[k]}
              onChange={(e) => setPw({ ...pw, [k]: e.target.value })}
              className="h-8 rounded-lg bg-white/[0.08] px-3 text-[13px] outline-none focus:ring-2 focus:ring-accent/60"
            />
          ))}
          <div>
            <Button
              variant="primary"
              onClick={() =>
                api
                  .post("/auth/password", pw)
                  .then(() => {
                    setPw({ current: "", next: "", code: "" });
                    toast({ title: "Password changed", level: "success" });
                  })
                  .catch((e) => toast({ title: e.message, level: "error" }))
              }
            >
              Change password
            </Button>
          </div>
        </div>
      </Section>
    </>
  );
}

type KumaStatus = { available: boolean; watched: number; total: number; missing: string[] };

function Notifications() {
  const toast = useNotify((s) => s.toast);
  const [hooks, setHooks] = useState<Record<string, string> | null>(null);
  const [kuma, setKuma] = useState<KumaStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
  const loadKuma = () => api.get<KumaStatus>("/kuma").then(setKuma).catch(() => setKuma(null));
  useEffect(() => {
    api.get<Record<string, string>>("/hooks").then(setHooks);
    loadKuma();
  }, []);
  const watchAll = async () => {
    setSyncing(true);
    try {
      const r = await api.post<{ added: number }>("/kuma/sync");
      toast({ title: r.added ? `Uptime Kuma now watches ${r.added} more app${r.added === 1 ? "" : "s"}` : "Uptime Kuma already watches every app", level: "success" });
      loadKuma();
    } catch (e) {
      toast({ title: "Couldn't update Uptime Kuma", body: (e as Error).message, level: "error" });
    } finally {
      setSyncing(false);
    }
  };
  return (
    <>
      {kuma?.available && (
        <Section
          title="Uptime Kuma"
          aside={
            <Button variant={kuma.missing.length ? "primary" : "ghost"} disabled={syncing || !kuma.missing.length} onClick={watchAll}>
              {syncing ? "Adding…" : kuma.missing.length ? "Watch every app" : "All watched"}
            </Button>
          }
        >
          <p className="text-[12px] text-ink-dim">
            {kuma.watched} of {kuma.total} apps have a monitor. New monitors check the app's address every minute and post to space's notifications when it stops
            answering.{" "}
            {kuma.missing.length > 0 && `Adding them restarts Uptime Kuma for a few seconds. Missing: ${kuma.missing.slice(0, 6).join(", ")}${kuma.missing.length > 6 ? ` and ${kuma.missing.length - 6} more` : ""}.`}
          </p>
        </Section>
      )}
      <Section title="Webhooks">
        <p className="mb-3 text-[12px] text-ink-dim">
          Docker crashes, OOM kills, unhealthy containers and image updates are picked up automatically. Point Alertmanager and Uptime Kuma at these URLs
          (reachable from the homelab network) to see their alerts here too.
        </p>
        {hooks &&
          Object.entries(hooks).map(([k, v]) => (
            <Row key={k} label={k}>
              <code className="block max-w-[420px] truncate rounded bg-black/30 px-2 py-1 font-mono text-[11px] select-text">{v}</code>
            </Row>
          ))}
      </Section>
    </>
  );
}

type Versions = { current: string; versions: { version: string; id: string; created: number }[] };

function About() {
  const o = useOverview();
  const toast = useNotify((s) => s.toast);
  const [v, setV] = useState<Versions | null>(null);
  useEffect(() => {
    api.get<Versions>("/system/versions").then(setV).catch(() => {});
  }, []);
  const rollback = async (version: string) => {
    if (!confirm(`Roll space back to ${version}? It restarts and reloads in a few seconds.`)) return;
    try {
      const r = await api.post<{ message: string }>("/system/versions/rollback", { version });
      toast({ title: r.message, level: "info" });
      setTimeout(() => location.reload(), 8000);
    } catch (e) {
      toast({ title: "Rollback failed", body: (e as Error).message, level: "error" });
    }
  };
  return (
    <>
      <Section title="space">
        <Row label="Version">{v?.current ?? "…"}</Row>
        {v?.versions.map((x) => (
          <Row key={x.version} label={x.version} hint={new Date(x.created).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}>
            {x.version === v.current ? <span className="text-[12px] text-good">running</span> : <Button onClick={() => rollback(x.version)}>Roll back</Button>}
          </Row>
        ))}
      </Section>
      <Section title="This server">
        <Row label="Hostname">{o?.info.hostname ?? "…"}</Row>
        <Row label="OS">{o?.info.os ?? "…"}</Row>
        <Row label="Kernel">{o?.info.kernel ?? "…"}</Row>
        <Row label="CPU">{o?.info.cpu ?? "…"}</Row>
        <Row label="Uptime">{o?.live ? duration(o.live.uptime) : "…"}</Row>
      </Section>
    </>
  );
}

type ImageCheck = { container: string; status: "current" | "available" | "local" | "unknown" | "missing" };

function UpdatesPage() {
  const apps = useApps((s) => s.apps);
  const toast = useNotify((s) => s.toast);
  const [result, setResult] = useState<Record<string, ImageCheck[]> | null>(null);
  const [checking, setChecking] = useState(false);
  const check = (force: boolean) => {
    setChecking(true);
    return api
      .get<Record<string, ImageCheck[]>>(`/updates${force ? "?refresh=1" : ""}`)
      .then(setResult)
      .catch((e) => toast({ title: "Update check failed", body: e.message, level: "error" }))
      .finally(() => setChecking(false));
  };
  useEffect(() => {
    check(false);
    const onUpdated = () => check(false);
    addEventListener("space:updated", onUpdated);
    return () => removeEventListener("space:updated", onUpdated);
  }, []);
  const rank = (id: string) => {
    const r = result?.[id] ?? [];
    return r.some((x) => x.status === "available") ? 0 : r.some((x) => x.status === "unknown") ? 1 : 2;
  };
  const sorted = [...apps].sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name));
  const count = apps.filter((a) => rank(a.id) === 0).length;
  const unknown = apps.filter((a) => rank(a.id) === 1).length;
  return (
    <Section
      title={result ? (count ? `${count} app${count === 1 ? "" : "s"} can be updated` : unknown ? `${unknown} app${unknown === 1 ? "" : "s"} couldn't be checked` : "All apps are up to date") : "Updates"}
      aside={
        <Button disabled={checking} onClick={() => check(true)}>
          <RotateCw size={14} className={checking ? "animate-spin" : ""} /> {checking ? "Checking…" : "Check all"}
        </Button>
      }
    >
      <p className="mb-2 text-[12px] text-ink-faint">Watchtower still updates everything nightly unless you turn it off per app. Results are cached for 6 hours.</p>
      {sorted.map((a) => {
        const r = result?.[a.id];
        const avail = r?.filter((x) => x.status === "available").length ?? 0;
        const text = !r ? "…" : avail ? `${avail} image${avail === 1 ? "" : "s"} behind` : r.every((x) => x.status === "missing") ? "not installed" : r.every((x) => x.status === "local") ? "built locally" : r.some((x) => x.status === "unknown") ? "couldn't check" : "up to date";
        return (
          <div key={a.id} className="flex items-center gap-3 border-b border-white/[0.06] py-2 last:border-0">
            <span className="h-8 w-8 shrink-0">
              <CatalogIcon slug={a.icon} name={a.name} />
            </span>
            <span className="min-w-0 flex-1 truncate text-[13px]">{a.name}</span>
            <span className={`text-[12px] ${avail ? "font-medium text-accent" : text === "couldn't check" ? "text-warn" : "text-ink-faint"}`}>{text}</span>
            <Button variant={avail ? "primary" : "ghost"} onClick={() => openAppInfo(a, "updates")}>
              {avail ? "Update" : "Details"}
            </Button>
          </div>
        );
      })}
    </Section>
  );
}

function HomeAssistantPage() {
  const toast = useNotify((s) => s.toast);
  const config = useHa((s) => s.config);
  const loadConfig = useHa((s) => s.loadConfig);
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [entities, setEntities] = useState<HaEntity[] | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    loadConfig().then((c) => setUrl(c.url));
  }, []);
  useEffect(() => {
    if (config?.connected) api.get<HaEntity[]>("/ha/entities").then(setEntities).catch((e) => toast({ title: "Couldn't list entities", body: e.message, level: "error" }));
  }, [config?.connected]);

  const save = async (patch: { url?: string; token?: string; entities?: string[] }) => {
    setBusy(true);
    try {
      const next = await api.put<typeof config>("/ha", patch);
      useHa.setState({ config: next });
      if (patch.token) {
        setToken("");
        toast({ title: "Home Assistant connected", level: "success" });
      }
      useHa.getState().poll();
    } catch (e) {
      toast({ title: "Home Assistant", body: (e as Error).message, level: "error" });
    } finally {
      setBusy(false);
    }
  };

  const pinned = config?.entities ?? [];
  const shown = useMemo(() => {
    const q = query.toLowerCase().trim();
    return (entities ?? []).filter((e) => !q || e.name.toLowerCase().includes(q) || e.id.includes(q)).slice(0, 200);
  }, [entities, query]);

  return (
    <>
      <Section title="Connection">
        <Row label="Address" hint="Where space reaches Home Assistant (it runs on max's host network).">
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onBlur={() => config && url !== config.url && save({ url })}
            className="h-8 w-[260px] rounded-lg bg-white/[0.08] px-3 text-[13px] outline-none focus:ring-2 focus:ring-accent/60"
          />
        </Row>
        <Row
          label={config?.connected ? "Connected" : "Access token"}
          hint={config?.connected ? "Paste a new token to replace it." : "In Home Assistant: your profile → Security → Long-lived access tokens → Create token."}
        >
          <div className="flex items-center gap-2">
            {config?.connected && <Check size={16} className="text-good" />}
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={config?.connected ? "••••••••" : "Paste token"}
              className="h-8 w-[200px] rounded-lg bg-white/[0.08] px-3 text-[13px] outline-none focus:ring-2 focus:ring-accent/60"
            />
            <Button variant="primary" disabled={busy || !token.trim()} onClick={() => save({ url, token: token.trim() })}>
              Connect
            </Button>
            {config?.connected && (
              <Button variant="ghost" disabled={busy} onClick={() => save({ token: "" })}>
                Disconnect
              </Button>
            )}
          </div>
        </Row>
      </Section>
      {config?.connected && (
        <Section title={`Home widget · ${pinned.length} pinned`}>
          <p className="mb-3 text-[12px] text-ink-faint">Pinned entities show in the Home widget (add it with Edit widgets). Tap a light or switch there to toggle it.</p>
          <div className="mb-3 flex h-8 items-center gap-2 rounded-lg bg-white/[0.07] px-3">
            <Search size={13} className="text-ink-faint" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search entities" className="w-full bg-transparent text-[13px] outline-none" />
          </div>
          <div className="scroll-thin max-h-[340px] overflow-y-auto">
            {entities === null && <div className="text-[12px] text-ink-faint">Loading…</div>}
            {shown.map((e) => {
              const on = pinned.includes(e.id);
              return (
                <label key={e.id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-white/[0.05]">
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={busy}
                    onChange={() => save({ entities: on ? pinned.filter((x) => x !== e.id) : [...pinned, e.id] })}
                    className="accent-[var(--color-accent)]"
                  />
                  <span className="min-w-0 flex-1 truncate text-[13px]">{e.name}</span>
                  <span className="truncate text-[11px] text-ink-faint">{e.id}</span>
                  <span className="w-[70px] truncate text-right text-[12px] text-ink-dim">
                    {e.state}
                    {e.unit ? ` ${e.unit}` : ""}
                  </span>
                </label>
              );
            })}
          </div>
        </Section>
      )}
    </>
  );
}
