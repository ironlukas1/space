import { ExternalLink, FileCode2, LayoutGrid, Play, RotateCw, ScrollText, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { useNotify } from "../../lib/notify";
import { CatalogIcon, launch, catalogDesc, useApps, type BuiltinProps } from "../registry";
import { Button, Section, Sidebar, StateBadge } from "../ui";

type Tab = "overview" | "logs" | "compose";

export default function AppInfo({ props }: BuiltinProps) {
  const id = props?.id as string;
  const app = useApps((s) => s.apps.find((a) => a.id === id));
  const [tab, setTab] = useState<Tab>((props?.tab as Tab) ?? "overview");
  useEffect(() => {
    if (props?.tab) setTab(props.tab as Tab);
  }, [props?.tab]);
  if (!app) return <div className="p-6 text-ink-dim">Unknown app.</div>;
  return (
    <div className="absolute inset-0 flex">
      <Sidebar
        value={tab}
        onChange={setTab}
        items={[
          { value: "overview", label: "Overview", icon: <LayoutGrid size={15} /> },
          { value: "logs", label: "Logs", icon: <ScrollText size={15} /> },
          { value: "compose", label: "Compose", icon: <FileCode2 size={15} /> },
        ]}
      />
      <div className="relative min-w-0 flex-1">
        {tab === "overview" && <Overview id={id} />}
        {tab === "logs" && <Logs id={id} />}
        {tab === "compose" && (
          <div className="p-6 text-[13px] text-ink-dim">
            Compose and .env editing arrives in the next build. File: <code className="select-text">{app.composeFile ?? "unknown"}</code>
          </div>
        )}
      </div>
    </div>
  );
}

function Overview({ id }: { id: string }) {
  const app = useApps((s) => s.apps.find((a) => a.id === id))!;
  const refresh = useApps((s) => s.refresh);
  const toast = useNotify((s) => s.toast);
  const [busy, setBusy] = useState<string | null>(null);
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
        <div className="h-16 w-16 drop-shadow-lg">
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
      <div className="mb-6 flex flex-wrap gap-2">
        {app.href && (
          <Button variant="primary" onClick={() => launch(catalogDesc(app))}>
            Open
          </Button>
        )}
        {app.href && (
          <Button onClick={() => window.open(app.href!, "_blank", "noopener")}>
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
