import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Cpu,
  Database,
  Film,
  FolderCog,
  FolderPlus,
  HardDrive,
  Home,
  LayoutGrid,
  List,
  Loader2,
  Search,
  Server,
  Trash2,
  Upload,
  X,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { api } from "../../lib/api";
import { bytes } from "../../lib/format";
import { useNotify } from "../../lib/notify";
import { useMenu, type MenuItem } from "../../desktop/ContextMenu";
import type { BuiltinProps } from "../registry";
import { Button } from "../ui";
import { Preview } from "./Preview";
import { joinPath, kindOf, KindIcon, rawUrl, type Entry } from "./types";
import { collectDropped, useUploads } from "./uploads";

type RootInfo = { id: string; name: string; icon: string; available: boolean };
type Loc = { root: string; path: string; trash?: boolean };
type TrashItem = { id: string; name: string; from: string; deletedAt: number; size: number; type: "dir" | "file" };
type Clip = { root: string; path: string; names: string[]; cut: boolean };

const ROOT_ICONS: Record<string, LucideIcon> = { home: Home, drive: HardDrive, vm: Cpu, models: Database, media: Film, nas: Server, config: FolderCog };
const DRAG_TYPE = "application/x-space-files";

const useClipboard = create<{ clip: Clip | null; set: (c: Clip | null) => void }>((set) => ({ clip: null, set: (clip) => set({ clip }) }));

const qs = (o: Record<string, string>) => new URLSearchParams(o).toString();

function fmtDate(ms: number) {
  const d = new Date(ms);
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? `Today ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`
    : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
}

export default function Files({ props }: BuiltinProps) {
  const toast = useNotify((s) => s.toast);
  const showMenu = useMenu((s) => s.show);
  const clipboard = useClipboard();
  const addUploads = useUploads((s) => s.add);
  const [roots, setRoots] = useState<RootInfo[]>([]);
  const [history, setHistory] = useState<{ stack: Loc[]; index: number }>({ stack: [], index: -1 });
  const loc = history.stack[history.index] as Loc | undefined;
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [trash, setTrash] = useState<TrashItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const pillId = useId();
  const [view, setView] = useState<"grid" | "list">(() => (localStorage.getItem("space:files-view") === "list" ? "list" : "grid"));
  const [sort, setSort] = useState<{ by: "name" | "size" | "mtime"; desc: boolean }>({ by: "name", desc: false });
  const [renaming, setRenaming] = useState<string | null>(null);
  const [preview, setPreview] = useState<Entry | null>(null);
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<(Entry & { path: string })[] | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const dirInput = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  const go = useCallback((next: Loc) => {
    setHistory((h) => ({ stack: [...h.stack.slice(0, h.index + 1), next], index: h.index + 1 }));
    setSelected(new Set());
    setSearch("");
    setResults(null);
    setPreview(null);
  }, []);

  useEffect(() => {
    api.get<RootInfo[]>("/files/roots").then((r) => {
      setRoots(r);
      const start = (props?.root as string) ?? r.find((x) => x.available)?.id;
      if (start) go({ root: start, path: (props?.path as string) ?? "" });
    });
  }, []);

  const firstProps = useRef(true);
  useEffect(() => {
    if (firstProps.current) {
      firstProps.current = false;
      return;
    }
    if (props?.root) go({ root: props.root as string, path: (props.path as string) ?? "" });
  }, [props]);

  useEffect(() => {
    if (entries && props?.select && entries.some((e) => e.name === props.select)) setSelected(new Set([props.select as string]));
  }, [entries]);

  const load = useCallback(async () => {
    if (!loc) return;
    setError(null);
    try {
      if (loc.trash) setTrash(await api.get<TrashItem[]>(`/files/trash?${qs({ root: loc.root })}`));
      else setEntries((await api.get<{ entries: Entry[] }>(`/files/list?${qs({ root: loc.root, path: loc.path })}`)).entries);
    } catch (e) {
      setEntries([]);
      setError((e as Error).message);
    }
  }, [loc?.root, loc?.path, loc?.trash]);

  useEffect(() => {
    setEntries(null);
    load();
  }, [load]);

  useEffect(() => {
    const onChange = (e: Event) => {
      if (loc && (e as CustomEvent).detail.root === loc.root) load();
    };
    addEventListener("space:files-changed", onChange);
    return () => removeEventListener("space:files-changed", onChange);
  }, [load, loc?.root]);

  useEffect(() => {
    if (!loc || search.trim().length < 2) {
      setResults(null);
      return;
    }
    const t = setTimeout(async () => {
      setResults(await api.get<(Entry & { path: string })[]>(`/files/search?${qs({ root: loc.root, path: loc.path, q: search })}`).catch(() => []));
    }, 250);
    return () => clearTimeout(t);
  }, [search, loc?.root, loc?.path]);

  const sorted = useMemo(() => {
    const list = [...(entries ?? [])];
    list.sort((a, b) => {
      if (a.type === "dir" && b.type !== "dir") return -1;
      if (b.type === "dir" && a.type !== "dir") return 1;
      const v =
        sort.by === "name" ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) : sort.by === "size" ? a.size - b.size : a.mtime - b.mtime;
      return sort.desc ? -v : v;
    });
    return list;
  }, [entries, sort]);

  if (!loc)
    return (
      <div className="p-6 text-[13px] text-ink-dim">
        {roots.length && !roots.some((r) => r.available) ? "No storage locations are available." : "Loading…"}
      </div>
    );

  const root = roots.find((r) => r.id === loc.root);
  const crumbs = loc.path ? loc.path.split("/") : [];
  const sel = [...selected];

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) toast({ title: ok, level: "success" });
    } catch (e) {
      toast({ title: (e as Error).message, level: "error" });
    } finally {
      load();
    }
  };

  const transfer = (src: Omit<Clip, "cut">, toRoot: string, toPath: string, copy: boolean) =>
    act(() => api.post("/files/transfer", { ...src, toRoot, toPath, copy }), copy ? "Copied" : "Moved");

  const open = (e: Entry) => {
    if (e.type === "dir") go({ root: loc.root, path: joinPath(loc.path, e.name) });
    else setPreview(e);
  };

  const trashNames = (names: string[]) => {
    if (!names.length) return;
    act(
      () => api.post("/files/trash", { root: loc.root, path: loc.path, names }),
      `Moved ${names.length === 1 ? `“${names[0]}”` : `${names.length} items`} to Trash`,
    );
    setSelected(new Set());
  };

  const download = (names: string[]) => {
    if (names.length === 1 && entries?.find((e) => e.name === names[0])?.type === "file") {
      window.open(rawUrl(loc.root, joinPath(loc.path, names[0]), true), "_self");
      return;
    }
    const params = new URLSearchParams({ root: loc.root, path: loc.path });
    names.forEach((n) => params.append("name", n));
    window.open(`/api/files/zip?${params}`, "_self");
  };

  const paste = () => {
    const c = clipboard.clip;
    if (!c) return;
    transfer(c, loc.root, loc.path, !c.cut);
    if (c.cut) clipboard.set(null);
  };

  const newFolder = async () => {
    let name = "New Folder";
    for (let i = 2; entries?.some((e) => e.name === name); i++) name = `New Folder ${i}`;
    await act(() => api.post("/files/mkdir", { root: loc.root, path: loc.path, name }));
    setSelected(new Set([name]));
    setRenaming(name);
  };

  const commitRename = (from: string, to: string) => {
    setRenaming(null);
    if (!to || to === from) return;
    act(() => api.post("/files/rename", { root: loc.root, path: joinPath(loc.path, from), name: to }));
    setSelected(new Set([to]));
  };

  const click = (e: React.MouseEvent, name: string) => {
    e.stopPropagation();
    if (e.metaKey || e.ctrlKey) {
      const next = new Set(selected);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      setSelected(next);
      setAnchor(name);
    } else if (e.shiftKey && anchor) {
      const names = sorted.map((x) => x.name);
      const [a, b] = [names.indexOf(anchor), names.indexOf(name)].sort((x, y) => x - y);
      setSelected(new Set(names.slice(a, b + 1)));
    } else {
      setSelected(new Set([name]));
      setAnchor(name);
    }
  };

  const itemMenu = (e: React.MouseEvent, entry: Entry) => {
    e.stopPropagation();
    const names = selected.has(entry.name) ? sel : [entry.name];
    if (!selected.has(entry.name)) setSelected(new Set([entry.name]));
    const items: MenuItem[] = [
      { label: "Open", onClick: () => open(entry) },
      { label: names.length > 1 || entry.type === "dir" ? "Download as zip" : "Download", onClick: () => download(names) },
      "sep",
      { label: "Rename", onClick: () => setRenaming(entry.name), disabled: names.length > 1 },
      { label: "Copy", onClick: () => clipboard.set({ root: loc.root, path: loc.path, names, cut: false }) },
      { label: "Cut", onClick: () => clipboard.set({ root: loc.root, path: loc.path, names, cut: true }) },
      "sep",
      { label: "Move to Trash", onClick: () => trashNames(names), danger: true },
    ];
    showMenu(e, items);
  };

  const bgMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (loc.trash) return;
    const n = clipboard.clip?.names.length ?? 0;
    showMenu(e, [
      { label: "New Folder", onClick: newFolder },
      { label: "Upload files", onClick: () => fileInput.current?.click() },
      { label: "Upload folder", onClick: () => dirInput.current?.click() },
      "sep",
      { label: n ? `Paste ${n} item${n > 1 ? "s" : ""}` : "Paste", onClick: paste, disabled: !n },
      { label: "Select all", onClick: () => setSelected(new Set(sorted.map((x) => x.name))) },
    ]);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (renaming || preview || (e.target as HTMLElement).tagName === "INPUT" || loc.trash) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === "Delete" || (mod && e.key === "Backspace")) trashNames(sel);
    else if (e.key === "Backspace" && crumbs.length) go({ root: loc.root, path: crumbs.slice(0, -1).join("/") });
    else if (e.key === "Enter" && sel.length === 1) open(sorted.find((x) => x.name === sel[0])!);
    else if (e.key === "F2" && sel.length === 1) setRenaming(sel[0]);
    else if (e.key === " " && sel.length === 1) {
      e.preventDefault();
      setPreview(sorted.find((x) => x.name === sel[0]) ?? null);
    } else if (mod && e.key === "a") {
      e.preventDefault();
      setSelected(new Set(sorted.map((x) => x.name)));
    } else if (mod && e.key === "c" && sel.length) clipboard.set({ root: loc.root, path: loc.path, names: sel, cut: false });
    else if (mod && e.key === "x" && sel.length) clipboard.set({ root: loc.root, path: loc.path, names: sel, cut: true });
    else if (mod && e.key === "v") paste();
    else if (e.key === "Escape") setSelected(new Set());
  };

  const dropInto = async (e: React.DragEvent, toRoot: string, toPath: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(null);
    const internal = e.dataTransfer.getData(DRAG_TYPE);
    if (internal) {
      const src = JSON.parse(internal) as Omit<Clip, "cut">;
      if (src.root === toRoot && src.path === toPath) return;
      if (src.root === toRoot && src.names.some((n) => joinPath(src.path, n) === toPath)) return;
      transfer(src, toRoot, toPath, e.altKey || src.root !== toRoot);
      return;
    }
    if (toRoot !== loc.root && !e.dataTransfer.files.length) return;
    const list = await collectDropped(e.dataTransfer);
    if (list.length) addUploads(toRoot, toPath, list);
  };

  const dragStart = (e: React.DragEvent, name: string) => {
    const names = selected.has(name) ? sel : [name];
    if (!selected.has(name)) setSelected(new Set([name]));
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ root: loc.root, path: loc.path, names }));
    e.dataTransfer.effectAllowed = "copyMove";
  };

  const pickFiles = (list: FileList | null, folder: boolean) => {
    if (!list?.length) return;
    addUploads(
      loc.root,
      loc.path,
      [...list].map((file) => ({ file, relPath: folder ? (file as File & { webkitRelativePath: string }).webkitRelativePath || file.name : file.name })),
    );
  };

  const dirTarget = (e: Entry) =>
    e.type === "dir" && !results
      ? {
          onDragOver: (ev: React.DragEvent) => {
            ev.preventDefault();
            ev.stopPropagation();
            setDragOver(`dir:${e.name}`);
          },
          onDragLeave: () => setDragOver("here"),
          onDrop: (ev: React.DragEvent) => dropInto(ev, loc.root, joinPath(loc.path, e.name)),
        }
      : {};

  const isCut = (name: string) => !!clipboard.clip?.cut && clipboard.clip.root === loc.root && clipboard.clip.path === loc.path && clipboard.clip.names.includes(name);
  const shown = results ?? sorted;

  return (
    <div className="absolute inset-0 flex flex-col outline-none md:flex-row" tabIndex={0} onKeyDown={onKey} ref={box}>
      <nav className="sidebar-panel no-scrollbar m-2 mb-0 flex shrink-0 flex-row gap-1 overflow-x-auto rounded-[16px] p-1.5 md:m-2 md:mr-0 md:w-[190px] md:flex-col md:gap-0.5 md:overflow-x-visible md:rounded-[18px] md:p-2">
        <div className="hidden px-2 pt-1 pb-1.5 text-[11px] font-semibold tracking-wider text-ink-faint uppercase md:block">Locations</div>
        {roots.map((r) => {
          const Icon = ROOT_ICONS[r.icon] ?? HardDrive;
          const active = loc.root === r.id && !loc.trash;
          return (
            <button
              key={r.id}
              disabled={!r.available}
              onClick={() => go({ root: r.id, path: "" })}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(`root:${r.id}`);
              }}
              onDragLeave={() => setDragOver(null)}
              onDrop={(e) => dropInto(e, r.id, "")}
              className={`flex h-8 shrink-0 items-center gap-2 rounded-[10px] px-2.5 text-left text-[13px] whitespace-nowrap transition-colors disabled:opacity-35 md:gap-2.5 ${active ? "bg-white/[0.13] text-ink shadow-[inset_0_1px_0_rgb(255_255_255/.08)]" : "text-ink-dim hover:bg-white/[0.06] hover:text-ink"} ${dragOver === `root:${r.id}` ? "ring-2 ring-accent" : ""}`}
            >
              <Icon size={15} className={active ? "text-accent" : ""} />
              <span className="truncate">{r.name}</span>
            </button>
          );
        })}
        <div className="hidden md:mt-auto md:block" />
        <button
          onClick={() => go({ root: loc.root, path: "", trash: true })}
          className={`flex h-8 shrink-0 items-center gap-2 rounded-[10px] px-2.5 text-[13px] whitespace-nowrap md:gap-2.5 ${loc.trash ? "bg-white/[0.13] text-ink" : "text-ink-dim hover:bg-white/[0.06] hover:text-ink"}`}
        >
          <Trash2 size={15} /> Trash
          <span className="ml-auto hidden truncate text-[11px] text-ink-faint md:inline">{root?.name}</span>
        </button>
      </nav>

      <div className="relative flex min-w-0 flex-1 flex-col">
        <div className="flex h-14 shrink-0 items-center gap-2 px-3">
          <div className="toolbar-group">
            <Button variant="ghost" className="h-7 w-7 rounded-full px-0" disabled={history.index <= 0} onClick={() => setHistory((h) => ({ ...h, index: h.index - 1 }))}>
              <ArrowLeft size={15} />
            </Button>
            <Button
              variant="ghost"
              className="h-7 w-7 rounded-full px-0"
              disabled={history.index >= history.stack.length - 1}
              onClick={() => setHistory((h) => ({ ...h, index: h.index + 1 }))}
            >
              <ArrowRight size={15} />
            </Button>
          </div>
          <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto text-[14px]">
            <button className="shrink-0 rounded-md px-1.5 py-1 font-medium hover:bg-white/[0.07]" onClick={() => go({ root: loc.root, path: "", trash: loc.trash })}>
              {loc.trash ? `Trash · ${root?.name}` : root?.name}
            </button>
            {!loc.trash &&
              crumbs.map((c, i) => {
                const path = crumbs.slice(0, i + 1).join("/");
                return (
                  <span key={path} className="flex shrink-0 items-center">
                    <ChevronRight size={13} className="text-ink-faint" />
                    <button
                      className="rounded-md px-1.5 py-1 hover:bg-white/[0.07]"
                      onClick={() => go({ root: loc.root, path })}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => dropInto(e, loc.root, path)}
                    >
                      {c}
                    </button>
                  </span>
                );
              })}
          </div>
          {!loc.trash && (
            <>
              <div className="toolbar-group w-[210px] gap-2 px-3">
                <Search size={13} className="shrink-0 text-ink-faint" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => e.key === "Escape" && setSearch("")}
                  placeholder={`Search ${crumbs.at(-1) ?? root?.name ?? ""}`}
                  className="w-full bg-transparent text-[12px] outline-none placeholder:text-ink-faint"
                />
                {search && (
                  <button onClick={() => setSearch("")}>
                    <X size={12} className="text-ink-faint" />
                  </button>
                )}
              </div>
              <div className="toolbar-group">
                {(["grid", "list"] as const).map((v) => (
                  <Button
                    key={v}
                    variant="ghost"
                    aria-pressed={view === v}
                    className={`relative h-7 w-7 rounded-full px-0 ${view === v ? "text-ink" : ""}`}
                    title={v === "grid" ? "Icon view" : "List view"}
                    onClick={() => {
                      setView(v);
                      localStorage.setItem("space:files-view", v);
                    }}
                  >
                    {view === v && (
                      <motion.span
                        layoutId={pillId}
                        transition={{ type: "spring", stiffness: 500, damping: 34 }}
                        className="absolute inset-0 rounded-full bg-accent/80 shadow-[inset_0_1px_0_rgb(255_255_255/.3)]"
                      />
                    )}
                    <span className={`relative ${view === v ? "text-white" : ""}`}>{v === "grid" ? <LayoutGrid size={15} /> : <List size={15} />}</span>
                  </Button>
                ))}
              </div>
              <div className="toolbar-group">
                <Button variant="ghost" className="h-7 w-7 rounded-full px-0" title="New folder" onClick={newFolder}>
                  <FolderPlus size={15} />
                </Button>
                <Button variant="ghost" className="h-7 w-7 rounded-full px-0" title="Upload files" onClick={() => fileInput.current?.click()}>
                  <Upload size={15} />
                </Button>
              </div>
            </>
          )}
          {loc.trash && trash.length > 0 && (
            <Button
              variant="danger"
              onClick={() => confirm(`Permanently delete ${trash.length} item${trash.length > 1 ? "s" : ""}? This can't be undone.`) && act(() => api.post("/files/trash/empty", { root: loc.root }), "Trash emptied")}
            >
              Empty Trash
            </Button>
          )}
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              pickFiles(e.target.files, false);
              e.target.value = "";
            }}
          />
          <input
            ref={dirInput}
            type="file"
            hidden
            {...({ webkitdirectory: "" } as object)}
            onChange={(e) => {
              pickFiles(e.target.files, true);
              e.target.value = "";
            }}
          />
        </div>

        <div
          className={`scroll-thin relative min-h-0 flex-1 overflow-y-auto ${dragOver === "here" ? "bg-accent/10 ring-2 ring-accent ring-inset" : ""}`}
          onClick={() => setSelected(new Set())}
          onContextMenu={bgMenu}
          onDragOver={(e) => {
            if (loc.trash) return;
            e.preventDefault();
            if (!dragOver?.startsWith("dir:")) setDragOver("here");
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(null);
          }}
          onDrop={(e) => !loc.trash && dropInto(e, loc.root, loc.path)}
        >
          {loc.trash ? (
            <TrashView items={trash} root={loc.root} act={act} />
          ) : entries === null ? (
            <div className="flex h-full items-center justify-center text-ink-faint">
              <Loader2 className="animate-spin" size={20} />
            </div>
          ) : error ? (
            <div className="flex h-full items-center justify-center text-[13px] text-bad">{error}</div>
          ) : shown.length === 0 ? (
            <div className="flex h-full items-center justify-center text-[13px] text-ink-faint">
              {results ? "No matches" : "This folder is empty. Drop files here to upload."}
            </div>
          ) : view === "grid" && !results ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] content-start gap-1 p-3">
              {shown.map((e) => {
                const kind = kindOf(e);
                const isSel = selected.has(e.name);
                return (
                  <div
                    key={e.name}
                    draggable={renaming !== e.name}
                    onDragStart={(ev) => dragStart(ev, e.name)}
                    {...dirTarget(e)}
                    onClick={(ev) => click(ev, e.name)}
                    onDoubleClick={() => open(e)}
                    onContextMenu={(ev) => itemMenu(ev, e)}
                    className={`flex flex-col items-center gap-1.5 rounded-xl p-2 ${isSel ? "bg-accent/25" : "hover:bg-white/[0.05]"} ${dragOver === `dir:${e.name}` ? "ring-2 ring-accent" : ""} ${isCut(e.name) ? "opacity-50" : ""}`}
                  >
                    <div className="flex h-[64px] w-full items-center justify-center">
                      <Thumb root={loc.root} path={joinPath(loc.path, e.name)} entry={e} kind={kind} />
                    </div>
                    {renaming === e.name ? (
                      <RenameInput initial={e.name} onDone={(v) => commitRename(e.name, v)} />
                    ) : (
                      <span className={`line-clamp-2 max-w-full px-1 text-center text-[12px] leading-tight break-all ${isSel ? "rounded bg-accent/80 text-white" : ""}`}>
                        {e.name}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <table className="w-full text-[12.5px]">
              <thead className="sticky top-0 z-[1] bg-[#141726]/95 text-left text-ink-faint backdrop-blur">
                <tr>
                  {(
                    [
                      ["name", "Name"],
                      ["mtime", "Modified"],
                      ["size", "Size"],
                    ] as const
                  ).map(([k, label]) => (
                    <th
                      key={k}
                      onClick={() => setSort((s) => ({ by: k, desc: s.by === k ? !s.desc : false }))}
                      className={`cursor-default px-3 py-2 font-medium hover:text-ink ${k === "name" ? "pl-4" : "w-[150px]"} ${k === "size" ? "w-[100px] text-right" : ""}`}
                    >
                      {label} {sort.by === k ? (sort.desc ? "↓" : "↑") : ""}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((e) => {
                  const where = results ? (e as Entry & { path: string }).path : null;
                  const isSel = !results && selected.has(e.name);
                  return (
                    <tr
                      key={(where ?? "") + "/" + e.name}
                      draggable={!results && renaming !== e.name}
                      onDragStart={(ev) => dragStart(ev, e.name)}
                      {...dirTarget(e)}
                      onClick={(ev) => !results && click(ev, e.name)}
                      onDoubleClick={() =>
                        where !== null ? go({ root: loc.root, path: e.type === "dir" ? joinPath(where, e.name) : where }) : open(e)
                      }
                      onContextMenu={(ev) => (results ? ev.preventDefault() : itemMenu(ev, e))}
                      className={`${isSel ? "bg-accent/25" : "odd:bg-white/[0.02] hover:bg-white/[0.05]"} ${dragOver === `dir:${e.name}` ? "outline-2 outline-accent" : ""} ${isCut(e.name) ? "opacity-50" : ""}`}
                    >
                      <td className="flex items-center gap-2.5 py-1.5 pr-3 pl-4">
                        <KindIcon kind={kindOf(e)} size={20} />
                        {renaming === e.name ? (
                          <RenameInput initial={e.name} onDone={(v) => commitRename(e.name, v)} />
                        ) : (
                          <span className="truncate">
                            {e.name}
                            {where !== null && <span className="ml-2 text-ink-faint">{where || "/"}</span>}
                          </span>
                        )}
                      </td>
                      <td className="px-3 text-ink-dim">{e.mtime ? fmtDate(e.mtime) : ""}</td>
                      <td className="px-3 text-right text-ink-dim tabular-nums">{e.type === "dir" ? "—" : bytes(e.size)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="flex h-7 shrink-0 items-center border-t border-white/[0.06] px-4 text-[11px] text-ink-faint">
          {loc.trash ? `${trash.length} items in Trash` : `${entries?.length ?? 0} items${sel.length ? ` · ${sel.length} selected` : ""}`}
        </div>
        <UploadPanel />
        <AnimatePresence>
          {preview && (
            <Preview
              root={loc.root}
              dir={loc.path}
              entry={preview}
              siblings={sorted}
              onNavigate={setPreview}
              onClose={() => {
                setPreview(null);
                box.current?.focus();
              }}
            />
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

function Thumb({ root, path, entry, kind }: { root: string; path: string; entry: Entry; kind: ReturnType<typeof kindOf> }) {
  const [failed, setFailed] = useState(false);
  const svg = entry.name.toLowerCase().endsWith(".svg");
  const thumbable = !failed && (kind === "video" || kind === "pdf" || (kind === "image" && (svg || entry.size < 200_000_000)));
  if (!thumbable) return <KindIcon kind={kind} size={kind === "dir" ? 60 : 52} />;
  const src = svg ? rawUrl(root, path) : `/api/files/thumb?${new URLSearchParams({ root, path, v: String(Math.round(entry.mtime)) })}`;
  return (
    <div className="relative">
      <img
        src={src}
        loading="lazy"
        alt=""
        onError={() => setFailed(true)}
        className={`h-[64px] w-[88px] object-contain drop-shadow-md rounded-sm`}
        draggable={false}
      />
      {kind === "video" && (
        <span className="absolute right-1 bottom-1 rounded bg-black/70 px-1 text-[9px] font-semibold tracking-wide text-white">VIDEO</span>
      )}
    </div>
  );
}

function RenameInput({ initial, onDone }: { initial: string; onDone: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const finish = (v: string) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  useEffect(() => {
    const el = ref.current!;
    el.focus();
    const dot = initial.lastIndexOf(".");
    el.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, []);
  return (
    <input
      ref={ref}
      defaultValue={initial}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => finish(e.target.value.trim())}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(e.currentTarget.value.trim());
        if (e.key === "Escape") finish(initial);
      }}
      className="w-full min-w-0 rounded bg-black/50 px-1 text-[12px] outline-2 outline-accent [.grid_&]:text-center"
    />
  );
}

function TrashView({ items, root, act }: { items: TrashItem[]; root: string; act: (fn: () => Promise<unknown>, ok?: string) => Promise<void> }) {
  if (!items.length) return <div className="flex h-full items-center justify-center text-[13px] text-ink-faint">Trash is empty</div>;
  return (
    <table className="w-full text-[12.5px]">
      <thead className="sticky top-0 bg-[#141726]/95 text-left text-ink-faint">
        <tr>
          <th className="px-4 py-2 font-medium">Name</th>
          <th className="px-3 font-medium">From</th>
          <th className="px-3 font-medium">Deleted</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {items.map((t) => (
          <tr key={t.id} className="odd:bg-white/[0.02]">
            <td className="flex items-center gap-2.5 px-4 py-1.5">
              <KindIcon kind={t.type === "dir" ? "dir" : kindOf({ name: t.name, type: "file" })} size={20} />
              {t.name}
            </td>
            <td className="px-3 text-ink-dim">{t.from || "/"}</td>
            <td className="px-3 text-ink-dim">{fmtDate(t.deletedAt)}</td>
            <td className="px-3 text-right whitespace-nowrap">
              <Button variant="ghost" onClick={() => act(() => api.post("/files/trash/restore", { root, ids: [t.id] }), `Restored “${t.name}”`)}>
                Restore
              </Button>
              <Button variant="ghost" className="text-bad" onClick={() => confirm(`Permanently delete “${t.name}”?`) && act(() => api.post("/files/trash/empty", { root, ids: [t.id] }))}>
                Delete
              </Button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function UploadPanel() {
  const items = useUploads((s) => s.items);
  const cancel = useUploads((s) => s.cancel);
  const clearDone = useUploads((s) => s.clearDone);
  if (!items.length) return null;
  const active = items.filter((i) => i.state === "uploading" || i.state === "queued");
  const total = items.reduce((a, i) => a + i.size, 0);
  const sent = items.reduce((a, i) => a + i.sent, 0);
  return (
    <div className="absolute right-3 bottom-10 z-10 w-[320px] rounded-xl bg-[#171a2a]/95 p-3 shadow-2xl ring-1 ring-white/10 backdrop-blur">
      <div className="mb-2 flex items-center text-[12px]">
        <span className="font-medium">{active.length ? `Uploading ${active.length} file${active.length > 1 ? "s" : ""}` : "Uploads finished"}</span>
        <span className="ml-auto text-ink-faint tabular-nums">
          {bytes(sent)} / {bytes(total)}
        </span>
        {!active.length && (
          <button onClick={clearDone} className="ml-2 text-ink-faint hover:text-ink">
            <X size={13} />
          </button>
        )}
      </div>
      <div className="scroll-thin max-h-[160px] overflow-y-auto">
        {items.map((i) => (
          <div key={i.key} className="mb-1.5">
            <div className="flex items-center gap-2 text-[11.5px]">
              <span className="truncate">{i.name}</span>
              <span className={`ml-auto shrink-0 ${i.state === "error" ? "text-bad" : "text-ink-faint"}`}>
                {i.state === "uploading" ? `${Math.floor((100 * i.sent) / Math.max(1, i.size))}%` : i.state === "error" ? (i.error ?? "error") : i.state}
              </span>
              {(i.state === "uploading" || i.state === "queued") && (
                <button onClick={() => cancel(i.key)} className="text-ink-faint hover:text-ink">
                  <X size={11} />
                </button>
              )}
            </div>
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/10">
              <div
                className={`h-full rounded-full ${i.state === "error" ? "bg-bad" : i.state === "done" ? "bg-good" : "bg-accent"}`}
                style={{ width: `${(100 * i.sent) / Math.max(1, i.size)}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
