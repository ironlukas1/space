export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: "same-origin",
    headers: { "x-space": "1", ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: { error?: string } | null = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {} // a proxy error page (502/504) isn't JSON
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith("/auth")) window.dispatchEvent(new Event("space:unauthorized"));
    throw new ApiError(res.status, data?.error ?? res.statusText);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body: unknown = {}) => request<T>("POST", path, body),
  put: <T>(path: string, body: unknown) => request<T>("PUT", path, body),
  patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, body),
  del: <T>(path: string) => request<T>("DELETE", path),
};

export type AppView = {
  id: string;
  name: string;
  category: string;
  description?: string;
  icon: string;
  url?: string;
  private?: { port: number };
  href: string | null;
  open: "iframe" | "tab";
  state: "running" | "partial" | "stopped" | "restarting" | "missing";
  containers: { name: string; state: string; status: string; image: string }[];
  composeFile: string | null;
};

export type Live = {
  ts: number;
  cpu: { percent: number; cores: number[]; temp: number | null; model: string; threads: number };
  memory: { total: number; used: number; available: number };
  net: { rxPerSec: number; txPerSec: number };
  disk: { readPerSec: number; writePerSec: number };
  load: number[];
  uptime: number;
};

export type Gpu = {
  name: string;
  vendor: string;
  util: number | null;
  memUsed: number | null;
  memTotal: number | null;
  temp: number | null;
  power: number | null;
  freqMhz: number | null;
  error?: string;
};

export type Overview = {
  info: { hostname: string; kernel: string; os: string; cpu: string };
  live: Live | null;
  temps: { cpu: number | null; cpuCoresMax: number | null; nvme: number[]; board: unknown[] };
  gpus: Gpu[];
  storage: { roots: string[]; total: number; used: number; free: number }[];
};

export async function streamPost(path: string, onLine: (line: string) => void): Promise<number> {
  const res = await fetch(`/api${path}`, { method: "POST", credentials: "same-origin", headers: { "x-space": "1" } });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(res.status, data?.error ?? res.statusText);
  }
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let code = -1;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      }
      if (event === "line") onLine(data.join("\n"));
      else if (event === "done") code = JSON.parse(data.join("\n")).code;
    }
  }
  return code;
}
