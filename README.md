# space

A self-hosted browser desktop for managing Docker apps, browsing files and watching your servers side by side.

![The space demo desktop with an aurora wallpaper, storage and GPU widgets, app folders and a dock](docs/desktop.jpg)

| Live Monitor in the demo | Sign-in on a configured server |
| --- | --- |
| ![Live Monitor with simulated CPU, memory, network and GPU metrics](docs/monitor.jpg) | ![Password and authenticator code prompt over the Saturn wallpaper](docs/login.jpg) |

## Try it locally

With Git, Docker and a recent Docker Compose v2 installed, run this on the machine where you'll open the browser.

```sh
git clone https://github.com/ironlukas1/space.git && cd space && docker compose -f docker-compose.demo.yml up -d
```

Open [http://127.0.0.1:18080](http://127.0.0.1:18080). The first run builds the UI locally. You're signed in as **Explorer** automatically. There's no password, setup token or configuration file to provide.

Open **Live Monitor** and switch between the three sample hosts. Then open **Terminal** and try `docker ps` or `neofetch`. The terminal, servers, app installs, VM controls and Home Assistant switches are simulated. Files are read-only samples. Icons and weather can make requests to jsDelivr and Open-Meteo.

The [demo](docker-compose.demo.yml) runs as a non-root user with a read-only container filesystem, no host bind mounts, no Docker socket and no privileged access. It only listens on loopback. **Keep it private** because everyone who can reach it is signed in.

- Already in the repo? Run `docker compose -f docker-compose.demo.yml up -d`. Set `SPACE_DEMO_PORT` to change the host port.
- Stop with `docker compose -f docker-compose.demo.yml down`. The named volume keeps the SQLite database and icon cache. Simulated actions reset on restart and your desktop preferences stay in your browser.
- To discard the demo volume too, add `--volumes` to the stop command.

## What connects to a real server?

| Feature | What it needs |
| --- | --- |
| Desktop | Floating windows, folders, widgets, mobile layouts and Ctrl/Cmd + K search. Choose WebGL glass, frosted or low-power rendering. |
| Docker apps | Discovery, logs and start/stop controls use the Docker socket. The App Store previews Compose files from Umbrel and CasaOS and supports custom images. Review images, ports and mounts before installing. |
| Files and Terminal | Files can browse, upload and edit under configured roots. Standard mode opens a shell in the container. Host shells require the privileged Linux overlay. |
| Monitoring | Local metrics depend on what the container can see. Add the [Python agent](agent/space-agent.py) on other Linux hosts for remote metrics. Hardware sensors and GPU stats depend on host support. |
| Home Assistant | Configure a reachable URL and an access token in Settings, then pick the entities to show. |
| Virtual machines | The Linux overlay uses host `nsenter`, libvirt, QEMU/KVM and `virsh`. WebRTC streaming and hardware acceleration depend on host support. A VNC viewer is also available. |

## Connect your own host

**Treat space as an administrator console.** The [standard Compose file](docker-compose.yml) mounts the Docker socket, which can grant root-equivalent control of the host. It publishes port 3000 on all interfaces by default. Review the file first, restrict access to a trusted network or VPN, and use HTTPS. For a reverse proxy on the same host, bind the port to `127.0.0.1:3000:3000` and set `SPACE_ORIGIN` to the exact external HTTPS origin.

1. Copy [.env.example](.env.example) to `.env` and review the settings. Keep the demo and real deployment separate. Never enable `SPACE_DEMO` on a real installation.
2. Run `docker compose up -d` for standard mode. Find the one-time setup link in `docker compose logs space`. Keep the link private. If necessary, replace the origin with your server's URL and keep the query string.
3. Choose a password and pair a TOTP authenticator. Protect and back up `./data`, which contains the database, sessions and integration credentials.

### Optional integrations

- **Storage** — Create `./data/home` for the default Files root or configure `SPACE_ROOTS`. For Compose editing and Store bind mounts, mount the stacks directory at the same absolute path on the host and in the container, then set `SPACE_HOMELAB` to that path.
- **Other servers** — Set `SPACE_AGENT_TOKEN` on both ends. The agent allows loopback by default. Set `SPACE_AGENT_ALLOW` to the source IPs that should reach it, and configure `SPACE_AGENTS` on space. Keep the agent on a private network. Set `SPACE_LOCAL_LLAMA_SWAP` only if you run a local inference endpoint.
- **VMs and host terminal** — Review [docker-compose.full.yml](docker-compose.full.yml) before combining it with the standard file. It enables privileged mode and shares the host PID namespace. Set `SPACE_HOST_VMS_DIR` and `SPACE_VM_DIR` to the same absolute directory so libvirt and space see the same disks. Skip this overlay unless you need host access.

## Development

Use Bun 1.3 and run `bun install --frozen-lockfile`. Start `bun run dev:server` and `bun run dev:web` in separate terminals. The API listens on port 3000 and Vite on 5173. Run `bun run build` for the production web bundle. The [Dockerfile](deploy/Dockerfile) builds the Go streamer only for the full image.

[MIT license](LICENSE)
