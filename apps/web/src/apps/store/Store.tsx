import { createPortal } from "react-dom";
import { ArrowLeft, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ExternalLink, LayoutGrid, Plus, RefreshCw, Search, Tag, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import { useNotify } from "../../lib/notify";
import { useRuntime } from "../../lib/runtime";
import { Button, Sidebar, Toggle } from "../ui";
import { CatalogIcon, findDesc, launch, useApps } from "../registry";

type StoreApp = {
  key: string;
  source: "umbrel" | "casaos" | "custom";
  id: string;
  name: string;
  tagline: string;
  description: string;
  category: string;
  version: string;
  icon: string;
  gallery: string[];
  port: number | null;
  website: string | null;
  developer: string | null;
  supported: boolean;
  reason: string | null;
};

type StoreList = { apps: StoreApp[]; installed: string[]; at: number; refreshing: boolean; error: string | null };
type Job = { key: string; state: "running" | "done" | "error"; lines: string[]; error: string | null };
type Preview = { compose: string; files: string[]; port: number; container: string; notes: string[]; blocked: string | null };

const SOURCE = { umbrel: "Umbrel", casaos: "CasaOS", custom: "Custom" } as const;
const NOISE = /^\s*[0-9a-f]{12}\s|Pulling fs layer|Waiting|Downloading|Download complete|Extracting|Pull complete|Verifying/;

const norm = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
const rank = (a: StoreApp, installed: Set<string>) => (installed.has(a.key) ? -4 : 0) + (a.supported ? 0 : 2) + (a.source === "umbrel" ? 0 : 1);

// Umbrel and CasaOS both ship many of the same apps; show each name once, preferring a supported Umbrel build.
function dedupe(apps: StoreApp[], installed: Set<string>): StoreApp[] {
  const best = new Map<string, StoreApp>();
  for (const a of apps) {
    const k = norm(a.name);
    const cur = best.get(k);
    if (!cur || rank(a, installed) < rank(cur, installed)) best.set(k, a);
  }
  return apps.filter((a) => best.get(norm(a.name)) === a);
}

function lastLine(job: Job) {
  const lines = job.lines.filter((l) => l.trim() && !NOISE.test(l));
  return (lines[lines.length - 1] ?? "Working…").trim();
}

export default function Store() {
  const [list, setList] = useState<StoreList | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("all");
  const [source, setSource] = useState<"all" | "umbrel" | "casaos">("all");
  const [unsupported, setUnsupported] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [custom, setCustom] = useState(false);
  const refreshApps = useApps((s) => s.refresh);

  const load = () => api.get<StoreList>("/store").then(setList).catch(() => {});
  useEffect(() => {
    load();
  }, []);
  useEffect(() => {
    if (!list?.refreshing) return;
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
  }, [list?.refreshing]);

  const running = jobs.some((j) => j.state === "running");
  useEffect(() => {
    const poll = () => api.get<Job[]>("/store/jobs").then(setJobs).catch(() => {});
    poll();
    if (!running) return;
    const t = setInterval(poll, 1500);
    return () => clearInterval(t);
  }, [running]);

  const finished = jobs.filter((j) => j.state === "done").map((j) => j.key).join();
  useEffect(() => {
    if (!finished) return;
    load();
    refreshApps();
  }, [finished]);

  const installed = useMemo(() => new Set(list?.installed ?? []), [list]);
  const needle = q.trim().toLowerCase();

  const base = useMemo(
    () =>
      dedupe(list?.apps ?? [], installed).filter(
        (a) =>
          (source === "all" || a.source === source) &&
          (unsupported || a.supported || installed.has(a.key)) &&
          (!needle || a.name.toLowerCase().includes(needle) || a.tagline.toLowerCase().includes(needle) || a.id.includes(needle)),
      ),
    [list, source, unsupported, needle, installed],
  );
  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of base) counts.set(a.category, (counts.get(a.category) ?? 0) + 1);
    return [...counts].sort((a, b) => a[0].localeCompare(b[0]));
  }, [base]);
  const shown = base.filter((a) => (category === "all" ? true : category === "installed" ? installed.has(a.key) : a.category === category));
  const current = list?.apps.find((a) => a.key === open) ?? null;

  const pollJobs = () => api.get<Job[]>("/store/jobs").then(setJobs).catch(() => {});
  const overlay = custom ? (
    <CustomForm jobs={jobs} onStarted={pollJobs} onBack={() => { setCustom(false); load(); refreshApps(); }} />
  ) : current ? (
    <Detail app={current} installed={installed.has(current.key)} job={jobs.find((j) => j.key === current.key)} onBack={() => setOpen(null)} onChange={() => { load(); api.get<Job[]>("/store/jobs").then(setJobs).catch(() => {}); }} />
  ) : null;

  // The list stays mounted (hidden) under a detail page so Back lands on the same scroll, search and category.
  return (
    <>
      {overlay}
    <div className={`absolute inset-0 flex flex-col md:flex-row ${overlay ? "hidden" : ""}`}>
      <Sidebar
        value={category}
        onChange={setCategory}
        items={[
          { value: "all", label: `All (${base.length})`, icon: <LayoutGrid size={15} /> },
          { value: "installed", label: "Installed", icon: <CheckCircle2 size={15} /> },
          ...categories.map(([c, n]) => ({ value: c, label: `${c} (${n})`, icon: <Tag size={15} /> })),
        ]}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 p-4 pb-2">
          <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg bg-white/[0.08] px-3 text-[13px] focus-within:bg-white/[0.12]">
            <Search size={14} className="text-ink-faint" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search apps" className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-ink-faint" />
          </label>
          <select
            value={source}
            onChange={(e) => setSource(e.target.value as typeof source)}
            className="h-8 rounded-lg bg-white/[0.08] px-2 text-[13px] outline-none [&>option]:bg-neutral-900"
          >
            <option value="all">All stores</option>
            <option value="umbrel">Umbrel</option>
            <option value="casaos">CasaOS</option>
          </select>
          <label className="flex items-center gap-2 text-[12px] text-ink-dim">
            Unsupported <Toggle checked={unsupported} onChange={setUnsupported} />
          </label>
          <Button onClick={() => setCustom(true)}>
            <Plus size={14} /> Custom app
          </Button>
          <Button variant="ghost" title="Sync the catalogs" onClick={() => api.post("/store/refresh").then(() => setList((l) => l && { ...l, refreshing: true }))} disabled={list?.refreshing}>
            <RefreshCw size={14} className={list?.refreshing ? "animate-spin" : ""} />
          </Button>
        </div>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto p-4 pt-2">
          {!list ? (
            <p className="p-8 text-center text-[13px] text-ink-faint">Loading…</p>
          ) : !list.apps.length ? (
            <p className="p-8 text-center text-[13px] text-ink-faint">{list.error ? `Couldn't sync the catalogs: ${list.error}` : "Syncing the Umbrel and CasaOS catalogs for the first time…"}</p>
          ) : !shown.length ? (
            <p className="p-8 text-center text-[13px] text-ink-faint">No apps match.</p>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3">
              {shown.map((a) => {
                const job = jobs.find((j) => j.key === a.key && j.state === "running");
                return (
                  <button
                    key={a.key}
                    onClick={() => setOpen(a.key)}
                    className="flex gap-3 rounded-xl bg-white/[0.045] p-3 text-left shadow-[inset_0_0_0_1px_rgb(255_255_255/.05)] transition-colors hover:bg-white/[0.09]"
                  >
                    <div className="h-12 w-12 shrink-0">
                      <CatalogIcon slug={a.icon} name={a.name} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium">{a.name}</div>
                      <div className="line-clamp-2 text-[12px] leading-snug text-ink-faint">{a.tagline}</div>
                      <div className="mt-1.5 flex items-center gap-1.5 text-[11px]">
                        <span className="text-ink-faint">{SOURCE[a.source]}</span>
                        {job ? <span className="text-warn">Installing…</span> : installed.has(a.key) ? <span className="text-good">Installed</span> : !a.supported && <span className="text-bad">Unsupported</span>}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
    </>
  );
}

function Detail({ app, installed, job, onBack, onChange }: { app: StoreApp; installed: boolean; job?: Job; onBack: () => void; onChange: () => void }) {
  const toast = useNotify((s) => s.toast);
  const apps = useApps((s) => s.apps);
  const refreshApps = useApps((s) => s.refresh);
  const [full, setFull] = useState<StoreApp>(app);
  const [preview, setPreview] = useState<Preview | { error: string } | null>(null);
  const [purge, setPurge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [zoom, setZoom] = useState<number | null>(null);

  useEffect(() => {
    if (zoom === null) return;
    const n = full.gallery.length;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setZoom(null);
      else if (e.key === "ArrowRight") setZoom((z) => (z === null ? z : (z + 1) % n));
      else if (e.key === "ArrowLeft") setZoom((z) => (z === null ? z : (z + n - 1) % n));
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [zoom, full.gallery.length]);

  useEffect(() => {
    api.get<StoreApp>(`/store/app?key=${encodeURIComponent(app.key)}`).then(setFull).catch(() => {});
  }, [app.key]);

  const running = job?.state === "running";
  const errored = job?.state === "error" ? job.error : null;

  const install = async () => {
    setBusy(true);
    try {
      await api.post("/store/install", { key: app.key });
      onChange();
    } catch (e) {
      toast({ title: `Couldn't install ${app.name}`, body: (e as Error).message, level: "error" });
    } finally {
      setBusy(false);
    }
  };
  const uninstall = async () => {
    if (!confirm(`Uninstall ${app.name}?${purge ? " Its data is moved aside." : " Its data is kept."}`)) return;
    setBusy(true);
    try {
      await api.post("/store/uninstall", { id: app.id, purge });
      toast({ title: `${app.name} uninstalled`, level: "success" });
      await refreshApps();
      onChange();
    } catch (e) {
      toast({ title: `Couldn't uninstall ${app.name}`, body: (e as Error).message, level: "error" });
    } finally {
      setBusy(false);
    }
  };
  const review = () => api.get<Preview>(`/store/preview?key=${encodeURIComponent(app.key)}`).then(setPreview).catch((e: Error) => setPreview({ error: e.message }));
  const installedDesc = installed ? findDesc(`app:${app.id}`, apps) : undefined;

  return (
    <div className="scroll-thin absolute inset-0 overflow-y-auto p-6">
      <Button variant="ghost" onClick={onBack} className="mb-4 -ml-2">
        <ArrowLeft size={14} /> Back
      </Button>
      <div className="flex items-start gap-4">
        <div className="h-20 w-20 shrink-0">
          <CatalogIcon slug={full.icon} name={full.name} />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-semibold">{full.name}</h2>
          <p className="text-[13px] text-ink-dim">{full.tagline}</p>
          <p className="mt-1 text-[12px] text-ink-faint">
            {SOURCE[full.source]} · {full.category}
            {full.version && ` · v${full.version}`}
            {full.developer && ` · ${full.developer}`}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          {installed ? (
            <div className="flex items-center gap-2">
              {installedDesc && (
                <Button variant="primary" onClick={() => launch(installedDesc)}>
                  Open
                </Button>
              )}
              <Button variant="danger" onClick={uninstall} disabled={busy}>
                Uninstall
              </Button>
            </div>
          ) : (
            <Button variant="primary" onClick={install} disabled={busy || running || !full.supported}>
              {running ? "Installing…" : "Install"}
            </Button>
          )}
          {installed && (
            <label className="flex items-center gap-2 text-[12px] text-ink-dim">
              Also move its data aside <Toggle checked={purge} onChange={setPurge} />
            </label>
          )}
        </div>
      </div>

      {!full.supported && <p className="mt-4 rounded-lg bg-bad/10 px-3 py-2 text-[13px] text-bad">Can't be installed here: {full.reason}.</p>}
      {running && job && <p className="mt-4 rounded-lg bg-white/[0.06] px-3 py-2 font-mono text-[12px] text-ink-dim">{lastLine(job)}</p>}
      {errored && <p className="mt-4 rounded-lg bg-bad/10 px-3 py-2 text-[13px] text-bad">Install failed: {errored}</p>}

      {full.gallery.length > 0 && (
        <div className="scroll-thin mt-5 flex gap-3 overflow-x-auto pb-2">
          {full.gallery.map((g, i) => (
            <img key={g} src={g} alt="" loading="lazy" onClick={() => setZoom(i)} className="h-44 shrink-0 cursor-zoom-in rounded-lg bg-white/5 object-cover" draggable={false} />
          ))}
        </div>
      )}
      {zoom !== null &&
        full.gallery[zoom] &&
        createPortal(
          <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/80 p-10 backdrop-blur-sm" onClick={() => setZoom(null)}>
            <img src={full.gallery[zoom]} alt="" className="max-h-full max-w-full rounded-lg object-contain shadow-2xl" onClick={(e) => e.stopPropagation()} draggable={false} />
            {full.gallery.length > 1 && (
              <>
                <button className="absolute left-4 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-2 hover:bg-white/20" onClick={(e) => { e.stopPropagation(); setZoom((zoom + full.gallery.length - 1) % full.gallery.length); }}>
                  <ChevronLeft size={22} />
                </button>
                <button className="absolute right-4 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-2 hover:bg-white/20" onClick={(e) => { e.stopPropagation(); setZoom((zoom + 1) % full.gallery.length); }}>
                  <ChevronRight size={22} />
                </button>
              </>
            )}
            <button className="absolute right-4 top-4 rounded-full bg-white/10 p-2 hover:bg-white/20" onClick={() => setZoom(null)}>
              <X size={20} />
            </button>
          </div>,
          document.body,
        )}

      <p className="mt-5 max-w-[70ch] text-[13px] leading-relaxed whitespace-pre-line text-ink-dim">{full.description}</p>
      {full.website && (
        <a href={full.website} target="_blank" rel="noreferrer noopener" className="mt-3 inline-flex items-center gap-1.5 text-[13px] text-accent hover:underline">
          Website <ExternalLink size={12} />
        </a>
      )}

      {full.supported && !installed && (
        <div className="mt-6">
          {!preview ? (
            <Button variant="ghost" onClick={review} className="-ml-2">
              <ChevronDown size={14} /> Review what gets installed
            </Button>
          ) : "error" in preview ? (
            <p className="text-[13px] text-bad">{preview.error}</p>
          ) : (
            <div className="rounded-xl bg-white/[0.045] p-4 text-[12px] text-ink-dim">
              <p>
                Runs as <code>{preview.container}</code>,{" "}
                {useRuntime.getState().privateDomain ? (
                  <>
                    opens at <code>sp-{app.id}.{useRuntime.getState().privateDomain}</code> behind your space login (port {preview.port}).
                  </>
                ) : (
                  <>
                    publishes port <code>{preview.port}</code> on this host.
                  </>
                )}
              </p>
              {preview.files.length > 0 && <p className="mt-1">Ships {preview.files.length} extra file(s).</p>}
              {preview.notes.map((n) => (
                <p key={n} className="mt-1 text-warn">
                  {n}
                </p>
              ))}
              <pre className="scroll-thin mt-3 max-h-72 overflow-auto rounded-lg bg-black/30 p-3 font-mono text-[11px] leading-snug text-ink">{preview.compose}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

type HubResult = { name: string; description: string; stars: number; pulls: number; official: boolean };

function CustomForm({ jobs, onStarted, onBack }: { jobs: Job[]; onStarted: () => void; onBack: () => void }) {
  const toast = useNotify((s) => s.toast);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<HubResult[] | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [image, setImage] = useState("");
  const [tag, setTag] = useState("latest");
  const [tags, setTags] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [port, setPort] = useState("");
  const [env, setEnv] = useState<{ key: string; value: string }[]>([]);
  const [volumes, setVolumes] = useState<string[]>([]);
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (q.trim().length < 2) return setResults(null);
    const t = setTimeout(() => {
      setSearchError(null);
      api.get<HubResult[]>(`/store/hub/search?q=${encodeURIComponent(q)}`).then(setResults).catch((e: Error) => setSearchError(e.message));
    }, 350);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    if (!image) return setTags([]);
    const t = setTimeout(() => api.get<string[]>(`/store/hub/tags?image=${encodeURIComponent(image)}`).then(setTags).catch(() => setTags([])), 400);
    return () => clearTimeout(t);
  }, [image]);

  const pick = (r: HubResult) => {
    setImage(r.name);
    setResults(null);
    setQ("");
    setName((n) => n || r.name.split("/").pop()!);
  };

  const job = key ? jobs.find((j) => j.key === key) : undefined;
  useEffect(() => {
    if (job?.state === "done") {
      toast({ title: `${name} installed`, level: "success" });
      onBack();
    }
  }, [job?.state]);

  const fullImage = image.includes("@") || /:[^/]+$/.test(image) ? image : `${image}:${tag || "latest"}`;
  const valid = image.trim() && name.trim() && Number(port) >= 1 && Number(port) <= 65535;

  const submit = async () => {
    setBusy(true);
    try {
      const j = await api.post<Job>("/store/custom/install", {
        name: name.trim(),
        image: fullImage.trim(),
        port: Number(port),
        env: env.filter((e) => e.key.trim()).map((e) => ({ key: e.key.trim(), value: e.value })),
        volumes: volumes.map((v) => v.trim()).filter(Boolean),
      });
      setKey(j.key);
      onStarted();
    } catch (e) {
      toast({ title: "Couldn't start the install", body: (e as Error).message, level: "error" });
    } finally {
      setBusy(false);
    }
  };

  const field = "h-8 w-full rounded-lg bg-white/[0.08] px-3 text-[13px] outline-none placeholder:text-ink-faint focus:bg-white/[0.12]";
  const running = job?.state === "running";

  return (
    <div className="scroll-thin absolute inset-0 overflow-y-auto p-6">
      <Button variant="ghost" onClick={onBack} className="mb-4 -ml-2">
        <ArrowLeft size={14} /> Back
      </Button>
      <h2 className="text-xl font-semibold">Custom app</h2>
      <p className="mb-5 text-[13px] text-ink-dim">Run any Docker image. It opens behind your space login at its own address.</p>

      <div className="grid max-w-[640px] gap-4">
        <div>
          <div className="mb-1 text-[12px] text-ink-faint">Search Docker Hub</div>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. memos, it-tools, jellyseerr" className={field} />
          {searchError && <p className="mt-1 text-[12px] text-bad">{searchError}</p>}
          {results && (
            <div className="mt-2 max-h-56 overflow-y-auto rounded-xl bg-white/[0.045] p-1 scroll-thin">
              {results.length === 0 && <p className="p-3 text-[12px] text-ink-faint">Nothing found. Type the image name below instead.</p>}
              {results.map((r) => (
                <button key={r.name} onClick={() => pick(r)} className="flex w-full items-baseline gap-2 rounded-lg px-3 py-1.5 text-left hover:bg-white/[0.08]">
                  <span className="shrink-0 text-[13px] font-medium">{r.name}</span>
                  {r.official && <span className="text-[11px] text-good">official</span>}
                  <span className="truncate text-[12px] text-ink-faint">{r.description}</span>
                  <span className="ml-auto shrink-0 text-[11px] text-ink-faint">★ {r.stars}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-[1fr_160px] gap-3">
          <label>
            <div className="mb-1 text-[12px] text-ink-faint">Image</div>
            <input value={image} onChange={(e) => setImage(e.target.value.trim())} placeholder="user/image or ghcr.io/user/image" className={field} />
          </label>
          <label>
            <div className="mb-1 text-[12px] text-ink-faint">Tag</div>
            <input value={tag} onChange={(e) => setTag(e.target.value.trim())} list="hub-tags" className={field} />
            <datalist id="hub-tags">
              {tags.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </label>
        </div>

        <div className="grid grid-cols-[1fr_160px] gap-3">
          <label>
            <div className="mb-1 text-[12px] text-ink-faint">Name</div>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Shown on the desktop" className={field} />
          </label>
          <label>
            <div className="mb-1 text-[12px] text-ink-faint">Web port</div>
            <input value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))} inputMode="numeric" placeholder="8080" className={field} />
          </label>
        </div>

        <div>
          <div className="mb-1 flex items-center text-[12px] text-ink-faint">
            Environment variables
            <Button variant="ghost" className="ml-auto h-6 px-2" onClick={() => setEnv([...env, { key: "", value: "" }])}>
              <Plus size={12} /> Add
            </Button>
          </div>
          {env.map((e, i) => (
            <div key={i} className="mb-1.5 flex gap-2">
              <input value={e.key} onChange={(ev) => setEnv(env.map((x, j) => (j === i ? { ...x, key: ev.target.value } : x)))} placeholder="NAME" className={`${field} font-mono`} />
              <input value={e.value} onChange={(ev) => setEnv(env.map((x, j) => (j === i ? { ...x, value: ev.target.value } : x)))} placeholder="value" className={`${field} font-mono`} />
              <Button variant="ghost" className="w-8 px-0" onClick={() => setEnv(env.filter((_, j) => j !== i))}>
                <X size={14} />
              </Button>
            </div>
          ))}
        </div>

        <div>
          <div className="mb-1 flex items-center text-[12px] text-ink-faint">
            Persistent folders (path inside the container)
            <Button variant="ghost" className="ml-auto h-6 px-2" onClick={() => setVolumes([...volumes, ""])}>
              <Plus size={12} /> Add
            </Button>
          </div>
          {volumes.map((v, i) => (
            <div key={i} className="mb-1.5 flex gap-2">
              <input value={v} onChange={(ev) => setVolumes(volumes.map((x, j) => (j === i ? ev.target.value : x)))} placeholder="/data" className={`${field} font-mono`} />
              <Button variant="ghost" className="w-8 px-0" onClick={() => setVolumes(volumes.filter((_, j) => j !== i))}>
                <X size={14} />
              </Button>
            </div>
          ))}
        </div>

        {running && job && <p className="rounded-lg bg-white/[0.06] px-3 py-2 font-mono text-[12px] text-ink-dim">{lastLine(job)}</p>}
        {job?.state === "error" && <p className="rounded-lg bg-bad/10 px-3 py-2 text-[13px] text-bad">Install failed: {job.error}</p>}

        <div>
          <Button variant="primary" onClick={submit} disabled={!valid || busy || running}>
            {running ? "Installing…" : "Install"}
          </Button>
        </div>
      </div>
    </div>
  );
}
