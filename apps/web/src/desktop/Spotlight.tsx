import { Command } from "cmdk";
import { motion } from "motion/react";
import { Play, RotateCw, Search, Square, Info } from "lucide-react";
import { useEffect, useMemo } from "react";
import { launch, openAppInfo, useAllApps, useApps } from "../apps/registry";
import { api } from "../lib/api";
import { useNotify } from "../lib/notify";

const VERB = { restart: "Restarting", stop: "Stopping", start: "Starting" } as const;

export function Spotlight({ onClose }: { onClose: () => void }) {
  const apps = useApps((s) => s.apps);
  const refresh = useApps((s) => s.refresh);
  const toast = useNotify((s) => s.toast);
  const all = useAllApps();
  const list = useMemo(() => all.filter((d) => !d.hidden), [all]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const run = (fn: () => void) => {
    onClose();
    fn();
  };
  const act = (id: string, name: string, action: "restart" | "stop" | "start") =>
    run(() => {
      toast({ title: `${VERB[action]} ${name}…`, level: "info" });
      api
        .post(`/apps/${id}/${action}`)
        .then(() => toast({ title: `${name}: ${action} done`, level: "success" }))
        .catch((e) => toast({ title: `${name}: ${action} failed`, body: String(e.message ?? e), level: "error" }))
        .finally(refresh);
    });

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.12 } }}
      className="fixed inset-0 flex justify-center pt-[16vh]"
      style={{ zIndex: 150000, background: "rgb(0 0 0 / 0.2)" }}
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <motion.div
        initial={{ y: -10, scale: 0.98, opacity: 0 }}
        animate={{ y: 0, scale: 1, opacity: 1 }}
        exit={{ y: -6, opacity: 0 }}
        transition={{ type: "spring", stiffness: 420, damping: 32 }}
        className="glass glass-strong h-fit w-[620px] overflow-hidden rounded-2xl"
      >
        <Command loop label="Spotlight" className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-ink-faint [&_[cmdk-group-heading]]:uppercase">
          <div className="flex items-center gap-3 border-b border-white/10 px-4">
            <Search size={18} className="text-ink-dim" />
            <Command.Input autoFocus placeholder="Search apps and actions" className="h-14 w-full bg-transparent text-[17px] outline-none placeholder:text-ink-faint" />
          </div>
          <Command.List className="scroll-thin max-h-[380px] overflow-y-auto p-2">
            <Command.Empty className="px-3 py-6 text-center text-[13px] text-ink-dim">No results</Command.Empty>
            <Command.Group heading="Apps">
              {list.map((d) => (
                <Item key={d.key} value={`open ${d.name} ${d.description ?? ""}`} onSelect={() => run(() => launch(d))}>
                  <span className="h-6 w-6">{d.icon}</span>
                  <span>{d.name}</span>
                  <span className="ml-auto text-[12px] text-ink-faint">{d.description}</span>
                </Item>
              ))}
            </Command.Group>
            <Command.Group heading="Actions">
              {apps.flatMap((a) => [
                <Item key={`r${a.id}`} value={`restart ${a.name}`} onSelect={() => act(a.id, a.name, "restart")}>
                  <RotateCw size={15} className="text-ink-dim" /> Restart {a.name}
                </Item>,
                a.state === "stopped" ? (
                  <Item key={`s${a.id}`} value={`start ${a.name}`} onSelect={() => act(a.id, a.name, "start")}>
                    <Play size={15} className="text-ink-dim" /> Start {a.name}
                  </Item>
                ) : (
                  <Item key={`s${a.id}`} value={`stop ${a.name}`} onSelect={() => act(a.id, a.name, "stop")}>
                    <Square size={15} className="text-ink-dim" /> Stop {a.name}
                  </Item>
                ),
                <Item key={`i${a.id}`} value={`logs info ${a.name}`} onSelect={() => run(() => openAppInfo(a, "logs"))}>
                  <Info size={15} className="text-ink-dim" /> Logs of {a.name}
                </Item>,
              ])}
            </Command.Group>
          </Command.List>
        </Command>
      </motion.div>
    </motion.div>
  );
}

function Item({ children, value, onSelect }: { children: React.ReactNode; value: string; onSelect: () => void }) {
  return (
    <Command.Item
      value={value}
      onSelect={onSelect}
      className="flex h-10 cursor-default items-center gap-3 rounded-lg px-3 text-[14px] data-[selected=true]:bg-accent/70 data-[selected=true]:text-white"
    >
      {children}
    </Command.Item>
  );
}
