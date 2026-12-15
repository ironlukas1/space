import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { useEffect } from "react";
import { useNotify, type Level } from "../lib/notify";

const ICON: Record<Level, React.ReactNode> = {
  info: <Info size={16} className="text-accent" />,
  success: <CheckCircle2 size={16} className="text-good" />,
  warning: <AlertTriangle size={16} className="text-warn" />,
  error: <XCircle size={16} className="text-bad" />,
};

function ago(ts: number) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(ts).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

export function Toasts() {
  const toasts = useNotify((s) => s.toasts);
  const dismiss = useNotify((s) => s.dismiss);
  return (
    <div className="pointer-events-none fixed top-11 right-3 flex w-[calc(100vw-24px)] max-w-[340px] flex-col gap-2 md:top-10" style={{ zIndex: 160000 }}>
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            layout
            initial={{ opacity: 0, x: 40, scale: 0.96 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: 40, transition: { duration: 0.18 } }}
            transition={{ type: "spring", stiffness: 380, damping: 30 }}
            className="glass glass-strong pointer-events-auto flex gap-3 rounded-2xl p-3.5"
          >
            <div className="mt-0.5">{ICON[t.level]}</div>
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-semibold">{t.title}</div>
              {t.body && <div className="mt-0.5 line-clamp-3 text-[12px] break-words text-ink-dim">{t.body}</div>}
            </div>
            <button onClick={() => dismiss(t.id)} className="self-start text-ink-faint hover:text-ink">
              <X size={14} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

export function NotificationCenter({ onClose }: { onClose: () => void }) {
  const items = useNotify((s) => s.items);
  const markRead = useNotify((s) => s.markRead);
  const clear = useNotify((s) => s.clear);
  useEffect(() => {
    markRead();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  return (
    <>
      <div className="fixed inset-0" style={{ zIndex: 140000 }} onPointerDown={onClose} />
      <motion.div
        initial={{ opacity: 0, x: 30 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: 30, transition: { duration: 0.15 } }}
        transition={{ type: "spring", stiffness: 360, damping: 32 }}
        className="glass glass-strong fixed inset-x-3 top-12 bottom-6 flex flex-col rounded-2xl md:inset-x-auto md:top-10 md:right-3 md:bottom-24 md:w-[370px]"
        style={{ zIndex: 140001 }}
      >
        <div className="flex items-center px-4 pt-4 pb-2">
          <h2 className="text-[15px] font-semibold">Notifications</h2>
          {items.length > 0 && (
            <button onClick={clear} className="ml-auto text-[12px] text-ink-dim hover:text-ink">
              Clear all
            </button>
          )}
        </div>
        <div className="scroll-thin flex-1 overflow-y-auto px-2.5 pb-3">
          {items.length === 0 && <div className="mt-16 text-center text-[13px] text-ink-faint">Nothing new</div>}
          {items.map((n) => (
            <div key={n.id} className="mb-1.5 flex gap-3 rounded-xl bg-white/[0.04] p-3">
              <div className="mt-0.5">{ICON[n.level]}</div>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className="text-[13px] font-medium">{n.title}</span>
                  <span className="ml-auto shrink-0 text-[11px] text-ink-faint">{ago(n.ts)}</span>
                </div>
                {n.body && <div className="mt-0.5 line-clamp-3 text-[12px] break-words text-ink-dim">{n.body}</div>}
                <div className="mt-1 text-[11px] text-ink-faint">{n.source}</div>
              </div>
            </div>
          ))}
        </div>
      </motion.div>
    </>
  );
}
