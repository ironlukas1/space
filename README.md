# space

**A self-hosted Liquid Glass Web OS for your homelab.**

`space` turns your Docker server into a fast, floating-window desktop right in your browser — combining a real WebGL liquid-glass UI, a unified **Umbrel + CasaOS App Store**, live multi-host telemetry, a file manager, terminal, Home Assistant controls, and optional hardware-accelerated WebRTC VM streaming.

![space login screen with WebGL Saturn wallpaper and Liquid Glass card](docs/login.jpg)

---

## Highlights

- **Liquid Glass Desktop & Mobile OS** — Real WebGL refraction shaders (with Frosted & Low-Power modes), draggable/snappable floating windows on desktop, an iOS-style touch springboard with snap-scrolling widget carousel & full-screen glass app sheets on mobile, spring-animated Dock, Launchpad, drag-to-folder, and `Cmd/Ctrl + K` Spotlight search.
- **Zero-Config Docker Discovery + 3,600+ Smart Icons** — Automatically detects Compose stacks on your host, matches icons from `dashboard-icons` (cached locally) or site favicons, and lets you right-click any app to customize its name, icon, URL, or hide background stacks.
- **Unified App Store** — Browse, search, preview translated `docker-compose.yml`, and 1-click install apps from both the **Umbrel** and **CasaOS** catalogs — or deploy any custom Docker Hub / OCI image.
- **Built-in OS Apps**:
  - **Files** — Multi-root file browser with drag-and-drop uploads, thumbnails, PDF preview, and code/YAML editing.
  - **Live Monitor & Machines** — Real-time CPU, RAM, network, storage, temperatures, NVIDIA GPU stats, top containers, and multi-host monitoring via lightweight `agent/space-agent.py` + Home Assistant power toggles.
  - **Terminal** — Multi-tab xterm.js shell (container shell in Standard Mode, full host shell in Full OS Mode).
  - **Virtual Machines** *(Full OS Mode)* — Create and manage QEMU/KVM libvirt VMs with a built-in Go WebRTC hardware-accelerated video streamer (`space-stream`) and noVNC fallback.
  - **Desktop Widgets** — Storage, Memory, CPU, Network, GPU, Clock, Weather, Recents, Folders, Machines, Home Assistant entities, Apps health, and Notifications.
- **Security First** — Mandatory first-run setup token (`docker logs space`), Argon2id password hashing + **TOTP 2FA**, HttpOnly session cookies, CSRF origin guards, and optional Traefik forward-auth for private apps.

---

## Quickstart

### Option 1: Standard / Safe Mode *(Recommended to start)*

Runs without `privileged: true` or `pid: host`. Works out of the box on your LAN at `http://<server-ip>:3000`:

```bash
git clone https://github.com/ironlukas1/space.git
cd space
cp .env.example .env
docker compose up -d
```

Get your one-time setup link from the container logs:

```bash
docker logs space | grep "not set up yet"
```

Open that URL in your browser (replace `localhost:3000` with your server's IP if remote) to create your account and pair your TOTP authenticator app.

### Option 2: Full OS Mode *(Host Terminal, GPU Telemetry & KVM VMs)*

Layer [docker-compose.full.yml](docker-compose.full.yml) when you want host `nsenter` terminal access, host GPU stats, and libvirt/QEMU VM streaming:

```bash
docker compose -f docker-compose.yml -f docker-compose.full.yml up -d
```

> **Security note:** Full OS Mode uses `privileged: true` and `pid: host` specifically so the Terminal app can open a host shell (`nsenter`) and the VM app can talk to host `libvirtd`. If you only want the dashboard, App Store, Files, and Docker monitoring, stick to Standard Mode (`docker-compose.yml` only) — and optionally place a `docker-socket-proxy` in front of `/var/run/docker.sock`.

### Option 3: Public Demo Mode *(Zero Host / Docker Access)*

Try `space` in a fully interactive, read-only sandbox (simulated multi-node metrics, mock terminal with `neofetch` / `docker ps`, sample files, demo App Store & Home Assistant toggles — no Docker socket, no mounts, no login required):

```bash
docker compose -f docker-compose.demo.yml up -d
# Open http://localhost:3000
```

---

## Configuration

Copy `.env.example` to `.env` to customize optional integrations:

| Variable | Description | Default |
| --- | --- | --- |
| `PORT` | HTTP port exposed by `space` | `3000` |
| `SPACE_HOST_NAME` | Display name for the local server | Container/host hostname |
| `SPACE_ORIGIN` | Public origin when behind a reverse proxy (e.g. `https://space.example.com`) | Same-host auto |
| `SPACE_PRIVATE_DOMAIN` | Wildcard domain for Traefik-guarded private Store apps (`sp-<id>.<domain>`) | *(unset = LAN port mode)* |
| `SPACE_DOCKER_NETWORK` | External Docker network to attach Store apps to (e.g. `homelab`) | *(unset = publish ports)* |
| `SPACE_ROOTS` | Comma-separated `id:Label:/path:icon` roots for the Files app | `home:Home:/data/home:home` |
| `SPACE_PROMETHEUS` | Prometheus base URL for historical charts | *(disabled)* |
| `SPACE_AGENTS` | Remote `space-agent.py` nodes (`node2=http://ip:9101,...`) | *(none)* |
| `SPACE_AGENT_TOKEN` | Shared Bearer token for remote agents | *(none)* |
| `SPACE_MACHINES` | Path to a JSON file (or inline JSON array) defining machines in the Machines app | Auto from local + agents |

### Multi-Node Monitoring

Copy [agent/space-agent.py](agent/space-agent.py) onto any secondary Linux machine to stream CPU, RAM, GPU, temperature, and disk stats into **Live Monitor** and **Machines**, then add it to `SPACE_AGENTS` and `SPACE_AGENT_TOKEN`.

---

## Development

Requires [Bun](https://bun.sh) 1.3+:

```bash
bun install
bun run dev:server   # Hono + Bun API on :3000
bun run dev:web      # Vite + React 19 dev server on :5173
```

---

## License

[MIT](LICENSE)
