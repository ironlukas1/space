import { api } from "../../lib/api";

export type Vm = {
  name: string;
  state: "running" | "shut-off" | "paused" | "in-shutdown" | "crashed" | string;
  preset: string | null;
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
export type Preset = { id: string; name: string; family: "linux" | "windows" | "haos"; description: string; defaults: { cpus: number; memoryGB: number; diskGB: number } };
export type HostCap = { cpus: number; memory: number; isos: { name: string; size: number }[] };

export const LOGO: Record<string, string> = {
  "ubuntu-server": "/icons/ubuntu-linux.svg",
  "ubuntu-desktop": "/icons/ubuntu-linux.svg",
  debian: "/icons/debian-linux.svg",
  fedora: "/icons/fedora.svg",
  haos: "/icons/home-assistant.svg",
  windows11: "/icons/windows-11.svg",
  custom: "/icons/linux.svg",
};

export const logo = (preset: string | null) => LOGO[preset ?? ""] ?? "/icons/qemu.svg";

export const STATE_LABEL: Record<string, string> = {
  running: "Running",
  "shut-off": "Off",
  paused: "Paused",
  "in-shutdown": "Shutting down",
  crashed: "Crashed",
};

export const vmAction = (name: string, action: string) => api.post(`/vms/${name}/${action}`);
