import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { usePrefs } from "../lib/prefs";

export const supportsRefraction = (() => {
  const brands = (navigator as Navigator & { userAgentData?: { brands: { brand: string }[] } }).userAgentData?.brands;
  return !!brands?.some((b) => /Chromium/i.test(b.brand));
})();

const mapCache = new Map<string, string>();

function displacementMap(w: number, h: number, radius: number, bezel: number): string {
  const key = `${w}x${h}r${radius}b${bezel}`;
  const hit = mapCache.get(key);
  if (hit) return hit;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(w, h);
  const r = Math.min(radius, w / 2, h / 2);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = x + 0.5 - w / 2;
      const py = y + 0.5 - h / 2;
      const qx = Math.abs(px) - (w / 2 - r);
      const qy = Math.abs(py) - (h / 2 - r);
      const ox = Math.max(qx, 0);
      const oy = Math.max(qy, 0);
      const outside = Math.hypot(ox, oy);
      const inside = Math.min(Math.max(qx, qy), 0);
      const dist = -(outside + inside - r);
      let dx = 0;
      let dy = 0;
      if (dist > 0 && dist < bezel) {
        let nx: number;
        let ny: number;
        if (qx > 0 && qy > 0) {
          nx = ox / (outside || 1);
          ny = oy / (outside || 1);
        } else if (qx > qy) {
          nx = 1;
          ny = 0;
        } else {
          nx = 0;
          ny = 1;
        }
        nx *= Math.sign(px) || 1;
        ny *= Math.sign(py) || 1;
        const t = 1 - dist / bezel;
        const mag = Math.pow(t, 2.2);
        dx = -nx * mag;
        dy = -ny * mag;
      }
      const i = (y * w + x) * 4;
      img.data[i] = 128 + dx * 127;
      img.data[i + 1] = 128 + dy * 127;
      img.data[i + 2] = 128;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const url = canvas.toDataURL();
  mapCache.set(key, url);
  return url;
}

type Props = {
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  radius: number;
  bezel?: number;
  strength?: number;
  blur?: number;
  tint?: string;
  onPointerDown?: React.PointerEventHandler<HTMLDivElement>;
};

export function LiquidGlass({ children, className = "", style, radius, bezel = 22, strength = 48, blur = 2, tint, onPointerDown }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId().replace(/:/g, "");
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [map, setMap] = useState<string | null>(null);
  const glassLevel = usePrefs((p) => p.glass);
  const refract = supportsRefraction && glassLevel === "liquid";

  useLayoutEffect(() => {
    if (!refract || !ref.current) return;
    const el = ref.current;
    const ro = new ResizeObserver(() => {
      const w = Math.round(el.offsetWidth);
      const h = Math.round(el.offsetHeight);
      setSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [refract]);

  useEffect(() => {
    if (!refract || !size || size.w < 4 || size.h < 4) return;
    const handle = setTimeout(() => setMap(displacementMap(size.w, size.h, radius, bezel)), 60);
    return () => clearTimeout(handle);
  }, [refract, size, radius, bezel]);

  const filterId = `lg-${id}`;
  const backdrop =
    refract && map ? `blur(${blur}px) url(#${filterId}) saturate(1.7) brightness(1.08)` : `blur(24px) saturate(1.6)`;

  return (
    <div
      ref={ref}
      onPointerDown={onPointerDown}
      className={`glass ${className}`}
      style={{
        ...style,
        borderRadius: radius,
        backdropFilter: backdrop,
        WebkitBackdropFilter: backdrop,
        background: tint ?? (refract ? "rgb(255 255 255 / 0.04)" : undefined),
      }}
    >
      {refract && map && size && (
        <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden>
          <filter
            id={filterId}
            x="0"
            y="0"
            width={size.w}
            height={size.h}
            filterUnits="userSpaceOnUse"
            primitiveUnits="userSpaceOnUse"
            colorInterpolationFilters="sRGB"
          >
            <feImage href={map} x="0" y="0" width={size.w} height={size.h} result="map" preserveAspectRatio="none" />
            <feDisplacementMap in="SourceGraphic" in2="map" scale={strength} xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </svg>
      )}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          borderRadius: radius,
          background:
            "radial-gradient(120% 60% at 30% -10%, rgb(255 255 255 / 0.22), transparent 55%), radial-gradient(80% 50% at 90% 120%, rgb(255 255 255 / 0.08), transparent 60%)",
        }}
      />
      {children}
    </div>
  );
}
