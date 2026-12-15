#!/usr/bin/env python3
"""space-agent: tiny stats endpoint for space's Live Monitor (Python stdlib only).

GET /stats with "Authorization: Bearer <token>" returns CPU, memory, disks, temperatures,
network, disk I/O and NVIDIA GPU stats as JSON. Token comes from $SPACE_AGENT_TOKEN or
~/.config/space-agent/token; port from $SPACE_AGENT_PORT (default 9101).
"""

import glob
import hmac
import json
import os
import platform
import re
import shutil
import socket
import subprocess
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("SPACE_AGENT_PORT", "9101"))
TOKEN = os.environ.get("SPACE_AGENT_TOKEN") or open(os.path.expanduser("~/.config/space-agent/token")).read().strip()
ALLOW = [a for a in os.environ.get("SPACE_AGENT_ALLOW", "192.168.100.15,127.0.0.1").split(",") if a]
LLAMA_SWAP = os.environ.get("SPACE_AGENT_LLAMA_SWAP", "http://127.0.0.1:8000")


def read(path, default=None):
    try:
        with open(path) as f:
            return f.read().strip()
    except OSError:
        return default


def cpu_times():
    out = []
    for line in (read("/proc/stat", "") or "").splitlines():
        if re.match(r"^cpu\d* ", line):
            nums = [int(x) for x in line.split()[1:]]
            out.append((nums[3] + (nums[4] if len(nums) > 4 else 0), sum(nums)))
    return out


def net_totals():
    rx = tx = 0
    for line in (read("/proc/net/dev", "") or "").splitlines()[2:]:
        name, _, rest = line.partition(":")
        name = name.strip()
        if name == "lo" or re.match(r"^(veth|br-|docker|virbr|vnet)", name):
            continue
        cols = rest.split()
        rx += int(cols[0])
        tx += int(cols[8])
    return rx, tx


def disk_io():
    r = w = 0
    for line in (read("/proc/diskstats", "") or "").splitlines():
        cols = line.split()
        if len(cols) > 9 and re.match(r"^(nvme\d+n\d+|sd[a-z]+)$", cols[2]):
            r += int(cols[5]) * 512
            w += int(cols[9]) * 512
    return r, w


def hwmon():
    out = []
    for d in glob.glob("/sys/class/hwmon/hwmon*"):
        chip = read(f"{d}/name", os.path.basename(d))
        for f in glob.glob(f"{d}/temp*_input"):
            try:
                v = int(read(f, "0")) / 1000
            except ValueError:
                continue
            if v <= 0:
                continue
            label = read(f.replace("_input", "_label"), os.path.basename(f).split("_")[0])
            out.append({"chip": chip, "label": label, "celsius": v})
    return out


def temperatures():
    t = hwmon()
    pkg = next((s["celsius"] for s in t if s["chip"] == "coretemp" and s["label"].startswith("Package")), None)
    if pkg is None:
        pkg = next((s["celsius"] for s in t if s["chip"] == "k10temp" and s["label"] in ("Tctl", "Tdie")), None)
    if pkg is None:
        pkg = next((s["celsius"] for s in t if s["chip"] in ("k10temp", "zenpower")), None)
    cores = [s["celsius"] for s in t if (s["chip"] == "coretemp" and s["label"].startswith("Core")) or (s["chip"] == "k10temp" and s["label"].startswith("Tccd"))]
    return {
        "cpu": pkg,
        "cpuCoresMax": max(cores) if cores else None,
        "nvme": [s["celsius"] for s in t if s["chip"] == "nvme" and s["label"] == "Composite"],
        "board": [s for s in t if s["chip"] not in ("coretemp", "nvme", "k10temp")],
    }


def cached(ttl):
    def wrap(fn):
        lock = threading.Lock()
        slot = [None]

        def inner():
            hit = slot[0]
            if hit is not None and time.monotonic() - hit[0] < ttl:
                return hit[1]
            with lock:
                hit = slot[0]
                if hit is not None and time.monotonic() - hit[0] < ttl:
                    return hit[1]
                val = fn()
                slot[0] = (time.monotonic(), val)
                return val

        return inner

    return wrap


@cached(2)
def gpus():
    out = []
    if shutil.which("nvidia-smi"):
        try:
            text = subprocess.run(
                ["nvidia-smi", "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,clocks.gr", "--format=csv,noheader,nounits"],
                capture_output=True, text=True, timeout=5,
            )
            if text.returncode == 0:
                for line in text.stdout.strip().splitlines():
                    name, util, mu, mt, temp, power, clock = [s.strip() for s in line.split(",")]
                    num = lambda s: float(s) if re.match(r"^[\d.]+$", s) else None
                    out.append({
                        "name": name, "vendor": "nvidia", "util": num(util),
                        "memUsed": num(mu) * 1048576 if num(mu) is not None else None,
                        "memTotal": num(mt) * 1048576 if num(mt) is not None else None,
                        "temp": num(temp), "power": num(power), "freqMhz": num(clock),
                    })
            else:
                msg = (text.stdout + text.stderr).strip()
                if not re.search(r"couldn't communicate|No devices were found|not found", msg, re.I):
                    out.append({"name": "NVIDIA GPU", "vendor": "nvidia", "util": None, "memUsed": None, "memTotal": None, "temp": None, "power": None, "freqMhz": None, "error": msg.splitlines()[0] if msg else "nvidia-smi failed"})
        except Exception as err:
            out.append({"name": "NVIDIA GPU", "vendor": "nvidia", "error": str(err)})
    for card in glob.glob("/sys/class/drm/card[0-9]"):
        freq = read(f"{card}/gt_cur_freq_mhz")
        if freq is not None:
            out.append({"name": "Intel iGPU", "vendor": "intel", "util": None, "memUsed": None, "memTotal": None, "temp": None, "power": None, "freqMhz": float(freq)})
    return out


@cached(10)
def storage():
    seen, out = set(), []
    for line in (read("/proc/mounts", "") or "").splitlines():
        dev, mnt, fstype = line.split()[:3]
        if not dev.startswith("/dev/") or fstype in ("squashfs", "tmpfs", "overlay") or mnt.startswith(("/boot", "/snap", "/var/lib/docker")):
            continue
        try:
            st = os.statvfs(mnt)
        except OSError:
            continue
        key = (st.f_blocks, st.f_bfree)
        if key in seen or st.f_blocks == 0:
            continue
        seen.add(key)
        total = st.f_blocks * st.f_frsize
        out.append({"roots": [mnt], "total": total, "free": st.f_bavail * st.f_frsize, "used": total - st.f_bfree * st.f_frsize})
    return sorted(out, key=lambda s: -s["total"])[:4]


def os_name():
    m = re.search(r'PRETTY_NAME="?([^"\n]*)', read("/etc/os-release", "") or "")
    return m.group(1) if m else platform.system()


CPU_MODEL = re.sub(r"\s+", " ", (re.search(r"model name\s*:\s*(.*)", read("/proc/cpuinfo", "") or "") or [None, "CPU"])[1])
state = {"live": None}


def sampler():
    prev = None
    while True:
        now = time.time()
        cpu, net, io = cpu_times(), net_totals(), disk_io()
        if prev:
            dt = now - prev["ts"]

            def pct(i):
                d = cpu[i][1] - prev["cpu"][i][1]
                return max(0.0, min(100.0, 100.0 * (d - (cpu[i][0] - prev["cpu"][i][0])) / d)) if d > 0 else 0.0

            mem = {m.group(1): int(m.group(2)) * 1024 for m in re.finditer(r"^(\w+):\s+(\d+)", read("/proc/meminfo", "") or "", re.M)}
            state["live"] = {
                "ts": int(now * 1000),
                "cpu": {"percent": pct(0), "cores": [pct(i) for i in range(1, len(cpu))], "temp": temperatures()["cpu"], "model": CPU_MODEL, "threads": len(cpu) - 1},
                "memory": {"total": mem.get("MemTotal", 0), "available": mem.get("MemAvailable", 0), "used": mem.get("MemTotal", 0) - mem.get("MemAvailable", 0)},
                "net": {"rxPerSec": (net[0] - prev["net"][0]) / dt, "txPerSec": (net[1] - prev["net"][1]) / dt},
                "disk": {"readPerSec": (io[0] - prev["io"][0]) / dt, "writePerSec": (io[1] - prev["io"][1]) / dt},
                "load": [float(x) for x in (read("/proc/loadavg", "0 0 0") or "0 0 0").split()[:3]],
                "uptime": float((read("/proc/uptime", "0") or "0").split()[0]),
            }
        prev = {"ts": now, "cpu": cpu, "net": net, "io": io}
        time.sleep(2)


def llm():
    try:
        with urllib.request.urlopen(f"{LLAMA_SWAP}/running", timeout=1) as r:
            return [{"model": m.get("model"), "state": m.get("state")} for m in json.load(r).get("running", [])]
    except Exception:
        return None


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if ALLOW and self.client_address[0] not in ALLOW:
            return self.send_error(403)
        if not hmac.compare_digest(self.headers.get("Authorization") or "", f"Bearer {TOKEN}"):
            return self.send_error(401)
        if self.path != "/stats":
            return self.send_error(404)
        body = json.dumps({
            "info": {"hostname": socket.gethostname(), "kernel": platform.release(), "os": os_name(), "cpu": CPU_MODEL},
            "live": state["live"],
            "temps": temperatures(),
            "gpus": gpus(),
            "storage": storage(),
            "llm": llm(),
        }).encode()
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    threading.Thread(target=sampler, daemon=True).start()
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
