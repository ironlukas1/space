import { chownSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { config, hostCommand } from "./config";
import { notify } from "./notifications";
import { findOs, VIRTIO_WIN, bedrockScript, type Hw, type Source } from "./vm-catalog";
import { captureFrame } from "./vnc-capture";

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

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

// ---------- GPU for 3D acceleration ----------

let renderNode: string | null | undefined;

function glRenderNode(): string | null {
  if (renderNode !== undefined) return renderNode;
  renderNode = null;
  try {
    const dir = `${HOST_ROOT}/dev/dri/by-path`;
    const nodes = readdirSync(dir)
      .filter((n) => n.endsWith("-render"))
      .map((n) => {
        const dev = basename(readlinkSync(join(dir, n)));
        const vendor = readFileSync(`/sys/class/drm/${dev}/device/vendor`, "utf8").trim();
        return { path: `/dev/dri/by-path/${n}`, vendor };
      });
    renderNode = (nodes.find((n) => n.vendor === "0x8086") ?? nodes.find((n) => n.vendor === "0x1002"))?.path ?? null;
  } catch {}
  return renderNode;
}

// ---------- jobs + downloads ----------

export type Job = { vm: string; step: string; progress: number | null; error: string | null; done: boolean; started: number };
const jobs = new Map<string, Job>();

const downloads = new Map<string, Promise<void>>();

async function download(url: string, dest: string, onProgress: (p: number | null) => void) {
  if (existsSync(dest)) return;
  const running = downloads.get(dest);
  if (running) return running;
  const job = (async () => {
    const part = `${dest}.part`;
    const res = await fetch(url, { headers: { "user-agent": "space-vm/1" } });
    if (!res.ok || !res.body) throw new Error(`Download failed: ${res.status} ${new URL(url).host}`);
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

async function fetchIso(src: Source, job: Job, label: string): Promise<string> {
  const file = basename(src.file); // scraped from a remote listing: never let it climb out of isos/
  const archive = join(DIRS.isos, file);
  if (!src.unpack) {
    job.step = `Downloading ${label}`;
    await download(src.url, archive, (p) => (job.progress = p));
    return archive;
  }
  if (src.unpack === "zip") {
    const marker = join(DIRS.work, `${file}.iso-name`);
    if (existsSync(marker)) {
      const iso = join(DIRS.isos, readFileSync(marker, "utf8").trim());
      if (existsSync(iso)) return iso;
    }
    job.step = `Downloading ${label}`;
    await download(src.url, archive, (p) => (job.progress = p));
    job.step = "Unpacking";
    job.progress = null;
    const names = (await hostOk(["unzip", "-Z1", archive])).split("\n").filter((n) => /\.iso$/i.test(n));
    const pick = names.find((n) => !/live/i.test(n)) ?? names[0];
    if (!pick) throw new Error("No ISO inside the download");
    await hostOk(["unzip", "-o", "-j", archive, pick, "-d", DIRS.isos], 600_000);
    writeFileSync(marker, basename(pick));
    rmSync(archive, { force: true });
    return join(DIRS.isos, basename(pick));
  }
  const iso = archive.replace(/\.(gz|zst|xz)$/, "");
  if (existsSync(iso)) return iso;
  job.step = `Downloading ${label}`;
  await download(src.url, archive, (p) => (job.progress = p));
  job.step = "Unpacking";
  job.progress = null;
  const tool = { gz: "gzip -dc", zst: "zstd -dcq", xz: "xz -dc -T0" }[src.unpack];
  await hostOk(["sh", "-c", `${tool} ${shq(archive)} > ${shq(`${iso}.part`)} && mv ${shq(`${iso}.part`)} ${shq(iso)}`], 900_000);
  rmSync(archive, { force: true });
  return iso;
}

// ---------- domain XML ----------

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/'/g, "&apos;");

function domainXml(o: { name: string; os: string; variant: string; cpus: number; memoryGB: number; disk: string; cdroms: string[]; hw: Hw; login: { user: string; password: string } | null }) {
  const { hw } = o;
  const win = !!hw.hyperv;
  const mem = Math.round(o.memoryGB * 1024 * 1024);
  const gl = hw.gl ? glRenderNode() : null;
  const diskDev = { virtio: "vda", sata: "sda", ide: "hda" }[hw.disk];
  const cdBus = hw.machine === "pc" ? "ide" : "sata";
  const cdDevs = hw.machine === "pc" ? ["hdc", "hdd"] : ["sdb", "sdc", "sdd"];
  const cdroms = o.cdroms
    .map(
      (iso, i) => `    <disk type='file' device='cdrom'>
      <driver name='qemu' type='raw'/>
      <source file='${esc(iso)}'/>
      <target dev='${cdDevs[i]}' bus='${cdBus}'/>
      <readonly/>
    </disk>`,
    )
    .join("\n");
  const firmware =
    hw.firmware === "uefi"
      ? `
    <loader readonly='yes' secure='${hw.secureBoot ? "yes" : "no"}' type='pflash'>/usr/share/OVMF/${hw.secureBoot ? "OVMF_CODE_4M.ms.fd" : "OVMF_CODE_4M.fd"}</loader>
    <nvram template='/usr/share/OVMF/${hw.secureBoot ? "OVMF_VARS_4M.ms.fd" : "OVMF_VARS_4M.fd"}'/>`
      : "";
  const modern = hw.machine === "q35";
  return `<domain type='kvm'>
  <name>${esc(o.name)}</name>
  <metadata>
    <space:vm xmlns:space='https://space.example.com/vm/1'>
      <space:preset>${esc(o.os)}</space:preset>
      <space:variant>${esc(o.variant)}</space:variant>
      <space:created>${new Date().toISOString()}</space:created>${o.login ? `\n      <space:login user='${esc(o.login.user)}' password='${esc(o.login.password)}'/>` : ""}
    </space:vm>
  </metadata>
  <memory unit='KiB'>${mem}</memory>
  <currentMemory unit='KiB'>${mem}</currentMemory>
  <vcpu placement='static'>${o.cpus}</vcpu>
  <os>
    <type arch='x86_64' machine='${hw.machine}'>hvm</type>${firmware}
    <boot dev='hd'/>
    <boot dev='cdrom'/>
    <bootmenu enable='no'/>
  </os>
  <features>
    <acpi/>
    <apic/>${hw.firmware === "uefi" ? "\n    <smm state='on'/>" : ""}${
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
      <tlbflush state='on'/>
      <ipi state='on'/>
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
      <driver name='qemu' type='qcow2' cache='none' io='native' discard='unmap'/>
      <source file='${esc(o.disk)}'/>
      <target dev='${diskDev}' bus='${hw.disk}'/>
    </disk>
${cdroms}${
    hw.tablet
      ? `
    <controller type='usb' model='qemu-xhci' ports='15'/>`
      : ""
  }${
    hw.net !== "none"
      ? `
    <interface type='network'>
      <source network='default'/>
      <model type='${hw.net}'/>
    </interface>`
      : ""
  }
    <serial type='pty'>
      <target type='isa-serial' port='0'/>
    </serial>
    <console type='pty'>
      <target type='serial' port='0'/>
    </console>${
      modern
        ? `
    <channel type='unix'>
      <target type='virtio' name='org.qemu.guest_agent.0'/>
    </channel>`
        : ""
    }${hw.tablet ? "\n    <input type='tablet' bus='usb'/>" : ""}
    <input type='keyboard' bus='ps2'/>
    <input type='mouse' bus='ps2'/>
    <video>
      <model type='${hw.video}' heads='1' primary='yes'${gl ? "><acceleration accel3d='yes'/></model>" : "/>"}
    </video>${
      hw.tpm
        ? `
    <tpm model='tpm-crb'>
      <backend type='emulator' version='2.0'/>
    </tpm>`
        : ""
    }${
      modern
        ? `
    <memballoon model='virtio'/>
    <rng model='virtio'>
      <backend model='random'>/dev/urandom</backend>
    </rng>`
        : "\n    <memballoon model='none'/>"
    }
  </devices>
</domain>
`;
}

export function displayXml(xml: string, gl: string | null) {
  let x = xml
    .replace(/\s*<graphics\b[^>]*?(?:\/>|>[\s\S]*?<\/graphics>)/g, "")
    .replace(/\s*<audio\b[^>]*\btype='[^']*'[^>]*?(?:\/>|>[\s\S]*?<\/audio>)/g, "")
    .replace(/<acceleration accel3d='yes'\/>/, "")
    .replace(/<model type='virtio' heads='1' primary='yes'>\s*<\/model>/, "<model type='virtio' heads='1' primary='yes'/>");
  const modern = /machine='pc-q35|machine='q35/.test(x);
  let dev: string;
  if (gl && /<model type='virtio' heads='1' primary='yes'\/>/.test(x)) {
    x = x.replace(/<model type='virtio' heads='1' primary='yes'\/>/, "<model type='virtio' heads='1' primary='yes'><acceleration accel3d='yes'/></model>");
    dev = `    <graphics type='dbus'>\n      <gl enable='yes' rendernode='${esc(gl)}'/>\n      <audio id='1'/>\n    </graphics>\n    <audio id='1' type='dbus'/>\n`;
    if (!/<sound\b/.test(x)) dev += "    <sound model='ich9'>\n      <audio id='1'/>\n    </sound>\n";
  } else {
    dev = "    <graphics type='vnc'>\n      <listen type='socket'/>\n    </graphics>\n    <audio id='1' type='none'/>\n";
  }
  if (modern && !x.includes("type='qemu-vdagent'"))
    dev += "    <channel type='qemu-vdagent'>\n      <source>\n        <clipboard copypaste='yes'/>\n        <mouse mode='client'/>\n      </source>\n      <target type='virtio' name='com.redhat.spice.0'/>\n    </channel>\n";
  return x.replace(/\s*<\/devices>/, `\n${dev}  </devices>`);
}

export function needsDisplayUpgrade(xml: string) {
  return xml.includes("<graphics type='egl-headless'") || (/machine='pc-q35|machine='q35/.test(xml) && !xml.includes("type='qemu-vdagent'"));
}

async function cloudSeed(name: string, login: { user: string; password: string }, mode: "plain" | "bedrock") {
  const dir = join(DIRS.work, `${name}-seed`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const runcmd: string[] = [];
  if (mode === "bedrock") {
    const br = await bedrockScript();
    runcmd.push(
      `  - [sh, -c, "curl -fsSL -o /root/bedrock.sh ${br.url} && printf 'Not reversible!\\\\n' | sh /root/bedrock.sh --hijack > /var/log/bedrock-hijack.log 2>&1 && reboot"]`,
    );
  }
  const userData = `#cloud-config
hostname: ${name}
users:
  - name: ${login.user}
    sudo: ALL=(ALL) NOPASSWD:ALL
    shell: /bin/bash
    groups: [sudo]
    lock_passwd: false
    plain_text_passwd: ${JSON.stringify(login.password)}
ssh_pwauth: true
${runcmd.length ? `runcmd:\n${runcmd.join("\n")}\n` : ""}`;
  writeFileSync(join(dir, "user-data"), userData);
  writeFileSync(join(dir, "meta-data"), `instance-id: ${name}-${crypto.randomUUID().slice(0, 8)}\nlocal-hostname: ${name}\n`);
  const iso = join(DIRS.disks, `${name}-seed.iso`);
  await hostOk(["genisoimage", "-quiet", "-output", iso, "-volid", "cidata", "-joliet", "-rock", join(dir, "user-data"), join(dir, "meta-data")]);
  rmSync(dir, { recursive: true, force: true });
  return iso;
}

// ---------- create / delete ----------

export type CreateRequest = { name: string; os: string; variant: string; cpus: number; memoryGB: number; diskGB: number; iso?: string | null; user?: string; password?: string };

export async function createVm(req: CreateRequest) {
  checkName(req.name);
  const { entry, variant, hw } = findOs(req.os, req.variant);
  const existing = await listNames();
  if (existing.includes(req.name)) throw new Error(`${req.name} already exists`);
  if (jobs.get(req.name) && !jobs.get(req.name)!.done) throw new Error(`${req.name} is already being created`);
  if (![req.cpus, req.memoryGB, req.diskGB].every(Number.isFinite)) throw new Error("CPU, memory and disk size must be numbers");
  const cpus = Math.max(1, Math.min(16, Math.round(req.cpus)));
  const memoryGB = Math.max(0.5, Math.min(48, req.memoryGB));
  const diskGB = Math.max(1, Math.min(1024, Math.round(req.diskGB)));
  if (req.iso && (basename(req.iso) !== req.iso || req.iso.startsWith(".") || !existsSync(join(DIRS.isos, req.iso)))) throw new Error("That ISO isn't in VM Storage › isos");
  if (entry.id === "custom" && !req.iso) throw new Error("Pick an ISO");
  const login = variant.cloud ? { user: (req.user || "luke").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 31) || "luke", password: req.password || crypto.randomUUID().slice(0, 12) } : null;

  const job: Job = { vm: req.name, step: "Preparing", progress: null, error: null, done: false, started: Date.now() };
  jobs.set(req.name, job);
  (async () => {
    for (const d of Object.values(DIRS)) mkdirSync(d, { recursive: true });
    const disk = join(DIRS.disks, `${req.name}.qcow2`);
    if (existsSync(disk)) throw new Error(`${disk} already exists`);
    const cdroms: string[] = [];
    if (req.iso) {
      cdroms.push(join(DIRS.isos, req.iso));
    } else if (entry.id !== "custom") {
      job.step = `Finding the latest ${entry.name}`;
      const src = await variant.resolve();
      if (src.kind === "disk") {
        const cached = join(DIRS.isos, basename(src.file));
        job.step = `Downloading ${entry.name}`;
        await download(src.url, cached, (p) => (job.progress = p));
        job.step = "Preparing the disk";
        job.progress = null;
        if (src.unpack === "xz") await hostOk(["sh", "-c", `xz -dc -T0 ${shq(cached)} > ${shq(`${disk}.part`)} && mv ${shq(`${disk}.part`)} ${shq(disk)}`], 900_000);
        else await hostOk(["qemu-img", "convert", "-O", "qcow2", cached, disk], 900_000);
        await hostOk(["qemu-img", "resize", "-q", disk, `${diskGB}G`]);
      } else {
        cdroms.push(await fetchIso(src, job, entry.name));
      }
    }
    if (entry.family === "windows") {
      job.step = "Downloading VirtIO drivers";
      job.progress = null;
      const drivers = join(DIRS.isos, VIRTIO_WIN.file);
      await download(VIRTIO_WIN.url, drivers, (p) => (job.progress = p))
        .then(() => cdroms.push(drivers))
        .catch(() => {});
    }
    if (!existsSync(disk)) {
      job.step = "Creating the disk";
      job.progress = null;
      await hostOk(["qemu-img", "create", "-q", "-f", "qcow2", "-o", "preallocation=metadata", disk, `${diskGB}G`]);
    }
    if (login && variant.cloud) {
      job.step = "Writing the first-boot setup";
      cdroms.push(await cloudSeed(req.name, login, variant.cloud));
    }
    job.step = "Setting up the machine";
    const xml = displayXml(domainXml({ name: req.name, os: entry.id, variant: variant.id, cpus, memoryGB, disk, cdroms, hw, login }), hw.gl ? glRenderNode() : null);
    const xmlPath = join(DIRS.work, `${req.name}.xml`);
    writeFileSync(xmlPath, xml);
    try {
      await virsh("define", xmlPath);
    } finally {
      rmSync(xmlPath, { force: true });
    }
    job.step = "Starting";
    await virsh("start", req.name);
    if (entry.family === "windows") {
      job.step = "Booting the installer";
      for (let i = 0; i < 10; i++) {
        await Bun.sleep(1500);
        await virsh("send-key", req.name, "KEY_SPACE").catch(() => {});
      }
    }
    job.step = "Running";
    job.done = true;
    notify({
      source: "vms",
      level: "success",
      title: `${req.name} is running`,
      body: login ? `${entry.name}: log in as ${login.user} (password in the VM's settings).` : `${entry.name} started. Open its console to continue.`,
      app: null,
    });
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
  if (deleteDisks) {
    for (const d of info.disks) if (d.startsWith(DIRS.disks + "/")) rmSync(d, { force: true });
    for (const c of info.cdroms) if (c.file?.startsWith(DIRS.disks + "/")) rmSync(c.file, { force: true });
  }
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
const unesc = (s: string | null) => s?.replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&") ?? null;

export async function vmInfo(name: string) {
  if (name.startsWith("-")) throw new Error("Bad VM name"); // would be read as a virsh option
  const [xml, stateRaw, dominfo] = await Promise.all([virsh("dumpxml", name), virsh("domstate", name), virsh("dominfo", name).catch(() => "")]);
  const state = stateRaw.trim().replace(/\s+/g, "-");
  const disks = [...xml.matchAll(/<disk type='file' device='disk'>[\s\S]*?<source file='([^']+)'/g)].map((m) => m[1]);
  const cdroms = [...xml.matchAll(/<disk type='file' device='cdrom'>([\s\S]*?)<\/disk>/g)].map((m) => ({
    file: attr(m[1], /<source file='([^']+)'/),
    target: attr(m[1], /<target dev='([^']+)'/),
  }));
  const loginUser = unesc(attr(xml, /<space:login user='([^']*)'/));
  const info = {
    name,
    state: state as "running" | "shut-off" | "paused" | "in-shutdown" | "crashed" | "pmsuspended" | string,
    preset: attr(xml, /<space:preset>([^<]+)</),
    variant: attr(xml, /<space:variant>([^<]+)</),
    created: attr(xml, /<space:created>([^<]+)</),
    cpus: Number(attr(xml, /<vcpu[^>]*>(\d+)</) ?? 0),
    memory: Number(attr(xml, /<memory unit='KiB'>(\d+)</) ?? 0) * 1024,
    disks,
    cdroms,
    tpm: xml.includes("<tpm "),
    secureBoot: /<loader[^>]*secure='yes'/.test(xml),
    gl: xml.includes("accel3d='yes'"),
    glCapable: /<model type='virtio' heads/.test(xml) && glRenderNode() !== null,
    login: loginUser ? { user: loginUser, password: unesc(attr(xml, /<space:login user='[^']*' password='([^']*)'/)) ?? "" } : null,
    vnc: attr(xml, /<listen type='socket' socket='([^']+)'/),
    display: xml.includes("<graphics type='dbus'") ? ("dbus" as const) : ("vnc" as const),
    dbus: attr(xml, /<graphics type='dbus' address='(unix:path=[^']+)'/),
    autostart: /Autostart:\s+enable/.test(dominfo),
    cpu: null as number | null,
    memUsed: null as number | null,
    ip: null as string | null,
  };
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
  return { vms: vms.filter(Boolean).map((v) => ({ ...v!, login: v!.login ? { user: v!.login.user } : null })), jobs: pending };
}

export async function vmLogin(name: string) {
  checkName(name);
  return (await vmInfo(name)).login;
}

export async function hostCapacity() {
  const node = await virsh("nodeinfo").catch(() => "");
  return {
    cpus: Number(attr(node, /CPU\(s\):\s+(\d+)/) ?? 0),
    memory: Number(attr(node, /Memory size:\s+(\d+) KiB/) ?? 0) * 1024,
    gl: glRenderNode() !== null,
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
  if (action === "start") {
    const xml = await virsh("dumpxml", "--inactive", name);
    if (needsDisplayUpgrade(xml)) await redefine(name, (x) => displayXml(x, x.includes("accel3d='yes'") ? glRenderNode() : null));
  }
  return virsh(action, name);
}

async function redefine(name: string, edit: (xml: string) => string) {
  const xml = await virsh("dumpxml", "--inactive", name);
  const next = edit(xml);
  if (next === xml) return;
  const p = join(DIRS.work, `${name}.xml`);
  mkdirSync(DIRS.work, { recursive: true });
  writeFileSync(p, next);
  try {
    await virsh("define", p);
  } finally {
    rmSync(p, { force: true });
  }
}

export async function updateVm(name: string, patch: { cpus?: number; memoryGB?: number; diskGB?: number; iso?: string | null; autostart?: boolean; gl?: boolean }) {
  checkName(name);
  const info = await vmInfo(name);
  if (patch.autostart !== undefined) await virsh("autostart", name, ...(patch.autostart ? [] : ["--disable"]));
  const off = info.state === "shut-off";
  if ((patch.cpus || patch.memoryGB || patch.diskGB || patch.gl !== undefined) && !off) throw new Error("Shut the VM down first");
  if (patch.cpus) {
    const n = Math.max(1, Math.min(16, Math.round(patch.cpus)));
    await redefine(name, (xml) => xml.replace(/<vcpu([^>]*)>\d+<\/vcpu>/, `<vcpu$1>${n}</vcpu>`).replace(/(<topology [^>]*cores=')\d+('[^>]*\/>)/, `$1${n}$2`));
  }
  if (patch.gl !== undefined) {
    const node = glRenderNode();
    if (patch.gl && !node) throw new Error("max has no GPU render node for 3D acceleration");
    await redefine(name, (xml) => {
      if (patch.gl && !/<model type='virtio' heads='1' primary='yes'/.test(xml)) throw new Error("3D acceleration needs the VirtIO display adapter");
      return displayXml(xml, patch.gl ? node : null);
    });
  }
  if (patch.memoryGB) {
    const kib = String(Math.round(Math.max(0.5, Math.min(48, patch.memoryGB)) * 1024 * 1024));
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
    const cd = info.cdroms.find((c) => !c.file?.endsWith("-seed.iso") && !c.file?.endsWith("virtio-win.iso")) ?? info.cdroms[0];
    if (!cd?.target) throw new Error("This VM has no CD drive");
    if (patch.iso && (basename(patch.iso) !== patch.iso || patch.iso.startsWith(".") || !existsSync(join(DIRS.isos, patch.iso)))) throw new Error("Unknown ISO");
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
  return (out.snapshots ?? []).map((sn) => ({ id: sn.id, name: sn.name, date: sn["date-sec"] * 1000 }));
}

export async function snapshotAction(name: string, action: "create" | "apply" | "delete", snap: string) {
  if (!/^[\w.:][\w .:-]{0,59}$/.test(snap)) throw new Error("Snapshot names use letters, digits, spaces, dots and dashes");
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
  if (hit && Date.now() - hit.ts < 5000 && existsSync(hit.path)) return hit.path;
  mkdirSync(DIRS.work, { recursive: true });
  const jpg = join(DIRS.work, `${name}.jpg`);
  try {
    const info = await vmInfo(name);
    if (info.state !== "running" && info.state !== "paused") return null;
    const frame = info.dbus ? await dbusFrame(info.dbus) : info.vnc ? await captureFrame(HOST_ROOT + info.vnc) : null;
    if (!frame) return null;
    const p = Bun.spawn(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgr0", "-s", `${frame.width}x${frame.height}`, "-i", "-", "-vf", "scale=640:-2", "-q:v", "5", jpg], {
      stdin: "pipe",
      stdout: "ignore",
      stderr: "ignore",
    });
    p.stdin.write(frame.pixels);
    await p.stdin.end();
    if ((await p.exited) !== 0) return null;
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
  if (!info.vnc) throw new Error(info.dbus ? "This VM uses the smooth display, open it as a video stream" : "This VM has no VNC console");
  return HOST_ROOT + info.vnc;
}

export async function consoleTarget(name: string): Promise<{ vnc: string } | { dbus: string }> {
  checkName(name);
  const info = await vmInfo(name);
  if (info.state !== "running" && info.state !== "paused") throw new Error("The VM isn't running");
  if (info.dbus) return { dbus: dbusAddress(info.dbus) };
  if (info.vnc) return { vnc: HOST_ROOT + info.vnc };
  throw new Error("This VM has no console");
}

const dbusAddress = (addr: string) => addr.replace(/^unix:path=/, `unix:path=${HOST_ROOT}`);

async function dbusFrame(addr: string) {
  const p = Bun.spawn([streamerBin, "--dbus", dbusAddress(addr), "--snapshot"], { stdout: "pipe", stderr: "ignore" });
  const timer = setTimeout(() => p.kill(), 8000);
  const buf = new Uint8Array(await new Response(p.stdout).arrayBuffer());
  clearTimeout(timer);
  if ((await p.exited) !== 0) return null;
  const nl = buf.indexOf(10);
  const [width, height] = new TextDecoder().decode(buf.subarray(0, nl)).split(" ").map(Number);
  if (!width || !height || buf.length - nl - 1 < width * height * 4) return null;
  return { width, height, pixels: buf.subarray(nl + 1, nl + 1 + width * height * 4) };
}

export const streamerBin =
  process.env.SPACE_STREAMER ?? (existsSync("/app/bin/space-stream") ? "/app/bin/space-stream" : join(import.meta.dir, "../../streamer/space-stream"));
