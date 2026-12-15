import { ChevronRight, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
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

function Row({ item, hasIcons, active, onPick }: { item: MenuEntry; hasIcons?: boolean; active?: boolean; onPick: () => void }) {
  return (
    <button
      disabled={item.disabled}
      onClick={() => {
        if (item.sub) return;
        onPick();
        item.onClick?.();
      }}
      className={`group flex h-8 w-full items-center gap-2.5 rounded-[11px] px-2.5 text-left font-medium transition-colors duration-75 hover:bg-accent/85 hover:text-white hover:shadow-[inset_0_1px_0_rgb(255_255_255/.25)] disabled:opacity-40 disabled:hover:bg-transparent ${active ? "bg-accent/85 text-white" : ""} ${item.danger ? "text-[#ff8f8f] hover:bg-bad/85" : "text-ink/95"}`}
    >
      {hasIcons && <span className="flex w-4 justify-center opacity-80 group-hover:opacity-100">{item.icon && <item.icon size={15} strokeWidth={1.9} />}</span>}
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {item.sub && <ChevronRight size={14} className="opacity-70" />}
    </button>
  );
}

type Pt = { x: number; y: number };
const side = (p: Pt, a: Pt, b: Pt) => (p.x - b.x) * (a.y - b.y) - (a.x - b.x) * (p.y - b.y);
const inTriangle = (p: Pt, a: Pt, b: Pt, c: Pt) => {
  const d1 = side(p, a, b);
  const d2 = side(p, b, c);
  const d3 = side(p, c, a);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};

function SubRow({ item, hasIcons, flipX, onPick }: { item: MenuEntry; hasIcons?: boolean; flipX: boolean; onPick: () => void }) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const open = pos !== null;
  const wrap = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const setOpen = (v: boolean) => {
    if (!v) return setPos(null);
    const r = wrap.current!.getBoundingClientRect();
    const h = item.sub!.length * 32 + 12;
    setPos({ x: flipX ? r.left - 16 - 208 : r.right + 16, y: Math.max(8, Math.min(r.top - 6, innerHeight - h - 8)) });
  };

  useEffect(() => {
    if (!open) return;
    let prev: Pt | null = null;
    let timer = 0;
    const onMove = (e: PointerEvent) => {
      clearTimeout(timer);
      const here = { x: e.clientX, y: e.clientY };
      const r = panel.current?.getBoundingClientRect();
      if (wrap.current?.contains(e.target as Node) || panel.current?.contains(e.target as Node) || !r) {
        prev = here;
        return;
      }
      // Moving toward the submenu: stay open while the pointer is inside the triangle from its last in-row position to the panel's near edge.
      const edge = flipX ? r.right : r.left;
      if (prev && inTriangle(here, prev, { x: edge, y: r.top }, { x: edge, y: r.bottom })) {
        timer = window.setTimeout(() => setOpen(false), 300);
        return;
      }
      setOpen(false);
    };
    addEventListener("pointermove", onMove);
    return () => {
      clearTimeout(timer);
      removeEventListener("pointermove", onMove);
    };
  }, [open, flipX]);

  return (
    <div ref={wrap} className="relative" onPointerEnter={() => setOpen(true)}>
      <Row item={item} hasIcons={hasIcons} active={open} onPick={() => {}} />
      {pos &&
        createPortal(
          // Portaled out of the animated menu: a backdrop-filter nested inside a transformed parent can't blur the wallpaper.
          <div
            ref={panel}
            className="glass-menu fixed w-[208px] rounded-[18px] p-1.5 text-[13px]"
            style={{ left: pos.x, top: pos.y, zIndex: 200001 }}
            onPointerDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            {item.sub!.map((s, j) => (
              <Row key={j} item={s} hasIcons onPick={onPick} />
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}

export function ContextMenuLayer() {
  const menu = useMenu((s) => s.menu);
  const hide = useMenu((s) => s.hide);
  useEffect(() => {
    if (!menu) return;
    const close = () => hide();
    const onBlur = () => document.activeElement?.tagName === "IFRAME" && hide();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && hide();
    addEventListener("pointerdown", close);
    addEventListener("blur", onBlur);
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("pointerdown", close);
      removeEventListener("blur", onBlur);
      removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const width = 232;
  const height = menu ? menu.items.reduce((h, i) => h + (i === "sep" ? 11 : 32), 12) : 0;
  const flipX = menu ? menu.x + width > innerWidth - 8 : false;
  const flipY = menu ? menu.y + height > innerHeight - 8 : false;
  const x = menu ? Math.min(Math.max(8, flipX ? menu.x - width : menu.x), Math.max(8, innerWidth - width - 8)) : 0;
  const y = menu ? Math.min(Math.max(8, flipY ? menu.y - height : menu.y), Math.max(8, innerHeight - height - 8)) : 0;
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
              <SubRow key={i} item={item} hasIcons={hasIcons} flipX={flipX} onPick={hide} />
            ) : (
              <Row key={i} item={item} hasIcons={hasIcons} onPick={hide} />
            ),
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
