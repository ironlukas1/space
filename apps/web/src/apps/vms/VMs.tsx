import { ArrowLeft, ChevronDown, Cpu, HardDrive, MemoryStick, Monitor, Play, Plus, Power, Sparkles, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { bytes } from "../../lib/format";
import { useNotify } from "../../lib/notify";
import { useWm } from "../../wm/store";
import { Button } from "../ui";
import { RetroComputer } from "./Retro";
import { osStyle, STATE_LABEL, vmAction, type CatalogOs, type CatalogVariant, type HostCap, type Job, type Vm } from "./types";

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
          <div className="text-[12px] text-ink-faint">
            {data ? `${data.vms.filter((v) => v.state === "running").length} running · ${data.vms.length} total` : "…"}
          </div>
        </div>
        <Button variant="primary" className="ml-auto rounded-full px-4" onClick={() => setWizard(true)}>
          <Plus size={15} /> New VM
        </Button>
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-5 pb-5">
        {error && <div className="rounded-xl bg-bad/10 px-4 py-3 text-[13px] text-bad">{error}</div>}
        {data && data.vms.length === 0 && data.jobs.length === 0 && !error && (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <RetroComputer logo="/icons/qemu.svg" color="#8b9cff" size={96} />
            <div className="text-[16px] font-semibold">No virtual machines yet</div>
            <div className="max-w-[360px] text-[13px] text-ink-dim">
              Ubuntu, Windows 11, Fedora, Arch, NixOS, Bedrock, FreeBSD, Haiku, TempleOS and more. space downloads the installer for you.
            </div>
            <Button variant="primary" className="mt-2 rounded-full px-5" onClick={() => setWizard(true)}>
              <Plus size={15} /> New VM
            </Button>
          </div>
        )}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4">
          {data?.jobs.map((j) => (
            <JobCard key={`job-${j.vm}`} job={j} />
          ))}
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
                    <RetroComputer logo={osStyle(vm.preset)[0]} color={osStyle(vm.preset)[1]} size={96} dim />
                  </div>
                )}
                <span className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity group-hover:opacity-100">
                  <span className="flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 text-[13px] font-medium backdrop-blur">
                    <Monitor size={15} /> Open console
                  </span>
                </span>
              </button>
              <div className="flex items-center gap-3 p-3.5">
                <RetroComputer logo={osStyle(vm.preset)[0]} color={osStyle(vm.preset)[1]} size={40} dim={vm.state !== "running"} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[14px] font-semibold">{vm.name}</span>
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${vm.state === "running" ? "bg-good" : vm.state === "paused" ? "bg-warn" : "bg-white/25"}`}
                    />
                    <span className="shrink-0 text-[12px] text-ink-dim">{STATE_LABEL[vm.state] ?? vm.state}</span>
                  </div>
                  <div className="truncate text-[11.5px] text-ink-faint tabular-nums">
                    {vm.cpus} vCPU · {Math.round(vm.memory / 1024 ** 3)} GB
                    {vm.ip ? ` · ${vm.ip}` : ""}
                    {vm.cpu != null ? ` · ${vm.cpu.toFixed(0)}% CPU` : ""}
                  </div>
                </div>
                {vm.state === "running" ? (
                  <button
                    title="Shut down"
                    onClick={() => run(vm.name, "shutdown", "shutting down")}
                    className="flex h-8 w-8 items-center justify-center rounded-full text-ink-dim hover:bg-white/10 hover:text-ink"
                  >
                    <Power size={15} />
                  </button>
                ) : (
                  <button
                    title="Start"
                    onClick={() => run(vm.name, "start", "starting")}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-ink hover:bg-white/20"
                  >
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
                <motion.div
                  className="h-full w-1/3 rounded-full bg-accent/80"
                  animate={{ x: ["-100%", "300%"] }}
                  transition={{ repeat: Infinity, duration: 1.3, ease: "easeInOut" }}
                />
              )}
            </div>
          </>
        )}
      </div>
      <div className="text-[11px] text-ink-faint">started {new Date(job.started).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</div>
    </div>
  );
}

const GROUPS: [CatalogOs["group"], string][] = [
  ["popular", "Popular"],
  ["more", "More"],
  ["retro", "Retro & niche"],
];

const gb = (n: number | null) => (n == null ? null : n >= 1e9 ? `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 2)} GB` : `${Math.round(n / 1e6)} MB`);

function Wizard({ onClose }: { onClose: () => void }) {
  const [catalog, setCatalog] = useState<CatalogOs[] | null>(null);
  const [host, setHost] = useState<HostCap | null>(null);
  const [pick, setPick] = useState<{ os: CatalogOs; variant: CatalogVariant } | null>(null);
  const picked = useRef(pick);
  picked.current = pick;

  useEffect(() => {
    let n = 0;
    const load = () =>
      api.get<CatalogOs[]>("/vms/catalog").then((c) => {
        setCatalog(c);
        if (n++ < 8 && c.some((o) => o.id !== "custom" && o.variants.some((v) => v.version == null && !v.error))) setTimeout(load, 2000);
      });
    load();
    api
      .get<HostCap>("/vms/host")
      .then(setHost)
      .catch(() => {});
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && (picked.current ? setPick(null) : onClose());
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 z-10 flex flex-col bg-[#0d0f16]">
      <div className="flex shrink-0 items-center gap-3 px-6 pt-5 pb-3">
        <RetroComputer logo="/icons/qemu.svg" color="#8b9cff" size={44} />
        <div>
          <div className="text-[17px] font-semibold">{pick ? pick.os.name : "Machines"}</div>
          <div className="text-[12.5px] text-ink-dim">{pick ? (pick.variant.version ?? pick.os.tagline) : "Run operating systems on max"}</div>
        </div>
        {pick && (
          <Button variant="ghost" className="ml-4 rounded-full" onClick={() => setPick(null)}>
            <ArrowLeft size={14} /> All systems
          </Button>
        )}
        <button
          onClick={onClose}
          className="ml-auto flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-ink-dim hover:bg-white/20 hover:text-ink"
        >
          <X size={15} />
        </button>
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-6 pb-8">
        {pick ? (
          <Configure key="configure" os={pick.os} variant={pick.variant} host={host} onDone={onClose} />
        ) : (
          <motion.div key="catalog" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            {!catalog && <div className="py-10 text-center text-[13px] text-ink-faint">Loading systems…</div>}
            {catalog &&
              GROUPS.map(([g, title]) => (
                <section key={g} className="mb-8">
                  <h3 className="mb-3 text-[18px] font-semibold">{title}</h3>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(196px,1fr))] gap-4">
                    {catalog
                      .filter((o) => o.group === g)
                      .map((os) => (
                        <OsCard key={os.id} os={os} onPick={(variant) => setPick({ os, variant })} />
                      ))}
                  </div>
                </section>
              ))}
          </motion.div>
        )}
      </div>
    </motion.div>
  );
}

function OsCard({ os, onPick }: { os: CatalogOs; onPick: (v: CatalogVariant) => void }) {
  const [menu, setMenu] = useState(false);
  const first = os.variants[0];
  const many = os.variants.length > 1;
  const subtitle = os.id === "custom" ? os.tagline : (first.version ?? (first.error ? "Unavailable right now" : "Checking latest version…"));
  return (
    <div
      className="group relative flex flex-col items-center overflow-visible rounded-[26px] px-4 pt-6 pb-4 shadow-[inset_0_1px_0_rgb(255_255_255/.07),inset_0_0_0_1px_rgb(255_255_255/.05)] transition-colors hover:bg-white/[0.035]"
      style={{ background: `radial-gradient(120% 70% at 50% 0%, ${os.color}1f, transparent 60%), rgb(255 255 255 / .025)` }}
    >
      <motion.div whileHover={{ y: -3, scale: 1.03 }} transition={{ type: "spring", stiffness: 300, damping: 20 }}>
        <RetroComputer logo={os.logo} color={os.color} size={108} />
      </motion.div>
      <div className="mt-3 text-[17px] font-semibold">{os.name}</div>
      <div className="mb-3 h-[18px] max-w-full truncate text-[12.5px] text-ink-faint" title={first.error ?? undefined}>
        {subtitle}
      </div>
      <button
        onClick={() => (many ? setMenu((v) => !v) : onPick(first))}
        className="flex h-9 w-full items-center rounded-full bg-white/[0.08] pr-2 pl-4 text-[13px] font-medium text-ink/90 shadow-[inset_0_1px_0_rgb(255_255_255/.1)] transition-colors hover:bg-white/[0.14]"
      >
        Create machine
        {many ? (
          <ChevronDown size={15} className={`ml-auto text-ink-dim transition-transform ${menu ? "rotate-180" : ""}`} />
        ) : (
          gb(first.size) && <span className="ml-auto rounded-full bg-black/25 px-2 py-0.5 text-[11px] text-ink-dim tabular-nums">{gb(first.size)}</span>
        )}
      </button>
      <AnimatePresence>
        {menu && (
          <motion.div
            initial={{ opacity: 0, y: -4, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.1 } }}
            className="glass-menu absolute top-[calc(100%-8px)] right-3 left-3 z-20 rounded-[16px] p-1.5"
            onMouseLeave={() => setMenu(false)}
          >
            {os.variants.map((v) => (
              <button
                key={v.id}
                disabled={!!v.error}
                onClick={() => {
                  setMenu(false);
                  onPick(v);
                }}
                className="flex w-full items-center gap-2 rounded-[11px] px-2.5 py-2 text-left hover:bg-white/[0.1] disabled:opacity-40"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium">{v.name}</div>
                  <div className="truncate text-[11px] text-ink-faint">{v.error ? "Unavailable right now" : (v.version ?? "…")}</div>
                </div>
                {gb(v.size) && <span className="text-[11px] text-ink-dim tabular-nums">{gb(v.size)}</span>}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Configure({ os, variant, host, onDone }: { os: CatalogOs; variant: CatalogVariant; host: HostCap | null; onDone: () => void }) {
  const toast = useNotify((s) => s.toast);
  const base = os.id === "windows11" ? "windows" : os.id === "custom" ? "vm" : os.id;
  const [form, setForm] = useState({
    name: `${base}-${Math.random().toString(36).slice(2, 5)}`,
    ...variant.defaults,
    iso: "",
    user: "luke",
    password: Math.random().toString(36).slice(2, 8) + Math.random().toString(36).slice(2, 8),
  });
  const [busy, setBusy] = useState(false);
  const maxCpu = Math.max(2, Math.min(16, host?.cpus ?? 16));
  const maxMem = Math.max(2, Math.min(48, Math.floor((host?.memory ?? 64 * 1024 ** 3) / 1024 ** 3) - 8));
  const isos = host?.isos ?? [];
  const usesIso = !variant.cloud && os.id !== "haos";
  const needsIso = os.id === "custom" || (usesIso && !!variant.error);

  const create = async () => {
    setBusy(true);
    try {
      await api.post("/vms", {
        name: form.name,
        os: os.id,
        variant: variant.id,
        cpus: form.cpus,
        memoryGB: form.memoryGB,
        diskGB: form.diskGB,
        iso: form.iso || null,
        user: form.user,
        password: form.password,
      });
      toast({
        title: `Creating ${form.name}`,
        body: variant.cloud ? `Log in as ${form.user} once it's up.` : "Downloading the installer first if needed.",
        level: "info",
      });
      onDone();
    } catch (e) {
      toast({ title: "Couldn't create the VM", body: (e as Error).message, level: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.div
      key="configure"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      className="mx-auto grid max-w-[880px] grid-cols-1 gap-8 pt-4 md:grid-cols-[240px_1fr]"
    >
      <div className="flex flex-col items-center text-center">
        <RetroComputer logo={os.logo} color={os.color} size={180} />
        <div className="mt-4 text-[22px] font-semibold">{os.name}</div>
        <div className="text-[13px] text-ink-dim">{variant.name}</div>
        <div className="mt-1 text-[12px] text-ink-faint">{variant.version ?? os.tagline}</div>
        {gb(variant.size) && <div className="mt-2 rounded-full bg-white/[0.07] px-3 py-1 text-[11.5px] text-ink-dim">{gb(variant.size)} download</div>}
      </div>
      <div className="rounded-[22px] bg-white/[0.04] p-5 shadow-[inset_0_1px_0_rgb(255_255_255/.07),inset_0_0_0_1px_rgb(255_255_255/.05)]">
        <label className="mb-5 block">
          <span className="mb-1.5 block text-[12px] text-ink-dim">Name</span>
          <input
            value={form.name}
            onChange={(e) =>
              setForm({
                ...form,
                name: e.target.value
                  .toLowerCase()
                  .replace(/[^a-z0-9-]/g, "-")
                  .slice(0, 31),
              })
            }
            className="h-10 w-full rounded-xl bg-white/[0.07] px-3.5 text-[14px] outline-none focus:ring-2 focus:ring-accent/60"
          />
        </label>
        <Slider icon={<Cpu size={14} />} label="Processor" value={form.cpus} min={1} max={maxCpu} unit="vCPU" onChange={(cpus) => setForm({ ...form, cpus })} />
        <Slider
          icon={<MemoryStick size={14} />}
          label="Memory"
          value={form.memoryGB}
          min={1}
          max={maxMem}
          unit="GB"
          onChange={(memoryGB) => setForm({ ...form, memoryGB })}
        />
        <Slider
          icon={<HardDrive size={14} />}
          label="Disk"
          value={form.diskGB}
          min={2}
          max={512}
          step={form.diskGB < 16 ? 1 : 8}
          unit="GB"
          onChange={(diskGB) => setForm({ ...form, diskGB })}
        />
        {usesIso && (
          <label className="mb-5 block">
            <span className="mb-1.5 block text-[12px] text-ink-dim">Installer</span>
            {variant.error && (
              <span className="mb-2 block rounded-xl bg-warn/10 px-3 py-2 text-[12px] text-warn">
                The automatic download isn't available right now ({variant.error}). Put the installer in Files › VM Storage › isos and pick it here.
              </span>
            )}
            <select
              value={form.iso}
              onChange={(e) => setForm({ ...form, iso: e.target.value })}
              className="h-10 w-full rounded-xl bg-white/[0.07] px-3 text-[13.5px] outline-none focus:ring-2 focus:ring-accent/60"
            >
              <option value="" className="bg-[#1a1d2b]">
                {needsIso ? "Choose an ISO…" : `Download ${variant.version ?? `the latest ${os.name}`} automatically`}
              </option>
              {isos.map((i) => (
                <option key={i.name} value={i.name} className="bg-[#1a1d2b]">
                  {i.name} ({gb(i.size)})
                </option>
              ))}
            </select>
            <span className="mt-1.5 block text-[11.5px] text-ink-faint">
              Downloads are kept in Files › VM Storage › isos, so the next machine starts faster.
            </span>
          </label>
        )}
        {variant.cloud && (
          <div className="mb-5 grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1.5 block text-[12px] text-ink-dim">Username</span>
              <input
                value={form.user}
                onChange={(e) =>
                  setForm({
                    ...form,
                    user: e.target.value
                      .toLowerCase()
                      .replace(/[^a-z0-9_-]/g, "")
                      .slice(0, 31),
                  })
                }
                className="h-10 w-full rounded-xl bg-white/[0.07] px-3.5 text-[14px] outline-none focus:ring-2 focus:ring-accent/60"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[12px] text-ink-dim">Password</span>
              <input
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                className="h-10 w-full rounded-xl bg-white/[0.07] px-3.5 font-mono text-[13px] outline-none select-text focus:ring-2 focus:ring-accent/60"
              />
            </label>
            <p className="col-span-2 text-[11.5px] text-ink-faint">
              {variant.cloud === "bedrock"
                ? "Boots Debian, then converts it to Bedrock Linux on first boot (a few minutes) and restarts. Then add more distros with brl fetch."
                : "A ready-made system: no installer, it's up in about a minute."}{" "}
              The password is also shown in the VM's settings.
            </p>
          </div>
        )}
        {os.family === "windows" && (
          <p className="mb-5 rounded-xl bg-white/[0.05] px-3.5 py-2.5 text-[12px] text-ink-dim">
            Secure Boot and a TPM 2.0 are set up for you. The VirtIO driver disc is attached as a second CD for after the install.
          </p>
        )}
        {host?.gl &&
          ["ubuntu", "fedora", "mint", "arch", "cachyos", "omarchy", "nixos", "kali", "opensuse", "custom"].includes(os.id) &&
          variant.defaults.memoryGB >= 6 && (
            <p className="mb-5 flex items-center gap-2 rounded-xl bg-accent/10 px-3.5 py-2.5 text-[12px] text-ink/90">
              <Sparkles size={14} className="shrink-0 text-accent" /> 3D acceleration on max's Intel GPU is switched on, so the desktop stays smooth.
            </p>
          )}
        <div className="flex justify-end">
          <Button
            variant="primary"
            className="h-10 rounded-full px-6 text-[14px]"
            disabled={busy || !form.name || (needsIso && !form.iso)}
            onClick={create}
          >
            Create {form.name}
          </Button>
        </div>
      </div>
    </motion.div>
  );
}

function Slider({
  icon,
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  onChange,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="mb-5 block">
      <span className="mb-1.5 flex items-center gap-2 text-[12px] text-ink-dim">
        {icon} {label}
        <span className="ml-auto text-[13px] font-semibold text-ink tabular-nums">
          {value} {unit}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={Math.min(value, max)}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-[var(--color-accent)]"
      />
    </label>
  );
}
