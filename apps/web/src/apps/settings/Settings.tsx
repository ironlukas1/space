import { Bell, Info, Monitor, Palette, User } from "lucide-react";
import { useEffect, useState } from "react";
import { scenePreview, WALLPAPERS } from "../../desktop/Wallpaper";
import { WIDGETS } from "../../desktop/Widgets";
import { api } from "../../lib/api";
import { duration } from "../../lib/format";
import { useNotify } from "../../lib/notify";
import { useOverview } from "../../lib/overview";
import { usePrefs } from "../../lib/prefs";
import { Button, Row, Section, Segmented, Sidebar, Toggle } from "../ui";
import type { BuiltinProps } from "../registry";

type Page = "appearance" | "desktop" | "account" | "notifications" | "about";

export default function Settings({ props }: BuiltinProps) {
  const [page, setPage] = useState<Page>((props?.page as Page) ?? "appearance");
  return (
    <div className="absolute inset-0 flex">
      <Sidebar
        value={page}
        onChange={setPage}
        items={[
          { value: "appearance", label: "Appearance", icon: <Palette size={15} /> },
          { value: "desktop", label: "Desktop & Dock", icon: <Monitor size={15} /> },
          { value: "account", label: "Account", icon: <User size={15} /> },
          { value: "notifications", label: "Notifications", icon: <Bell size={15} /> },
          { value: "about", label: "About", icon: <Info size={15} /> },
        ]}
      />
      <div className="scroll-thin min-w-0 flex-1 overflow-y-auto p-6">
        {page === "appearance" && <Appearance />}
        {page === "desktop" && <DesktopPage />}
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
      <Section title="Wallpaper">
        <div className="grid grid-cols-4 gap-3">
          {WALLPAPERS.map((w) => (
            <button key={w.id} onClick={() => prefs.set({ wallpaper: w.id })} className="group flex flex-col items-center gap-1.5">
              <div
                className={`aspect-video w-full rounded-lg bg-cover bg-center ring-2 transition ${prefs.wallpaper === w.id ? "ring-accent" : "ring-transparent group-hover:ring-white/30"}`}
                style={{ backgroundImage: `url(${scenePreview(w.scene) ?? ""}), ${w.fallback}` }}
              />
              <span className="text-[12px] text-ink-dim">{w.name}</span>
            </button>
          ))}
        </div>
      </Section>
      <Section title="Glass">
        <Row label="Glass style" hint="Liquid renders real refraction of the wallpaper (Chrome, Edge and Firefox). Frosted is a plain blur.">
          <Segmented
            value={prefs.glass}
            onChange={(glass) => prefs.set({ glass })}
            options={[
              { value: "liquid", label: "Liquid" },
              { value: "frosted", label: "Frosted" },
            ]}
          />
        </Row>
        <Row label="Reduce motion" hint="Turns off window and dock animations.">
          <Toggle checked={prefs.reduceMotion} onChange={(reduceMotion) => prefs.set({ reduceMotion })} />
        </Row>
      </Section>
    </>
  );
}

function DesktopPage() {
  const prefs = usePrefs();
  return (
    <Section title="Widgets">
      {Object.entries(WIDGETS).map(([id, w]) => (
        <Row key={id} label={w.name}>
          <Toggle
            checked={prefs.desktopWidgets.includes(id)}
            onChange={(on) =>
              prefs.set({
                desktopWidgets: on ? [...prefs.desktopWidgets, id] : prefs.desktopWidgets.filter((x) => x !== id),
              })
            }
          />
        </Row>
      ))}
      <p className="mt-3 text-[12px] text-ink-faint">Dock apps: right-click an app and choose Keep in Dock or Remove from Dock.</p>
    </Section>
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

function Notifications() {
  const [hooks, setHooks] = useState<Record<string, string> | null>(null);
  useEffect(() => {
    api.get<Record<string, string>>("/hooks").then(setHooks);
  }, []);
  return (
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
