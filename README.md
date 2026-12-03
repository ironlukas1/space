# space

![releases](https://img.shields.io/badge/releases-39-blueviolet)
![status](https://img.shields.io/badge/in%20daily%20use-since%20Oct%202026-brightgreen)
![stack](https://img.shields.io/badge/Bun%20·%20Hono%20·%20React%2019%20·%20Go-informational)

**A web desktop for my home server.** Windows, a dock, Spotlight, a file manager, a
terminal, an app store, virtual machines streamed as video, all in one browser tab.
Think Umbrel or CasaOS, but built from scratch for my own homelab.

![space login screen with a WebGL Saturn wallpaper and liquid-glass card](docs/login.jpg)

I use it every day to run a server with ~70 containers that sits at my uncle's house.
It has shipped **39 versions in 7 weeks** (v1 on 2026-10-12, v39 on 2026-12-02). Every
deploy is a git tag and a Docker image, so any version can be rolled back with one click.

## What's inside

**Desktop**
- Floating windows, dock, launchpad, Spotlight search across apps, files and settings,
  notification centre, widgets you can drag anywhere
- Animated WebGL wallpapers with real **liquid-glass refraction** (rendered in the
  wallpaper pass, so it works in Firefox too), plus planet wallpapers I rendered in Blender

**Server management**
- **Apps**: every Docker Compose project with logs, stats, updates, and a compose / `.env`
  editor that validates, backs up and only applies when you click Apply
- **Access per app**: public, behind the space login, or switched off. space writes
  the Traefik rules itself
- **App Store**: browse and install apps from the Umbrel and CasaOS catalogs, or any
  Docker image
- **Monitor**: live CPU / GPU / RAM / disk, Prometheus history, other machines through a
  tiny agent, Home Assistant widgets, a Minecraft server panel over RCON
- **Files**: chunked uploads, previews (PDF, video thumbnails, images), trash, zip
- **Terminal**: a real host shell in the browser (xterm.js + Bun PTY)

**Virtual machines** (libvirt + QEMU)
- One-click catalog of 24 systems, Windows 11 with Secure Boot and TPM 2.0 included
- 3D-accelerated Linux desktops (virgl on the Intel iGPU)
- Consoles **streamed as WebRTC video**: a small Go service reads QEMU's display,
  encodes H.264 / H.265 / AV1 on the iGPU with VAAPI, and sends it with sound at 60 fps;
  falls back to a WebSocket when peer-to-peer fails

**Security**
- argon2id password + TOTP, rate limiting, CSRF header, security headers,
  sandboxed file roots

## Architecture

```mermaid
flowchart LR
    browser["Browser<br/>React 19 + Vite"] <-->|HTTPS + WebSocket| server
    browser <-.->|WebRTC video| streamer
    subgraph container["space container"]
        server["API server<br/>Bun + Hono + SQLite"]
    end
    server --> docker["Docker socket"]
    server --> libvirt["libvirt / QEMU"]
    server --> traefik["Traefik rules<br/>(file provider)"]
    server --> prom["Prometheus"]
    server --> ha["Home Assistant"]
    server --> agents["space-agent<br/>on other machines"]
    server -->|one per viewer| streamer["space-stream (Go)<br/>pion WebRTC + VAAPI"]
    streamer --> libvirt
```

| path | what |
|---|---|
| [`apps/web`](apps/web) | the desktop: React 19, Vite, Tailwind, Framer Motion, xterm.js, noVNC |
| [`apps/server`](apps/server) | API: Bun, Hono, SQLite; Docker, libvirt, Traefik, Prometheus, HA, store |
| [`apps/streamer`](apps/streamer) | Go: QEMU D-Bus / VNC capture → VAAPI encode → WebRTC (pion) |
| [`agent`](agent) | stdlib Python agent that reports other machines' stats |
| [`catalog`](catalog) | which apps space knows about |
| [`render`](render) | Blender scripts for the planet wallpapers |
| [`deploy`](deploy) | Dockerfile, compose, versioned deploy + rollback scripts |

## Shipping

`deploy/deploy.sh` refuses a dirty tree, tags the next version (`vN`), builds the
image `space:vN` on the server and switches to it; `deploy/rollback.sh vN` (or
Settings → About) switches back. Full history: [CHANGELOG.md](CHANGELOG.md).

## Running it

It's built for my server (privileged container with `pid: host`, because the terminal
is a host shell and it manages VMs), so treat it as a reference, not a one-command install:

```bash
bun install
bun run dev:server     # API on :3901 (SPACE_* env vars, see apps/server/src/config.ts)
bun run dev:web        # Vite on :5173, proxies to the API
```

About 21,000 lines of TypeScript, Go and C.
