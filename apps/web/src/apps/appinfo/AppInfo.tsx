import { ArrowDownToLine, ExternalLink, Eye, FileCode2, Gamepad2, Globe, LayoutGrid, Lock, Play, Power, RotateCw, Save, ScrollText, ShieldCheck, Square } from "lucide-react";
import { appMetric, useAppsInfo } from "../../lib/appsinfo";
import { AppStats } from "../dashboard/Dashboard";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { api, streamPost } from "../../lib/api";
import { bytes, rate } from "../../lib/format";
import { useNotify } from "../../lib/notify";
import { AreaChart, Console, type Series } from "../Chart";
import { CatalogIcon, launch, catalogDesc, useApps, type BuiltinProps } from "../registry";
import Minecraft from "./Minecraft";
import { Button, Row, Section, Segmented, Sidebar, StateBadge, Toggle } from "../ui";

const CodeEditor = lazy(() => import("../CodeEditor"));

type Tab = "control" | "overview" | "logs" | "compose" | "updates";

export default function AppInfo({ props }: BuiltinProps) {
  const id = props?.id as string;
  const app = useApps((s) => s.apps.find((a) => a.id === id));
  const [tab, setTab] = useState<Tab>((props?.tab as Tab) ?? (id === "minecraft" ? "control" : "overview"));
  useEffect(() => {
    if (props?.tab) setTab(props.tab as Tab);
  }, [props]);
  if (!app) return <div className="p-6 text-ink-dim">Unknown app.</div>;
  return (
    <div className="absolute inset-0 flex flex-col md:flex-row">
      <Sidebar
        value={tab}
        onChange={setTab}
        items={[
          ...(id === "minecraft" ? [{ value: "control" as Tab, label: "Control", icon: <Gamepad2 size={15} /> }] : []),
          { value: "overview", label: "Overview", icon: <LayoutGrid size={15} /> },
          { value: "logs", label: "Logs", icon: <ScrollText size={15} /> },
          { value: "compose", label: "Compose & .env", icon: <FileCode2 size={15} /> },
          { value: "updates", label: "Updates", icon: <ArrowDownToLine size={15} /> },
        ]}
      />
      <div className="relative min-w-0 flex-1">
        {tab === "control" && <Minecraft />}
        {tab === "overview" && <Overview id={id} />}
        {tab === "logs" && <Logs id={id} />}
        {tab === "compose" && <Compose id={id} />}
        {tab === "updates" && <Updates id={id} />}
      </div>
    </div>
  );
}

const MOBILE_CLIENTS = new Set(["jellyfin", "immich", "vaultwarden", "homeassistant", "seerr"]);

function Overview({ id }: { id: string }) {
  const app = useApps((s) => s.apps.find((a) => a.id === id))!;
  const refresh = useApps((s) => s.refresh);
  const toast = useNotify((s) => s.toast);
  const [busy, setBusy] = useState<string | null>(null);
  const info = useAppsInfo(15_000);
  const stats = info?.apps[id];
  const metric = appMetric(info, app.containers);
  const act = async (action: "start" | "stop" | "restart") => {
    setBusy(action);
    try {
      await api.post(`/apps/${id}/${action}`);
      toast({ title: `${app.name}: ${action} done`, level: "success" });
    } catch (e) {
      toast({ title: `${app.name}: ${action} failed`, body: (e as Error).message, level: "error" });
    } finally {
      setBusy(null);
      refresh();
    }
  };
  return (
    <div className="scroll-thin absolute inset-0 overflow-y-auto p-6">
      <div className="mb-6 flex items-center gap-4">
        <div className="h-16 w-16">
          <CatalogIcon slug={app.icon} name={app.name} />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-[20px] font-semibold">{app.name}</h2>
            <StateBadge state={app.state} />
          </div>
          <div className="text-[13px] text-ink-dim">{app.description}</div>
          {app.href && <div className="mt-0.5 text-[12px] text-ink-faint select-text">{app.href}</div>}
        </div>
      </div>
      {(stats || metric) && (
        <div className="mb-6 max-w-[560px]">
          {metric && (
            <div className="mb-1.5 text-[12px] text-ink-dim tabular-nums">
              {metric.cpu.toFixed(1)}% CPU · {bytes(metric.mem)} memory · {rate(metric.rx)} in · {rate(metric.tx)} out
            </div>
          )}
          <AppStats info={stats} />
        </div>
      )}
      <div className="mb-6 flex flex-wrap gap-2">
        {app.href && (
          <Button variant="primary" onClick={() => launch(catalogDesc(app))}>
            Open
          </Button>
        )}
        {app.href && (
          <Button onClick={() => window.open(app.href!, "_blank", "noopener,noreferrer")}>
            <ExternalLink size={14} /> New tab
          </Button>
        )}
        <Button disabled={!!busy} onClick={() => act("restart")}>
          <RotateCw size={14} className={busy === "restart" ? "animate-spin" : ""} /> Restart
        </Button>
        {app.state === "stopped" || app.state === "missing" ? (
          <Button disabled={!!busy} onClick={() => act("start")}>
            <Play size={14} /> Start
          </Button>
        ) : (
          <Button variant="danger" disabled={!!busy} onClick={() => act("stop")}>
            <Square size={14} /> Stop
          </Button>
        )}
      </div>
      <Usage id={id} />
      {app.url && <Access id={id} />}
      <Section title="Containers">
        {app.containers.map((c) => (
          <div key={c.name} className="flex items-center gap-3 border-b border-white/[0.06] py-2 last:border-0 first:pt-0 last:pb-0">
            <StateBadge state={c.state} />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium">{c.name}</div>
              <div className="truncate text-[12px] text-ink-faint">{c.image}</div>
            </div>
            <div className="text-[12px] text-ink-dim">{c.status}</div>
          </div>
        ))}
      </Section>
      <Section title="Compose project">
        <code className="text-[12px] text-ink-dim select-text">{app.composeFile ?? "not a compose project"}</code>
      </Section>
    </div>
  );
}

type Metrics = { cpu: Series; mem: Series; rx: Series; tx: Series };

function Usage({ id }: { id: string }) {
  const [range, setRange] = useState<"1h" | "6h" | "24h" | "7d">("1h");
  const [m, setM] = useState<Metrics | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    const load = () =>
      api
        .get<Metrics>(`/apps/${id}/metrics?range=${range}`)
        .then((r) => !stale && (setM(r), setError(null)))
        .catch((e) => !stale && setError(e.message));
    load();
    const t = setInterval(load, range === "1h" ? 30_000 : 120_000);
    return () => {
      stale = true;
      clearInterval(t);
    };
  }, [id, range]);
  const net = m ? m.rx.map(([t, v], i) => [t, v + (m.tx[i]?.[1] ?? 0)] as [number, number]) : [];
  return (
    <Section
      title="Usage"
      aside={
        <Segmented
          value={range}
          onChange={setRange}
          options={(["1h", "6h", "24h", "7d"] as const).map((r) => ({ value: r, label: r }))}
        />
      }
    >
      {error ? (
        <div className="text-[12px] text-ink-faint">History isn't available: {error}</div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div>
            <div className="mb-1 text-[12px] text-ink-dim">CPU</div>
            <AreaChart data={m?.cpu ?? []} color="#8b9cff" format={(v) => `${v.toFixed(v < 10 ? 1 : 0)}%`} height={90} />
          </div>
          <div>
            <div className="mb-1 text-[12px] text-ink-dim">Memory</div>
            <AreaChart data={m?.mem ?? []} color="#5ff2c4" format={(v) => bytes(v)} height={90} />
          </div>
          <div>
            <div className="mb-1 text-[12px] text-ink-dim">Network</div>
            <AreaChart data={net} color="#fbbf24" format={(v) => rate(v)} height={90} />
          </div>
        </div>
      )}
    </Section>
  );
}

function Access({ id }: { id: string }) {
  const app = useApps((s) => s.apps.find((a) => a.id === id))!;
  const toast = useNotify((s) => s.toast);
  const [mode, setMode] = useState<"public" | "space" | "off" | null>(null);
  useEffect(() => {
    api.get<Record<string, "space" | "off">>("/exposure").then((all) => setMode(all[id] ?? "public"));
  }, [id]);
  const change = async (next: "public" | "space" | "off") => {
    const host = new URL(app.url!).host;
    if (next === "off" && !confirm(`Turn off ${host}? Nobody can reach ${app.name} at that address until you turn it back on.`)) return;
    try {
      await api.put(`/apps/${id}/exposure`, { mode: next });
      setMode(next);
      toast({ title: `${app.name}: ${next === "public" ? "public again" : next === "space" ? "now needs your space login" : "address turned off"}`, body: "Traefik picks it up within a few seconds.", level: "success" });
    } catch (e) {
      toast({ title: "Couldn't change access", body: (e as Error).message, level: "error" });
    }
  };
  if (!mode) return null;
  const hint = {
    public: "Anyone can reach it; the app's own login protects it.",
    space: "Visitors must be logged in to space first (password + code). Works inside space windows too.",
    off: "The address shows a 'turned off' page. The app keeps running.",
  }[mode];
  return (
    <Section title="Access">
      <Row label={new URL(app.url!).host} hint={hint}>
        <Segmented
          value={mode}
          onChange={change}
          options={[
            { value: "public", label: "Public", icon: <Globe size={13} /> },
            { value: "space", label: "space login", icon: <Lock size={13} /> },
            { value: "off", label: "Off", icon: <Power size={13} /> },
          ]}
        />
      </Row>
      {mode === "space" && MOBILE_CLIENTS.has(id) && (
        <p className="mt-2 text-[12px] text-warn">{app.name}'s phone app can't get past the space login. Switch back to Public if you use it.</p>
      )}
    </Section>
  );
}

type ComposeData = { file: string; compose: string; envFile: string; env: string | null; backups: number; project: string; services: string[]; watchtower: boolean };

function Compose({ id }: { id: string }) {
  const app = useApps((s) => s.apps.find((a) => a.id === id))!;
  const toast = useNotify((s) => s.toast);
  const [data, setData] = useState<ComposeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState({ compose: "", env: "" });
  const [file, setFile] = useState<"compose" | "env">("compose");
  const [showEnv, setShowEnv] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<string[] | null>(null);

  const load = () =>
    api
      .get<ComposeData>(`/apps/${id}/compose`)
      .then((d) => {
        setData(d);
        setDraft({ compose: d.compose, env: d.env ?? "" });
        setError(null);
      })
      .catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, [id]);

  if (error) return <div className="p-6 text-[13px] text-bad">{error}</div>;
  if (!data) return <div className="p-6 text-[13px] text-ink-faint">Loading…</div>;

  const envChanged = data.env !== null && draft.env !== data.env;
  const dirty = draft.compose !== data.compose || envChanged;
  const payload = () => ({ compose: draft.compose, env: data.env === null ? null : draft.env });

  const check = async () => {
    setBusy(true);
    const r = await api.post<{ error: string | null }>(`/apps/${id}/compose/validate`, payload()).catch((e) => ({ error: e.message as string }));
    setBusy(false);
    setStatus(r.error ? { ok: false, text: r.error } : { ok: true, text: "Looks valid (docker compose config)." });
    return !r.error;
  };
  const save = async (apply: boolean) => {
    setBusy(true);
    setStatus(null);
    try {
      if (dirty) await api.put(`/apps/${id}/compose`, payload());
      await load();
      if (apply) {
        const lines: string[] = [];
        setOut(lines.slice());
        const code = await streamPost(`/apps/${id}/compose/apply`, (l) => {
          lines.push(l);
          setOut(lines.slice());
        });
        toast({ title: code === 0 ? `${app.name} is running the new config` : `${app.name}: docker compose up failed`, level: code === 0 ? "success" : "error" });
      } else {
        setStatus({ ok: true, text: dirty ? "Saved. A backup of the previous version sits next to the file." : "Nothing changed." });
      }
    } catch (e) {
      setStatus({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="absolute inset-0 flex flex-col p-3 pt-1">
      <div className="flex shrink-0 items-center gap-2 px-1 pb-2">
        <Segmented
          value={file}
          onChange={setFile}
          options={[
            { value: "compose", label: "docker-compose.yml" },
            ...(data.env !== null ? [{ value: "env" as const, label: ".env" }] : []),
          ]}
        />
        {dirty && <span className="text-[12px] text-warn">unsaved</span>}
        <div className="ml-auto flex items-center gap-1.5">
          <Button variant="ghost" disabled={busy} onClick={check}>
            <ShieldCheck size={14} /> Check
          </Button>
          <Button disabled={busy || !dirty} onClick={() => save(false)}>
            <Save size={14} /> Save
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => save(true)}>
            <Play size={14} /> {dirty ? "Save & apply" : "Apply"}
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden rounded-[14px] bg-black/30 shadow-[inset_0_0_0_1px_rgb(255_255_255/.06)]">
        {file === "env" && !showEnv ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <div className="text-[13px] text-ink-dim">.env usually holds passwords and API keys.</div>
            <Button onClick={() => setShowEnv(true)}>
              <Eye size={14} /> Show .env
            </Button>
          </div>
        ) : (
          <Suspense fallback={<div className="p-4 text-[12px] text-ink-faint">Loading editor…</div>}>
            <CodeEditor
              key={file}
              language={file === "compose" ? "yaml" : "text"}
              value={file === "compose" ? draft.compose : draft.env}
              onChange={(v) => setDraft((d) => (file === "compose" ? { ...d, compose: v } : { ...d, env: v }))}
              onSave={() => save(false)}
            />
          </Suspense>
        )}
      </div>
      <div className="shrink-0 px-1 pt-2 text-[12px]">
        {status ? (
          <div className={`whitespace-pre-wrap ${status.ok ? "text-good" : "text-bad"}`}>{status.text}</div>
        ) : (
          <div className="truncate text-ink-faint">
            {file === "compose" ? data.file : data.envFile} · project {data.project} · {data.backups} backup{data.backups === 1 ? "" : "s"} kept · Ctrl+S saves
          </div>
        )}
      </div>
      {out && <Console lines={out} className="mt-2 h-[160px] shrink-0" />}
    </div>
  );
}

type ImageCheck = { container: string; image: string; current: string | null; remote: string | null; status: "current" | "available" | "local" | "unknown" | "missing"; error?: string };

const STATUS_TEXT: Record<ImageCheck["status"], [string, string]> = {
  current: ["Up to date", "text-good"],
  available: ["Update available", "text-accent"],
  local: ["Built locally", "text-ink-dim"],
  unknown: ["Couldn't check", "text-warn"],
  missing: ["Container missing", "text-bad"],
};

function Updates({ id }: { id: string }) {
  const app = useApps((s) => s.apps.find((a) => a.id === id))!;
  const refresh = useApps((s) => s.refresh);
  const toast = useNotify((s) => s.toast);
  const [rows, setRows] = useState<ImageCheck[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [watchtower, setWatchtower] = useState<boolean | null>(null);
  const [out, setOut] = useState<string[] | null>(null);
  const [running, setRunning] = useState(false);

  const check = (force: boolean) => {
    setChecking(true);
    return api
      .get<ImageCheck[]>(`/apps/${id}/updates${force ? "?refresh=1" : ""}`)
      .then(setRows)
      .catch((e) => toast({ title: "Update check failed", body: e.message, level: "error" }))
      .finally(() => setChecking(false));
  };
  useEffect(() => {
    check(false);
    api.get<{ watchtower: boolean }>(`/apps/${id}/compose`).then((d) => setWatchtower(d.watchtower)).catch(() => setWatchtower(null));
  }, [id]);

  const update = async () => {
    setRunning(true);
    const lines: string[] = [];
    setOut([]);
    try {
      const code = await streamPost(`/apps/${id}/update`, (l) => {
        lines.push(l);
        setOut(lines.slice());
      });
      toast({ title: code === 0 ? `${app.name} is up to date` : `${app.name}: update failed`, level: code === 0 ? "success" : "error" });
      await check(true);
      refresh();
      dispatchEvent(new CustomEvent("space:updated", { detail: id }));
    } catch (e) {
      toast({ title: `${app.name}: update failed`, body: (e as Error).message, level: "error" });
    } finally {
      setRunning(false);
    }
  };

  const toggleWatchtower = async (enabled: boolean) => {
    const prev = watchtower;
    setWatchtower(enabled);
    try {
      await api.put(`/apps/${id}/watchtower`, { enabled });
      toast({ title: `${app.name}: nightly auto-updates ${enabled ? "on" : "off"}`, level: "success" });
    } catch (e) {
      setWatchtower(prev);
      toast({ title: "Couldn't change auto-updates", body: (e as Error).message, level: "error" });
    }
  };

  const available = rows?.some((r) => r.status === "available");
  return (
    <div className="scroll-thin absolute inset-0 overflow-y-auto p-6">
      <div className="mb-5 flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[16px] font-semibold">{rows ? (available ? "An update is available" : "Everything is up to date") : "Checking…"}</div>
          <div className="text-[12px] text-ink-faint">Compares the running image with the registry's current digest.</div>
        </div>
        <Button disabled={checking || running} onClick={() => check(true)}>
          <RotateCw size={14} className={checking ? "animate-spin" : ""} /> Check now
        </Button>
        <Button variant={available ? "primary" : "default"} disabled={running} onClick={update}>
          <ArrowDownToLine size={14} /> {available ? "Update now" : "Pull & recreate"}
        </Button>
      </div>
      <Section title="Images">
        {(rows ?? []).map((r) => {
          const [text, tone] = STATUS_TEXT[r.status];
          return (
            <div key={r.container} className="flex items-center gap-3 border-b border-white/[0.06] py-2.5 last:border-0 first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium">{r.container}</div>
                <div className="truncate text-[12px] text-ink-faint select-text">{r.image}</div>
                {r.error && <div className="truncate text-[11px] text-warn">{r.error}</div>}
              </div>
              <div className="text-right font-mono text-[11px] text-ink-faint">
                {r.current && <div>running {r.current.slice(7, 19)}</div>}
                {r.remote && r.remote !== r.current && <div className="text-accent">latest {r.remote.slice(7, 19)}</div>}
              </div>
              <div className={`w-[120px] text-right text-[12px] font-medium ${tone}`}>{text}</div>
            </div>
          );
        })}
      </Section>
      {watchtower !== null && (
        <Section title="Automatic updates">
          <Row label="Update nightly with watchtower" hint="Off adds com.centurylinklabs.watchtower.enable=false to the compose file and recreates the container.">
            <Toggle checked={watchtower} onChange={toggleWatchtower} />
          </Row>
        </Section>
      )}
      {out && <Console lines={out} className="h-[220px]" />}
    </div>
  );
}

const ANSI = /\x1b\[[0-9;]*m/g;

function Logs({ id }: { id: string }) {
  const app = useApps((s) => s.apps.find((a) => a.id === id))!;
  const [container, setContainer] = useState(app.containers[0]?.name);
  const [lines, setLines] = useState<{ t: string; err: boolean }[]>([]);
  const [follow, setFollow] = useState(true);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setLines([]);
    const es = new EventSource(`/api/apps/${id}/logs?container=${encodeURIComponent(container)}`);
    let pending: { t: string; err: boolean }[] = [];
    const flush = setInterval(() => {
      if (!pending.length) return;
      const batch = pending;
      pending = [];
      setLines((l) => [...l, ...batch].slice(-3000));
    }, 150);
    const handler = (err: boolean) => (e: MessageEvent) => {
      for (const t of String(e.data).replace(ANSI, "").split("\n")) if (t.trim()) pending.push({ t, err });
    };
    es.addEventListener("stdout", handler(false));
    es.addEventListener("stderr", handler(true));
    let opened = false;
    es.onopen = () => {
      // The browser reconnects when the stream ends and the server replays the tail, so start clean to avoid duplicates.
      if (opened) {
        pending = [];
        setLines([]);
      }
      opened = true;
    };
    return () => {
      es.close();
      clearInterval(flush);
    };
  }, [id, container]);

  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines, follow]);

  return (
    <div className="absolute inset-0 flex flex-col">
      <div className="flex items-center gap-2 border-b border-white/[0.07] px-4 py-2">
        <select value={container} onChange={(e) => setContainer(e.target.value)} className="h-7 rounded-md bg-white/[0.08] px-2 text-[12px] outline-none">
          {app.containers.map((c) => (
            <option key={c.name} value={c.name} className="bg-[#1a1d2b]">
              {c.name}
            </option>
          ))}
        </select>
        <label className="ml-auto flex items-center gap-1.5 text-[12px] text-ink-dim">
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Follow
        </label>
      </div>
      <div
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 40);
        }}
        className="scroll-thin flex-1 overflow-y-auto bg-black/35 px-4 py-3 font-mono text-[11.5px] leading-[1.55] select-text"
      >
        {lines.map((l, i) => {
          const m = l.t.match(/^(\S+Z)\s(.*)$/);
          return (
            <div key={i} className={`whitespace-pre-wrap break-all ${l.err ? "text-[#ffb4b4]" : "text-ink/85"}`}>
              {m && <span className="mr-2 text-ink-faint">{m[1].slice(11, 19)}</span>}
              {m ? m[2] : l.t}
            </div>
          );
        })}
      </div>
    </div>
  );
}
