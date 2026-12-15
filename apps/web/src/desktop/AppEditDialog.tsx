import { Globe, RotateCcw, Search } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { CatalogIcon } from "../apps/registry";
import { Button, Segmented } from "../apps/ui";
import manifest from "../icons/manifest.json";
import { api, type AppView } from "../lib/api";
import { usePrefs, type AppOverride } from "../lib/prefs";

type IconHit = { slug: string; aliases?: string[] };

const LOCAL_SLUGS = Object.keys(manifest).filter((s) => s !== "docker");

export function AppEditDialog({ app, onClose }: { app: AppView; onClose: () => void }) {
  const key = `app:${app.id}`;
  const overrides = usePrefs((p) => p.appOverrides) ?? {};
  const setPrefs = usePrefs((p) => p.set);
  const existing = overrides[key];

  const [name, setName] = useState(existing?.name ?? app.name);
  const [url, setUrl] = useState(existing?.url ?? app.href ?? "");
  const [openIn, setOpenIn] = useState<"iframe" | "tab">(existing?.openIn ?? app.open);
  const [icon, setIcon] = useState(existing?.icon ?? app.icon);
  const [query, setQuery] = useState("");
  const [remote, setRemote] = useState<IconHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setRemote([]);
      setSearching(false);
      return;
    }
    let stale = false;
    setSearching(true);
    const t = setTimeout(() => {
      api
        .get<IconHit[]>(`/icons/search?limit=36&q=${encodeURIComponent(q)}`)
        .then((hits) => {
          if (!stale) setRemote(hits);
        })
        .catch(() => {
          if (!stale) setRemote([]);
        })
        .finally(() => {
          if (!stale) setSearching(false);
        });
    }, 180);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [query]);

  const choices = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return LOCAL_SLUGS.slice(0, 36);
    const localHits = LOCAL_SLUGS.filter((s) => s.includes(q));
    const merged = [...localHits, ...remote.map((r) => r.slug)];
    return [...new Set(merged)].slice(0, 36);
  }, [query, remote]);

  const effectiveName = name.trim() || app.name;
  const effectiveUrl = url.trim();
  const hasOverride = Boolean(existing && Object.keys(existing).length);

  const save = () => {
    setError(null);
    let normalizedUrl: string | undefined;
    if (effectiveUrl) {
      let href = effectiveUrl;
      if (!/^https?:\/\//i.test(href)) href = `https://${href}`;
      try {
        normalizedUrl = new URL(href).toString();
      } catch {
        return setError("That doesn't look like a valid URL.");
      }
    } else if (app.href) {
      normalizedUrl = "";
    }

    const next: AppOverride = {};
    if (name.trim() && name.trim() !== app.name) next.name = name.trim();
    if (icon.trim() && icon.trim() !== app.icon) next.icon = icon.trim();
    if (normalizedUrl !== undefined && normalizedUrl !== (app.href ?? "")) next.url = normalizedUrl;
    if (openIn !== app.open) next.openIn = openIn;

    const updated = { ...overrides };
    if (Object.keys(next).length) updated[key] = next;
    else delete updated[key];
    setPrefs({ appOverrides: updated });
    onClose();
  };

  const reset = () => {
    const updated = { ...overrides };
    delete updated[key];
    setPrefs({ appOverrides: updated });
    onClose();
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 flex items-center justify-center bg-black/35 p-4"
      style={{ zIndex: 150000 }}
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <motion.form
        initial={{ scale: 0.96, y: 8 }}
        animate={{ scale: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 420, damping: 30 }}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        className="glass glass-strong w-[480px] max-w-full rounded-2xl p-6"
      >
        <div className="mb-5 flex items-center gap-4">
          <div className="h-14 w-14 shrink-0 rounded-2xl bg-white/[0.06] p-1 shadow-[inset_0_1px_0_rgb(255_255_255/.12)]">
            <CatalogIcon slug={icon.trim() || app.icon} name={effectiveName} />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[16px] font-semibold">Edit {effectiveName}</h2>
            <p className="truncate text-[12px] text-ink-faint">{app.containers[0]?.name ?? app.id}</p>
          </div>
        </div>

        <label className="mb-1 block text-[11px] font-medium tracking-wide text-ink-dim uppercase">Name</label>
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={app.name}
          className="mb-3 h-9 w-full rounded-xl bg-white/[0.08] px-3 text-[13px] outline-none placeholder:text-ink-faint focus:ring-2 focus:ring-accent/60"
        />

        <label className="mb-1 block text-[11px] font-medium tracking-wide text-ink-dim uppercase">Address</label>
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder={app.href ?? "https://… (optional, blank opens App Info)"}
          className="mb-3 h-9 w-full rounded-xl bg-white/[0.08] px-3 text-[13px] outline-none placeholder:text-ink-faint focus:ring-2 focus:ring-accent/60"
        />

        <div className="mb-4 flex items-center justify-between text-[13px]">
          <span className="text-ink-dim">Opens in</span>
          <Segmented
            value={openIn}
            onChange={setOpenIn}
            options={[
              { value: "tab", label: "New tab" },
              { value: "iframe", label: "space window" },
            ]}
          />
        </div>

        <div className="mb-1.5 flex items-center justify-between">
          <label className="text-[11px] font-medium tracking-wide text-ink-dim uppercase">Icon</label>
          {effectiveUrl && (
            <button
              type="button"
              onClick={() => {
                const href = /^https?:\/\//i.test(effectiveUrl) ? effectiveUrl : `https://${effectiveUrl}`;
                setIcon(`favicon:${href}`);
              }}
              className="flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-accent hover:bg-white/[0.08]"
            >
              <Globe size={11} /> Use site favicon
            </button>
          )}
        </div>
        <input
          value={icon}
          onChange={(e) => setIcon(e.target.value)}
          placeholder="Icon slug (e.g. open-webui) or https://… URL"
          className="mb-2.5 h-9 w-full rounded-xl bg-white/[0.08] px-3 text-[13px] outline-none placeholder:text-ink-faint focus:ring-2 focus:ring-accent/60"
        />

        <div className="mb-4 rounded-xl bg-black/25 p-2.5 shadow-[inset_0_0_0_1px_rgb(255_255_255/.06)]">
          <div className="mb-2 flex items-center gap-2 rounded-lg bg-white/[0.06] px-2.5 py-1.5">
            <Search size={13} className="text-ink-faint" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search 3,600+ dashboard icons…"
              className="w-full bg-transparent text-[12px] outline-none placeholder:text-ink-faint"
            />
            {searching && <span className="text-[11px] text-ink-faint">…</span>}
          </div>
          <div className="scroll-thin grid max-h-[144px] grid-cols-6 gap-1.5 overflow-y-auto pr-0.5">
            {choices.map((slug) => {
              const active = icon === slug;
              return (
                <button
                  key={slug}
                  type="button"
                  title={slug}
                  onClick={() => setIcon(slug)}
                  className={`flex flex-col items-center gap-1 rounded-lg p-1.5 transition ${
                    active ? "bg-accent/25 ring-1 ring-accent" : "hover:bg-white/[0.08]"
                  }`}
                >
                  <div className="h-7 w-7">
                    <CatalogIcon slug={slug} name={slug} />
                  </div>
                  <span className="w-full truncate text-center text-[10px] text-ink-dim">{slug}</span>
                </button>
              );
            })}
            {!choices.length && !searching && (
              <div className="col-span-6 py-5 text-center text-[12px] text-ink-faint">No matching icons. You can also paste any image URL above.</div>
            )}
          </div>
        </div>

        {error && <p className="mb-3 text-[12px] text-bad">{error}</p>}

        <div className="flex items-center gap-2">
          {hasOverride && (
            <Button type="button" variant="ghost" onClick={reset} className="mr-auto">
              <RotateCcw size={13} /> Reset
            </Button>
          )}
          <div className="ml-auto flex gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Save
            </Button>
          </div>
        </div>
      </motion.form>
    </motion.div>
  );
}
