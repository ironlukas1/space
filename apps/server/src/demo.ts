import { Hono, type Context } from "hono";
import { upgradeWebSocket } from "hono/bun";
import { streamSSE } from "hono/streaming";
import { icons } from "./icons";

const GB = 1024 ** 3;
const TB = 1024 ** 4;
const BOOT = Date.now() - 14 * 86_400_000 - 6 * 3600_000;

type DemoApp = {
  id: string;
  name: string;
  category: string;
  description: string;
  icon: string;
  state: "running" | "stopped" | "restarting";
  image: string;
  port: number;
  compose: string;
};

const INITIAL_APPS: DemoApp[] = [
  {
    id: "jellyfin",
    name: "Jellyfin",
    category: "Media",
    description: "Media streaming server",
    icon: "jellyfin",
    state: "running",
    image: "jellyfin/jellyfin:10.10",
    port: 8096,
    compose: "services:\n  jellyfin:\n    image: jellyfin/jellyfin:10.10\n    restart: unless-stopped\n    devices:\n      - /dev/dri:/dev/dri\n    volumes:\n      - ./config:/config\n      - /media:/data/media:ro\n",
  },
  {
    id: "immich",
    name: "Immich",
    category: "Media",
    description: "Self-hosted photo & video library",
    icon: "immich",
    state: "running",
    image: "ghcr.io/immich-app/immich-server:release",
    port: 2283,
    compose: "services:\n  immich-server:\n    image: ghcr.io/immich-app/immich-server:release\n    restart: unless-stopped\n    depends_on: [redis, database]\n",
  },
  {
    id: "open-webui",
    name: "Open WebUI",
    category: "Tools",
    description: "Local LLM chat interface",
    icon: "open-webui",
    state: "running",
    image: "ghcr.io/open-webui/open-webui:main",
    port: 3000,
    compose: "services:\n  open-webui:\n    image: ghcr.io/open-webui/open-webui:main\n    restart: unless-stopped\n    environment:\n      - OLLAMA_BASE_URL=http://ai-node:11434\n",
  },
  {
    id: "homeassistant",
    name: "Home Assistant",
    category: "Home",
    description: "Smart home automation hub",
    icon: "home-assistant",
    state: "running",
    image: "ghcr.io/home-assistant/home-assistant:stable",
    port: 8123,
    compose: "services:\n  homeassistant:\n    image: ghcr.io/home-assistant/home-assistant:stable\n    restart: unless-stopped\n    network_mode: host\n",
  },
  {
    id: "grafana",
    name: "Grafana",
    category: "System",
    description: "Metrics & observability dashboards",
    icon: "grafana",
    state: "running",
    image: "grafana/grafana:latest",
    port: 3000,
    compose: "services:\n  grafana:\n    image: grafana/grafana:latest\n    restart: unless-stopped\n",
  },
  {
    id: "uptime-kuma",
    name: "Uptime Kuma",
    category: "System",
    description: "Service uptime & alert monitor",
    icon: "uptime-kuma",
    state: "running",
    image: "louislam/uptime-kuma:2",
    port: 3001,
    compose: "services:\n  uptime-kuma:\n    image: louislam/uptime-kuma:2\n    restart: unless-stopped\n",
  },
  {
    id: "forgejo",
    name: "Forgejo",
    category: "Tools",
    description: "Self-hosted Git forge",
    icon: "forgejo",
    state: "running",
    image: "codeberg.org/forgejo/forgejo:10",
    port: 3000,
    compose: "services:\n  forgejo:\n    image: codeberg.org/forgejo/forgejo:10\n    restart: unless-stopped\n",
  },
  {
    id: "n8n",
    name: "n8n",
    category: "Tools",
    description: "Workflow automation engine",
    icon: "n8n",
    state: "running",
    image: "n8nio/n8n:latest",
    port: 5678,
    compose: "services:\n  n8n:\n    image: n8nio/n8n:latest\n    restart: unless-stopped\n",
  },
  {
    id: "vaultwarden",
    name: "Vaultwarden",
    category: "Tools",
    description: "Bitwarden-compatible password vault",
    icon: "vaultwarden",
    state: "running",
    image: "vaultwarden/server:latest",
    port: 80,
    compose: "services:\n  vaultwarden:\n    image: vaultwarden/server:latest\n    restart: unless-stopped\n",
  },
  {
    id: "qbittorrent",
    name: "qBittorrent",
    category: "Downloads",
    description: "Torrent client",
    icon: "qbittorrent",
    state: "running",
    image: "lscr.io/linuxserver/qbittorrent:latest",
    port: 8080,
    compose: "services:\n  qbittorrent:\n    image: lscr.io/linuxserver/qbittorrent:latest\n    restart: unless-stopped\n",
  },
  {
    id: "radarr",
    name: "Radarr",
    category: "Downloads",
    description: "Movie collection manager",
    icon: "radarr",
    state: "running",
    image: "lscr.io/linuxserver/radarr:latest",
    port: 7878,
    compose: "services:\n  radarr:\n    image: lscr.io/linuxserver/radarr:latest\n    restart: unless-stopped\n",
  },
  {
    id: "sonarr",
    name: "Sonarr",
    category: "Downloads",
    description: "TV series collection manager",
    icon: "sonarr",
    state: "running",
    image: "lscr.io/linuxserver/sonarr:latest",
    port: 8989,
    compose: "services:\n  sonarr:\n    image: lscr.io/linuxserver/sonarr:latest\n    restart: unless-stopped\n",
  },
  {
    id: "searxng",
    name: "SearXNG",
    category: "Tools",
    description: "Privacy-respecting metasearch",
    icon: "searxng",
    state: "running",
    image: "searxng/searxng:latest",
    port: 8080,
    compose: "services:\n  searxng:\n    image: searxng/searxng:latest\n    restart: unless-stopped\n",
  },
  {
    id: "minecraft",
    name: "Minecraft",
    category: "Games",
    description: "Survival SMP server",
    icon: "minecraft",
    state: "running",
    image: "itzg/minecraft-server:latest",
    port: 25565,
    compose: "services:\n  minecraft:\n    image: itzg/minecraft-server:latest\n    environment:\n      EULA: 'TRUE'\n      TYPE: PAPER\n",
  },
];

const demoApps = new Map<string, DemoApp>(INITIAL_APPS.map((a) => [a.id, { ...a }]));

const demoHa = new Map<string, { id: string; domain: string; name: string; state: string; unit?: string }>([
  ["light.desk_lamp", { id: "light.desk_lamp", domain: "light", name: "Desk Lamp", state: "on" }],
  ["light.studio", { id: "light.studio", domain: "light", name: "Studio", state: "off" }],
  ["switch.ai_node", { id: "switch.ai_node", domain: "switch", name: "AI Node Plug", state: "on" }],
  ["sensor.office_temp", { id: "sensor.office_temp", domain: "sensor", name: "Office Temp", state: "21.8", unit: "°C" }],
]);

const demoMachinesPower = new Map<string, boolean>([
  ["homelab", true],
  ["ai-node", true],
  ["nas", true],
  ["workstation", false],
]);

const demoVms = new Map<string, { name: string; state: "running" | "shut off" | "paused"; cpus: number; memoryMb: number; os: string; variant: string; diskGb: number }>([
  ["ubuntu-dev", { name: "ubuntu-dev", state: "running", cpus: 4, memoryMb: 8192, os: "ubuntu", variant: "24.04 LTS", diskGb: 40 }],
  ["win11-gpu", { name: "win11-gpu", state: "shut off", cpus: 8, memoryMb: 16384, os: "windows", variant: "Windows 11 Pro", diskGb: 120 }],
  ["arch-lab", { name: "arch-lab", state: "shut off", cpus: 2, memoryMb: 4096, os: "arch", variant: "Rolling", diskGb: 30 }],
]);

type DemoFile = { name: string; type: "dir" | "file"; size: number; mtime: number; content?: string; mime?: string };

const NOW_MS = Date.now();
const DEMO_FS: Record<string, Record<string, DemoFile[]>> = {
  home: {
    "": [
      { name: "Documents", type: "dir", size: 0, mtime: NOW_MS - 3600_000 },
      { name: "Pictures", type: "dir", size: 0, mtime: NOW_MS - 7200_000 },
      { name: "Videos", type: "dir", size: 0, mtime: NOW_MS - 86_400_000 },
      { name: "Downloads", type: "dir", size: 0, mtime: NOW_MS - 1800_000 },
      {
        name: "welcome-to-space.md",
        type: "file",
        size: 620,
        mtime: NOW_MS - 600_000,
        mime: "text/markdown",
        content: `# Welcome to space (Live Demo)\n\nYou're exploring a live, read-only sandbox of **space** — a self-hosted Liquid Glass Web OS for your homelab.\n\n### Things to try:\n- Drag floating windows, snap them to screen edges, or press **Ctrl/Cmd + K** for Spotlight\n- Open **Terminal** and run \`neofetch\`, \`docker ps\`, or \`nvidia-smi\`\n- Open **Live Monitor** to inspect 3 simulated nodes (including dual GPUs)\n- Open **App Store** to browse and test-install an app\n- Right-click (or long-press on mobile) any app icon to edit its icon or hide it\n- Drag any app icon onto another to group them into a folder!\n`,
      },
      {
        name: "docker-compose.yml",
        type: "file",
        size: 410,
        mtime: NOW_MS - 5400_000,
        mime: "text/yaml",
        content: `services:\n  space:\n    image: ghcr.io/ironlukas1/space:latest\n    container_name: space\n    restart: unless-stopped\n    ports:\n      - "3000:3000"\n    volumes:\n      - ./data:/data\n      - /var/run/docker.sock:/var/run/docker.sock\n`,
      },
    ],
    Documents: [
      {
        name: "homelab-notes.md",
        type: "file",
        size: 340,
        mtime: NOW_MS - 12_000_000,
        mime: "text/markdown",
        content: `# Homelab Notes\n\n- **homelab**: Ryzen 9 7950X · 64 GB DDR5 · RTX 5070 Ti · 2 TB NVMe\n- **ai-node**: Threadripper · 128 GB ECC · RTX 3090 24 GB\n- **nas**: 32 TB ZFS RAIDZ2 · 10 GbE\n`,
      },
      {
        name: "machines.json",
        type: "file",
        size: 290,
        mtime: NOW_MS - 40_000_000,
        mime: "application/json",
        content: JSON.stringify(
          [
            { id: "homelab", name: "homelab", role: "Primary · RTX 5070 Ti", ip: "10.0.10.10", kind: "server" },
            { id: "ai-node", name: "ai-node", role: "Inference · RTX 3090", ip: "10.0.10.20", kind: "ai" },
          ],
          null,
          2,
        ),
      },
    ],
    Pictures: [
      {
        name: "aurora-preview.svg",
        type: "file",
        size: 512,
        mtime: NOW_MS - 20_000_000,
        mime: "image/svg+xml",
        content: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0a1628"/><stop offset="50%" stop-color="#134e4a"/><stop offset="100%" stop-color="#312e81"/></linearGradient></defs><rect width="800" height="500" fill="url(#g)"/><circle cx="580" cy="140" r="95" fill="#8b9cff" fill-opacity=".28"/><text x="400" y="265" text-anchor="middle" fill="#eef2ff" font-family="system-ui" font-size="42" font-weight="600">space · Liquid Glass OS</text></svg>`,
      },
    ],
    Videos: [],
    Downloads: [
      { name: "ubuntu-24.04-live-server.iso", type: "file", size: 2.6 * GB, mtime: NOW_MS - 90_000_000, mime: "application/octet-stream", content: "ISO image placeholder" },
    ],
  },
  stacks: {
    "": [
      { name: "media", type: "dir", size: 0, mtime: NOW_MS - 7200_000 },
      { name: "monitoring", type: "dir", size: 0, mtime: NOW_MS - 86_400_000 },
    ],
    media: [
      { name: "docker-compose.yml", type: "file", size: 420, mtime: NOW_MS - 7200_000, mime: "text/yaml", content: INITIAL_APPS[0].compose },
    ],
    monitoring: [
      { name: "docker-compose.yml", type: "file", size: 320, mtime: NOW_MS - 86_400_000, mime: "text/yaml", content: INITIAL_APPS[4].compose },
    ],
  },
};

const DEMO_STORE_APPS = [
  {
    key: "umbrel:paperless-ngx",
    source: "umbrel" as const,
    id: "paperless-ngx",
    name: "Paperless-ngx",
    tagline: "Scan, index, and archive all your physical documents",
    description: "A community-supported supercharged document management system with OCR, tags, and instant full-text search.",
    category: "Files",
    version: "2.15.3",
    icon: "paperless-ngx",
    gallery: [],
    port: 8000,
    website: "https://docs.paperless-ngx.com",
    developer: "Paperless-ngx",
    supported: true,
    reason: null,
  },
  {
    key: "umbrel:nextcloud",
    source: "umbrel" as const,
    id: "nextcloud",
    name: "Nextcloud",
    tagline: "Self-hosted cloud storage, calendar, and office suite",
    description: "Keep your files, contacts, calendars, and notes on your own server under your control.",
    category: "Files",
    version: "31.0.2",
    icon: "nextcloud",
    gallery: [],
    port: 8080,
    website: "https://nextcloud.com",
    developer: "Nextcloud GmbH",
    supported: true,
    reason: null,
  },
  {
    key: "casaos:adguard-home",
    source: "casaos" as const,
    id: "adguard-home",
    name: "AdGuard Home",
    tagline: "Network-wide ads & trackers blocking DNS server",
    description: "Free and open-source, powerful network-wide ads & trackers blocking DNS server.",
    category: "Networking",
    version: "0.107.59",
    icon: "adguard-home",
    gallery: [],
    port: 3000,
    website: "https://adguard.com/en/adguard-home/overview.html",
    developer: "AdGuard",
    supported: true,
    reason: null,
  },
  {
    key: "umbrel:audiobookshelf",
    source: "umbrel" as const,
    id: "audiobookshelf",
    name: "Audiobookshelf",
    tagline: "Self-hosted audiobook and podcast server",
    description: "Stream audiobooks and podcasts across all your devices with progress sync.",
    category: "Media",
    version: "2.20.0",
    icon: "audiobookshelf",
    gallery: [],
    port: 13378,
    website: "https://www.audiobookshelf.org",
    developer: "advplyr",
    supported: true,
    reason: null,
  },
  {
    key: "casaos:excalidraw",
    source: "casaos" as const,
    id: "excalidraw",
    name: "Excalidraw",
    tagline: "Virtual whiteboard for sketching hand-drawn diagrams",
    description: "Collaborative, end-to-end encrypted hand-drawn style diagramming whiteboard.",
    category: "Productivity",
    version: "latest",
    icon: "excalidraw",
    gallery: [],
    port: 80,
    website: "https://excalidraw.com",
    developer: "Excalidraw",
    supported: true,
    reason: null,
  },
  {
    key: "umbrel:stirling-pdf",
    source: "umbrel" as const,
    id: "stirling-pdf",
    name: "Stirling-PDF",
    tagline: "Locally hosted all-in-one PDF manipulation suite",
    description: "Merge, split, convert, OCR, sign, and compress PDFs privately in your homelab.",
    category: "Utilities",
    version: "0.45.0",
    icon: "stirling-pdf",
    gallery: [],
    port: 8080,
    website: "https://stirlingpdf.com",
    developer: "Stirling-Tools",
    supported: true,
    reason: null,
  },
];

const demoJobs = new Map<string, { key: string; state: "running" | "done" | "error"; lines: string[]; error: string | null; at: number }>();

const demoNotifications = [
  { id: "d1", ts: Date.now() - 180_000, source: "space", level: "info" as const, title: "Welcome to space Demo Mode", body: "All metrics, apps, files, and terminal commands are safely simulated.", app: null, read: false },
  { id: "d2", ts: Date.now() - 1400_000, source: "uptime", level: "success" as const, title: "All 14 services healthy", body: "Uptime Kuma reported 99.98% 30-day availability.", app: null, read: false },
  { id: "d3", ts: Date.now() - 5400_000, source: "docker", level: "info" as const, title: "Immich updated to v1.132", body: "Container recreated with zero downtime.", app: "immich", read: true },
];

function wave(phase: number, min: number, max: number, speed = 1): number {
  const t = (Date.now() / 1000) * speed + phase;
  const v = 0.5 + 0.35 * Math.sin(t * 0.35) + 0.15 * Math.sin(t * 1.13 + phase);
  return min + (max - min) * v;
}

function demoOverview(host: string) {
  const id = !host || host === "local" ? "homelab" : host;
  const ts = Date.now();
  const uptime = Math.floor((ts - BOOT) / 1000);
  if (id === "ai-node") {
    const cpu = wave(2.1, 14, 42, 0.9);
    const gpuUtil = wave(1.4, 38, 86, 0.7);
    return {
      info: { hostname: "ai-node", kernel: "6.12.9-arch1-1", os: "Arch Linux", cpu: "AMD Threadripper PRO 5955WX" },
      live: {
        ts,
        cpu: { percent: cpu, cores: Array.from({ length: 16 }, (_, i) => wave(i * 0.7, 8, 58)), temp: 54, model: "Threadripper PRO 5955WX", threads: 32 },
        memory: { total: 128 * GB, used: 46.2 * GB, available: 81.8 * GB },
        net: { rxPerSec: wave(3.3, 4e6, 48e6), txPerSec: wave(4.2, 2e6, 22e6) },
        disk: { readPerSec: 18e6, writePerSec: 6e6 },
        load: [1.82, 1.64, 1.41],
        uptime: uptime - 86_400,
      },
      temps: { cpu: 54, cpuCoresMax: 61, nvme: [38, 41], board: [] },
      gpus: [
        { name: "NVIDIA GeForce RTX 3090", vendor: "nvidia", util: Math.round(gpuUtil), memUsed: 18.4 * GB, memTotal: 24 * GB, temp: Math.round(wave(0.9, 58, 72)), power: Math.round(wave(0.9, 180, 290)), freqMhz: 1740 },
      ],
      storage: [{ roots: ["Models", "Home"], total: 4 * TB, used: 2.31 * TB, free: 1.69 * TB }],
      llm: [{ model: "qwen3-32b-instruct", state: "loaded" }],
    };
  }
  if (id === "nas") {
    const cpu = wave(5.1, 3, 14, 0.5);
    return {
      info: { hostname: "nas", kernel: "6.6.72-truenas", os: "TrueNAS SCALE", cpu: "Intel Xeon E-2356G" },
      live: {
        ts,
        cpu: { percent: cpu, cores: Array.from({ length: 12 }, (_, i) => wave(i * 0.5, 2, 18)), temp: 39, model: "Intel Xeon E-2356G", threads: 12 },
        memory: { total: 64 * GB, used: 51.4 * GB, available: 12.6 * GB },
        net: { rxPerSec: wave(1.1, 12e6, 110e6), txPerSec: wave(2.4, 24e6, 185e6) },
        disk: { readPerSec: 140e6, writePerSec: 45e6 },
        load: [0.42, 0.51, 0.48],
        uptime: uptime + 30 * 86_400,
      },
      temps: { cpu: 39, cpuCoresMax: 43, nvme: [34, 35], board: [] },
      gpus: [],
      storage: [{ roots: ["ZFS Tank (RAIDZ2)"], total: 32 * TB, used: 18.4 * TB, free: 13.6 * TB }],
      llm: null,
    };
  }
  const cpu = wave(0.4, 8, 28, 0.8);
  const gpuUtil = wave(2.6, 6, 34, 0.6);
  return {
    info: { hostname: "homelab", kernel: "6.12.11-generic", os: "Debian GNU/Linux 13", cpu: "AMD Ryzen 9 7950X" },
    live: {
      ts,
      cpu: { percent: cpu, cores: Array.from({ length: 16 }, (_, i) => wave(i * 0.6, 4, 36)), temp: Math.round(wave(0.2, 42, 51)), model: "AMD Ryzen 9 7950X", threads: 32 },
      memory: { total: 64 * GB, used: 18.6 * GB, available: 45.4 * GB },
      net: { rxPerSec: wave(0.8, 1.8e6, 26e6), txPerSec: wave(1.9, 1.2e6, 18e6) },
      disk: { readPerSec: 12e6, writePerSec: 8e6 },
      load: [0.76, 0.84, 0.72],
      uptime,
    },
    temps: { cpu: Math.round(wave(0.2, 42, 51)), cpuCoresMax: 56, nvme: [37, 39], board: [] },
    gpus: [
      { name: "NVIDIA GeForce RTX 5070 Ti", vendor: "nvidia", util: Math.round(gpuUtil), memUsed: 4.8 * GB, memTotal: 16 * GB, temp: Math.round(wave(1.5, 41, 52)), power: Math.round(wave(1.5, 28, 84)), freqMhz: 2490 },
    ],
    storage: [
      { roots: ["Home", "Stacks"], total: 2 * TB, used: 0.94 * TB, free: 1.06 * TB },
      { roots: ["Media"], total: 8 * TB, used: 4.7 * TB, free: 3.3 * TB },
    ],
    llm: null,
  };
}

const DEMO_DEFAULT_PREFS = {
  wallpaper: "aurora",
  glass: "liquid",
  wallpaperPause: "windows",
  reduceMotion: false,
  dock: ["files", "monitor", "terminal", "vms", "machines", "store", "settings"],
  desktopWidgets: ["storage", "memory", "clock", "weather", "gpu"],
  shortcuts: [],
  folders: [
    { id: "media", name: "Media", keys: ["app:jellyfin", "app:immich", "app:radarr", "app:sonarr"], locked: false },
    { id: "monitoring", name: "Monitoring", keys: ["app:grafana", "app:uptime-kuma"], locked: false },
    { id: "automation", name: "Automation", keys: ["app:homeassistant", "app:n8n"], locked: false },
  ],
  positions: {},
  appOverrides: {},
  hiddenApps: [],
  showWidgetLabels: false,
  iconPack: "default",
  iconHue: 260,
  weather: { name: "Reykjavik", lat: 64.1466, lon: -21.9426 },
};

function appViewOf(a: DemoApp) {
  return {
    id: a.id,
    name: a.name,
    category: a.category,
    description: a.description,
    icon: a.icon,
    href: null,
    open: "tab" as const,
    state: a.state,
    containers: [{ name: a.id, state: a.state, status: a.state === "running" ? "Up 14 days (healthy)" : "Exited (0) 2m ago", image: a.image }],
    composeFile: `/stacks/${a.id}/docker-compose.yml`,
  };
}

export const demoApi = new Hono();

demoApi.get("/health", (c) => c.json({ ok: true, demo: true }));

demoApi.get("/auth/state", (c) =>
  c.json({ onboarded: true, authed: true, name: "Explorer", hostName: "homelab", privateDomain: null, demo: true }),
);
demoApi.post("/auth/logout", (c) => c.json({ ok: true }));
demoApi.post("/auth/name", (c) => c.json({ ok: true }));

demoApi.get("/prefs", (c) => c.json(DEMO_DEFAULT_PREFS));
demoApi.put("/prefs", (c) => c.json({ ok: true }));

demoApi.get("/apps", (c) => c.json({ apps: [...demoApps.values()].map(appViewOf), others: [] }));
demoApi.post("/apps/:id/:action{start|stop|restart}", (c) => {
  const a = demoApps.get(c.req.param("id"));
  if (!a) return c.json({ error: "unknown app" }, 404);
  const action = c.req.param("action");
  a.state = action === "stop" ? "stopped" : "running";
  return c.json({ ok: true });
});
demoApi.get("/apps/:id/logs", (c) => {
  const id = c.req.param("id");
  return streamSSE(c, async (stream) => {
    const lines = [
      `[${new Date().toISOString()}] INFO  ${id}: starting service in demo sandbox`,
      `[${new Date().toISOString()}] INFO  ${id}: listening on :${demoApps.get(id)?.port ?? 8080}`,
      `[${new Date().toISOString()}] INFO  ${id}: healthcheck passed (1.8ms)`,
      `[${new Date().toISOString()}] INFO  ${id}: connected to homelab network`,
    ];
    for (const l of lines) await stream.writeSSE({ event: "stdout", data: l });
    let closed = false;
    stream.onAbort(() => {
      closed = true;
    });
    while (!closed) {
      await Bun.sleep(4000);
      if (closed) break;
      await stream.writeSSE({ event: "stdout", data: `[${new Date().toISOString()}] INFO  ${id}: heartbeat ok · mem ${(80 + Math.random() * 40).toFixed(1)} MB` });
    }
  });
});
demoApi.get("/apps/:id/compose", (c) => {
  const a = demoApps.get(c.req.param("id"));
  if (!a) return c.json({ error: "unknown app" }, 404);
  return c.json({ path: `/stacks/${a.id}/docker-compose.yml`, content: a.compose, watchtower: true });
});
demoApi.post("/apps/:id/compose/validate", (c) => c.json({ ok: true, output: "Configuration valid (demo)" }));
demoApi.put("/apps/:id/compose", (c) => c.json({ ok: true }));
demoApi.post("/apps/:id/compose/apply", (c) => c.json({ ok: true }));
demoApi.put("/apps/:id/watchtower", (c) => c.json({ ok: true }));
demoApi.get("/apps/:id/updates", (c) => c.json({ upToDate: true, checkedAt: Date.now() }));
demoApi.get("/apps/:id/metrics", (c) => {
  const now = Math.floor(Date.now() / 1000);
  const pts = Array.from({ length: 30 }, (_, i) => [now - (29 - i) * 60, Number(wave(i * 0.4, 1.5, 14).toFixed(2))]);
  return c.json({ available: true, cpu: pts, mem: pts.map(([t, v]) => [t, Math.round(v * 28 * 1024 * 1024)]) });
});
demoApi.get("/apps-info", (c) =>
  c.json(
    Object.fromEntries(
      [...demoApps.values()].map((a) => [a.id, { uptime: 99.98, status: a.state === "running" ? "up" : "down", latency: Math.round(2 + Math.random() * 8) }]),
    ),
  ),
);
demoApi.get("/exposure", (c) => c.json({}));
demoApi.put("/apps/:id/exposure", (c) => c.json({ ok: true }));

demoApi.get("/system/hosts", (c) =>
  c.json([
    { id: "homelab", name: "homelab", local: true },
    { id: "ai-node", name: "ai-node", local: false },
    { id: "nas", name: "nas", local: false },
  ]),
);
demoApi.get("/system/overview", (c) => c.json(demoOverview(c.req.query("host") ?? "homelab")));
demoApi.get("/system/live", (c) => c.json(demoOverview("homelab").live));
demoApi.get("/system/versions", (c) => c.json({ current: "demo", tags: ["demo"] }));

demoApi.get("/metrics/containers", (c) =>
  c.json({
    available: true,
    containers: [...demoApps.values()].slice(0, 8).map((a, i) => ({
      name: a.id,
      cpu: Number(wave(i, 0.4, 12).toFixed(2)),
      mem: Math.round((120 + i * 95) * 1024 * 1024),
    })),
  }),
);
demoApi.get("/metrics/host", (c) => {
  const now = Math.floor(Date.now() / 1000);
  const cpu = Array.from({ length: 40 }, (_, i) => [now - (39 - i) * 60, Number(wave(i * 0.3, 8, 32).toFixed(1))]);
  const mem = Array.from({ length: 40 }, (_, i) => [now - (39 - i) * 60, Number(wave(i * 0.2, 26, 34).toFixed(1))]);
  return c.json({ available: true, cpu, mem });
});

demoApi.get("/machines", (c) => {
  const h = demoOverview("homelab");
  const ai = demoOverview("ai-node");
  const nas = demoOverview("nas");
  const aiOn = demoMachinesPower.get("ai-node") ?? true;
  const wsOn = demoMachinesPower.get("workstation") ?? false;
  return c.json([
    {
      id: "homelab",
      name: "homelab",
      role: "Primary · RTX 5070 Ti",
      ip: "10.0.10.10",
      kind: "server",
      local: true,
      online: true,
      latency: 0,
      monitor: true,
      switch: null,
      stats: { cpu: h.live.cpu.percent, memUsed: h.live.memory.used, memTotal: h.live.memory.total, uptime: h.live.uptime, cpuName: h.info.cpu, gpu: h.gpus[0], llm: null },
    },
    {
      id: "ai-node",
      name: "ai-node",
      role: "Inference · RTX 3090",
      ip: "10.0.10.20",
      kind: "ai",
      online: aiOn,
      latency: aiOn ? 1 : null,
      monitor: true,
      switch: { entity: "switch.ai_node", state: aiOn ? "on" : "off" },
      stats: aiOn ? { cpu: ai.live.cpu.percent, memUsed: ai.live.memory.used, memTotal: ai.live.memory.total, uptime: ai.live.uptime, cpuName: ai.info.cpu, gpu: ai.gpus[0], llm: ai.llm } : null,
    },
    {
      id: "nas",
      name: "nas",
      role: "TrueNAS · 32 TB ZFS",
      ip: "10.0.10.30",
      kind: "server",
      online: true,
      latency: 2,
      monitor: true,
      switch: null,
      stats: { cpu: nas.live.cpu.percent, memUsed: nas.live.memory.used, memTotal: nas.live.memory.total, uptime: nas.live.uptime, cpuName: nas.info.cpu, gpu: null, llm: null },
    },
    {
      id: "workstation",
      name: "Workstation",
      role: "Desktop PC",
      ip: "10.0.10.42",
      kind: "pc",
      online: wsOn,
      latency: wsOn ? 1 : null,
      monitor: false,
      switch: { entity: "switch.workstation", state: wsOn ? "on" : "off" },
      stats: null,
    },
  ]);
});
demoApi.post("/machines/:id/power", async (c) => {
  const id = c.req.param("id");
  const { on } = await c.req.json<{ on: boolean }>().catch(() => ({ on: true }));
  demoMachinesPower.set(id, Boolean(on));
  return c.json({ ok: true });
});

// --- Virtual Files ---
demoApi.get("/files/roots", (c) =>
  c.json([
    { id: "home", name: "Home", icon: "home", available: true },
    { id: "stacks", name: "App configs", icon: "config", available: true },
  ]),
);
demoApi.get("/files/list", (c) => {
  const root = c.req.query("root") ?? "home";
  const path = (c.req.query("path") ?? "").replace(/^\/+|\/+$/g, "");
  const entries = (DEMO_FS[root]?.[path] ?? []).map((f) => ({ name: f.name, type: f.type, size: f.size, mtime: f.mtime }));
  return c.json({ entries });
});
demoApi.get("/files/recent", (c) =>
  c.json([
    { root: "home", path: "", name: "welcome-to-space.md", size: 620, mtime: NOW_MS - 600_000 },
    { root: "home", path: "", name: "docker-compose.yml", size: 410, mtime: NOW_MS - 5400_000 },
    { root: "home", path: "Documents", name: "homelab-notes.md", size: 340, mtime: NOW_MS - 12_000_000 },
  ]),
);
demoApi.get("/files/search-all", (c) => {
  const q = (c.req.query("q") ?? "").toLowerCase();
  const hits: { root: string; rootName: string; path: string; name: string; type: "dir" | "file" }[] = [];
  for (const [root, dirs] of Object.entries(DEMO_FS)) {
    for (const [dir, list] of Object.entries(dirs)) {
      for (const f of list) {
        if (f.name.toLowerCase().includes(q)) hits.push({ root, rootName: root === "home" ? "Home" : "App configs", path: dir, name: f.name, type: f.type });
      }
    }
  }
  return c.json(hits.slice(0, 30));
});
demoApi.get("/files/raw", (c) => {
  const root = c.req.query("root") ?? "home";
  const full = (c.req.query("path") ?? "").replace(/^\/+|\/+$/g, "");
  const parts = full.split("/");
  const name = parts.pop() ?? "";
  const dir = parts.join("/");
  const hit = (DEMO_FS[root]?.[dir] ?? []).find((f) => f.name === name);
  if (!hit || hit.type === "dir") return c.text("not found", 404);
  return new Response(hit.content ?? "", { headers: { "content-type": hit.mime ?? "text/plain; charset=utf-8" } });
});
demoApi.all("/files/*", (c) => c.json({ error: "Files are read-only in Demo Mode" }, 403));

// --- Demo App Store ---
demoApi.get("/store", (c) =>
  c.json({
    apps: DEMO_STORE_APPS,
    installed: [...demoApps.keys()],
    at: Date.now(),
    refreshing: false,
    error: null,
  }),
);
demoApi.get("/store/app", (c) => {
  const key = c.req.query("key");
  const hit = DEMO_STORE_APPS.find((a) => a.key === key);
  return hit ? c.json(hit) : c.json({ error: "not found" }, 404);
});
demoApi.get("/store/preview", (c) => {
  const key = c.req.query("key");
  const hit = DEMO_STORE_APPS.find((a) => a.key === key);
  if (!hit) return c.json({ error: "not found" }, 404);
  return c.json({
    container: `store-${hit.id}`,
    port: hit.port ?? 8080,
    files: [],
    notes: ["Demo Mode: simulates install without touching Docker"],
    compose: `services:\n  ${hit.id}:\n    image: ${hit.id}:latest\n    container_name: store-${hit.id}\n    restart: unless-stopped\n    ports:\n      - "${hit.port ?? 8080}:${hit.port ?? 8080}"\n`,
  });
});
demoApi.get("/store/jobs", (c) => c.json([...demoJobs.values()]));
demoApi.post("/store/install", async (c) => {
  const { key } = await c.req.json<{ key: string }>();
  const hit = DEMO_STORE_APPS.find((a) => a.key === key);
  if (!hit) return c.json({ error: "not found" }, 404);
  const job = { key, state: "running" as const, lines: [`Pulling ${hit.name} (${hit.version})…`], error: null, at: Date.now() };
  demoJobs.set(key, job);
  setTimeout(() => job.lines.push("Creating container store-" + hit.id + "…"), 700);
  setTimeout(() => {
    job.lines.push(`${hit.name} is up and healthy!`);
    (job as { state: string }).state = "done";
    demoApps.set(hit.id, {
      id: hit.id,
      name: hit.name,
      category: hit.category,
      description: hit.tagline,
      icon: hit.icon,
      state: "running",
      image: `${hit.id}:${hit.version}`,
      port: hit.port ?? 8080,
      compose: `services:\n  ${hit.id}:\n    image: ${hit.id}:${hit.version}\n`,
    });
  }, 1600);
  return c.json(job);
});
demoApi.post("/store/uninstall", async (c) => {
  const { id } = await c.req.json<{ id: string }>();
  demoApps.delete(id);
  return c.json({ ok: true });
});

// --- Demo VMs ---
demoApi.get("/vms", (c) =>
  c.json(
    [...demoVms.values()].map((v) => ({
      ...v,
      autostart: v.name === "ubuntu-dev",
      hasSnapshot: v.name === "ubuntu-dev",
      vnc: false,
      stream: false,
    })),
  ),
);
demoApi.get("/vms/host", (c) => c.json({ available: true, cpus: 32, memoryMb: 65536, freeDiskGb: 1080 }));
demoApi.get("/vms/catalog", (c) => c.json([]));
demoApi.post("/vms/:name/:action", (c) => {
  const v = demoVms.get(c.req.param("name"));
  if (!v) return c.json({ error: "not found" }, 404);
  const act = c.req.param("action");
  if (act === "start" || act === "resume") v.state = "running";
  else if (act === "suspend") v.state = "paused";
  else v.state = "shut off";
  return c.json({ ok: true });
});

// --- Demo Home Assistant ---
demoApi.get("/ha", (c) => c.json({ url: "http://homeassistant.local:8123", configured: true, entities: [...demoHa.keys()] }));
demoApi.get("/ha/entities", (c) => c.json([...demoHa.values()]));
demoApi.get("/ha/states", (c) => c.json([...demoHa.values()]));
demoApi.post("/ha/action", async (c) => {
  const { entity_id, service } = await c.req.json<{ entity_id: string; service?: string }>();
  const ent = demoHa.get(entity_id);
  if (ent) {
    if (service === "turn_on") ent.state = "on";
    else if (service === "turn_off") ent.state = "off";
    else ent.state = ent.state === "on" ? "off" : "on";
  }
  return c.json({ ok: true });
});

// --- Notifications, Updates, Wallpapers, Icons ---
demoApi.get("/notifications", (c) => c.json(demoNotifications));
demoApi.post("/notifications/read", (c) => {
  demoNotifications.forEach((n) => (n.read = true));
  return c.json({ ok: true });
});
demoApi.post("/notifications/clear", (c) => c.json({ ok: true }));
demoApi.get("/notifications/stream", (c) =>
  streamSSE(c, async (stream) => {
    let closed = false;
    stream.onAbort(() => {
      closed = true;
    });
    while (!closed) {
      await Bun.sleep(25_000);
      if (!closed) await stream.writeSSE({ event: "ping", data: "" });
    }
  }),
);
demoApi.get("/updates", (c) => c.json({ apps: {}, checkedAt: Date.now() }));
demoApi.get("/kuma", (c) => c.json({ available: true, watched: 14, total: 14, missing: [] }));
demoApi.get("/hooks", (c) => c.json({ alertmanager: "http://space:3000/hooks/demo/alertmanager", uptime: "http://space:3000/hooks/demo/uptime", generic: "http://space:3000/hooks/demo/generic" }));
demoApi.get("/wallpapers", (c) => c.json({ rendered: [], user: [] }));
demoApi.route("/icons", icons);

// --- Interactive Mock Terminal WebSocket ---
const NEOFETCH = [
  "\x1b[38;5;111m       .---.         \x1b[1;37mexplorer\x1b[0m@\x1b[1;38;5;111mhomelab\x1b[0m",
  "\x1b[38;5;111m     /   _   \\       \x1b[0m----------------",
  "\x1b[38;5;111m    |  ( o )  |      \x1b[1;38;5;111mOS:\x1b[0m space Liquid Glass Web OS (Demo)",
  "\x1b[38;5;111m     \\       /       \x1b[1;38;5;111mHost:\x1b[0m AMD Ryzen 9 7950X · 64 GB DDR5",
  "\x1b[38;5;111m       '---'         \x1b[1;38;5;111mGPU:\x1b[0m NVIDIA GeForce RTX 5070 Ti (16 GB)",
  "\x1b[38;5;111m                     \x1b[1;38;5;111mContainers:\x1b[0m 14 running · 3 nodes online",
  "\x1b[38;5;111m                     \x1b[1;38;5;111mUptime:\x1b[0m 14 days, 6 hours",
].join("\r\n");

export const demoTerminalSocket = upgradeWebSocket((_c: Context) => {
  let buf = "";
  const prompt = () => "\x1b[1;38;5;111mexplorer@homelab\x1b[0m:\x1b[1;34m~\x1b[0m$ ";
  const exec = (raw: string): string => {
    const cmd = raw.trim();
    if (!cmd) return "";
    if (cmd === "help")
      return "Demo shell commands: \x1b[1mneofetch\x1b[0m, \x1b[1mdocker ps\x1b[0m, \x1b[1mnvidia-smi\x1b[0m, \x1b[1mls\x1b[0m, \x1b[1mfree -h\x1b[0m, \x1b[1muptime\x1b[0m, \x1b[1muname -a\x1b[0m, \x1b[1mclear\x1b[0m";
    if (cmd === "neofetch" || cmd === "fastfetch") return NEOFETCH;
    if (cmd === "ls" || cmd === "ls -la") return "\x1b[1;34mDocuments  Downloads  Pictures  Videos\x1b[0m  docker-compose.yml  welcome-to-space.md";
    if (cmd === "whoami") return "explorer";
    if (cmd === "pwd") return "/home/explorer";
    if (cmd === "uname -a") return "Linux homelab 6.12.11-generic #1 SMP x86_64 GNU/Linux";
    if (cmd === "uptime") return " 12:34:56 up 14 days,  6:12,  1 user,  load average: 0.76, 0.84, 0.72";
    if (cmd === "free -h") return "               total        used        free      available\r\nMem:            64Gi        18Gi        45Gi           45Gi";
    if (cmd === "docker ps") {
      const header = "NAMES           STATUS                  IMAGE";
      const rows = [...demoApps.values()].slice(0, 8).map((a) => `${a.id.padEnd(15)} ${(a.state === "running" ? "Up 14 days (healthy)" : "Exited").padEnd(23)} ${a.image}`);
      return [header, ...rows].join("\r\n");
    }
    if (cmd === "nvidia-smi") {
      return [
        "+-----------------------------------------------------------------------------+",
        "| NVIDIA GeForce RTX 5070 Ti    | 44C   32W / 300W |  4820MiB / 16384MiB | 18% |",
        "+-----------------------------------------------------------------------------+",
      ].join("\r\n");
    }
    if (cmd.startsWith("cat ")) return "Read-only demo sandbox — open the Files app to view full files.";
    return `bash: ${cmd.split(" ")[0]}: demo sandbox (type 'help' for available commands)`;
  };

  return {
    onOpen(_evt, ws) {
      ws.send(`\x1b[2m# space Demo Shell — type 'help', 'neofetch', 'docker ps', or 'nvidia-smi'\x1b[0m\r\n${prompt()}`);
    },
    onMessage(evt, ws) {
      const data = typeof evt.data === "string" ? evt.data : new TextDecoder().decode(evt.data as ArrayBuffer);
      if (data.startsWith("\x00{")) return; // resize
      for (const ch of data) {
        if (ch === "\r" || ch === "\n") {
          ws.send("\r\n");
          if (buf.trim() === "clear") ws.send("\x1b[2J\x1b[H");
          else {
            const out = exec(buf);
            if (out) ws.send(out + "\r\n");
          }
          buf = "";
          ws.send(prompt());
        } else if (ch === "\x7f" || ch === "\b") {
          if (buf.length) {
            buf = buf.slice(0, -1);
            ws.send("\b \b");
          }
        } else if (ch === "\x03") {
          buf = "";
          ws.send("^C\r\n" + prompt());
        } else if (ch >= " ") {
          buf += ch;
          ws.send(ch);
        }
      }
    },
  };
});
