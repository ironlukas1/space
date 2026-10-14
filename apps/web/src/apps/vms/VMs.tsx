import { ArrowLeft, Cpu, HardDrive, MemoryStick, Monitor, Play, Plus, Power, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { bytes } from "../../lib/format";
import { useNotify } from "../../lib/notify";
import { useWm } from "../../wm/store";
import { Button } from "../ui";
import { logo, STATE_LABEL, vmAction, type HostCap, type Job, type Preset, type Vm } from "./types";

export function openConsole(name: string) {
  useWm.getState().open(`vm:${name}`, { title: name, size: { w: 1120, h: 720 }, props: { name } });
}

export default function VMs() {
  const [data, setData] = useState<{ vms: Vm[]; jobs: Job[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wizard, setWizard] = useState(false);
  const [tick, setTick] = useState(0);
  const toast = useNotify((s) => s.toast);

  useEffect(() => {
    const load = () =>
      !document.hidden &&
      api
        .get<{ vms: Vm[]; jobs: Job[] }>("/vms")
        .then((d) => (setData(d), setError(null)))
        .catch((e) => setError(e.message));
    load();
    const t = setInterval(() => {
      load();
      setTick((n) => n + 1);
    }, 3000);
    return () => clearInterval(t);
  }, []);

  const run = (name: string, action: string, label: string) =>
    vmAction(name, action)
      .then(() => toast({ title: `${name}: ${label}`, level: "info" }))
      .catch((e) => toast({ title: `${name}: ${e.message}`, level: "error" }));

  return (
    <div className="absolute inset-0 flex flex-col">
      <div className="flex h-14 shrink-0 items-center gap-3 px-5">
        <div>
          <div className="text-[15px] font-semibold">Virtual machines</div>
          <div className="text-[12px] text-ink-faint">{data ? `${data.vms.filter((v) => v.state === "running").length} running · ${data.vms.length} total` : "…"}</div>
        </div>
        <Button variant="primary" className="ml-auto rounded-full px-4" onClick={() => setWizard(true)}>
          <Plus size={15} /> New VM
        </Button>
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-5 pb-5">
        {error && <div className="rounded-xl bg-bad/10 px-4 py-3 text-[13px] text-bad">{error}</div>}
        {data && data.vms.length === 0 && data.jobs.length === 0 && !error && (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <img src="/icons/qemu.svg" alt="" className="h-16 w-16 opacity-80" />
            <div className="text-[16px] font-semibold">No virtual machines yet</div>
            <div className="max-w-[360px] text-[13px] text-ink-dim">Create Ubuntu, Debian, Fedora, Windows 11 or Home Assistant OS. space downloads the installer for you.</div>
            <Button variant="primary" className="mt-2 rounded-full px-5" onClick={() => setWizard(true)}>
              <Plus size={15} /> New VM
            </Button>
          </div>
        )}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4">
          {data?.jobs.map((j) => <JobCard key={`job-${j.vm}`} job={j} />)}
          {data?.vms.map((vm) => (
            <motion.div
              key={vm.name}
              layout
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="group overflow-hidden rounded-[20px] bg-white/[0.045] shadow-[inset_0_1px_0_rgb(255_255_255/.08),inset_0_0_0_1px_rgb(255_255_255/.05)]"
            >
              <button onClick={() => openConsole(vm.name)} className="relative block aspect-[16/10] w-full overflow-hidden bg-black/50">
                {vm.state === "running" ? (
                  <LiveShot name={vm.name} tick={tick} />
                ) : (
                  <div className="flex h-full items-center justify-center">
                    <img src={logo(vm.preset)} alt="" className="h-14 w-14 opacity-40 grayscale" />
                  </div>
                )}
                <span className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity group-hover:opacity-100">
                  <span className="flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 text-[13px] font-medium backdrop-blur">
                    <Monitor size={15} /> Open console
                  </span>
                </span>
              </button>
              <div className="flex items-center gap-3 p-3.5">
                <img src={logo(vm.preset)} alt="" className="h-9 w-9 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[14px] font-semibold">{vm.name}</span>
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${vm.state === "running" ? "bg-good" : vm.state === "paused" ? "bg-warn" : "bg-white/25"}`} />
                    <span className="shrink-0 text-[12px] text-ink-dim">{STATE_LABEL[vm.state] ?? vm.state}</span>
                  </div>
                  <div className="truncate text-[11.5px] text-ink-faint tabular-nums">
                    {vm.cpus} vCPU · {Math.round(vm.memory / 1024 ** 3)} GB
                    {vm.ip ? ` · ${vm.ip}` : ""}
                    {vm.cpu != null ? ` · ${vm.cpu.toFixed(0)}% CPU` : ""}
                  </div>
                </div>
                {vm.state === "running" ? (
                  <button title="Shut down" onClick={() => run(vm.name, "shutdown", "shutting down")} className="flex h-8 w-8 items-center justify-center rounded-full text-ink-dim hover:bg-white/10 hover:text-ink">
                    <Power size={15} />
                  </button>
                ) : (
                  <button title="Start" onClick={() => run(vm.name, "start", "starting")} className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-ink hover:bg-white/20">
                    <Play size={14} />
                  </button>
                )}
              </div>
            </motion.div>
          ))}
        </div>
      </div>
      <AnimatePresence>{wizard && <Wizard onClose={() => setWizard(false)} />}</AnimatePresence>
    </div>
  );
}

function LiveShot({ name, tick }: { name: string; tick: number }) {
  const [src, setSrc] = useState<string | null>(null);
  const last = useRef(-10);
  useEffect(() => {
    if (tick - last.current < 2 && src) return;
    last.current = tick;
    const url = `/api/vms/${name}/screenshot?t=${Date.now()}`;
    const img = new Image();
    img.onload = () => setSrc(url);
    img.src = url;
  }, [tick]);
  return src ? <img src={src} alt="" className="h-full w-full object-cover" /> : <div className="h-full w-full animate-pulse bg-white/[0.03]" />;
}

function JobCard({ job }: { job: Job }) {
  const pct = job.progress != null ? Math.round(job.progress * 100) : null;
  return (
    <div className="flex flex-col justify-between overflow-hidden rounded-[20px] bg-white/[0.045] p-4 shadow-[inset_0_1px_0_rgb(255_255_255/.08),inset_0_0_0_1px_rgb(255_255_255/.05)]">
      <div className="flex items-center gap-3">
        <div className="text-[14px] font-semibold">{job.vm}</div>
        {job.error && (
          <button onClick={() => api.post(`/vms/${job.vm}/dismiss`)} title="Dismiss" className="ml-auto text-ink-faint hover:text-ink">
            <X size={15} />
          </button>
        )}
      </div>
      <div className="my-6">
        {job.error ? (
          <div className="text-[12.5px] text-bad">{job.error}</div>
        ) : (
          <>
            <div className="mb-2 flex text-[12.5px]">
              <span className="text-ink-dim">{job.step}…</span>
              {pct != null && <span className="ml-auto tabular-nums">{pct}%</span>}
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
              {pct != null ? (
                <motion.div className="h-full rounded-full bg-accent" animate={{ width: `${pct}%` }} />
              ) : (
                <motion.div className="h-full w-1/3 rounded-full bg-accent/80" animate={{ x: ["-100%", "300%"] }} transition={{ repeat: Infinity, duration: 1.3, ease: "easeInOut" }} />
              )}
            </div>
          </>
        )}
      </div>
      <div className="text-[11px] text-ink-faint">started {new Date(job.started).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</div>
    </div>
  );
}

function Wizard({ onClose }: { onClose: () => void }) {
  const toast = useNotify((s) => s.toast);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [host, setHost] = useState<HostCap | null>(null);
  const [preset, setPreset] = useState<Preset | null>(null);
  const [form, setForm] = useState({ name: "", cpus: 2, memoryGB: 4, diskGB: 32, iso: "" });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<Preset[]>("/vms/presets").then(setPresets);
    api.get<HostCap>("/vms/host").then(setHost).catch(() => {});
  }, []);

  const pick = (p: Preset) => {
    setPreset(p);
    const base = p.id.split("-")[0].replace("windows11", "windows").replace("custom", "vm");
    setForm({ name: `${base}-${Math.random().toString(36).slice(2, 5)}`, ...p.defaults, iso: "" });
  };

  const create = async () => {
    if (!preset) return;
    setBusy(true);
    try {
      await api.post("/vms", { ...form, preset: preset.id, iso: form.iso || null });
      toast({ title: `Creating ${form.name}`, body: preset.family === "haos" ? "Downloading the disk image first." : "Downloading the installer first if needed.", level: "info" });
      onClose();
    } catch (e) {
      toast({ title: "Couldn't create the VM", body: (e as Error).message, level: "error" });
    } finally {
      setBusy(false);
    }
  };

  const maxCpu = Math.max(2, Math.min(16, host?.cpus ?? 16));
  const maxMem = Math.max(2, Math.min(48, Math.floor((host?.memory ?? 64 * 1024 ** 3) / 1024 ** 3) - 8));
  const isos = host?.isos ?? [];

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="absolute inset-0 z-10 flex items-center justify-center bg-black/45 p-6"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <motion.div
        initial={{ scale: 0.96, y: 10 }}
        animate={{ scale: 1, y: 0 }}
        exit={{ scale: 0.97, opacity: 0 }}
        transition={{ type: "spring", stiffness: 380, damping: 32 }}
        className="relative max-h-full w-full max-w-[720px] overflow-y-auto rounded-[24px] bg-[#161a29] p-6 shadow-[0_30px_80px_-20px_rgb(0_0_0/.8),inset_0_1px_0_rgb(255_255_255/.1),inset_0_0_0_1px_rgb(255_255_255/.07)]"
      >
        <button onClick={onClose} className="absolute top-4 right-4 flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-ink-dim hover:bg-white/20 hover:text-ink">
          <X size={15} />
        </button>
        {!preset ? (
          <>
            <h2 className="mb-1 text-[22px] font-semibold">New virtual machine</h2>
            <p className="mb-5 text-[13px] text-ink-dim">Pick a system. Disks live on max's 1 TB drive (VM Storage in Files).</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {presets.map((p) => (
                <button
                  key={p.id}
                  onClick={() => pick(p)}
                  className="flex flex-col items-start gap-3 rounded-[18px] bg-white/[0.05] p-4 text-left shadow-[inset_0_1px_0_rgb(255_255_255/.06)] transition hover:bg-white/[0.09]"
                >
                  <img src={logo(p.id)} alt="" className="h-10 w-10" />
                  <div>
                    <div className="text-[14px] font-semibold">{p.name}</div>
                    <div className="text-[12px] leading-snug text-ink-faint">{p.description}</div>
                  </div>
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <button onClick={() => setPreset(null)} className="mb-4 flex items-center gap-1.5 text-[13px] text-ink-dim hover:text-ink">
              <ArrowLeft size={14} /> All systems
            </button>
            <div className="mb-6 flex items-center gap-4">
              <img src={logo(preset.id)} alt="" className="h-12 w-12" />
              <div>
                <h2 className="text-[20px] font-semibold">{preset.name}</h2>
                <div className="text-[12.5px] text-ink-dim">{preset.description}</div>
              </div>
            </div>
            <label className="mb-5 block">
              <span className="mb-1.5 block text-[12px] text-ink-dim">Name</span>
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 31) })}
                className="h-10 w-full rounded-xl bg-white/[0.07] px-3.5 text-[14px] outline-none focus:ring-2 focus:ring-accent/60"
              />
            </label>
            <Slider icon={<Cpu size={14} />} label="Processor" value={form.cpus} min={1} max={maxCpu} unit="vCPU" onChange={(cpus) => setForm({ ...form, cpus })} />
            <Slider icon={<MemoryStick size={14} />} label="Memory" value={form.memoryGB} min={1} max={maxMem} unit="GB" onChange={(memoryGB) => setForm({ ...form, memoryGB })} />
            <Slider icon={<HardDrive size={14} />} label="Disk" value={form.diskGB} min={16} max={512} step={8} unit="GB" onChange={(diskGB) => setForm({ ...form, diskGB })} />
            {preset.family !== "haos" && (
              <label className="mb-5 block">
                <span className="mb-1.5 block text-[12px] text-ink-dim">Installer</span>
                <select
                  value={form.iso}
                  onChange={(e) => setForm({ ...form, iso: e.target.value })}
                  className="h-10 w-full rounded-xl bg-white/[0.07] px-3 text-[13.5px] outline-none focus:ring-2 focus:ring-accent/60"
                >
                  {preset.id !== "custom" && (
                    <option value="" className="bg-[#1a1d2b]">
                      Download the latest {preset.name} automatically
                    </option>
                  )}
                  {preset.id === "custom" && (
                    <option value="" className="bg-[#1a1d2b]">
                      Choose an ISO…
                    </option>
                  )}
                  {isos.map((i) => (
                    <option key={i.name} value={i.name} className="bg-[#1a1d2b]">
                      {i.name} ({bytes(i.size)})
                    </option>
                  ))}
                </select>
                <span className="mt-1.5 block text-[11.5px] text-ink-faint">
                  ISOs live in Files › VM Storage › isos.{preset.family === "windows" ? " If Microsoft blocks the automatic download, put a Windows 11 ISO there and pick it here." : ""}
                </span>
              </label>
            )}
            {preset.family === "windows" && (
              <p className="mb-5 rounded-xl bg-white/[0.05] px-3.5 py-2.5 text-[12px] text-ink-dim">
                Secure Boot and a TPM 2.0 are set up for you. The VirtIO driver disc is attached as a second CD for after the install.
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button variant="primary" className="rounded-full px-5" disabled={busy || !form.name || (preset.id === "custom" && !form.iso)} onClick={create}>
                Create {form.name}
              </Button>
            </div>
          </>
        )}
      </motion.div>
    </motion.div>
  );
}

function Slider({ icon, label, value, min, max, step = 1, unit, onChange }: { icon: React.ReactNode; label: string; value: number; min: number; max: number; step?: number; unit: string; onChange: (v: number) => void }) {
  return (
    <label className="mb-5 block">
      <span className="mb-1.5 flex items-center gap-2 text-[12px] text-ink-dim">
        {icon} {label}
        <span className="ml-auto text-[13px] font-semibold text-ink tabular-nums">
          {value} {unit}
        </span>
      </span>
      <input type="range" min={min} max={max} step={step} value={Math.min(value, max)} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-[var(--color-accent)]" />
    </label>
  );
}
