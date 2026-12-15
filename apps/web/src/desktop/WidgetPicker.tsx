import { Move, X } from "lucide-react";
import { motion } from "motion/react";
import { useEffect } from "react";
import { useNotify } from "../lib/notify";
import { usePrefs } from "../lib/prefs";
import { MAX_WIDGETS, PreviewWidget, WIDGET_GROUPS, WIDGETS } from "./Widgets";

export function WidgetPicker({ onClose }: { onClose: () => void }) {
  const selected = usePrefs((p) => p.desktopWidgets);
  const setPrefs = usePrefs((p) => p.set);
  const toast = useNotify((s) => s.toast);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const toggle = (id: string) => {
    if (selected.includes(id)) return setPrefs({ desktopWidgets: selected.filter((w) => w !== id) });
    if (selected.length >= MAX_WIDGETS) return toast({ title: `Up to ${MAX_WIDGETS} widgets`, body: "Deselect one first.", level: "info" });
    setPrefs({ desktopWidgets: [...selected, id] });
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.2 } }}
      className="fixed inset-0 flex items-end justify-center"
      style={{ zIndex: 120000, background: "rgb(0 0 0 / 0.25)" }}
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <motion.div
        initial={{ y: "100%" }}
        animate={{ y: 0 }}
        exit={{ y: "100%", transition: { duration: 0.25, ease: [0.32, 0.72, 0, 1] } }}
        transition={{ type: "spring", stiffness: 260, damping: 32 }}
        className="glass glass-strong relative h-[86vh] w-full max-w-[1100px] rounded-t-[32px]"
      >
        <div className="absolute top-4 right-4 z-10 flex items-center gap-2 md:top-5 md:right-5">
          {selected.length > 1 && (
            <button
              onClick={() => window.dispatchEvent(new Event("space:arrange-widgets"))}
              className="hidden h-8 items-center gap-1.5 rounded-full bg-white/10 px-3.5 text-[13px] font-medium text-ink/90 hover:bg-white/20 md:flex"
            >
              <Move size={14} /> Arrange on desktop
            </button>
          )}
          <button onClick={onClose} title="Close" className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-ink-dim hover:bg-white/20 hover:text-ink">
            <X size={16} />
          </button>
        </div>
        <div className="scroll-thin h-full overflow-y-auto px-5 pt-10 pb-16 md:px-14 md:pt-12">
          <h1 className="mb-1 pr-10 text-[26px] font-semibold tracking-tight md:text-[40px]">Select up to {MAX_WIDGETS} widgets</h1>
          <p className="mb-7 text-[13px] text-ink-dim md:mb-10 md:text-[14px]">{selected.length} of {MAX_WIDGETS} selected · tap to toggle</p>
          {WIDGET_GROUPS.map((g) => {
            const ids = Object.keys(WIDGETS).filter((id) => WIDGETS[id].group === g.name);
            if (!ids.length) return null;
            return (
              <section key={g.name} className="mb-10">
                <div className="mb-4 flex items-center gap-3">
                  <span className="h-8 w-8 overflow-hidden rounded-[9px]">{g.icon}</span>
                  <h2 className="text-[17px] font-semibold">{g.name}</h2>
                </div>
                <div className="flex flex-wrap gap-6">
                  {ids.map((id) => (
                    <PreviewWidget key={id} id={id} selected={selected.includes(id)} onClick={() => toggle(id)} />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </motion.div>
    </motion.div>
  );
}
