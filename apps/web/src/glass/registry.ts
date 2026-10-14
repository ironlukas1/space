export type GlassOptions = {
  radius: number;
  bezel?: number;
  refraction?: number;
  frost?: number;
  tint?: [number, number, number, number];
  specular?: number;
  shadow?: number;
  chroma?: number;
  magnify?: number;
  overWindows?: boolean;
  focusLayer?: boolean;
};

export type GlassEntry = { el: HTMLElement; opts: GlassOptions; order: number; clipEl?: HTMLElement | null };

const entries = new Set<GlassEntry>();
let order = 0;
let listeners: (() => void)[] = [];

export const glassState = { active: false, focus: 0 };

export function setGlassFocus(on: boolean) {
  glassState.focus = on ? 1 : 0;
  document.documentElement.dataset.focus = on ? "1" : "0";
}

export function registerGlass(el: HTMLElement, opts: GlassOptions) {
  const entry = { el, opts, order: ++order };
  entries.add(entry);
  return {
    update: (next: GlassOptions) => {
      entry.opts = next;
    },
    remove: () => {
      entries.delete(entry);
    },
  };
}

export function glassEntries(): GlassEntry[] {
  return [...entries].sort((a, b) => a.order - b.order);
}

export function setGlassActive(active: boolean) {
  if (glassState.active === active) return;
  glassState.active = active;
  listeners.forEach((l) => l());
}

export function onGlassActive(fn: () => void) {
  listeners.push(fn);
  return () => {
    listeners = listeners.filter((l) => l !== fn);
  };
}

export function effectiveOpacity(el: HTMLElement): number {
  let o = 1;
  let node: HTMLElement | null = el;
  for (let i = 0; node && i < 5; i++, node = node.parentElement) {
    const s = getComputedStyle(node);
    if (s.visibility === "hidden" || s.display === "none") return 0;
    o *= Number(s.opacity);
    if (o < 0.01) return 0;
  }
  return o;
}

function intersects(a: DOMRect, b: DOMRect) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

export function clipElement(el: HTMLElement): HTMLElement | null {
  let node = el.parentElement;
  while (node && node !== document.body) {
    const s = getComputedStyle(node);
    if (/(auto|scroll|hidden|clip)/.test(s.overflowY + s.overflowX)) return node;
    node = node.parentElement;
  }
  return null;
}

const windows = document.getElementsByClassName("win-surface") as HTMLCollectionOf<HTMLElement>;

export function coveredByWindow(rect: DOMRect): boolean {
  for (const win of windows) {
    if (win.style.visibility === "hidden" || win.dataset.minimized === "1") continue;
    if (intersects(rect, win.getBoundingClientRect())) return true;
  }
  return false;
}
