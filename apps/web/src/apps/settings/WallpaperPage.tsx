import { Check, Loader2, Search, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { scenePreview, WALLPAPERS, type WallpaperId } from "../../desktop/Wallpaper";
import { api } from "../../lib/api";
import { useNotify } from "../../lib/notify";
import { usePrefs } from "../../lib/prefs";
import { Button, Section } from "../ui";

type Wp = { id: WallpaperId; name: string; credit: string | null; source: string | null; url: string; thumb: string };
type Library = { rendered: Wp[]; user: Wp[] };
type WhItem = { id: string; thumb: string; resolution: string; colors: string[] };

function Tile({ selected, image, label, sub, onClick, busy, onDelete }: { selected: boolean; image: string; label: string; sub?: string | null; onClick: () => void; busy?: boolean; onDelete?: () => void }) {
  return (
    <div className="group relative flex flex-col gap-1.5">
      <button onClick={onClick} className={`relative aspect-video w-full overflow-hidden rounded-lg ring-2 transition ${selected ? "ring-accent" : "ring-transparent hover:ring-white/30"}`}>
        <img src={image} alt="" loading="lazy" className="h-full w-full object-cover" draggable={false} />
        {selected && (
          <span className="absolute top-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-accent text-white">
            <Check size={12} />
          </span>
        )}
        {busy && (
          <span className="absolute inset-0 flex items-center justify-center bg-black/50">
            <Loader2 size={18} className="animate-spin" />
          </span>
        )}
      </button>
      {onDelete && (
        <button
          title="Delete"
          onClick={onDelete}
          className="absolute top-1.5 left-1.5 hidden h-6 w-6 items-center justify-center rounded-md bg-black/60 text-ink-dim group-hover:flex hover:text-bad"
        >
          <Trash2 size={12} />
        </button>
      )}
      <span className="truncate text-[12px] text-ink-dim">{label}</span>
      {sub && <span className="-mt-1.5 truncate text-[10.5px] text-ink-faint">{sub}</span>}
    </div>
  );
}

export function WallpaperPage() {
  const current = usePrefs((p) => p.wallpaper);
  const setPrefs = usePrefs((p) => p.set);
  const toast = useNotify((s) => s.toast);
  const [lib, setLib] = useState<Library>({ rendered: [], user: [] });
  const [uploading, setUploading] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const load = () => api.get<Library>("/wallpapers").then(setLib).catch(() => {});
  useEffect(() => {
    load();
  }, []);

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    try {
      for (const file of files) {
        const res = await fetch(`/api/wallpapers/upload?name=${encodeURIComponent(file.name.replace(/\.[^.]+$/, ""))}`, {
          method: "POST",
          headers: { "x-space": "1", "content-type": "application/octet-stream" },
          body: file,
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? res.statusText);
        setPrefs({ wallpaper: data.id });
      }
      await load();
    } catch (e) {
      toast({ title: "Upload failed", body: (e as Error).message, level: "error" });
    } finally {
      setUploading(false);
    }
  };

  const remove = async (w: Wp) => {
    await api.del(`/wallpapers/user/${w.id.slice(2)}`).catch(() => {});
    if (current === w.id) setPrefs({ wallpaper: "saturn" });
    load();
  };

  return (
    <>
      <Section title="Animated">
        <div className="grid grid-cols-4 gap-3">
          {WALLPAPERS.map((w) => (
            <Tile key={w.id} selected={current === w.id} image={scenePreview(w.scene) ?? ""} label={w.name} sub="live" onClick={() => setPrefs({ wallpaper: w.id })} />
          ))}
        </div>
      </Section>

      {lib.rendered.length > 0 && (
        <Section title="Rendered in Blender">
          <div className="grid grid-cols-4 gap-3">
            {lib.rendered.map((w) => (
              <Tile key={w.id} selected={current === w.id} image={w.thumb} label={w.name} sub={w.credit} onClick={() => setPrefs({ wallpaper: w.id })} />
            ))}
          </div>
        </Section>
      )}

      <Section
        title="My wallpapers"
        aside={
          <Button onClick={() => input.current?.click()} disabled={uploading}>
            {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />} Upload
          </Button>
        }
      >
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,image/avif" multiple hidden onChange={(e) => (upload(e.target.files), (e.target.value = ""))} />
        {lib.user.length === 0 ? (
          <p className="text-[12px] text-ink-faint">Upload your own images or pick one from Wallhaven below.</p>
        ) : (
          <div className="grid grid-cols-4 gap-3">
            {lib.user.map((w) => (
              <Tile
                key={w.id}
                selected={current === w.id}
                image={w.thumb}
                label={w.name}
                sub={w.source?.startsWith("wallhaven:") ? "wallhaven.cc" : null}
                onClick={() => setPrefs({ wallpaper: w.id })}
                onDelete={() => remove(w)}
              />
            ))}
          </div>
        )}
      </Section>

      <Wallhaven current={current} onAdded={(id) => (setPrefs({ wallpaper: id }), load())} />
    </>
  );
}

const SORTS = [
  ["relevance", "Relevance"],
  ["toplist", "Top this year"],
  ["favorites", "Most favorited"],
  ["date_added", "Newest"],
  ["random", "Random"],
] as const;

function Wallhaven({ current, onAdded }: { current: string; onAdded: (id: WallpaperId) => void }) {
  const toast = useNotify((s) => s.toast);
  const [q, setQ] = useState("space");
  const [query, setQuery] = useState("space");
  const [sorting, setSorting] = useState<string>("toplist");
  const [items, setItems] = useState<WhItem[]>([]);
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [added, setAdded] = useState<Record<string, WallpaperId>>({});

  const fetchPage = async (p: number, reset: boolean) => {
    setLoading(true);
    try {
      const r = await api.get<{ page: number; lastPage: number; items: WhItem[] }>(
        `/wallpapers/wallhaven?${new URLSearchParams({ q: query, sorting, page: String(p) })}`,
      );
      setItems((prev) => (reset ? r.items : [...prev, ...r.items]));
      setPage(r.page);
      setLastPage(r.lastPage);
    } catch (e) {
      toast({ title: "Wallhaven search failed", body: (e as Error).message, level: "error" });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPage(1, true);
  }, [query, sorting]);

  const pick = async (item: WhItem) => {
    setBusy(item.id);
    try {
      const r = await api.post<{ id: WallpaperId }>(`/wallpapers/wallhaven/${item.id}`);
      setAdded((a) => ({ ...a, [item.id]: r.id }));
      onAdded(r.id);
    } catch (e) {
      toast({ title: "Couldn't download that wallpaper", body: (e as Error).message, level: "error" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Section title="Browse Wallhaven">
      <form
        className="mb-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(q.trim() || "space");
        }}
      >
        <div className="flex h-8 flex-1 items-center gap-2 rounded-lg bg-white/[0.08] px-3">
          <Search size={13} className="text-ink-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="nebula, planet, astronaut…" className="w-full bg-transparent text-[13px] outline-none placeholder:text-ink-faint" />
        </div>
        <select value={sorting} onChange={(e) => setSorting(e.target.value)} className="h-8 rounded-lg bg-white/[0.08] px-2 text-[12px] outline-none">
          {SORTS.map(([v, l]) => (
            <option key={v} value={v} className="bg-[#1a1d2b]">
              {l}
            </option>
          ))}
        </select>
        <Button type="submit" variant="primary">
          Search
        </Button>
      </form>
      <div className="grid grid-cols-3 gap-3">
        {items.map((w) => (
          <Tile key={w.id} selected={!!added[w.id] && current === added[w.id]} busy={busy === w.id} image={w.thumb} label={w.resolution} onClick={() => pick(w)} />
        ))}
      </div>
      {loading && (
        <div className="flex justify-center py-4 text-ink-faint">
          <Loader2 size={18} className="animate-spin" />
        </div>
      )}
      {!loading && page < lastPage && (
        <div className="mt-4 flex justify-center">
          <Button onClick={() => fetchPage(page + 1, false)}>Load more</Button>
        </div>
      )}
      {!loading && items.length === 0 && <p className="text-[12px] text-ink-faint">No results.</p>}
      <p className="mt-3 text-[11px] text-ink-faint">Safe-for-work results from wallhaven.cc. Picking one downloads the full image to your server.</p>
    </Section>
  );
}
