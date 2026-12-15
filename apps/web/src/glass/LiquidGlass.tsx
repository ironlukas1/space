import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { registerGlass, type GlassOptions } from "./registry";

type Props = GlassOptions & {
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
};

export function LiquidGlass({ children, className = "", style, ...opts }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const handle = useRef<ReturnType<typeof registerGlass> | null>(null);

  useEffect(() => {
    handle.current = registerGlass(ref.current!, opts);
    return () => handle.current?.remove();
  }, []);

  useEffect(() => {
    handle.current?.update(opts);
  });

  return (
    <div ref={ref} className={`glass-surface relative ${className}`} style={{ ...style, borderRadius: opts.radius }}>
      {children}
    </div>
  );
}
