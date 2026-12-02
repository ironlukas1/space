import { readFileSync, readdirSync, statfsSync, existsSync } from "node:fs";
import { stat, statfs } from "node:fs/promises";
import { swr } from "./swr";
import { hostname } from "node:os";
import { config, hostCommand } from "./config";

const read = (path: string) => {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return null;
  }
};

const procRoot = config.hostExec === "nsenter" ? "/proc/1" : "/proc/self";

type CpuTimes = { idle: number; total: number };

function cpuTimes(): CpuTimes[] {
  const lines = (read("/proc/stat") ?? "").split("\n").filter((l) => /^cpu\d* /.test(l));
  return lines.map((line) => {
    const nums = line.trim().split(/\s+/).slice(1).map(Number);
    const idle = nums[3] + (nums[4] ?? 0);
    return { idle, total: nums.reduce((a, b) => a + b, 0) };
  });
}

function netTotals(): { rx: number; tx: number } {
  let rx = 0;
  let tx = 0;
  for (const line of (read(`${procRoot}/net/dev`) ?? "").split("\n").slice(2)) {
    const [iface, rest] = line.split(":");
    if (!rest) continue;
    const name = iface.trim();
    if (name === "lo" || /^(veth|br-|docker|virbr|vnet)/.test(name)) continue;
    const cols = rest.trim().split(/\s+/).map(Number);
    rx += cols[0];
    tx += cols[8];
  }
  return { rx, tx };
}

function diskIo(): { read: number; write: number } {
  let r = 0;
  let w = 0;
  for (const line of (read("/proc/diskstats") ?? "").split("\n")) {
    const cols = line.trim().split(/\s+/);
    if (!/^(nvme\d+n\d+|sd[a-z]+)$/.test(cols[2] ?? "")) continue;
    r += Number(cols[5]) * 512;
    w += Number(cols[9]) * 512;
  }
  return { read: r, write: w };
}

export type Live = {
  ts: number;
  cpu: { percent: number; cores: number[]; temp: number | null; model: string; threads: number };
  memory: { total: number; used: number; available: number };
  net: { rxPerSec: number; txPerSec: number };
  disk: { readPerSec: number; writePerSec: number };
  load: number[];
  uptime: number;
};

let prev: { cpu: CpuTimes[]; net: ReturnType<typeof netTotals>; io: ReturnType<typeof diskIo>; ts: number } | null =
  null;
let live: Live | null = null;

const cpuModel = (read("/proc/cpuinfo")?.match(/model name\s*:\s*(.*)/)?.[1] ?? "CPU").replace(/\s+/g, " ");

function sample() {
  const now = Date.now();
  const cpu = cpuTimes();
  const net = netTotals();
  const io = diskIo();
  if (prev) {
    const dt = (now - prev.ts) / 1000;
    const pct = (i: number) => {
      const d = cpu[i].total - prev!.cpu[i].total;
      return d > 0 ? Math.max(0, Math.min(100, (100 * (d - (cpu[i].idle - prev!.cpu[i].idle))) / d)) : 0;
    };
    const mem = Object.fromEntries(
      (read("/proc/meminfo") ?? "")
        .split("\n")
        .map((l) => l.match(/^(\w+):\s+(\d+)/))
        .filter(Boolean)
        .map((m) => [m![1], Number(m![2]) * 1024]),
    );
    live = {
      ts: now,
      cpu: {
        percent: pct(0),
        cores: cpu.slice(1).map((_, i) => pct(i + 1)),
        temp: cpuTemp(),
        model: cpuModel,
        threads: cpu.length - 1,
      },
      memory: { total: mem.MemTotal, available: mem.MemAvailable, used: mem.MemTotal - mem.MemAvailable },
      net: { rxPerSec: (net.rx - prev.net.rx) / dt, txPerSec: (net.tx - prev.net.tx) / dt },
      disk: { readPerSec: (io.read - prev.io.read) / dt, writePerSec: (io.write - prev.io.write) / dt },
      load: (read("/proc/loadavg") ?? "0 0 0").split(" ").slice(0, 3).map(Number),
      uptime: Number((read("/proc/uptime") ?? "0").split(" ")[0]),
    };
  }
  prev = { cpu, net, io, ts: now };
}

sample();
setInterval(sample, 2000);

export function liveStats(): Live | null {
  return live;
}

function hwmon(): { chip: string; label: string; celsius: number }[] {
  const base = "/sys/class/hwmon";
  if (!existsSync(base)) return [];
  const out: { chip: string; label: string; celsius: number }[] = [];
  for (const dir of readdirSync(base)) {
    const chip = read(`${base}/${dir}/name`) ?? dir;
    for (const f of readdirSync(`${base}/${dir}`)) {
      const m = f.match(/^temp(\d+)_input$/);
      if (!m) continue;
      const v = Number(read(`${base}/${dir}/${f}`));
      if (!Number.isFinite(v) || v <= 0) continue;
      out.push({ chip, label: read(`${base}/${dir}/temp${m[1]}_label`) ?? `temp${m[1]}`, celsius: v / 1000 });
    }
  }
  return out;
}

function cpuTemp(): number | null {
  const t = hwmon();
  return (
    t.find((s) => s.chip === "coretemp" && s.label.startsWith("Package"))?.celsius ??
    t.find((s) => s.chip === "k10temp")?.celsius ??
    null
  );
}

export function temperatures() {
  const t = hwmon();
  const cores = t.filter((s) => s.chip === "coretemp" && s.label.startsWith("Core"));
  return {
    cpu: cpuTemp(),
    cpuCoresMax: cores.length ? Math.max(...cores.map((c) => c.celsius)) : null,
    nvme: t.filter((s) => s.chip === "nvme" && s.label === "Composite").map((s) => s.celsius),
    board: t.filter((s) => s.chip !== "coretemp" && s.chip !== "nvme"),
  };
}

export type Gpu = {
  name: string;
  vendor: "nvidia" | "intel" | "amd";
  util: number | null;
  memUsed: number | null;
  memTotal: number | null;
  temp: number | null;
  power: number | null;
  freqMhz: number | null;
  error?: string;
};

export const gpus = swr(readGpus, 2000);

async function readGpus(): Promise<Gpu[]> {
  const out: Gpu[] = [];
  for (const card of existsSync("/sys/class/drm") ? readdirSync("/sys/class/drm") : []) {
    if (!/^card\d+$/.test(card)) continue;
    const freq = read(`/sys/class/drm/${card}/gt_cur_freq_mhz`);
    if (freq !== null) {
      out.push({
        name: "Intel iGPU",
        vendor: "intel",
        util: null,
        memUsed: null,
        memTotal: null,
        temp: null,
        power: null,
        freqMhz: Number(freq),
      });
    }
  }
  try {
    const proc = Bun.spawn(
      hostCommand([
        "nvidia-smi",
        "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,clocks.gr",
        "--format=csv,noheader,nounits",
      ]),
      { stdout: "pipe", stderr: "pipe" },
    );
    const [text, err, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (code === 0) {
      for (const line of text.trim().split("\n").filter(Boolean)) {
        const [name, util, memUsed, memTotal, temp, power, clock] = line.split(",").map((s) => s.trim());
        const num = (s: string) => (Number.isFinite(Number(s)) ? Number(s) : null);
        out.push({
          name,
          vendor: "nvidia",
          util: num(util),
          memUsed: num(memUsed) !== null ? num(memUsed)! * 1048576 : null,
          memTotal: num(memTotal) !== null ? num(memTotal)! * 1048576 : null,
          temp: num(temp),
          power: num(power),
          freqMhz: num(clock),
        });
      }
    } else {
      out.push({
        name: "NVIDIA GPU",
        vendor: "nvidia",
        util: null,
        memUsed: null,
        memTotal: null,
        temp: null,
        power: null,
        freqMhz: null,
        error: (text + err).trim().split("\n")[0],
      });
    }
  } catch {}
  return out;
}

function within<T>(p: Promise<T>, ms: number) {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });
}

type Volume = { roots: string[]; total: number; used: number; free: number };
let volumes: Volume[] = [];

async function readStorage() {
  const seen = new Map<number, Volume>();
  for (const root of config.roots) {
    try {
      const [st, fs] = await within(Promise.all([stat(root.path), statfs(root.path)]), 3000);
      const dev = st.dev;
      const total = fs.blocks * fs.bsize;
      const free = fs.bavail * fs.bsize;
      const entry = seen.get(dev) ?? { roots: [], total, free, used: total - fs.bfree * fs.bsize };
      entry.roots.push(root.name);
      seen.set(dev, entry);
    } catch {}
  }
  if (!seen.size) {
    const fs = statfsSync("/");
    const total = fs.blocks * fs.bsize;
    volumes = [{ roots: ["System"], total, free: fs.bavail * fs.bsize, used: total - fs.bfree * fs.bsize }];
  } else volumes = [...seen.values()];
}

readStorage();
setInterval(readStorage, 10_000);

export function storage() {
  return volumes;
}

export function systemInfo() {
  return {
    hostname: (config.hostExec === "nsenter" ? read("/proc/1/root/etc/hostname") : null) ?? read("/proc/sys/kernel/hostname") ?? hostname(),
    kernel: read("/proc/sys/kernel/osrelease"),
    os: read(config.hostExec === "nsenter" ? "/proc/1/root/etc/os-release" : "/etc/os-release")?.match(
      /PRETTY_NAME="?([^"\n]*)/,
    )?.[1],
    cpu: cpuModel,
  };
}

export type LlmModel = { model: string; state: string };

const localLlamaSwap = process.env.SPACE_LOCAL_LLAMA_SWAP ?? "http://172.22.0.1:8400";

async function readLocalLlm(): Promise<LlmModel[] | null> {
  if (!localLlamaSwap) return null;
  try {
    const res = await fetch(`${localLlamaSwap.replace(/\/+$/, "")}/running`, { signal: AbortSignal.timeout(1000) });
    if (!res.ok) return null;
    const data = (await res.json()) as { running?: { model?: string; state?: string }[] };
    return (data.running ?? []).map((m) => ({ model: String(m.model ?? ""), state: String(m.state ?? "") }));
  } catch {
    return null;
  }
}

export const localLlm = swr(readLocalLlm, 2000);
