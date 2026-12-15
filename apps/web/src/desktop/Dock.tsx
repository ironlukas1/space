import { AnimatePresence, motion, useAnimationControls, useMotionValue, useSpring, useTransform, type MotionValue } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { AppWindow, ExternalLink, Info, Pin, PinOff, X } from "lucide-react";
import { launch, openAppInfo, useAllApps, type AppDesc } from "../apps/registry";
import { LiquidGlass } from "../glass/LiquidGlass";
import { BuiltinIcon } from "../icons/packs";
import { useMobile } from "../lib/mobile";
import { usePrefs } from "../lib/prefs";
import { dockRects, useWm } from "../wm/store";
import { useMenu } from "./ContextMenu";

const BASE = 52;
const MAX = 78;

export function Dock({ onLaunchpad }: { onLaunchpad: () => void }) {
  const mobile = useMobile();
  const mouseX = useMotionValue(Infinity);
  const pins = usePrefs((p) => p.dock);
  const wins = useWm((s) => s.wins);
  const descs = useAllApps();
  const byKey = new Map(descs.map((d) => [d.key, d]));
  const pinned = pins.map((k) => byKey.get(k)).filter(Boolean) as AppDesc[];
  const runningKeys = [...new Set(wins.map((w) => w.key))];
  const extra = runningKeys
    .filter((k) => !pins.includes(k))
    .map((k) => byKey.get(k) ?? (k.startsWith("appinfo:") ? undefined : undefined))
    .filter(Boolean) as AppDesc[];

  if (mobile) {
    const anyOpen = wins.some((w) => !w.minimized);
    const mobileApps = pinned.slice(0, 4);
    return (
      <motion.div
        initial={false}
        animate={{ y: anyOpen ? 120 : 0, opacity: anyOpen ? 0 : 1 }}
        transition={{ type: "spring", stiffness: 360, damping: 32 }}
        className={`fixed left-1/2 -translate-x-1/2 ${anyOpen ? "pointer-events-none" : ""}`}
        style={{ zIndex: 90000, bottom: "max(12px, env(safe-area-inset-bottom))" }}
      >
        <LiquidGlass
          cssOnly
          radius={26}
          bezel={22}
          refraction={1.1}
          frost={0.6}
          chroma={0.2}
          shadow={0.55}
          overWindows
          tint={[0.06, 0.08, 0.14, 0.24]}
          className="flex h-[68px] max-w-[calc(100vw-20px)] items-center gap-3 !bg-[rgb(16_20_34/.62)] px-3.5 shadow-[0_14px_38px_-8px_rgb(0_0_0/.75),inset_0_1px_0_rgb(255_255_255/.26),inset_0_0_0_1px_rgb(255_255_255/.12)]"
        >
          <button
            aria-label="Launchpad"
            onClick={onLaunchpad}
            className="h-[48px] w-[48px] shrink-0 active:scale-90 transition-transform"
          >
            <BuiltinIcon app="launchpad" />
          </button>
          {mobileApps.map((d) => {
            const running = wins.some((w) => w.key === d.key);
            return (
              <button
                key={d.key}
                aria-label={d.name}
                onClick={() => launch(d)}
                className="relative h-[48px] w-[48px] shrink-0 active:scale-90 transition-transform"
              >
                <div className="h-full w-full">{d.icon}</div>
                {running && <span className="absolute -bottom-1.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-white/90" />}
              </button>
            );
          })}
        </LiquidGlass>
      </motion.div>
    );
  }

  return (
    <div
      className="fixed bottom-3 left-1/2 -translate-x-1/2"
      style={{ zIndex: 90000 }}
      onMouseMove={(e) => mouseX.set(e.clientX)}
      onMouseLeave={() => mouseX.set(Infinity)}
    >
      <LiquidGlass radius={26} bezel={24} refraction={1.15} frost={0.35} chroma={0.2} shadow={0.6} overWindows tint={[0.07, 0.08, 0.14, 0.14]} className="flex h-[70px] items-end gap-[6px] px-[10px] pb-[9px]">
        <DockIcon mouseX={mouseX} label="Launchpad" icon={<BuiltinIcon app="launchpad" />} onClick={onLaunchpad} />
        {pinned.map((d) => (
          <DockApp key={d.key} desc={d} mouseX={mouseX} />
        ))}
        {extra.length > 0 && <div className="mx-1 mb-1 h-[46px] w-px self-end bg-white/20" />}
        {extra.map((d) => (
          <DockApp key={d.key} desc={d} mouseX={mouseX} />
        ))}
      </LiquidGlass>
    </div>
  );
}

function DockApp({ desc, mouseX }: { desc: AppDesc; mouseX: MotionValue<number> }) {
  const wins = useWm(useShallow((s) => s.wins.filter((w) => w.key === desc.key)));
  const focused = useWm((s) => s.focused);
  const pins = usePrefs((p) => p.dock);
  const setPrefs = usePrefs((p) => p.set);
  const showMenu = useMenu((s) => s.show);
  const running = wins.length > 0;
  const stopped = desc.app && desc.app.state !== "running" && desc.app.state !== "partial";

  const onClick = () => {
    const wm = useWm.getState();
    if (!running) return launch(desc);
    const top = [...wins].sort((a, b) => b.z - a.z)[0];
    if (top.minimized) return wm.restore(top.id);
    if (focused === top.id) return wm.minimize(top.id);
    wm.focus(top.id);
  };

  const onContext = (e: React.MouseEvent) =>
    showMenu(e, [
      { label: running ? "Show" : "Open", icon: AppWindow, onClick },
      ...(desc.href ? [{ label: "Open in new tab", icon: ExternalLink, onClick: () => window.open(desc.href!, "_blank", "noopener,noreferrer") }] : []),
      ...(desc.app ? [{ label: "Info, logs & settings", icon: Info, onClick: () => openAppInfo(desc.app!) }] : []),
      "sep" as const,
      pins.includes(desc.key)
        ? { label: "Remove from Dock", icon: PinOff, onClick: () => setPrefs({ dock: pins.filter((k) => k !== desc.key) }) }
        : { label: "Keep in Dock", icon: Pin, onClick: () => setPrefs({ dock: [...pins, desc.key] }) },
      ...(running
        ? ["sep" as const, { label: "Quit", icon: X, onClick: () => wins.forEach((w) => useWm.getState().close(w.id)) }]
        : []),
    ]);

  return (
    <DockIcon
      mouseX={mouseX}
      label={desc.name}
      icon={desc.icon}
      onClick={onClick}
      onContextMenu={onContext}
      running={running}
      dim={!!stopped}
      dockKey={desc.key}
    />
  );
}

function DockIcon({
  mouseX,
  label,
  icon,
  onClick,
  onContextMenu,
  running,
  dim,
  dockKey,
}: {
  mouseX: MotionValue<number>;
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  running?: boolean;
  dim?: boolean;
  dockKey?: string;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const reduceMotion = usePrefs((p) => p.reduceMotion);
  const center = useRef<number | null>(null);
  const distance = useTransform(mouseX, (v) => {
    if (!Number.isFinite(v)) {
      center.current = null;
      return Infinity;
    }
    if (center.current === null) {
      const b = ref.current?.getBoundingClientRect();
      if (!b) return Infinity;
      center.current = b.x + b.width / 2;
    }
    return v - center.current;
  });
  const target = useTransform(distance, [-170, 0, 170], [BASE, reduceMotion ? BASE : MAX, BASE]);
  const size = useSpring(target, { mass: 0.1, stiffness: 190, damping: 14 });
  const scale = useTransform(size, (v) => v / MAX);
  const bounce = useAnimationControls();
  const [hover, setHover] = useState(false);

  useLayoutEffect(() => {
    if (!dockKey || !ref.current) return;
    const update = () => ref.current && dockRects.set(dockKey, ref.current.getBoundingClientRect());
    update();
    const id = setInterval(update, 1000);
    return () => {
      clearInterval(id);
      dockRects.delete(dockKey);
    };
  }, [dockKey]);

  useEffect(() => {
    if (!dockKey) return;
    const onLaunch = (e: Event) => {
      if ((e as CustomEvent).detail === dockKey && !reduceMotion)
        bounce.start({ y: [0, -33, 0, -13, 0], transition: { duration: 0.75, ease: "easeOut" } });
    };
    addEventListener("space:launch", onLaunch);
    return () => removeEventListener("space:launch", onLaunch);
  }, [dockKey, reduceMotion]);

  return (
    <motion.button
      ref={ref}
      aria-label={label}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onHoverStart={() => setHover(true)}
      onHoverEnd={() => setHover(false)}
      style={{ width: size, height: size }}
      className="relative flex shrink-0 items-end justify-center"
    >
      <AnimatePresence>
        {hover && (
          <div className="pointer-events-none absolute -top-11 left-1/2 flex w-0 justify-center">
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4, transition: { duration: 0.1 } }}
              className="rounded-lg bg-[#161a2a]/90 px-2.5 py-1 text-[12px] font-medium whitespace-nowrap shadow-[0_6px_20px_rgb(0_0_0/.4),inset_0_0_0_1px_rgb(255_255_255/.1)]"
            >
              {label}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
      <motion.div
        className="pointer-events-none absolute bottom-0 left-1/2"
        style={{ width: MAX, height: MAX, marginLeft: -MAX / 2, scale, originY: 1, willChange: "transform" }}
      >
        <motion.div animate={bounce} className="h-full w-full" style={{ opacity: dim ? 0.55 : 1, filter: dim ? "grayscale(.6)" : undefined }}>
          <div className="relative h-full w-full">
            <span className="pointer-events-none absolute inset-x-[10%] -bottom-[10%] h-[30%] rounded-[50%] bg-[radial-gradient(closest-side,rgb(0_0_0/.45),transparent)]" />
            <div className="relative h-full w-full">{icon}</div>
          </div>
        </motion.div>
      </motion.div>
      {running && <span className="absolute -bottom-[7px] h-[4px] w-[4px] rounded-full bg-white/85 shadow-[0_0_6px_rgb(255_255_255/0.8)]" />}
    </motion.button>
  );
}
