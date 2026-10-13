import { AnimatePresence, motion } from "motion/react";
import { useEffect } from "react";
import { create } from "zustand";

export type MenuItem = { label: string; onClick: () => void; danger?: boolean; disabled?: boolean } | "sep";

type MenuState = {
  menu: { x: number; y: number; items: MenuItem[] } | null;
  show: (e: { clientX: number; clientY: number; preventDefault?: () => void }, items: MenuItem[]) => void;
  hide: () => void;
};

export const useMenu = create<MenuState>((set) => ({
  menu: null,
  show: (e, items) => {
    e.preventDefault?.();
    set({ menu: { x: e.clientX, y: e.clientY, items } });
  },
  hide: () => set({ menu: null }),
}));

export function ContextMenuLayer() {
  const menu = useMenu((s) => s.menu);
  const hide = useMenu((s) => s.hide);
  useEffect(() => {
    if (!menu) return;
    const close = () => hide();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && hide();
    addEventListener("pointerdown", close);
    addEventListener("blur", close);
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("pointerdown", close);
      removeEventListener("blur", close);
      removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const width = 220;
  const height = menu ? menu.items.reduce((h, i) => h + (i === "sep" ? 9 : 30), 12) : 0;
  const x = menu ? Math.min(menu.x, innerWidth - width - 8) : 0;
  const y = menu ? (menu.y + height > innerHeight - 8 ? menu.y - height : menu.y) : 0;

  return (
    <AnimatePresence>
      {menu && (
        <motion.div
          key={`${menu.x},${menu.y}`}
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.1 } }}
          transition={{ duration: 0.12 }}
          onPointerDown={(e) => e.stopPropagation()}
          className="glass glass-strong fixed rounded-xl p-1.5 text-[13px]"
          style={{ left: x, top: y, width, zIndex: 200000, transformOrigin: "top left" }}
        >
          {menu.items.map((item, i) =>
            item === "sep" ? (
              <div key={i} className="mx-2 my-1 h-px bg-white/10" />
            ) : (
              <button
                key={i}
                disabled={item.disabled}
                onClick={() => {
                  hide();
                  item.onClick();
                }}
                className={`flex h-[30px] w-full items-center rounded-md px-2.5 text-left transition-colors hover:bg-accent/80 hover:text-white disabled:opacity-40 disabled:hover:bg-transparent ${item.danger ? "text-bad" : "text-ink"}`}
              >
                {item.label}
              </button>
            ),
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
