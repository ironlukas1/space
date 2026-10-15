import { api } from "../../lib/api";

export type Vm = {
  name: string;
  state: "running" | "shut-off" | "paused" | "in-shutdown" | "crashed" | string;
  preset: string | null;
  variant: string | null;
  gl: boolean;
  glCapable: boolean;
  display?: "dbus" | "vnc";
  login: { user: string } | null;
  created: string | null;
  cpus: number;
  memory: number;
  disks: string[];
  cdroms: { file: string | null; target: string | null }[];
  tpm: boolean;
  secureBoot: boolean;
  autostart: boolean;
  cpu: number | null;
  memUsed: number | null;
  ip: string | null;
};

export type Job = { vm: string; step: string; progress: number | null; error: string | null; done: boolean; started: number };
export type Defaults = { cpus: number; memoryGB: number; diskGB: number };
export type CatalogVariant = { id: string; name: string; defaults: Defaults; cloud: "plain" | "bedrock" | null; version: string | null; size: number | null; error: string | null };
export type CatalogOs = {
  id: string;
  name: string;
  group: "popular" | "more" | "retro";
  color: string;
  logo: string;
  tagline: string;
  family: string;
  defaults: Defaults;
  variants: CatalogVariant[];
};
export type HostCap = { cpus: number; memory: number; gl: boolean; isos: { name: string; size: number }[] };

const OS_STYLE: Record<string, [string, string]> = {
  ubuntu: ["/icons/ubuntu-linux.svg", "#e95420"],
  debian: ["/icons/debian-linux.svg", "#d70a53"],
  windows11: ["/icons/windows-11.svg", "#0a84ff"],
  fedora: ["/icons/fedora.svg", "#51a2da"],
  mint: ["/icons/linux-mint.svg", "#87cf3e"],
  arch: ["/icons/arch-linux.svg", "#1793d1"],
  cachyos: ["/icons/cachyos.svg", "#00ccaa"],
  omarchy: ["/icons/omarchy.svg", "#a6e3a1"],
  alpine: ["/icons/alpine-linux.svg", "#0d597f"],
  nixos: ["/icons/nixos.svg", "#7ebae4"],
  kali: ["/icons/kali-linux.svg", "#367bf0"],
  opensuse: ["/icons/opensuse.svg", "#73ba25"],
  rocky: ["/icons/rocky-linux.svg", "#10b981"],
  proxmox: ["/icons/proxmox.svg", "#e57000"],
  haos: ["/icons/home-assistant.svg", "#18bcf2"],
  bedrock: ["/icons/bedrock.svg", "#c9a26b"],
  freebsd: ["/icons/freebsd.svg", "#ab2b28"],
  openbsd: ["/icons/openbsd.svg", "#f2ca30"],
  haiku: ["/icons/haiku.svg", "#ffcb05"],
  reactos: ["/icons/reactos.svg", "#2e8bd8"],
  freedos: ["/icons/freedos.svg", "#4f87c4"],
  templeos: ["/icons/templeos.svg", "#f2d64b"],
  "9front": ["/icons/9front.svg", "#7c9b6b"],
  redox: ["/icons/redox.svg", "#f74c00"],
  custom: ["/icons/linux.svg", "#94a3b8"],
  "ubuntu-server": ["/icons/ubuntu-linux.svg", "#e95420"],
  "ubuntu-desktop": ["/icons/ubuntu-linux.svg", "#e95420"],
};

export const osStyle = (preset: string | null) => OS_STYLE[preset ?? ""] ?? ["/icons/qemu.svg", "#94a3b8"];
export const logo = (preset: string | null) => osStyle(preset)[0];

export const STATE_LABEL: Record<string, string> = {
  running: "Running",
  "shut-off": "Off",
  paused: "Paused",
  "in-shutdown": "Shutting down",
  crashed: "Crashed",
};

export const vmAction = (name: string, action: string) => api.post(`/vms/${name}/${action}`);
