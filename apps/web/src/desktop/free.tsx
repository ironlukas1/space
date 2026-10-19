import { useMemo, type PointerEvent, type ReactNode } from "react";
import { create } from "zustand";
import { usePrefs } from "../lib/prefs";

export type Pos = { x: number; y: number };

const useLive = create<{ id: string | null; pos: Pos | null }>(() => ({ id: null, pos: null }));
export const useLayer = create<{ el: HTMLElement | null }>(() => ({ el: null }));
const EMPTY: Record<string, Pos> = {};
let suppress = false;

const clamp = (v: number) => Math.min(0.96, Math.max(0, v));

export function usePositions() {
  const saved = usePrefs((p) => p.positions) ?? EMPTY;
  const id = useLive((s) => s.id);
  const pos = useLive((s) => s.pos);
  return useMemo(() => (id && pos ? { ...saved, [id]: pos } : saved), [saved, id, pos]);
}

function track(id: string, e: PointerEvent, el: HTMLElement) {
  const layer = useLayer.getState().el;
  if (!layer) return;
  const sx = e.clientX;
  const sy = e.clientY;
  const from = el.getBoundingClientRect();
  let area: DOMRect | null = null;
  let base: Pos = { x: 0, y: 0 };
  const move = (ev: globalThis.PointerEvent) => {
    const dx = ev.clientX - sx;
    const dy = ev.clientY - sy;
    if (!area) {
      if (Math.hypot(dx, dy) < 6) return;
      area = layer.getBoundingClientRect();
      base = { x: (from.left - area.left) / area.width, y: (from.top - area.top) / area.height };
    }
    useLive.setState({ id, pos: { x: clamp(base.x + dx / area.width), y: clamp(base.y + dy / area.height) } });
  };
  const up = () => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", up);
    removeEventListener("pointercancel", up);
    if (!area) return;
    const { pos } = useLive.getState();
    useLive.setState({ id: null, pos: null });
    if (pos) usePrefs.getState().set({ positions: { ...usePrefs.getState().positions, [id]: pos } });
    suppress = true;
    setTimeout(() => (suppress = false), 50);
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", up);
  addEventListener("pointercancel", up);
}

export function DragHandle({ id, free, children }: { id: string; free?: Pos; children: ReactNode }) {
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("input,textarea,select,[data-nodrag]")) return;
    const el = free ? e.currentTarget : (e.currentTarget.firstElementChild as HTMLElement | null);
    if (el) track(id, e, el);
  };
  const onClickCapture = (e: React.MouseEvent) => {
    if (!suppress) return;
    e.preventDefault();
    e.stopPropagation();
  };
  return free ? (
    <div onPointerDown={onPointerDown} onClickCapture={onClickCapture} className="pointer-events-auto absolute select-none" style={{ left: `${free.x * 100}%`, top: `${free.y * 100}%` }}>
      {children}
    </div>
  ) : (
    <div onPointerDown={onPointerDown} onClickCapture={onClickCapture} className="contents select-none">
      {children}
    </div>
  );
}
