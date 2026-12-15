import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { Button, Segmented } from "../apps/ui";
import { usePrefs, type Shortcut } from "../lib/prefs";

export function ShortcutDialog({ onClose, edit }: { onClose: () => void; edit?: Shortcut }) {
  const shortcuts = usePrefs((p) => p.shortcuts);
  const setPrefs = usePrefs((p) => p.set);
  const [name, setName] = useState(edit?.name ?? "");
  const [url, setUrl] = useState(edit?.url ?? "");
  const [openIn, setOpenIn] = useState<Shortcut["openIn"]>(edit?.openIn ?? "tab");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const save = () => {
    let href = url.trim();
    if (href && !/^https?:\/\//i.test(href)) href = `https://${href}`;
    let parsed: URL;
    try {
      parsed = new URL(href);
    } catch {
      return setError("That doesn't look like a web address.");
    }
    const entry: Shortcut = { id: edit?.id ?? crypto.randomUUID().slice(0, 8), name: name.trim() || parsed.hostname.replace(/^www\./, ""), url: parsed.toString(), openIn };
    setPrefs({ shortcuts: edit ? shortcuts.map((s) => (s.id === edit.id ? entry : s)) : [...shortcuts, entry] });
    onClose();
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 flex items-center justify-center bg-black/30"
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
        className="glass glass-strong w-[calc(100vw-32px)] max-w-[400px] rounded-2xl p-6"
      >
        <h2 className="mb-4 text-[16px] font-semibold">{edit ? "Edit shortcut" : "Add shortcut"}</h2>
        <input
          autoFocus
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Address, e.g. github.com"
          className="mb-2.5 h-10 w-full rounded-xl bg-white/[0.08] px-3.5 text-[13px] outline-none placeholder:text-ink-faint focus:ring-2 focus:ring-accent/60"
        />
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Name (optional)"
          className="mb-3 h-10 w-full rounded-xl bg-white/[0.08] px-3.5 text-[13px] outline-none placeholder:text-ink-faint focus:ring-2 focus:ring-accent/60"
        />
        <div className="mb-5 flex items-center justify-between text-[13px]">
          <span className="text-ink-dim">Opens in</span>
          <Segmented
            value={openIn}
            onChange={setOpenIn}
            options={[
              { value: "tab", label: "New tab" },
              { value: "window", label: "space window" },
            ]}
          />
        </div>
        {error && <p className="mb-3 text-[12px] text-bad">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={!url.trim()}>
            {edit ? "Save" : "Add"}
          </Button>
        </div>
      </motion.form>
    </motion.div>
  );
}
