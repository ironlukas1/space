import { motion } from "motion/react";
import { Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { launch, useAllApps } from "../apps/registry";
import { AppTile } from "./AppGrid";

const ORDER = ["space", "Folders", "Shortcuts", "Media", "Downloads", "Home", "Tools", "Games", "System", "Sites"];

export function Launchpad({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const all = useAllApps();
  const list = useMemo(() => all.filter((d) => !d.hidden && !d.userHidden), [all]);
  const filtered = list.filter((d) => `${d.name} ${d.description ?? ""} ${d.category}`.toLowerCase().includes(q.toLowerCase()));
  const cats = [...ORDER, ...new Set(filtered.map((d) => d.category).filter((c) => !ORDER.includes(c)))];
  const groups = cats.map((c) => ({ c, items: filtered.filter((d) => d.category === c) })).filter((g) => g.items.length);

  useEffect(() => {
    input.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  let index = 0;
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.18 } }}
      className="fixed inset-0 flex flex-col items-center"
      style={{ zIndex: 92000, background: "rgb(6 8 18 / 0.35)", backdropFilter: "blur(38px) saturate(1.4)", WebkitBackdropFilter: "blur(38px) saturate(1.4)" }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <motion.div
        initial={{ scale: 1.08, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 1.06, opacity: 0 }}
        transition={{ type: "spring", stiffness: 260, damping: 26 }}
        className="flex h-full w-full max-w-[1100px] flex-col items-center px-4 pt-12 md:px-8 md:pt-16"
        onClick={(e) => e.target === e.currentTarget && onClose()}
      >
        <div className="glass mb-8 flex h-9 w-[280px] items-center gap-2 rounded-xl px-3">
          <Search size={14} className="text-ink-dim" />
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && filtered[0]) {
                launch(filtered[0]);
                onClose();
              }
            }}
            placeholder="Search"
            className="w-full bg-transparent text-[13px] outline-none placeholder:text-ink-faint"
          />
        </div>
        <div className="scroll-thin w-full flex-1 overflow-y-auto pb-28" onClick={(e) => e.target === e.currentTarget && onClose()}>
          {groups.map(({ c, items }) => (
            <section key={c} className="mb-6">
              <h3 className="mb-3 px-3 text-[12px] font-semibold tracking-wider text-ink-faint uppercase">{c}</h3>
              <div className="grid grid-cols-4 gap-y-5 md:grid-cols-[repeat(auto-fill,minmax(110px,1fr))] md:gap-y-6" onClick={onClose}>
                {items.map((d) => (
                  <div key={d.key} className="flex justify-center">
                    <AppTile desc={d} index={index++} size={60} compact />
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </motion.div>
    </motion.div>
  );
}
