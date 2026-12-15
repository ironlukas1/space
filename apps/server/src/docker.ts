import { config } from "./config";

export type ContainerSummary = {
  Id: string;
  Names: string[];
  Image: string;
  ImageID: string;
  State: string;
  Status: string;
  Created: number;
  Labels: Record<string, string>;
  Ports?: { IP?: string; PrivatePort: number; PublicPort?: number; Type: string }[];
};

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(`http://docker${path}`, { ...init, unix: config.dockerSocket } as RequestInit);
  if (!res.ok && res.status !== 304) {
    const text = await res.text();
    throw new Error(`docker ${init.method ?? "GET"} ${path}: ${res.status} ${text.trim()}`);
  }
  return res;
}

export async function listContainers(): Promise<ContainerSummary[]> {
  return (await call("/containers/json?all=1")).json() as Promise<ContainerSummary[]>;
}

export async function inspectContainer(name: string): Promise<any> {
  return (await call(`/containers/${encodeURIComponent(name)}/json`)).json();
}

export async function containerAction(name: string, action: "start" | "stop" | "restart") {
  await call(`/containers/${encodeURIComponent(name)}/${action}`, { method: "POST" });
}

export async function inspectImage(ref: string): Promise<any> {
  return (await call(`/images/${encodeURIComponent(ref)}/json`)).json();
}

export async function distributionDigest(ref: string): Promise<string | null> {
  const res = await call(`/distribution/${encodeURI(ref)}/json`, { signal: AbortSignal.timeout(20_000) });
  const body = (await res.json()) as { Descriptor?: { digest?: string } };
  return body.Descriptor?.digest ?? null;
}

export async function execIn(name: string, cmd: string[], signal: AbortSignal): Promise<string> {
  const created = await call(`/containers/${encodeURIComponent(name)}/exec`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ Cmd: cmd, AttachStdout: true, AttachStderr: true }),
    signal,
  });
  const { Id } = (await created.json()) as { Id: string };
  const res = await call(`/exec/${Id}/start`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ Detach: false, Tty: false }),
    signal,
  });
  let out = "";
  const feed = demux((_, text) => (out += text));
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) feed(chunk);
  return out;
}

export async function systemDf(): Promise<any> {
  return (await call("/system/df")).json();
}

function demux(onLine: (stream: "stdout" | "stderr", text: string) => void) {
  let buf = new Uint8Array(0);
  const decoder = new TextDecoder();
  return (chunk: Uint8Array) => {
    const merged = new Uint8Array(buf.length + chunk.length);
    merged.set(buf);
    merged.set(chunk, buf.length);
    buf = merged;
    while (buf.length >= 8) {
      const size = new DataView(buf.buffer, buf.byteOffset).getUint32(4);
      if (buf.length < 8 + size) break;
      const kind = buf[0] === 2 ? "stderr" : "stdout";
      onLine(kind, decoder.decode(buf.subarray(8, 8 + size)));
      buf = buf.slice(8 + size);
    }
  };
}

export async function streamLogs(
  name: string,
  opts: { tail: number; follow: boolean; signal: AbortSignal },
  onText: (stream: "stdout" | "stderr", text: string) => void,
) {
  const info = await inspectContainer(name);
  const tty = !!info.Config?.Tty;
  const res = await call(
    `/containers/${encodeURIComponent(name)}/logs?stdout=1&stderr=1&timestamps=1&tail=${opts.tail}&follow=${opts.follow ? 1 : 0}`,
    { signal: opts.signal },
  );
  const decoder = new TextDecoder();
  const handle = tty ? (chunk: Uint8Array) => onText("stdout", decoder.decode(chunk)) : demux(onText);
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) handle(chunk);
}

export async function streamEvents(signal: AbortSignal, onEvent: (event: any) => void) {
  const filters = encodeURIComponent(JSON.stringify({ type: ["container"] }));
  const res = await call(`/events?filters=${filters}`, { signal });
  const decoder = new TextDecoder();
  let pending = "";
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    pending += decoder.decode(chunk, { stream: true });
    let idx;
    while ((idx = pending.indexOf("\n")) >= 0) {
      const line = pending.slice(0, idx).trim();
      pending = pending.slice(idx + 1);
      if (line) onEvent(JSON.parse(line));
    }
  }
}

export function containerName(c: ContainerSummary): string {
  return c.Names[0]?.replace(/^\//, "") ?? c.Id.slice(0, 12);
}
