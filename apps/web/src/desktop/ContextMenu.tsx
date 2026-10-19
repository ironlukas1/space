import { ChevronRight, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect } from "react";
import { create } from "zustand";

export type MenuEntry = { label: string; onClick?: () => void; danger?: boolean; disabled?: boolean; icon?: LucideIcon; sub?: MenuEntry[] };
export type MenuItem = MenuEntry | "sep";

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

function Row({ item, hasIcons, onPick }: { item: MenuEntry; hasIcons?: boolean; onPick: () => void }) {
  return (
    <button
      disabled={item.disabled}
      onClick={() => {
        if (item.sub) return;
        onPick();
        item.onClick?.();
      }}
      className={`group flex h-8 w-full items-center gap-2.5 rounded-[11px] px-2.5 text-left font-medium transition-colors duration-75 hover:bg-accent/85 hover:text-white hover:shadow-[inset_0_1px_0_rgb(255_255_255/.25)] disabled:opacity-40 disabled:hover:bg-transparent ${item.sub ? "group-hover/sub:bg-accent/85 group-hover/sub:text-white" : ""} ${item.danger ? "text-[#ff8f8f] hover:bg-bad/85" : "text-ink/95"}`}
    >
      {hasIcons && <span className="flex w-4 justify-center opacity-80 group-hover:opacity-100">{item.icon && <item.icon size={15} strokeWidth={1.9} />}</span>}
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {item.sub && <ChevronRight size={14} className="opacity-70" />}
    </button>
  );
}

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

  const width = 232;
  const height = menu ? menu.items.reduce((h, i) => h + (i === "sep" ? 11 : 32), 12) : 0;
  const flipX = menu ? menu.x + width > innerWidth - 8 : false;
  const flipY = menu ? menu.y + height > innerHeight - 8 : false;
  const x = menu ? (flipX ? Math.max(8, menu.x - width) : menu.x) : 0;
  const y = menu ? (flipY ? Math.max(8, menu.y - height) : menu.y) : 0;
  const hasIcons = menu?.items.some((i) => i !== "sep" && i.icon);

  return (
    <AnimatePresence>
      {menu && (
        <motion.div
          key={`${menu.x},${menu.y}`}
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.12 } }}
          transition={{ type: "spring", stiffness: 520, damping: 34, mass: 0.7 }}
          onPointerDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          className="glass-menu fixed rounded-[18px] p-1.5 text-[13px]"
          style={{ left: x, top: y, width, zIndex: 200000, transformOrigin: `${flipY ? "bottom" : "top"} ${flipX ? "right" : "left"}` }}
        >
          {menu.items.map((item, i) =>
            item === "sep" ? (
              <div key={i} className="mx-2.5 my-[5px] h-px bg-white/[0.12]" />
            ) : item.sub ? (
              <div key={i} className="group/sub relative">
                <Row item={item} hasIcons={hasIcons} onPick={() => {}} />
                <div
                  className={`glass-menu absolute top-[-6px] hidden w-[208px] rounded-[18px] p-1.5 group-hover/sub:block ${flipX ? "right-[calc(100%-4px)]" : "left-[calc(100%-4px)]"}`}
                >
                  {item.sub.map((s, j) => (
                    <Row key={j} item={s} hasIcons onPick={hide} />
                  ))}
                </div>
              </div>
            ) : (
              <Row key={i} item={item} hasIcons={hasIcons} onPick={hide} />
            ),
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
