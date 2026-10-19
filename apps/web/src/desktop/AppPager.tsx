import { ChevronLeft, ChevronRight } from "lucide-react";
import { animate, motion, useDragControls, useMotionValue } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AppDesc } from "../apps/registry";
import { AppTile } from "./AppGrid";
import { DragHandle } from "./free";

const CELL_W = 108;
const CELL_H = 122;

export function AppPager({ tiles }: { tiles: AppDesc[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [page, setPage] = useState(0);
  const x = useMotionValue(0);
  const controls = useDragControls();
  const wheel = useRef({ acc: 0, lock: 0 });

  useLayoutEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const cols = Math.max(1, Math.floor(size.w / CELL_W));
  const rows = Math.max(1, Math.floor((size.h - 36) / CELL_H));
  const perPage = cols * rows;
  const pages: AppDesc[][] = [];
  for (let i = 0; i < tiles.length; i += perPage) pages.push(tiles.slice(i, i + perPage));
  const count = Math.max(1, pages.length);

  const go = (p: number) => {
    const next = Math.max(0, Math.min(count - 1, p));
    setPage(next);
    animate(x, -next * size.w, { type: "spring", stiffness: 260, damping: 32 });
  };

  useEffect(() => {
    if (page > count - 1) go(count - 1);
    else x.set(-page * size.w);
  }, [count, size.w]);

  useEffect(() => {
    const el = box.current!;
    const onWheel = (e: WheelEvent) => {
      if (count < 2) return;
      e.preventDefault();
      const now = performance.now();
      if (now < wheel.current.lock) return;
      wheel.current.acc += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(wheel.current.acc) > 60) {
        go(page + Math.sign(wheel.current.acc));
        wheel.current = { acc: 0, lock: now + 450 };
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  });

  const gridW = cols * CELL_W;

  return (
    <div ref={box} className="relative w-full flex-1 overflow-hidden">
      <motion.div
        className="flex h-[calc(100%-28px)]"
        style={{ x, width: size.w * count }}
        drag={count > 1 ? "x" : false}
        dragListener={false}
        dragControls={controls}
        onPointerDown={(e) => !(e.target as HTMLElement).closest("button") && controls.start(e)}
        dragConstraints={{ left: -(count - 1) * size.w, right: 0 }}
        dragElastic={0.12}
        onDragEnd={(_, info) => {
          const swipe = info.offset.x + info.velocity.x * 0.2;
          go(page + (swipe < -size.w * 0.15 ? 1 : swipe > size.w * 0.15 ? -1 : 0));
        }}
      >
        {pages.map((items, p) => (
          <div key={p} className="flex h-full shrink-0 justify-center pt-2" style={{ width: size.w }}>
            <div className="grid content-start" style={{ width: gridW, gridTemplateColumns: `repeat(${cols}, ${CELL_W}px)`, gridAutoRows: `${CELL_H}px` }}>
              {items.map((d, i) => (
                <div key={d.key} className="flex justify-center">
                  <DragHandle id={`a:${d.key}`}>
                    <AppTile desc={d} index={p === page ? i : 0} />
                  </DragHandle>
                </div>
              ))}
            </div>
          </div>
        ))}
      </motion.div>
      {count > 1 && (
        <>
          <div className="absolute inset-x-0 bottom-1 flex justify-center gap-2">
            {pages.map((_, p) => (
              <button
                key={p}
                aria-label={`Page ${p + 1}`}
                onClick={() => go(p)}
                className={`h-2 rounded-full transition-all ${p === page ? "w-5 bg-white/90" : "w-2 bg-white/35 hover:bg-white/60"}`}
              />
            ))}
          </div>
          {page > 0 && (
            <button onClick={() => go(page - 1)} aria-label="Previous page" className="glass absolute top-[38%] left-2 flex h-10 w-10 items-center justify-center rounded-full text-ink/80 hover:text-ink">
              <ChevronLeft size={18} />
            </button>
          )}
          {page < count - 1 && (
            <button onClick={() => go(page + 1)} aria-label="Next page" className="glass absolute top-[38%] right-2 flex h-10 w-10 items-center justify-center rounded-full text-ink/80 hover:text-ink">
              <ChevronRight size={18} />
            </button>
          )}
        </>
      )}
    </div>
  );
}
