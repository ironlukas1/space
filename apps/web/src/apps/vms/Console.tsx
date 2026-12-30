import RFB from "@novnc/novnc";
import { Camera, ClipboardPaste, Disc, Expand, Eye, KeyRound, Keyboard, Pause, Play, Power, RotateCcw, RotateCw, SlidersHorizontal, Trash2, Volume2, VolumeX, Zap } from "lucide-react";
import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import { api } from "../../lib/api";
import { bytes } from "../../lib/format";
import { useNotify } from "../../lib/notify";
import { usePrefs, type VmStreamPrefs } from "../../lib/prefs";
import { useWm } from "../../wm/store";
import type { BuiltinProps } from "../registry";
import { Button, Row, Section, Segmented, Toggle } from "../ui";
import { RetroComputer } from "./Retro";
import { Stream, type ConsoleCaps, type ConsoleHandle, type ConsoleStatus, type StreamStats } from "./Stream";
import { osStyle, STATE_LABEL, vmAction, type HostCap, type Vm } from "./types";

export default function VmConsole({ props, winId }: BuiltinProps) {
  const name = props?.name as string;
  const [vm, setVm] = useState<Vm | null>(null);
  const [missing, setMissing] = useState(false);
  const toast = useNotify((s) => s.toast);

  useEffect(() => {
    const load = () =>
      api
        .get<{ vms: Vm[] }>("/vms")
        .then((d) => {
          const found = d.vms.find((v) => v.name === name) ?? null;
          setVm(found);
          setMissing(!found);
        })
        .catch(() => {});
    load();
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
  }, [name]);

  const act = (action: string, label: string) =>
    vmAction(name, action)
      .then(() => toast({ title: `${name}: ${label}`, level: "info" }))
      .catch((e) => toast({ title: `${name}: ${e.message}`, level: "error" }));

  if (missing) return <div className="flex h-full items-center justify-center text-[13px] text-ink-dim">{name} no longer exists.</div>;
  if (!vm) return <div className="flex h-full items-center justify-center text-[13px] text-ink-faint">Connecting…</div>;
  const live = vm.state === "running" || vm.state === "paused";

  return live ? <Live vm={vm} act={act} /> : <Stopped vm={vm} act={act} winId={winId} />;
}

function NoVnc({ name, onStatus, ref }: { name: string; onStatus: (s: ConsoleStatus) => void; ref?: Ref<ConsoleHandle> }) {
  const screen = useRef<HTMLDivElement>(null);
  const rfb = useRef<RFB | null>(null);
  const [attempt, setAttempt] = useState(0);
  const status = useRef(onStatus);
  status.current = onStatus;

  useImperativeHandle(ref, () => ({
    cad: () => rfb.current?.sendCtrlAltDel(),
    paste: (text: string) => {
      if (!rfb.current) return;
      rfb.current.clipboardPasteFrom(text);
      for (const ch of text) {
        const code = ch.codePointAt(0)!;
        rfb.current.sendKey(ch === "\n" ? 0xff0d : code < 0x100 ? code : 0x01000000 + code, null);
      }
    },
    type: (text: string) => {
      if (!rfb.current) return;
      rfb.current.clipboardPasteFrom(text);
      for (const ch of text) {
        const code = ch.codePointAt(0)!;
        rfb.current.sendKey(ch === "\n" ? 0xff0d : code < 0x100 ? code : 0x01000000 + code, null);
      }
    },
    focus: () => rfb.current?.focus(),
  }));

  useEffect(() => {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const r = new RFB(screen.current!, `${proto}://${location.host}/api/vms/${encodeURIComponent(name)}/vnc`);
    r.scaleViewport = true;
    r.resizeSession = false;
    r.background = "#000";
    r.qualityLevel = 7;
    rfb.current = r;
    status.current("connecting");
    const onConnect = () => {
      status.current("connected");
      r.focus();
    };
    const onDisconnect = () => {
      status.current("disconnected");
      setTimeout(() => setAttempt((a) => a + 1), 2500);
    };
    r.addEventListener("connect", onConnect);
    r.addEventListener("disconnect", onDisconnect);
    return () => {
      r.removeEventListener("connect", onConnect);
      r.removeEventListener("disconnect", onDisconnect);
      try {
        r.disconnect();
      } catch {}
      rfb.current = null;
    };
  }, [name, attempt]);

  return <div ref={screen} className="absolute inset-0" />;
}

const QUALITY = [
  { value: "6000", label: "6 Mb/s" },
  { value: "12000", label: "12" },
  { value: "25000", label: "25" },
  { value: "50000", label: "50" },
];

function Live({ vm, act }: { vm: Vm; act: (action: string, label: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const handle = useRef<ConsoleHandle>(null);
  const prefs = usePrefs((p) => p.vmStream);
  const setPrefs = usePrefs((p) => p.set);
  const [status, setStatus] = useState<ConsoleStatus>("connecting");
  const [stats, setStats] = useState<StreamStats | null>(null);
  const [panel, setPanel] = useState(false);
  const [caps, setCaps] = useState<ConsoleCaps>({ audio: false, clipboard: false, fit: false });
  const update = (patch: Partial<VmStreamPrefs>) => setPrefs({ vmStream: { ...prefs, ...patch } });
  const engine = vm.display === "dbus" ? "video" : prefs.engine;

  const paste = async () => {
    const text = await navigator.clipboard.readText().catch(() => prompt("Text to send to the VM") ?? "");
    if (text) handle.current?.paste(text);
    handle.current?.focus();
  };

  const fullscreen = async () => {
    await box.current?.requestFullscreen().catch(() => {});
    (navigator as Navigator & { keyboard?: { lock?: () => Promise<void> } }).keyboard?.lock?.().catch(() => {});
    handle.current?.focus();
  };

  return (
    <div ref={box} data-vm-console className="absolute inset-0 flex bg-black">
      <div className="relative min-w-0 flex-1">
        {engine === "vnc" ? (
          <NoVnc ref={handle} name={vm.name} onStatus={setStatus} />
        ) : (
          <Stream
            ref={handle}
            name={vm.name}
            codec={prefs.codec}
            kbps={prefs.kbps}
            fit={prefs.fit}
            muted={prefs.muted}
            onStatus={setStatus}
            onStats={setStats}
            onCaps={setCaps}
          />
        )}
        {status !== "connected" && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="rounded-full bg-black/60 px-4 py-2 text-[13px] text-ink-dim backdrop-blur">{status === "connecting" ? "Connecting to the console…" : "Console disconnected, retrying…"}</div>
          </div>
        )}
        {prefs.stats && engine === "video" && stats && (
          <div className="pointer-events-none absolute top-3 left-3 rounded-[10px] bg-black/65 px-2.5 py-1.5 font-mono text-[11px] leading-[1.5] text-white/85 tabular-nums">
            <div>
              {stats.codec} · {stats.transport === "webrtc" ? "WebRTC" : "WebSocket"} {stats.path && `· ${stats.path}`}
            </div>
            <div>
              {stats.fps} fps · {(stats.kbps / 1000).toFixed(1)} Mb/s{stats.rtt != null && ` · ${stats.rtt} ms RTT`}
              {stats.latency != null && ` · ${stats.latency} ms buffer`}
            </div>
            <div className="text-white/55">
              {stats.encoder || "encoder…"} → {stats.decoder || "browser decoder"}
              {stats.hardware != null && (stats.hardware ? " (hardware)" : " (software)")}
            </div>
          </div>
        )}
        {panel && (
          <div className="glass-menu absolute top-3 right-3 z-10 w-[300px] rounded-[18px] p-3.5 text-[12.5px]" onPointerDown={(e) => e.stopPropagation()}>
            {vm.display !== "dbus" && (
              <>
                <div className="mb-1.5 text-ink-dim">Display</div>
                <Segmented
                  value={prefs.engine}
                  onChange={(engine) => update({ engine })}
                  options={[
                    { value: "video", label: "Video stream" },
                    { value: "vnc", label: "Classic VNC" },
                  ]}
                />
              </>
            )}
            {engine === "video" && (
              <>
                <div className="mt-3 mb-1.5 text-ink-dim">Codec</div>
                <Segmented
                  value={prefs.codec}
                  onChange={(codec) => update({ codec })}
                  options={[
                    { value: "auto", label: "Auto" },
                    { value: "h264", label: "H.264" },
                    { value: "h265", label: "H.265" },
                    { value: "av1", label: "AV1" },
                    { value: "vp9", label: "VP9" },
                  ]}
                />
                <div className="mt-3 mb-1.5 text-ink-dim">Bitrate</div>
                <Segmented value={String(prefs.kbps)} onChange={(v) => update({ kbps: Number(v) })} options={QUALITY} />
                <label className="mt-3 flex items-center justify-between text-ink-dim">
                  Resize the VM to fit this window
                  <Toggle checked={prefs.fit} onChange={(v) => update({ fit: v })} />
                </label>
                <label className="mt-3 flex items-center justify-between text-ink-dim">
                  Show stats
                  <Toggle checked={prefs.stats} onChange={(v) => update({ stats: v })} />
                </label>
              </>
            )}
          </div>
        )}
      </div>
      <div className="flex w-[56px] shrink-0 flex-col items-center gap-1.5 bg-[#0d0f18] py-3 shadow-[inset_1px_0_0_rgb(255_255_255/.06)]">
        <RailButton title="Fullscreen" onClick={fullscreen}>
          <Expand size={17} />
        </RailButton>
        <RailButton title="Display settings" onClick={() => setPanel((v) => !v)}>
          <SlidersHorizontal size={17} />
        </RailButton>
        <RailButton title="Send Ctrl+Alt+Del" onClick={() => handle.current?.cad()}>
          <Keyboard size={17} />
        </RailButton>
        <RailButton title="Type your clipboard into the VM" onClick={paste}>
          <ClipboardPaste size={17} />
        </RailButton>
        {caps.audio && engine === "video" && (
          <RailButton title={prefs.muted ? "Turn sound on" : "Mute"} onClick={() => update({ muted: !prefs.muted })}>
            {prefs.muted ? <VolumeX size={17} /> : <Volume2 size={17} />}
          </RailButton>
        )}
        {vm.login && (
          <RailButton
            title={`Type ${vm.login.user}'s password`}
            onClick={async () => {
              const l = await api.get<{ user: string; password: string } | null>(`/vms/${vm.name}/login`);
              if (l) handle.current?.type(l.password);
              handle.current?.focus();
            }}
          >
            <KeyRound size={17} />
          </RailButton>
        )}
        <div className="my-1 h-px w-7 bg-white/10" />
        {vm.state === "paused" ? (
          <RailButton title="Resume" onClick={() => act("resume", "resumed")}>
            <Play size={17} />
          </RailButton>
        ) : (
          <RailButton title="Pause" onClick={() => act("suspend", "paused")}>
            <Pause size={17} />
          </RailButton>
        )}
        <RailButton title="Restart (ACPI)" onClick={() => act("reboot", "restarting")}>
          <RotateCw size={17} />
        </RailButton>
        <RailButton title="Shut down (ACPI)" onClick={() => act("shutdown", "shutting down")}>
          <Power size={17} />
        </RailButton>
        <div className="mt-auto" />
        <RailButton title="Reset (hard)" danger onClick={() => confirm(`Hard-reset ${vm.name}? Unsaved work inside the VM is lost.`) && act("reset", "reset")}>
          <RotateCcw size={17} />
        </RailButton>
        <RailButton title="Force off" danger onClick={() => confirm(`Pull the plug on ${vm.name}?`) && act("destroy", "forced off")}>
          <Zap size={17} />
        </RailButton>
      </div>
    </div>
  );
}

function RailButton({ title, onClick, children, danger }: { title: string; onClick: () => void; children: ReactNode; danger?: boolean }) {
  return (
    <button
      title={title}
      aria-label={title}
      onClick={onClick}
      className={`flex h-10 w-10 items-center justify-center rounded-[12px] transition-colors ${danger ? "text-[#ff9b9b] hover:bg-bad/20" : "text-ink-dim hover:bg-white/10 hover:text-ink"}`}
    >
      {children}
    </button>
  );
}

type Snapshot = { id: string; name: string; date: number };

function Stopped({ vm, act, winId }: { vm: Vm; act: (action: string, label: string) => void; winId: string }) {
  const toast = useNotify((s) => s.toast);
  const [host, setHost] = useState<HostCap | null>(null);
  const [disk, setDisk] = useState<{ virtual: number; actual: number } | null>(null);
  const [form, setForm] = useState({ cpus: vm.cpus, memoryGB: Math.round(vm.memory / 1024 ** 3), diskGB: 0 });
  const [snaps, setSnaps] = useState<Snapshot[]>([]);
  const [busy, setBusy] = useState(false);

  const loadSnaps = () => api.get<Snapshot[]>(`/vms/${vm.name}/snapshots`).then(setSnaps).catch(() => setSnaps([]));
  useEffect(() => {
    api.get<HostCap>("/vms/host").then(setHost).catch(() => {});
    api.get<{ virtual: number; actual: number }>(`/vms/${vm.name}/disk`).then((d) => {
      setDisk(d);
      if (d) setForm((f) => ({ ...f, diskGB: Math.round(d.virtual / 1024 ** 3) }));
    });
    loadSnaps();
  }, [vm.name]);

  const save = async () => {
    setBusy(true);
    try {
      const patch: Record<string, number> = {};
      if (form.cpus !== vm.cpus) patch.cpus = form.cpus;
      if (form.memoryGB !== Math.round(vm.memory / 1024 ** 3)) patch.memoryGB = form.memoryGB;
      if (disk && form.diskGB > Math.round(disk.virtual / 1024 ** 3)) patch.diskGB = form.diskGB;
      if (Object.keys(patch).length) await api.patch(`/vms/${vm.name}`, patch);
      toast({ title: `${vm.name}: settings saved`, level: "success" });
    } catch (e) {
      toast({ title: "Couldn't save", body: (e as Error).message, level: "error" });
    } finally {
      setBusy(false);
    }
  };

  const snapshot = async (action: "create" | "apply" | "delete", snap: string) => {
    if (action === "apply" && !confirm(`Roll ${vm.name}'s disk back to "${snap}"? Changes made since then are lost.`)) return;
    try {
      await api.post(`/vms/${vm.name}/snapshots`, { action, snapshot: snap });
      toast({ title: `Snapshot ${action === "create" ? "taken" : action === "apply" ? "restored" : "deleted"}: ${snap}`, level: "success" });
      loadSnaps();
    } catch (e) {
      toast({ title: "Snapshot failed", body: (e as Error).message, level: "error" });
    }
  };

  const remove = async () => {
    if (!confirm(`Delete ${vm.name}? Its disk (${disk ? bytes(disk.actual) : "?"} used) is deleted too. This can't be undone.`)) return;
    try {
      await api.del(`/vms/${vm.name}?disks=1`);
      toast({ title: `${vm.name} deleted`, level: "success" });
      useWm.getState().close(winId);
    } catch (e) {
      toast({ title: "Couldn't delete", body: (e as Error).message, level: "error" });
    }
  };

  const iso = vm.cdroms[0]?.file?.split("/").pop();
  const maxCpu = Math.max(2, Math.min(16, host?.cpus ?? 16));
  const maxMem = Math.max(2, Math.min(48, Math.floor((host?.memory ?? 64 * 1024 ** 3) / 1024 ** 3) - 8));

  return (
    <div className="scroll-thin absolute inset-0 overflow-y-auto">
      <div className="mx-auto max-w-[640px] px-6 py-8">
        <div className="mb-7 flex flex-col items-center text-center">
          <div className="mb-3">
            <RetroComputer logo={osStyle(vm.preset)[0]} color={osStyle(vm.preset)[1]} size={120} />
          </div>
          <div className="text-[22px] font-semibold">{vm.name}</div>
          <div className="mb-5 text-[13px] text-ink-dim">
            {STATE_LABEL[vm.state] ?? vm.state} · {vm.cpus} vCPU · {Math.round(vm.memory / 1024 ** 3)} GB
            {disk ? ` · ${bytes(disk.virtual)} disk` : ""}
            {vm.tpm ? " · TPM" : ""}
          </div>
          <Button variant="primary" className="h-10 rounded-full px-7 text-[14px]" onClick={() => act("start", "starting")}>
            <Play size={16} /> Start
          </Button>
        </div>

        <Section title="Hardware">
          <Range label="Processor" value={form.cpus} min={1} max={maxCpu} unit="vCPU" onChange={(cpus) => setForm({ ...form, cpus })} />
          <Range label="Memory" value={form.memoryGB} min={1} max={maxMem} unit="GB" onChange={(memoryGB) => setForm({ ...form, memoryGB })} />
          {disk && (
            <Range
              label={`Disk (grow only, ${bytes(disk.actual)} used)`}
              value={form.diskGB}
              min={Math.round(disk.virtual / 1024 ** 3)}
              max={1024}
              step={8}
              unit="GB"
              onChange={(diskGB) => setForm({ ...form, diskGB })}
            />
          )}
          <div className="flex justify-end">
            <Button variant="primary" disabled={busy} onClick={save}>
              Save
            </Button>
          </div>
        </Section>

        {vm.login && <LoginCard name={vm.name} user={vm.login.user} />}

        {(vm.glCapable || vm.gl) && (
          <Section title="Graphics">
            <Row label="3D acceleration" hint="Renders the desktop on the host GPU and streams every frame (up to 60 fps) with sound and a shared clipboard. Linux guests only.">
              <Toggle
                checked={vm.gl}
                onChange={(gl) =>
                  api
                    .patch(`/vms/${vm.name}`, { gl })
                    .then(() => toast({ title: `${vm.name}: 3D acceleration ${gl ? "on" : "off"}`, level: "success" }))
                    .catch((e) => toast({ title: e.message, level: "error" }))
                }
              />
            </Row>
          </Section>
        )}

        <Section title="Startup">
          <Row label="Start when the host boots" hint="libvirt starts this VM automatically after the host reboots.">
            <Toggle
              checked={vm.autostart}
              onChange={(autostart) =>
                api
                  .patch(`/vms/${vm.name}`, { autostart })
                  .then(() => toast({ title: `${vm.name}: ${autostart ? "starts with the host" : "manual start"}`, level: "success" }))
                  .catch((e) => toast({ title: e.message, level: "error" }))
              }
            />
          </Row>
        </Section>

        <Section title="Installer disc">
          <Row label={iso ?? "Empty"} hint={iso ? "Eject it once the system is installed so the VM boots from its disk." : "No disc in the drive."}>
            {iso && (
              <Button onClick={() => api.patch(`/vms/${vm.name}`, { iso: null }).then(() => toast({ title: "Disc ejected", level: "success" }))}>
                <Disc size={14} /> Eject
              </Button>
            )}
          </Row>
        </Section>

        <Section
          title="Snapshots"
          aside={
            <Button
              onClick={() => {
                const n = prompt("Snapshot name", `before-${new Date().toISOString().slice(0, 10)}`);
                if (n) snapshot("create", n);
              }}
            >
              <Camera size={14} /> Take snapshot
            </Button>
          }
        >
          {snaps.length === 0 && <div className="text-[12.5px] text-ink-faint">No snapshots. They capture the disk while the VM is off.</div>}
          {snaps.map((s) => (
            <Row key={s.id} label={s.name} hint={new Date(s.date).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}>
              <div className="flex gap-1.5">
                <Button onClick={() => snapshot("apply", s.name)}>Restore</Button>
                <Button variant="ghost" onClick={() => confirm(`Delete snapshot "${s.name}"?`) && snapshot("delete", s.name)}>
                  <Trash2 size={14} />
                </Button>
              </div>
            </Row>
          ))}
        </Section>

        <Section title="Danger zone">
          <Row label="Delete this VM" hint="Removes the machine, its disk, UEFI variables and TPM state.">
            <Button variant="danger" onClick={remove}>
              <Trash2 size={14} /> Delete
            </Button>
          </Row>
        </Section>
      </div>
    </div>
  );
}

function Range({ label, value, min, max, step = 1, unit, onChange }: { label: string; value: number; min: number; max: number; step?: number; unit: string; onChange: (v: number) => void }) {
  return (
    <label className="mb-4 block">
      <span className="mb-1 flex text-[12.5px] text-ink-dim">
        {label}
        <span className="ml-auto font-semibold text-ink tabular-nums">
          {value} {unit}
        </span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-[var(--color-accent)]" />
    </label>
  );
}

function LoginCard({ name, user }: { name: string; user: string }) {
  const [password, setPassword] = useState<string | null>(null);
  return (
    <Section title="Login">
      <Row label={user} hint="Created on first boot. Change it inside the VM with passwd.">
        <div className="flex items-center gap-2">
          <code className="rounded-lg bg-black/30 px-2.5 py-1 font-mono text-[12px] select-text">{password ?? "••••••••••"}</code>
          {!password && (
            <Button variant="ghost" onClick={() => api.get<{ user: string; password: string } | null>(`/vms/${name}/login`).then((l) => setPassword(l?.password ?? ""))}>
              <Eye size={14} />
            </Button>
          )}
        </div>
      </Row>
    </Section>
  );
}
