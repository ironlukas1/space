import { KeyRound, Pencil, Trash2, Unlock } from "lucide-react";
import { useState } from "react";
import { api } from "../../lib/api";
import { usePrefs } from "../../lib/prefs";
import { AppTile } from "../../desktop/AppGrid";
import { findDesc, useApps, type AppDesc, type BuiltinProps } from "../registry";
import { Button } from "../ui";

const field =
  "h-9 w-48 rounded-lg bg-black/25 px-3 text-center text-[16px] tracking-[0.4em] outline-none placeholder:tracking-normal placeholder:text-[13px] placeholder:text-ink-faint";

export default function Folder({ props }: BuiltinProps) {
  const id = props?.id as string;
  const folder = usePrefs((p) => p.folders.find((f) => f.id === id));
  const apps = useApps((s) => s.apps);
  const [open, setOpen] = useState(!folder?.locked);
  const [mode, setMode] = useState<"view" | "set">("view");
  const [pin, setPin] = useState("");
  const [current, setCurrent] = useState("");
  const [error, setError] = useState("");
  if (!folder) return <div className="p-6 text-ink-dim">This folder was deleted.</div>;

  const patch = (p: Partial<typeof folder>) => usePrefs.getState().set({ folders: usePrefs.getState().folders.map((f) => (f.id === id ? { ...f, ...p } : f)) });
  const digits = (v: string) => v.replace(/\D/g, "");
  const run = async (fn: () => Promise<void>) => {
    setError("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
    setPin("");
  };

  if (!open || mode === "set") {
    const setting = mode === "set";
    return (
      <form
        className="absolute inset-0 flex flex-col items-center justify-center gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            if (setting) {
              await api.post(`/folders/${id}/pin`, { pin, current: folder.locked ? current : undefined });
              patch({ locked: true });
              setMode("view");
              setCurrent("");
            } else {
              await api.post(`/folders/${id}/verify`, { pin });
              setOpen(true);
            }
          });
        }}
      >
        <div className="text-[14px] font-medium">{setting ? (folder.locked ? "Change PIN" : "Lock this folder (4–8 digits)") : `${folder.name} is locked`}</div>
        {setting && folder.locked && <input type="password" inputMode="numeric" maxLength={8} value={current} onChange={(e) => setCurrent(digits(e.target.value))} placeholder="Current PIN" className={field} />}
        <input autoFocus type="password" inputMode="numeric" autoComplete="off" maxLength={8} value={pin} onChange={(e) => setPin(digits(e.target.value))} placeholder={setting ? "New PIN" : "PIN"} className={field} />
        {error && <div className="text-[12px] text-bad">{error}</div>}
        <Button type="submit" variant="primary" disabled={pin.length < 4}>{setting ? "Save" : "Unlock"}</Button>
        {setting && (
          <Button type="button" variant="ghost" onClick={() => { setMode("view"); setError(""); }}>Cancel</Button>
        )}
      </form>
    );
  }

  const items = folder.keys.map((k) => findDesc(k, apps)).filter((d): d is AppDesc => !!d);
  return (
    <div className="absolute inset-0 flex flex-col p-5">
      <div className="mb-4 flex items-center gap-1">
        <h2 className="mr-auto text-[16px] font-semibold">{folder.name}</h2>
        <Button variant="ghost" title="Rename" onClick={() => { const n = prompt("Folder name", folder.name)?.trim(); if (n) patch({ name: n }); }}>
          <Pencil size={14} />
        </Button>
        <Button variant="ghost" onClick={() => setMode("set")}>
          <KeyRound size={14} /> {folder.locked ? "Change PIN" : "Add PIN"}
        </Button>
        {folder.locked && (
          <Button
            variant="ghost"
            onClick={() => {
              const cur = prompt("Current PIN to remove the lock");
              if (cur) run(async () => { await api.post(`/folders/${id}/pin`, { pin: null, current: cur }); patch({ locked: false }); });
            }}
          >
            <Unlock size={14} /> Remove PIN
          </Button>
        )}
        <Button
          variant="ghost"
          title="Delete folder (apps go back to the desktop)"
          onClick={() => {
            if (!confirm(`Delete folder “${folder.name}”? Its apps go back to the desktop.`)) return;
            usePrefs.getState().set({ folders: usePrefs.getState().folders.filter((f) => f.id !== id) });
          }}
        >
          <Trash2 size={14} />
        </Button>
      </div>
      {error && <div className="mb-2 text-[12px] text-bad">{error}</div>}
      <div className="scroll-thin grid flex-1 grid-cols-[repeat(auto-fill,minmax(110px,1fr))] content-start gap-y-6 overflow-y-auto">
        {items.map((d, i) => (
          <div key={d.key} className="flex justify-center">
            <AppTile desc={d} index={i} size={64} />
          </div>
        ))}
        {!items.length && <div className="col-span-full text-[13px] text-ink-faint">Empty. Right-click an app and choose “Move to {folder.name}”.</div>}
      </div>
    </div>
  );
}
