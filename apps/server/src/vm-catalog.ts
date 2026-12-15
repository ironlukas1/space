export type Hw = {
  firmware: "uefi" | "bios";
  machine: "q35" | "pc";
  disk: "virtio" | "sata" | "ide";
  net: "virtio" | "e1000e" | "e1000" | "rtl8139" | "none";
  video: "virtio" | "bochs" | "vga" | "cirrus";
  tablet: boolean;
  gl?: boolean;
  tpm?: boolean;
  secureBoot?: boolean;
  hyperv?: boolean;
};

export type Source = {
  url: string;
  file: string;
  version: string;
  unpack?: "xz" | "gz" | "zip" | "zst";
  kind: "iso" | "disk";
};

export type Variant = {
  id: string;
  name: string;
  resolve: () => Promise<Source>;
  defaults?: Partial<Defaults>;
  hw?: Partial<Hw>;
  cloud?: "plain" | "bedrock";
};

type Defaults = { cpus: number; memoryGB: number; diskGB: number };

export type OsEntry = {
  id: string;
  name: string;
  group: "popular" | "more" | "retro";
  color: string;
  logo: string;
  tagline: string;
  defaults: Defaults;
  hw: Hw;
  variants: Variant[];
  family: "linux" | "windows" | "bsd" | "haos" | "other";
};

const LINUX: Hw = { firmware: "uefi", machine: "q35", disk: "virtio", net: "virtio", video: "virtio", tablet: true };
const DESKTOP: Hw = { ...LINUX, gl: true };
const RETRO: Hw = { firmware: "bios", machine: "pc", disk: "ide", net: "none", video: "vga", tablet: false };

async function text(url: string, init?: RequestInit) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000), headers: { "user-agent": "space-vm/1", ...(init?.headers ?? {}) } });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res.text();
}

const json = async <T,>(url: string) => JSON.parse(await text(url)) as T;
const newest = (names: string[]) => [...new Set(names)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);
const hrefs = (html: string, re: RegExp) => [...html.matchAll(re)].map((m) => m[1]);

async function inDir(dir: string, re: RegExp, version: (file: string) => string, unpack?: Source["unpack"]): Promise<Source> {
  const file = newest(hrefs(await text(dir), re));
  if (!file) throw new Error(`Nothing matching in ${dir}`);
  return { url: dir + file, file, version: version(file), unpack, kind: "iso" };
}

async function ubuntuLts() {
  return newest(hrefs(await text("https://releases.ubuntu.com/"), /href="(\d{2}\.04(?:\.\d+)?)\/"/g))!;
}

async function ubuntu(kind: "live-server" | "desktop"): Promise<Source> {
  const lts = await ubuntuLts();
  const dir = `https://releases.ubuntu.com/${lts}/`;
  return inDir(dir, new RegExp(`href="(ubuntu-[\\d.]+-${kind}-amd64\\.iso)"`, "g"), (f) => `Ubuntu ${f.split("-")[1]} LTS`);
}

async function debianNetinst(): Promise<Source> {
  return inDir("https://cdimage.debian.org/debian-cd/current/amd64/iso-cd/", /href="(debian-[\d.]+-amd64-netinst\.iso)"/g, (f) => `Debian ${f.split("-")[1]}`);
}

const DEBIAN_CODENAMES: Record<string, string> = { "12": "bookworm", "13": "trixie", "14": "forky", "15": "duke" };

async function debianCloud(): Promise<Source> {
  const major = (await debianNetinst()).version.split(" ")[1].split(".")[0];
  const code = DEBIAN_CODENAMES[major];
  if (!code) throw new Error(`Unknown Debian ${major}`);
  const file = `debian-${major}-generic-amd64.qcow2`;
  return { url: `https://cloud.debian.org/images/cloud/${code}/latest/${file}`, file: `debian-${major}-generic-amd64-${new Date().toISOString().slice(0, 7)}.qcow2`, version: `Debian ${major} cloud image`, kind: "disk" };
}

async function fedora(edition: "Workstation" | "KDE" | "Server"): Promise<Source> {
  const root = "https://dl.fedoraproject.org/pub/fedora/linux/releases/";
  const versions = hrefs(await text(root), /href="(\d+)\/"/g).map(Number).sort((a, b) => b - a);
  const pattern = { Workstation: /href="(Fedora-Workstation-Live-[^"]+\.iso)"/g, KDE: /href="(Fedora-KDE-Desktop-Live-[^"]+\.iso)"/g, Server: /href="(Fedora-Server-dvd-x86_64-[^"]+\.iso)"/g }[edition];
  for (const v of versions.slice(0, 3)) {
    try {
      return await inDir(`${root}${v}/${edition}/x86_64/iso/`, pattern, () => `Fedora ${v}`);
    } catch {}
  }
  throw new Error(`No Fedora ${edition} ISO found`);
}

async function github(repo: string, asset: RegExp) {
  const rel = await json<{ tag_name: string; assets: { name: string; browser_download_url: string }[] }>(`https://api.github.com/repos/${repo}/releases/latest`);
  const a = rel.assets.find((x) => asset.test(x.name));
  if (!a) throw new Error(`No matching asset in ${repo} ${rel.tag_name}`);
  return { url: a.browser_download_url, file: a.name, tag: rel.tag_name.replace(/^v/, "") };
}

export async function bedrockScript() {
  const r = await github("bedrocklinux/bedrocklinux-userland", /^bedrock-linux-[\d.]+-x86_64\.sh$/);
  return { url: r.url, version: r.tag };
}

export const CATALOG: OsEntry[] = [
  {
    id: "ubuntu",
    name: "Ubuntu",
    group: "popular",
    color: "#e95420",
    logo: "/icons/ubuntu-linux.svg",
    tagline: "The friendly Linux",
    family: "linux",
    defaults: { cpus: 4, memoryGB: 8, diskGB: 64 },
    hw: DESKTOP,
    variants: [
      { id: "desktop", name: "Desktop", resolve: () => ubuntu("desktop") },
      { id: "server", name: "Server", resolve: () => ubuntu("live-server"), defaults: { cpus: 2, memoryGB: 4, diskGB: 32 }, hw: LINUX },
      {
        id: "cloud",
        name: "Server, ready-made",
        cloud: "plain",
        defaults: { cpus: 2, memoryGB: 4, diskGB: 32 },
        hw: LINUX,
        resolve: async () => {
          const lts = (await ubuntuLts()).split(".").slice(0, 2).join(".");
          const file = `ubuntu-${lts}-server-cloudimg-amd64.img`;
          return { url: `https://cloud-images.ubuntu.com/releases/${lts}/release/${file}`, file, version: `Ubuntu ${lts} LTS cloud image`, kind: "disk" };
        },
      },
    ],
  },
  {
    id: "debian",
    name: "Debian",
    group: "popular",
    color: "#d70a53",
    logo: "/icons/debian-linux.svg",
    tagline: "The universal operating system",
    family: "linux",
    defaults: { cpus: 2, memoryGB: 4, diskGB: 32 },
    hw: LINUX,
    variants: [
      { id: "netinst", name: "Installer", resolve: debianNetinst },
      { id: "cloud", name: "Ready-made", cloud: "plain", resolve: debianCloud },
    ],
  },
  {
    id: "windows11",
    name: "Windows 11",
    group: "popular",
    color: "#0a84ff",
    logo: "/icons/windows-11.svg",
    tagline: "Secure Boot and TPM 2.0 included",
    family: "windows",
    defaults: { cpus: 4, memoryGB: 8, diskGB: 80 },
    hw: { firmware: "uefi", machine: "q35", disk: "sata", net: "e1000e", video: "bochs", tablet: true, tpm: true, secureBoot: true, hyperv: true },
    variants: [{ id: "pro", name: "Windows 11", resolve: async () => ({ ...(await windowsIso()), kind: "iso" }) }],
  },
  {
    id: "fedora",
    name: "Fedora",
    group: "popular",
    color: "#51a2da",
    logo: "/icons/fedora.svg",
    tagline: "Leading-edge Linux",
    family: "linux",
    defaults: { cpus: 4, memoryGB: 8, diskGB: 64 },
    hw: DESKTOP,
    variants: [
      { id: "workstation", name: "Workstation (GNOME)", resolve: () => fedora("Workstation") },
      { id: "kde", name: "KDE Plasma", resolve: () => fedora("KDE") },
      { id: "server", name: "Server", resolve: () => fedora("Server"), defaults: { cpus: 2, memoryGB: 4, diskGB: 32 }, hw: LINUX },
    ],
  },
  {
    id: "mint",
    name: "Linux Mint",
    group: "more",
    color: "#87cf3e",
    logo: "/icons/linux-mint.svg",
    tagline: "Familiar, elegant desktop",
    family: "linux",
    defaults: { cpus: 4, memoryGB: 8, diskGB: 64 },
    hw: DESKTOP,
    variants: [
      {
        id: "cinnamon",
        name: "Cinnamon",
        resolve: async () => {
          const base = "https://mirrors.edge.kernel.org/linuxmint/stable/";
          const v = newest(hrefs(await text(base), /href="(\d+(?:\.\d+)?)\/"/g))!;
          return inDir(`${base}${v}/`, /href="(linuxmint-[\d.]+-cinnamon-64bit\.iso)"/g, () => `Linux Mint ${v}`);
        },
      },
    ],
  },
  {
    id: "arch",
    name: "Arch Linux",
    group: "more",
    color: "#1793d1",
    logo: "/icons/arch-linux.svg",
    tagline: "Keep it simple, build it yourself",
    family: "linux",
    defaults: { cpus: 4, memoryGB: 8, diskGB: 64 },
    hw: DESKTOP,
    variants: [{ id: "iso", name: "Installer", resolve: () => inDir("https://geo.mirror.pkgbuild.com/iso/latest/", /href="(archlinux-\d{4}\.\d{2}\.\d{2}-x86_64\.iso)"/g, (f) => `Arch ${f.split("-")[1]}`) }],
  },
  {
    id: "cachyos",
    name: "CachyOS",
    group: "more",
    color: "#00ccaa",
    logo: "/icons/cachyos.svg",
    tagline: "Arch, tuned for speed",
    family: "linux",
    defaults: { cpus: 4, memoryGB: 8, diskGB: 64 },
    hw: DESKTOP,
    variants: [
      {
        id: "desktop",
        name: "Desktop",
        resolve: async () => {
          const html = await text("https://cachyos.org/download/");
          const url = html.match(/https:\/\/cdn77\.cachyos\.org\/ISO\/desktop\/\d+\/cachyos-desktop-linux-\d+\.iso/)?.[0];
          if (!url) throw new Error("CachyOS download page changed");
          const file = url.split("/").pop()!;
          return { url, file, version: `CachyOS ${file.match(/\d{6}/)![0]}`, kind: "iso" };
        },
      },
    ],
  },
  {
    id: "omarchy",
    name: "Omarchy",
    group: "more",
    color: "#a6e3a1",
    logo: "/icons/omarchy.svg",
    tagline: "Opinionated Arch + Hyprland",
    family: "linux",
    defaults: { cpus: 4, memoryGB: 8, diskGB: 64 },
    hw: DESKTOP,
    variants: [
      {
        id: "iso",
        name: "Installer",
        resolve: async () => {
          const url = newest((await text("https://omarchy.org/")).match(/https:\/\/iso\.omarchy\.org\/omarchy-[\d.]+\.iso/g) ?? []);
          if (!url) throw new Error("Omarchy download link not found");
          const file = url.split("/").pop()!;
          return { url, file, version: `Omarchy ${file.match(/[\d.]+(?=\.iso)/)![0]}`, kind: "iso" };
        },
      },
    ],
  },
  {
    id: "alpine",
    name: "Alpine Linux",
    group: "more",
    color: "#0d597f",
    logo: "/icons/alpine-linux.svg",
    tagline: "Small, simple, secure",
    family: "linux",
    defaults: { cpus: 1, memoryGB: 1, diskGB: 8 },
    hw: LINUX,
    variants: (["virt", "standard"] as const).map((flavor) => ({
      id: flavor,
      name: flavor === "virt" ? "Virtual (tiny)" : "Standard",
      resolve: async (): Promise<Source> => {
        const base = "https://dl-cdn.alpinelinux.org/alpine/latest-stable/releases/x86_64/";
        const yaml = await text(`${base}latest-releases.yaml`);
        const block = yaml.split(/^-/m).find((b) => b.includes(`flavor: alpine-${flavor}`) && b.includes("iso:"));
        const file = block?.match(/iso:\s*(\S+)/)?.[1];
        const version = block?.match(/version:\s*(\S+)/)?.[1];
        if (!file) throw new Error("Alpine release list changed");
        return { url: base + file, file, version: `Alpine ${version}`, kind: "iso" };
      },
    })),
  },
  {
    id: "nixos",
    name: "NixOS",
    group: "more",
    color: "#7ebae4",
    logo: "/icons/nixos.svg",
    tagline: "Declarative, reproducible",
    family: "linux",
    defaults: { cpus: 4, memoryGB: 8, diskGB: 64 },
    hw: DESKTOP,
    variants: (["graphical", "minimal"] as const).map((kind) => ({
      id: kind,
      name: kind === "graphical" ? "Graphical" : "Minimal",
      hw: kind === "minimal" ? LINUX : undefined,
      resolve: async (): Promise<Source> => {
        const year = new Date().getFullYear() % 100;
        for (const channel of [`${year}.11`, `${year}.05`, `${year - 1}.11`, `${year - 1}.05`]) {
          const res = await fetch(`https://channels.nixos.org/nixos-${channel}/latest-nixos-${kind}-x86_64-linux.iso`, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(15_000) });
          if (!res.ok) continue;
          return { url: res.url, file: new URL(res.url).pathname.split("/").pop()!, version: `NixOS ${channel}`, kind: "iso" };
        }
        throw new Error("No NixOS release found");
      },
    })),
  },
  {
    id: "kali",
    name: "Kali Linux",
    group: "more",
    color: "#367bf0",
    logo: "/icons/kali-linux.svg",
    tagline: "Security testing toolkit",
    family: "linux",
    defaults: { cpus: 4, memoryGB: 8, diskGB: 64 },
    hw: DESKTOP,
    variants: [{ id: "installer", name: "Installer", resolve: () => inDir("https://cdimage.kali.org/current/", /href="(kali-linux-\d{4}\.\d+[a-z]?-installer-amd64\.iso)"/g, (f) => `Kali ${f.split("-")[2]}`) }],
  },
  {
    id: "opensuse",
    name: "openSUSE",
    group: "more",
    color: "#73ba25",
    logo: "/icons/opensuse.svg",
    tagline: "Tumbleweed, rolling release",
    family: "linux",
    defaults: { cpus: 4, memoryGB: 8, diskGB: 64 },
    hw: DESKTOP,
    variants: [
      {
        id: "tumbleweed",
        name: "Tumbleweed",
        resolve: async () => ({
          url: "https://download.opensuse.org/tumbleweed/iso/openSUSE-Tumbleweed-NET-x86_64-Current.iso",
          file: `openSUSE-Tumbleweed-NET-${new Date().toISOString().slice(0, 10)}.iso`,
          version: "Tumbleweed (rolling)",
          kind: "iso",
        }),
      },
    ],
  },
  {
    id: "rocky",
    name: "Rocky Linux",
    group: "more",
    color: "#10b981",
    logo: "/icons/rocky-linux.svg",
    tagline: "Enterprise Linux, community built",
    family: "linux",
    defaults: { cpus: 2, memoryGB: 4, diskGB: 32 },
    hw: LINUX,
    variants: [
      {
        id: "minimal",
        name: "Minimal",
        resolve: async () => {
          const major = newest(hrefs(await text("https://download.rockylinux.org/pub/rocky/"), /href="(\d+)\/"/g))!;
          return inDir(`https://download.rockylinux.org/pub/rocky/${major}/isos/x86_64/`, /href="(Rocky-\d+\.\d+-x86_64-minimal\.iso)"/g, (f) => `Rocky Linux ${f.split("-")[1]}`);
        },
      },
    ],
  },
  {
    id: "proxmox",
    name: "Proxmox VE",
    group: "more",
    color: "#e57000",
    logo: "/icons/proxmox.svg",
    tagline: "A hypervisor inside your VM",
    family: "linux",
    defaults: { cpus: 4, memoryGB: 8, diskGB: 64 },
    hw: { ...LINUX, video: "bochs" },
    variants: [{ id: "iso", name: "Installer", resolve: () => inDir("https://enterprise.proxmox.com/iso/", /(proxmox-ve_\d+\.\d+-\d+\.iso)(?=["<])/g, (f) => `Proxmox VE ${f.match(/_([\d.]+)/)![1]}`) }],
  },
  {
    id: "haos",
    name: "Home Assistant OS",
    group: "more",
    color: "#18bcf2",
    logo: "/icons/home-assistant.svg",
    tagline: "Boots straight into Home Assistant",
    family: "haos",
    defaults: { cpus: 2, memoryGB: 4, diskGB: 32 },
    hw: LINUX,
    variants: [
      {
        id: "ova",
        name: "Disk image",
        resolve: async () => {
          const r = await github("home-assistant/operating-system", /^haos_ova-[\d.]+\.qcow2\.xz$/);
          return { url: r.url, file: r.file, version: `HAOS ${r.tag}`, unpack: "xz", kind: "disk" };
        },
      },
    ],
  },
  {
    id: "bedrock",
    name: "Bedrock Linux",
    group: "more",
    color: "#c9a26b",
    logo: "/icons/bedrock.svg",
    tagline: "Mix several distros in one system",
    family: "linux",
    defaults: { cpus: 2, memoryGB: 4, diskGB: 48 },
    hw: LINUX,
    variants: [
      {
        id: "debian",
        name: "On Debian, ready-made",
        cloud: "bedrock",
        resolve: async () => {
          const [base, br] = await Promise.all([debianCloud(), bedrockScript()]);
          return { ...base, version: `Bedrock ${br.version} on ${base.version.replace(" cloud image", "")}` };
        },
      },
    ],
  },
  {
    id: "freebsd",
    name: "FreeBSD",
    group: "more",
    color: "#ab2b28",
    logo: "/icons/freebsd.svg",
    tagline: "The power to serve",
    family: "bsd",
    defaults: { cpus: 2, memoryGB: 4, diskGB: 32 },
    hw: { ...LINUX, video: "bochs" },
    variants: [
      {
        id: "disc1",
        name: "Installer",
        resolve: async () => {
          const base = "https://download.freebsd.org/releases/amd64/amd64/ISO-IMAGES/";
          const v = newest(hrefs(await text(base), /href="(\d+\.\d+)\/"/g))!;
          return inDir(`${base}${v}/`, /href="(FreeBSD-[\d.]+-RELEASE-amd64-disc1\.iso)"/g, () => `FreeBSD ${v}`);
        },
      },
    ],
  },
  {
    id: "openbsd",
    name: "OpenBSD",
    group: "more",
    color: "#f2ca30",
    logo: "/icons/openbsd.svg",
    tagline: "Secure by default",
    family: "bsd",
    defaults: { cpus: 2, memoryGB: 2, diskGB: 24 },
    hw: { ...LINUX, video: "bochs" },
    variants: [
      {
        id: "install",
        name: "Installer",
        resolve: async () => {
          const versions = hrefs(await text("https://cdn.openbsd.org/pub/OpenBSD/"), /href="(\d+\.\d+)\/"/g).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
          for (const v of versions.slice(0, 3)) {
            const file = `install${v.replace(".", "")}.iso`;
            const url = `https://cdn.openbsd.org/pub/OpenBSD/${v}/amd64/${file}`;
            if ((await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(10_000) })).ok) return { url, file: `openbsd-${file}`, version: `OpenBSD ${v}`, kind: "iso" };
          }
          throw new Error("No OpenBSD release found");
        },
      },
    ],
  },
  {
    id: "haiku",
    name: "Haiku",
    group: "retro",
    color: "#ffcb05",
    logo: "/icons/haiku.svg",
    tagline: "BeOS lives on",
    family: "other",
    defaults: { cpus: 2, memoryGB: 4, diskGB: 24 },
    hw: { firmware: "uefi", machine: "q35", disk: "sata", net: "e1000", video: "vga", tablet: true },
    variants: [
      {
        id: "anyboot",
        name: "Anyboot",
        resolve: async () => {
          const html = await text("https://www.haiku-os.org/get-haiku/");
          const url = newest(html.match(/https:\/\/haiku-release\.cdn\.haiku-os\.org\/[a-z0-9]+\/haiku-[a-z0-9]+-x86_64-anyboot\.iso/g) ?? []);
          if (!url) throw new Error("Haiku download link not found");
          const file = url.split("/").pop()!;
          return { url, file, version: `Haiku ${file.split("-")[1].toUpperCase().replace("BETA", " beta ")}`, kind: "iso" };
        },
      },
    ],
  },
  {
    id: "reactos",
    name: "ReactOS",
    group: "retro",
    color: "#2e8bd8",
    logo: "/icons/reactos.svg",
    tagline: "Open-source Windows NT clone",
    family: "other",
    defaults: { cpus: 1, memoryGB: 2, diskGB: 16 },
    hw: { firmware: "bios", machine: "pc", disk: "ide", net: "e1000", video: "vga", tablet: false },
    variants: [
      {
        id: "boot",
        name: "Installer",
        resolve: async () => {
          const r = await github("reactos/reactos", /^ReactOS-[\d.]+-(i386|x86)\.zip$/i);
          return { url: r.url, file: r.file, version: `ReactOS ${r.tag.replace(/-release$/, "")}`, unpack: "zip", kind: "iso" };
        },
      },
    ],
  },
  {
    id: "freedos",
    name: "FreeDOS",
    group: "retro",
    color: "#4f87c4",
    logo: "/icons/freedos.svg",
    tagline: "DOS, still alive",
    family: "other",
    defaults: { cpus: 1, memoryGB: 1, diskGB: 2 },
    hw: RETRO,
    variants: [
      {
        id: "live",
        name: "LiveCD",
        resolve: async () => {
          const base = "https://www.ibiblio.org/pub/micro/pc-stuff/freedos/files/distributions/";
          const v = newest(hrefs(await text(base), /href="(1\.\d+)\/"/g))!;
          return inDir(`${base}${v}/`, /href="(FD\d+-LiveCD\.zip)"/g, () => `FreeDOS ${v}`, "zip");
        },
      },
    ],
  },
  {
    id: "templeos",
    name: "TempleOS",
    group: "retro",
    color: "#f2d64b",
    logo: "/icons/templeos.svg",
    tagline: "Terry Davis' 640×480 temple",
    family: "other",
    defaults: { cpus: 1, memoryGB: 2, diskGB: 4 },
    hw: RETRO,
    variants: [{ id: "iso", name: "Distro", resolve: async () => ({ url: "https://templeos.org/Downloads/TempleOS.ISO", file: "TempleOS.iso", version: "TempleOS 5.03", kind: "iso" }) }],
  },
  {
    id: "9front",
    name: "9front",
    group: "retro",
    color: "#7c9b6b",
    logo: "/icons/9front.svg",
    tagline: "Plan 9 from Bell Labs, continued",
    family: "other",
    defaults: { cpus: 2, memoryGB: 2, diskGB: 16 },
    hw: { firmware: "bios", machine: "pc", disk: "ide", net: "e1000", video: "vga", tablet: false },
    variants: [
      {
        id: "iso",
        name: "Installer",
        resolve: () => inDir("https://9front.org/iso/", /href="(9front-\d+\.amd64\.iso\.gz)"/g, (f) => `9front ${f.split("-")[1].split(".")[0]}`, "gz"),
      },
    ],
  },
  {
    id: "redox",
    name: "Redox OS",
    group: "retro",
    color: "#f74c00",
    logo: "/icons/redox.svg",
    tagline: "A microkernel OS in Rust",
    family: "other",
    defaults: { cpus: 2, memoryGB: 2, diskGB: 8 },
    hw: { firmware: "uefi", machine: "q35", disk: "sata", net: "e1000", video: "vga", tablet: true },
    variants: [
      {
        id: "desktop",
        name: "Desktop live",
        resolve: async () => {
          const v = newest(hrefs(await text("https://static.redox-os.org/releases/"), /href="(\d+\.\d+\.\d+)\/"/g))!;
          const dir = `https://static.redox-os.org/releases/${v}/x86_64/`;
          const html = await text(dir);
          const file = newest(hrefs(html, /href="(redox_desktop_x86_64_[^"]+livedisk\.iso(?:\.zst)?)"/g));
          if (!file) throw new Error("No Redox live ISO found");
          return { url: dir + file, file, version: `Redox ${v}`, unpack: file.endsWith(".zst") ? "zst" : undefined, kind: "iso" };
        },
      },
    ],
  },
  {
    id: "custom",
    name: "Your own ISO",
    group: "more",
    color: "#94a3b8",
    logo: "/icons/linux.svg",
    tagline: "Anything in VM Storage › isos",
    family: "linux",
    defaults: { cpus: 2, memoryGB: 4, diskGB: 32 },
    hw: DESKTOP,
    variants: [{ id: "iso", name: "ISO", resolve: async () => Promise.reject(new Error("Pick an ISO")) }],
  },
];

async function windowsIso(): Promise<{ url: string; file: string; version: string }> {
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
  const headers = { "user-agent": ua, referer: page, accept: "application/json" };
  const parse = async (res: Response) => {
    const body = await res.json();
    return typeof body === "string" ? JSON.parse(body) : body;
  };
  const skus = (await parse(
    await fetch(`${api}/getskuinformationbyproductedition?profile=606624d44113&ProductEditionId=${edition}&SKU=undefined&friendlyFileName=undefined&Locale=en-US&sessionID=${session}`, { headers }),
  )) as { Skus?: { Id: string; Language: string; ProductDisplayName?: string }[] };
  const sku = skus.Skus?.find((s) => s.Language === "English") ?? skus.Skus?.find((s) => s.Language.startsWith("English"));
  if (!sku) throw new Error("Microsoft didn't offer an English Windows 11 download");
  const links = (await parse(
    await fetch(`${api}/GetProductDownloadLinksBySku?profile=606624d44113&ProductEditionId=undefined&SKU=${sku.Id}&friendlyFileName=undefined&Locale=en-US&sessionID=${session}`, { headers }),
  )) as { ProductDownloadOptions?: { Uri: string }[]; Errors?: { Value: string }[]; ValidationContainer?: { Errors?: { Value: string }[] } };
  const link = links.ProductDownloadOptions?.find((o) => /x64/i.test(o.Uri))?.Uri;
  const why = links.Errors?.[0]?.Value ?? links.ValidationContainer?.Errors?.[0]?.Value;
  if (!link) throw new Error(`Microsoft refused the automatic download${why ? ` (${why.slice(0, 120)})` : ""}. Download the Windows 11 ISO in your browser and drop it into VM Storage › isos.`);
  const build = sku.ProductDisplayName?.match(/Build ([\d.]+)/)?.[1];
  return { url: link, file: new URL(link).pathname.split("/").pop() || "Win11_x64.iso", version: build ? `Windows 11 build ${build}` : "Windows 11" };
}

export const VIRTIO_WIN = { url: "https://fedorapeople.org/groups/virt/virtio-win/direct-downloads/stable-virtio/virtio-win.iso", file: "virtio-win.iso" };

type Resolved = { version: string; size: number | null; error?: string; ts: number };
const resolved = new Map<string, Resolved>();
const inflight = new Map<string, Promise<void>>();

async function size(url: string) {
  try {
    const res = await fetch(url, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(10_000) });
    return Number(res.headers.get("content-length")) || null;
  } catch {
    return null;
  }
}

function refresh(key: string, v: Variant) {
  if (inflight.has(key)) return;
  inflight.set(
    key,
    (async () => {
      try {
        const src = await v.resolve();
        resolved.set(key, { version: src.version, size: await size(src.url), ts: Date.now() });
      } catch (e) {
        resolved.set(key, { version: "", size: null, error: (e as Error).message, ts: Date.now() });
      } finally {
        inflight.delete(key);
      }
    })(),
  );
}

export function catalogView() {
  return CATALOG.map((os) => ({
    id: os.id,
    name: os.name,
    group: os.group,
    color: os.color,
    logo: os.logo,
    tagline: os.tagline,
    family: os.family,
    defaults: os.defaults,
    variants: os.variants.map((v) => {
      const key = `${os.id}/${v.id}`;
      const r = resolved.get(key);
      if (os.id !== "custom" && (!r || Date.now() - r.ts > (r.error ? 600_000 : 6 * 3600_000))) refresh(key, v);
      return { id: v.id, name: v.name, defaults: { ...os.defaults, ...v.defaults }, cloud: v.cloud ?? null, version: r?.version ?? null, size: r?.size ?? null, error: r?.error ?? null };
    }),
  }));
}

export function findOs(os: string, variant: string) {
  const entry = CATALOG.find((o) => o.id === os);
  const v = entry?.variants.find((x) => x.id === variant) ?? entry?.variants[0];
  if (!entry || !v) throw new Error("Unknown system");
  return { entry, variant: v, hw: { ...entry.hw, ...v.hw } as Hw, defaults: { ...entry.defaults, ...v.defaults } };
}
