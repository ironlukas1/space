import { useMemo, type PointerEvent, type ReactNode } from "react";
import { create } from "zustand";
import { newFolder } from "../apps/folder/actions";
import { usePrefs } from "../lib/prefs";

export type Pos = { x: number; y: number };

const useLive = create<{ id: string | null; pos: Pos | null; hoverKey: string | null }>(() => ({
  id: null,
  pos: null,
  hoverKey: null,
}));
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

export function useDropHover(key: string): boolean {
  return useLive((s) => s.hoverKey === key);
}

function findDropKey(clientX: number, clientY: number, selfKey: string): string | null {
  const els = document.elementsFromPoint(clientX, clientY);
  for (const el of els) {
    const target = (el as HTMLElement).closest?.("[data-drop-key]") as HTMLElement | null;
    const key = target?.dataset.dropKey;
    if (key && key !== selfKey) return key;
  }
  return null;
}

function dropIntoTarget(dragKey: string, targetKey: string) {
  const { folders, positions, set } = usePrefs.getState();
  const nextPositions = { ...positions };
  delete nextPositions[`a:${dragKey}`];

  if (targetKey.startsWith("folder:")) {
    const folderId = targetKey.slice(7);
    const nextFolders = folders.map((f) => ({
      ...f,
      keys: f.id === folderId ? [...f.keys.filter((k) => k !== dragKey), dragKey] : f.keys.filter((k) => k !== dragKey),
    }));
    set({ folders: nextFolders, positions: nextPositions });
    return;
  }

  // Dropped onto another app tile -> create a new folder containing both
  delete nextPositions[`a:${targetKey}`];
  const before = usePrefs.getState().folders.length;
  newFolder([targetKey, dragKey]);
  if (usePrefs.getState().folders.length > before) {
    set({ positions: nextPositions });
  }
}

function track(id: string, e: PointerEvent, el: HTMLElement) {
  const layer = useLayer.getState().el;
  if (!layer) return;
  const isApp = id.startsWith("a:") && !id.startsWith("a:folder:");
  const dragKey = isApp ? id.slice(2) : "";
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
    const hoverKey = isApp ? findDropKey(ev.clientX, ev.clientY, dragKey) : null;
    useLive.setState({
      id,
      pos: { x: clamp(base.x + dx / area.width), y: clamp(base.y + dy / area.height) },
      hoverKey,
    });
  };
  const up = () => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", up);
    removeEventListener("pointercancel", up);
    if (!area) return;
    const { pos, hoverKey } = useLive.getState();
    useLive.setState({ id: null, pos: null, hoverKey: null });
    if (isApp && hoverKey) {
      dropIntoTarget(dragKey, hoverKey);
    } else if (pos) {
      usePrefs.getState().set({ positions: { ...usePrefs.getState().positions, [id]: pos } });
    }
    suppress = true;
    setTimeout(() => (suppress = false), 50);
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", up);
  addEventListener("pointercancel", up);
}

export function DragHandle({ id, free, children }: { id: string; free?: Pos; children: ReactNode }) {
  const dragging = useLive((s) => s.id === id);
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
    <div
      onPointerDown={onPointerDown}
      onClickCapture={onClickCapture}
      className={`${dragging ? "pointer-events-none z-50 scale-105 opacity-95" : "pointer-events-auto"} absolute select-none transition-[transform,opacity]`}
      style={{ left: `${free.x * 100}%`, top: `${free.y * 100}%` }}
    >
      {children}
    </div>
  ) : (
    <div onPointerDown={onPointerDown} onClickCapture={onClickCapture} className="contents select-none">
      {children}
    </div>
  );
}
