import { chownSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { config, hostCommand } from "./config";
import { notify } from "./notifications";

const VM_DIR = process.env.SPACE_VM_DIR ?? "/mnt/models2/vms";
export const DIRS = { disks: join(VM_DIR, "disks"), isos: join(VM_DIR, "isos"), work: join(VM_DIR, ".space") };
const HOST_ROOT = config.hostExec === "nsenter" ? "/proc/1/root" : "";
const NAME = /^[a-z0-9][a-z0-9-]{0,30}$/;

export function vmsAvailable() {
  return existsSync(VM_DIR);
}

async function host(argv: string[], timeoutMs = 120_000) {
  const proc = Bun.spawn(hostCommand(argv), { stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => proc.kill(), timeoutMs);
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  clearTimeout(timer);
  return { code, stdout, stderr };
}

async function virsh(...args: string[]) {
  const r = await host(["virsh", "-c", "qemu:///system", ...args]);
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).replace(/^error: /gm, "").trim() || `virsh ${args[0]} failed`);
  return r.stdout;
}

async function hostOk(argv: string[], timeoutMs?: number) {
  const r = await host(argv, timeoutMs);
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || `${argv[0]} failed`);
  return r.stdout;
}

function checkName(name: string) {
  if (!NAME.test(name)) throw new Error("Names use lowercase letters, digits and dashes (max 31)");
}

// ---------- presets ----------

type Family = "linux" | "windows" | "haos";
export type Preset = {
  id: string;
  name: string;
  family: Family;
  description: string;
  defaults: { cpus: number; memoryGB: number; diskGB: number };
  resolve?: () => Promise<{ url: string; file: string }>;
};

async function listing(url: string): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.text();
}

function newest(names: string[]) {
  return names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);
}

async function ubuntu(kind: "live-server" | "desktop") {
  const index = await listing("https://releases.ubuntu.com/");
  const lts = newest([...index.matchAll(/href="(\d{2}\.04(?:\.\d+)?)\/"/g)].map((m) => m[1]))!;
  const dir = `https://releases.ubuntu.com/${lts}/`;
  const html = await listing(dir);
  const file = newest([...html.matchAll(new RegExp(`href="(ubuntu-[\\d.]+-${kind}-amd64\\.iso)"`, "g"))].map((m) => m[1]));
  if (!file) throw new Error(`No Ubuntu ${kind} ISO found in ${dir}`);
  return { url: dir + file, file };
}

export const PRESETS: Preset[] = [
  {
    id: "ubuntu-server",
    name: "Ubuntu Server",
    family: "linux",
    description: "Latest LTS, no desktop",
    defaults: { cpus: 2, memoryGB: 4, diskGB: 32 },
    resolve: () => ubuntu("live-server"),
  },
  {
    id: "ubuntu-desktop",
    name: "Ubuntu Desktop",
    family: "linux",
    description: "Latest LTS with GNOME",
    defaults: { cpus: 4, memoryGB: 8, diskGB: 64 },
    resolve: () => ubuntu("desktop"),
  },
  {
    id: "debian",
    name: "Debian",
    family: "linux",
    description: "Stable, network installer",
    defaults: { cpus: 2, memoryGB: 4, diskGB: 32 },
    resolve: async () => {
      const dir = "https://cdimage.debian.org/debian-cd/current/amd64/iso-cd/";
      const file = newest([...(await listing(dir)).matchAll(/href="(debian-[\d.]+-amd64-netinst\.iso)"/g)].map((m) => m[1]));
      if (!file) throw new Error("No Debian netinst ISO found");
      return { url: dir + file, file };
    },
  },
  {
    id: "fedora",
    name: "Fedora Workstation",
    family: "linux",
    description: "Latest release, live installer",
    defaults: { cpus: 4, memoryGB: 8, diskGB: 64 },
    resolve: async () => {
      const root = "https://dl.fedoraproject.org/pub/fedora/linux/releases/";
      const versions = [...(await listing(root)).matchAll(/href="(\d+)\/"/g)].map((m) => Number(m[1])).sort((a, b) => b - a);
      for (const v of versions.slice(0, 3)) {
        const dir = `${root}${v}/Workstation/x86_64/iso/`;
        try {
          const file = [...(await listing(dir)).matchAll(/href="(Fedora-Workstation-Live-[^"]+\.iso)"/g)].map((m) => m[1])[0];
          if (file) return { url: dir + file, file };
        } catch {}
      }
      throw new Error("No Fedora Workstation ISO found");
    },
  },
  {
    id: "haos",
    name: "Home Assistant OS",
    family: "haos",
    description: "Ready-made disk image, boots straight in",
    defaults: { cpus: 2, memoryGB: 4, diskGB: 32 },
    resolve: async () => {
      const res = await fetch("https://api.github.com/repos/home-assistant/operating-system/releases/latest", { signal: AbortSignal.timeout(15_000) });
      const rel = (await res.json()) as { assets: { name: string; browser_download_url: string }[] };
      const asset = rel.assets?.find((a) => /^haos_ova-[\d.]+\.qcow2\.xz$/.test(a.name));
      if (!asset) throw new Error("No HAOS qcow2 image in the latest release");
      return { url: asset.browser_download_url, file: asset.name };
    },
  },
  {
    id: "windows11",
    name: "Windows 11",
    family: "windows",
    description: "UEFI, Secure Boot and TPM 2.0; ISO fetched from Microsoft",
    defaults: { cpus: 4, memoryGB: 8, diskGB: 80 },
    resolve: windowsIso,
  },
  {
    id: "custom",
    name: "Other ISO",
    family: "linux",
    description: "Any ISO from VM Storage › isos",
    defaults: { cpus: 2, memoryGB: 4, diskGB: 32 },
  },
];

async function windowsIso(): Promise<{ url: string; file: string }> {
  const page = "https://www.microsoft.com/en-us/software-download/windows11";
  const ua = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";
  const html = await (await fetch(page, { headers: { "user-agent": ua }, signal: AbortSignal.timeout(20_000) })).text();
  const edition = html.match(/<option value="(\d+)">Windows 11/)?.[1];
  if (!edition) throw new Error("Microsoft's download page changed; download the ISO yourself");
  const session = crypto.randomUUID();
  const instance = "560dc9f3-1aa5-4a2f-b63c-9e18f8d0e175";
  await fetch(`https://vlscppe.microsoft.com/tags?org_id=y6jn8c31&session_id=${session}`, { headers: { "user-agent": ua } }).catch(() => {});
  const mdt = await (await fetch(`https://ov-df.microsoft.com/mdt.js?instanceId=${instance}&PageId=si&session_id=${session}`, { headers: { "user-agent": ua, referer: page } })).text();
  const w = mdt.match(/[?&]w=([A-F0-9]+)/)?.[1];
  const rticks = mdt.match(/rticks="?\+?(\d+)/)?.[1];
  if (w && rticks)
    await fetch(`https://ov-df.microsoft.com/?session_id=${session}&CustomerId=${instance}&PageId=si&w=${w}&mdt=${Date.now()}&rticks=${rticks}`, { headers: { "user-agent": ua, referer: page } }).catch(() => {});
  const api = "https://www.microsoft.com/software-download-connector/api";
  const json = async (res: Response) => {
    const body = await res.json();
    return typeof body === "string" ? JSON.parse(body) : body;
  };
  const headers = { "user-agent": ua, referer: page, accept: "application/json" };
  const skus = (await json(
    await fetch(`${api}/getskuinformationbyproductedition?profile=606624d44113&ProductEditionId=${edition}&SKU=undefined&friendlyFileName=undefined&Locale=en-US&sessionID=${session}`, { headers }),
  )) as { Skus?: { Id: string; Language: string }[] };
  const sku = skus.Skus?.find((s) => s.Language === "English") ?? skus.Skus?.find((s) => s.Language.startsWith("English"));
  if (!sku) throw new Error("Microsoft didn't offer an English Windows 11 download");
  const links = (await json(
    await fetch(`${api}/GetProductDownloadLinksBySku?profile=606624d44113&ProductEditionId=undefined&SKU=${sku.Id}&friendlyFileName=undefined&Locale=en-US&sessionID=${session}`, { headers }),
  )) as { ProductDownloadOptions?: { Uri: string; DownloadType: number }[]; Errors?: { Value: string }[]; ValidationContainer?: { Errors?: { Value: string }[] } };
  const link = links.ProductDownloadOptions?.find((o) => /x64/i.test(o.Uri))?.Uri;
  const why = links.Errors?.[0]?.Value ?? links.ValidationContainer?.Errors?.[0]?.Value;
  if (!link) throw new Error(`Microsoft refused the automatic download${why ? ` (${why.slice(0, 120)})` : ""}. Download the Windows 11 ISO in your browser and drop it into VM Storage › isos.`);
  const file = basename(new URL(link).pathname) || "Win11_x64.iso";
  return { url: link, file };
}

const VIRTIO_WIN = { url: "https://fedorapeople.org/groups/virt/virtio-win/direct-downloads/stable-virtio/virtio-win.iso", file: "virtio-win.iso" };

// ---------- jobs ----------

export type Job = { vm: string; step: string; progress: number | null; error: string | null; done: boolean; started: number };
const jobs = new Map<string, Job>();

export function jobFor(vm: string) {
  return jobs.get(vm) ?? null;
}

const downloads = new Map<string, Promise<void>>();

async function download(url: string, dest: string, onProgress: (p: number | null) => void) {
  if (existsSync(dest)) return;
  const running = downloads.get(dest);
  if (running) return running;
  const job = (async () => {
    const part = `${dest}.part`;
    const res = await fetch(url, { headers: { "user-agent": "space-vm/1" } });
    if (!res.ok || !res.body) throw new Error(`Download failed: ${res.status} ${url}`);
    const total = Number(res.headers.get("content-length")) || 0;
    const writer = Bun.file(part).writer();
    let done = 0;
    let last = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      writer.write(chunk);
      done += chunk.length;
      if (Date.now() - last > 500) {
        last = Date.now();
        onProgress(total ? done / total : null);
        await writer.flush();
      }
    }
    await writer.end();
    if (total && statSync(part).size !== total) throw new Error("Download was cut short");
    renameSync(part, dest);
    try {
      chownSync(dest, config.fileOwner.uid, config.fileOwner.gid);
    } catch {}
  })().finally(() => downloads.delete(dest));
  downloads.set(dest, job);
  return job;
}

// ---------- domain XML ----------

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/'/g, "&apos;");

function domainXml(o: { name: string; preset: Preset; cpus: number; memoryGB: number; disk: string; iso: string | null; extraIso: string | null; secureBoot: boolean; tpm: boolean }) {
  const win = o.preset.family === "windows";
  const mem = Math.round(o.memoryGB * 1024 * 1024);
  const diskBus = win ? "sata" : "virtio";
  const cdroms = [o.iso, o.extraIso]
    .filter(Boolean)
    .map(
      (iso, i) => `    <disk type='file' device='cdrom'>
      <driver name='qemu' type='raw'/>
      <source file='${esc(iso!)}'/>
      <target dev='sd${String.fromCharCode(98 + i)}' bus='sata'/>
      <readonly/>
    </disk>`,
    )
    .join("\n");
  return `<domain type='kvm'>
  <name>${esc(o.name)}</name>
  <metadata>
    <space:vm xmlns:space='https://space.example.com/vm/1'>
      <space:preset>${esc(o.preset.id)}</space:preset>
      <space:created>${new Date().toISOString()}</space:created>
    </space:vm>
  </metadata>
  <memory unit='KiB'>${mem}</memory>
  <currentMemory unit='KiB'>${mem}</currentMemory>
  <vcpu placement='static'>${o.cpus}</vcpu>
  <os>
    <type arch='x86_64' machine='q35'>hvm</type>
    <loader readonly='yes' secure='${o.secureBoot ? "yes" : "no"}' type='pflash'>/usr/share/OVMF/${o.secureBoot ? "OVMF_CODE_4M.ms.fd" : "OVMF_CODE_4M.fd"}</loader>
    <nvram template='/usr/share/OVMF/${o.secureBoot ? "OVMF_VARS_4M.ms.fd" : "OVMF_VARS_4M.fd"}'/>
    <boot dev='hd'/>
    <boot dev='cdrom'/>
    <bootmenu enable='no'/>
  </os>
  <features>
    <acpi/>
    <apic/>
    <smm state='on'/>${
      win
        ? `
    <hyperv mode='custom'>
      <relaxed state='on'/>
      <vapic state='on'/>
      <spinlocks state='on' retries='8191'/>
      <vpindex state='on'/>
      <synic state='on'/>
      <stimer state='on'/>
      <frequencies state='on'/>
    </hyperv>`
        : ""
    }
  </features>
  <cpu mode='host-model' check='partial'>
    <topology sockets='1' dies='1' cores='${o.cpus}' threads='1'/>
  </cpu>
  <clock offset='${win ? "localtime" : "utc"}'>
    <timer name='rtc' tickpolicy='catchup'/>
    <timer name='pit' tickpolicy='delay'/>
    <timer name='hpet' present='no'/>${win ? "\n    <timer name='hypervclock' present='yes'/>" : ""}
  </clock>
  <on_poweroff>destroy</on_poweroff>
  <on_reboot>restart</on_reboot>
  <on_crash>destroy</on_crash>
  <pm>
    <suspend-to-mem enabled='no'/>
    <suspend-to-disk enabled='no'/>
  </pm>
  <devices>
    <disk type='file' device='disk'>
      <driver name='qemu' type='qcow2' discard='unmap'/>
      <source file='${esc(o.disk)}'/>
      <target dev='${diskBus === "virtio" ? "vda" : "sda"}' bus='${diskBus}'/>
    </disk>
${cdroms}
    <controller type='usb' model='qemu-xhci' ports='15'/>
    <interface type='network'>
      <source network='default'/>
      <model type='${win ? "e1000e" : "virtio"}'/>
    </interface>
    <channel type='unix'>
      <target type='virtio' name='org.qemu.guest_agent.0'/>
    </channel>
    <serial type='pty'>
      <target type='isa-serial' port='0'/>
    </serial>
    <console type='pty'>
      <target type='serial' port='0'/>
    </console>
    <input type='tablet' bus='usb'/>
    <input type='keyboard' bus='ps2'/>
    <graphics type='vnc'>
      <listen type='socket'/>
    </graphics>
    <video>
      <model type='${win ? "bochs" : "virtio"}' heads='1' primary='yes'/>
    </video>${
      o.tpm
        ? `
    <tpm model='tpm-crb'>
      <backend type='emulator' version='2.0'/>
    </tpm>`
        : ""
    }
    <memballoon model='virtio'/>
    <rng model='virtio'>
      <backend model='random'>/dev/urandom</backend>
    </rng>
  </devices>
</domain>
`;
}

// ---------- create / delete ----------

export type CreateRequest = { name: string; preset: string; cpus: number; memoryGB: number; diskGB: number; iso?: string | null };

export async function createVm(req: CreateRequest) {
  checkName(req.name);
  const preset = PRESETS.find((p) => p.id === req.preset);
  if (!preset) throw new Error("Unknown OS");
  const existing = await listNames();
  if (existing.includes(req.name)) throw new Error(`${req.name} already exists`);
  if (jobs.get(req.name) && !jobs.get(req.name)!.done) throw new Error(`${req.name} is already being created`);
  const cpus = Math.max(1, Math.min(16, Math.round(req.cpus)));
  const memoryGB = Math.max(1, Math.min(48, req.memoryGB));
  const diskGB = Math.max(8, Math.min(1024, Math.round(req.diskGB)));
  if (req.iso && (req.iso.includes("/") || !existsSync(join(DIRS.isos, req.iso)))) throw new Error("That ISO isn't in VM Storage › isos");
  if (preset.id === "custom" && !req.iso) throw new Error("Pick an ISO");

  const job: Job = { vm: req.name, step: "Preparing", progress: null, error: null, done: false, started: Date.now() };
  jobs.set(req.name, job);
  (async () => {
    for (const d of Object.values(DIRS)) mkdirSync(d, { recursive: true });
    const disk = join(DIRS.disks, `${req.name}.qcow2`);
    let iso: string | null = req.iso ? join(DIRS.isos, req.iso) : null;
    let extraIso: string | null = null;
    if (preset.family === "haos") {
      job.step = "Finding the latest Home Assistant OS";
      const src = await preset.resolve!();
      const xz = join(DIRS.isos, src.file);
      job.step = "Downloading Home Assistant OS";
      await download(src.url, xz, (p) => (job.progress = p));
      job.step = "Unpacking the disk image";
      job.progress = null;
      const raw = join(DIRS.disks, `${req.name}.unpacking.qcow2`);
      await hostOk(["sh", "-c", `xz -dc -T0 '${xz}' > '${raw}'`], 900_000);
      renameSync(raw, disk);
      await hostOk(["qemu-img", "resize", "-q", disk, `${diskGB}G`]);
    } else {
      if (!iso && preset.resolve) {
        job.step = `Finding the latest ${preset.name}`;
        const src = await preset.resolve();
        iso = join(DIRS.isos, src.file);
        job.step = `Downloading ${preset.name}`;
        await download(src.url, iso, (p) => (job.progress = p));
      }
      if (preset.family === "windows") {
        job.step = "Downloading VirtIO drivers";
        job.progress = null;
        extraIso = join(DIRS.isos, VIRTIO_WIN.file);
        await download(VIRTIO_WIN.url, extraIso, (p) => (job.progress = p)).catch(() => (extraIso = null));
      }
      job.step = "Creating the disk";
      job.progress = null;
      if (existsSync(disk)) throw new Error(`${disk} already exists`);
      await hostOk(["qemu-img", "create", "-q", "-f", "qcow2", "-o", "preallocation=metadata", disk, `${diskGB}G`]);
    }
    job.step = "Setting up the machine";
    const win = preset.family === "windows";
    const xml = domainXml({ name: req.name, preset, cpus, memoryGB, disk, iso, extraIso, secureBoot: win, tpm: win });
    const xmlPath = join(DIRS.work, `${req.name}.xml`);
    writeFileSync(xmlPath, xml);
    await virsh("define", xmlPath);
    rmSync(xmlPath, { force: true });
    job.step = "Starting";
    await virsh("start", req.name);
    if (win) {
      job.step = "Booting the installer";
      for (let i = 0; i < 10; i++) {
        await Bun.sleep(1500);
        await virsh("send-key", req.name, "KEY_SPACE").catch(() => {});
      }
    }
    job.step = "Running";
    job.done = true;
    notify({ source: "vms", level: "success", title: `${req.name} is running`, body: `${preset.name} installer started. Open its console to finish the setup.`, app: null });
  })().catch((e) => {
    job.error = (e as Error).message;
    job.done = true;
    notify({ source: "vms", level: "error", title: `Couldn't create ${req.name}`, body: job.error, app: null });
  });
  return job;
}

export function dismissJob(vm: string) {
  const j = jobs.get(vm);
  if (j?.done) jobs.delete(vm);
}

export async function deleteVm(name: string, deleteDisks: boolean) {
  checkName(name);
  const info = await vmInfo(name);
  if (info.state === "running" || info.state === "paused") await virsh("destroy", name).catch(() => {});
  await virsh("undefine", name, "--nvram", "--tpm", "--snapshots-metadata", "--managed-save");
  if (deleteDisks) for (const d of info.disks) if (d.startsWith(DIRS.disks + "/")) rmSync(d, { force: true });
  rmSync(join(DIRS.work, `${name}.jpg`), { force: true });
  shots.delete(name);
  cpuSamples.delete(name);
  jobs.delete(name);
}

// ---------- inspect ----------

async function listNames() {
  return (await virsh("list", "--all", "--name")).split("\n").map((s) => s.trim()).filter(Boolean);
}

const cpuSamples = new Map<string, { t: number; cpu: number }>();

const attr = (xml: string, re: RegExp) => xml.match(re)?.[1] ?? null;

export async function vmInfo(name: string) {
  const [xml, stateRaw, dominfo] = await Promise.all([virsh("dumpxml", name), virsh("domstate", name), virsh("dominfo", name).catch(() => "")]);
  const state = stateRaw.trim().replace(/\s+/g, "-");
  const disks = [...xml.matchAll(/<disk type='file' device='disk'>[\s\S]*?<source file='([^']+)'/g)].map((m) => m[1]);
  const cdroms = [...xml.matchAll(/<disk type='file' device='cdrom'>([\s\S]*?)<\/disk>/g)].map((m) => ({
    file: attr(m[1], /<source file='([^']+)'/),
    target: attr(m[1], /<target dev='([^']+)'/),
  }));
  const info = {
    name,
    state: state as "running" | "shut-off" | "paused" | "in-shutdown" | "crashed" | "pmsuspended" | string,
    preset: attr(xml, /<space:preset>([^<]+)</),
    created: attr(xml, /<space:created>([^<]+)</),
    cpus: Number(attr(xml, /<vcpu[^>]*>(\d+)</) ?? 0),
    memory: Number(attr(xml, /<memory unit='KiB'>(\d+)</) ?? 0) * 1024,
    disks,
    cdroms,
    tpm: xml.includes("<tpm "),
    secureBoot: /<loader[^>]*secure='yes'/.test(xml),
    vnc: attr(xml, /<listen type='socket' socket='([^']+)'/),
    autostart: false,
    cpu: null as number | null,
    memUsed: null as number | null,
    ip: null as string | null,
  };
  info.autostart = /Autostart:\s+enable/.test(dominfo);
  if (info.state === "running") {
    const stats = await virsh("domstats", "--cpu-total", "--balloon", name).catch(() => "");
    const cpuTime = Number(attr(stats, /cpu\.time=(\d+)/) ?? 0);
    const now = performance.now();
    const prev = cpuSamples.get(name);
    if (prev && now > prev.t) info.cpu = Math.min(100, ((cpuTime - prev.cpu) / 1e6 / (now - prev.t) / Math.max(1, info.cpus)) * 100);
    cpuSamples.set(name, { t: now, cpu: cpuTime });
    const rss = Number(attr(stats, /balloon\.rss=(\d+)/) ?? 0);
    const unused = Number(attr(stats, /balloon\.unused=(\d+)/) ?? NaN);
    const avail = Number(attr(stats, /balloon\.available=(\d+)/) ?? NaN);
    info.memUsed = Number.isFinite(unused) && Number.isFinite(avail) ? (avail - unused) * 1024 : rss * 1024;
    const addr = await virsh("domifaddr", name, "--source", "lease").catch(() => "");
    info.ip = attr(addr, /ipv4\s+([\d.]+)\//);
  }
  return info;
}

export async function listVms() {
  const names = await listNames();
  const vms = await Promise.all(names.map((n) => vmInfo(n).catch(() => null)));
  const known = new Set(names);
  const pending = [...jobs.values()].filter((j) => !known.has(j.vm) || !j.done || j.error).map((j) => ({ ...j }));
  return { vms: vms.filter(Boolean), jobs: pending };
}

export async function hostCapacity() {
  const node = await virsh("nodeinfo").catch(() => "");
  return {
    cpus: Number(attr(node, /CPU\(s\):\s+(\d+)/) ?? 0),
    memory: Number(attr(node, /Memory size:\s+(\d+) KiB/) ?? 0) * 1024,
    isos: existsSync(DIRS.isos)
      ? readdirSync(DIRS.isos)
          .filter((f) => f.toLowerCase().endsWith(".iso"))
          .map((f) => ({ name: f, size: statSync(join(DIRS.isos, f)).size }))
      : [],
  };
}

// ---------- actions ----------

export async function vmAction(name: string, action: "start" | "shutdown" | "reboot" | "reset" | "destroy" | "suspend" | "resume" | "ctrl-alt-del") {
  checkName(name);
  if (action === "ctrl-alt-del") return virsh("send-key", name, "KEY_LEFTCTRL", "KEY_LEFTALT", "KEY_DELETE");
  return virsh(action, name);
}

export async function updateVm(name: string, patch: { cpus?: number; memoryGB?: number; diskGB?: number; iso?: string | null; autostart?: boolean }) {
  checkName(name);
  const info = await vmInfo(name);
  if (patch.autostart !== undefined) await virsh("autostart", name, ...(patch.autostart ? [] : ["--disable"]));
  const off = info.state === "shut-off";
  if ((patch.cpus || patch.memoryGB || patch.diskGB) && !off) throw new Error("Shut the VM down first");
  if (patch.cpus) {
    const n = Math.max(1, Math.min(16, Math.round(patch.cpus)));
    const xml = await virsh("dumpxml", "--inactive", name);
    const fixed = xml
      .replace(/<vcpu([^>]*)>\d+<\/vcpu>/, `<vcpu$1>${n}</vcpu>`)
      .replace(/(<topology [^>]*cores=')\d+('[^>]*\/>)/, `$1${n}$2`);
    const p = join(DIRS.work, `${name}.xml`);
    mkdirSync(DIRS.work, { recursive: true });
    writeFileSync(p, fixed);
    try {
      await virsh("define", p);
    } finally {
      rmSync(p, { force: true });
    }
  }
  if (patch.memoryGB) {
    const kib = String(Math.round(Math.max(1, Math.min(48, patch.memoryGB)) * 1024 * 1024));
    await virsh("setmaxmem", name, kib, "--config");
    await virsh("setmem", name, kib, "--config");
  }
  if (patch.diskGB && info.disks[0]) {
    const cur = JSON.parse(await hostOk(["qemu-img", "info", "--output=json", "-U", info.disks[0]])) as { "virtual-size": number };
    const want = Math.round(patch.diskGB) * 1024 ** 3;
    if (want < cur["virtual-size"]) throw new Error("Disks can only grow");
    if (want > cur["virtual-size"]) await hostOk(["qemu-img", "resize", "-q", info.disks[0], `${Math.round(patch.diskGB)}G`]);
  }
  if (patch.iso !== undefined) {
    const cd = info.cdroms[0];
    if (!cd?.target) throw new Error("This VM has no CD drive");
    if (patch.iso && (patch.iso.includes("/") || !existsSync(join(DIRS.isos, patch.iso)))) throw new Error("Unknown ISO");
    const args = patch.iso ? ["--source", join(DIRS.isos, patch.iso)] : ["--eject"];
    await virsh("change-media", name, cd.target, ...args, "--config", ...(off ? [] : ["--live"]), "--force");
  }
}

export async function diskSize(name: string) {
  const info = await vmInfo(name);
  if (!info.disks[0]) return null;
  const r = JSON.parse(await hostOk(["qemu-img", "info", "--output=json", "-U", info.disks[0]])) as { "virtual-size": number; "actual-size": number };
  return { virtual: r["virtual-size"], actual: r["actual-size"] };
}

// ---------- snapshots (qcow2 internal, VM must be off) ----------

export async function snapshots(name: string) {
  const info = await vmInfo(name);
  if (!info.disks[0]) return [];
  const out = JSON.parse(await hostOk(["qemu-img", "info", "--output=json", "-U", info.disks[0]])) as { snapshots?: { id: string; name: string; "date-sec": number }[] };
  return (out.snapshots ?? []).map((sn) => ({
    id: sn.id,
    name: sn.name,
    date: sn["date-sec"] * 1000,
  }));
}

export async function snapshotAction(name: string, action: "create" | "apply" | "delete", snap: string) {
  if (!/^[\w .:-]{1,60}$/.test(snap)) throw new Error("Snapshot names use letters, digits, spaces, dots and dashes");
  const info = await vmInfo(name);
  if (info.state !== "shut-off") throw new Error("Shut the VM down first: snapshots are taken while it's off");
  const flag = { create: "-c", apply: "-a", delete: "-d" }[action];
  await hostOk(["qemu-img", "snapshot", flag, snap, info.disks[0]]);
}

// ---------- screenshots + VNC ----------

const shots = new Map<string, { ts: number; path: string }>();

export async function screenshot(name: string): Promise<string | null> {
  checkName(name);
  const hit = shots.get(name);
  if (hit && Date.now() - hit.ts < 6000 && existsSync(hit.path)) return hit.path;
  mkdirSync(DIRS.work, { recursive: true });
  const raw = join(DIRS.work, `${name}.ppm`);
  const jpg = join(DIRS.work, `${name}.jpg`);
  try {
    await virsh("screenshot", name, "--file", raw);
    const p = Bun.spawn(["ffmpeg", "-v", "error", "-y", "-i", raw, "-vf", "scale=640:-2", "-q:v", "5", jpg], { stdout: "ignore", stderr: "ignore" });
    if ((await p.exited) !== 0) return null;
    rmSync(raw, { force: true });
    shots.set(name, { ts: Date.now(), path: jpg });
    return jpg;
  } catch {
    return null;
  }
}

export async function vncSocketPath(name: string) {
  checkName(name);
  const info = await vmInfo(name);
  if (info.state !== "running" && info.state !== "paused") throw new Error("The VM isn't running");
  if (!info.vnc) throw new Error("This VM has no VNC console");
  return HOST_ROOT + info.vnc;
}
