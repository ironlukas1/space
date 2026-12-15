import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { registerGlass, type GlassOptions } from "./registry";

type Props = GlassOptions & {
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  cssOnly?: boolean;
};

export function LiquidGlass({ children, className = "", style, cssOnly = false, ...opts }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const handle = useRef<ReturnType<typeof registerGlass> | null>(null);

  useEffect(() => {
    if (cssOnly) return;
    handle.current = registerGlass(ref.current!, opts);
    return () => {
      handle.current?.remove();
      handle.current = null;
    };
  }, [cssOnly]);

  useEffect(() => {
    handle.current?.update(opts);
  });

  return (
    <div
      ref={ref}
      data-glass-fallback={cssOnly ? "1" : undefined}
      className={`glass-surface relative ${className}`}
      style={{ ...style, borderRadius: opts.radius }}
    >
      {children}
    </div>
  );
}
