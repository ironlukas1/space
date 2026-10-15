import Keyboard from "novnc-core/input/keyboard.js";
import XtScancode from "novnc-core/input/xtscancodes.js";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";

export type ConsoleHandle = { cad(): void; type(text: string): void; paste(text: string): void; focus(): void };
export type ConsoleCaps = { audio: boolean; clipboard: boolean; fit: boolean };
export type ConsoleStatus = "connecting" | "connected" | "disconnected";
export type CodecPref = "auto" | "h264" | "h265" | "av1" | "vp9";
export type StreamStats = {
  transport: "webrtc" | "ws";
  codec: string;
  encoder: string;
  fps: number;
  kbps: number;
  rtt: number | null;
  latency: number | null;
  decoder: string;
  hardware: boolean | null;
  path: string;
};

type Choice = { codec: Exclude<CodecPref, "auto">; fmtp: string; profile: "high" | "baseline"; webrtc: boolean };

const H264_BASE = "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f";
const LABEL: Record<string, string> = { h264: "H.264", h265: "H.265", av1: "AV1", vp9: "VP9" };
const WC: Record<Choice["codec"], string> = { h264: "avc1.640028", h265: "hev1.1.6.L153.B0", av1: "av01.0.08M.08", vp9: "vp09.00.40.08" };

async function efficient(mime: string, webrtc: boolean) {
  try {
    const info = await navigator.mediaCapabilities.decodingInfo(
      webrtc
        ? ({ type: "webrtc", video: { contentType: mime, width: 1920, height: 1080, bitrate: 12e6, framerate: 30 } } as MediaDecodingConfiguration)
        : { type: "file", video: { contentType: mime, width: 1920, height: 1080, bitrate: 12e6, framerate: 30 } },
    );
    return info.supported && info.powerEfficient;
  } catch {
    return false;
  }
}

async function pickCodec(pref: CodecPref): Promise<Choice> {
  const caps = typeof RTCRtpReceiver !== "undefined" ? (RTCRtpReceiver.getCapabilities?.("video")?.codecs ?? []) : [];
  if (typeof RTCPeerConnection === "undefined" || !caps.length) {
    const ok = async (c: Choice["codec"]) =>
      typeof VideoDecoder !== "undefined" && (await VideoDecoder.isConfigSupported({ codec: WC[c] }).catch(() => ({ supported: false }))).supported;
    const order: Choice["codec"][] = pref === "auto" ? ["h265", "h264", "vp9", "av1"] : [pref, "h264", "vp9", "av1"];
    for (const c of order) if (await ok(c)) return { codec: c, fmtp: "", profile: "high", webrtc: false };
    return { codec: "h264", fmtp: "", profile: "high", webrtc: false };
  }
  const find = (mime: string) => caps.filter((c) => c.mimeType.toLowerCase() === mime);
  const pick = (codec: Choice["codec"], c?: RTCRtpCodec): Choice | null => (c ? { codec, fmtp: c.sdpFmtpLine ?? "", profile: "high", webrtc: true } : null);
  const h265 = pick("h265", find("video/h265")[0]);
  const av1 = pick("av1", find("video/av1").find((c) => !/profile=[12]/.test(c.sdpFmtpLine ?? "")));
  const vp9 = pick("vp9", find("video/vp9").find((c) => !/profile-id=[123]/.test(c.sdpFmtpLine ?? "")));
  const h264s = find("video/h264").filter((c) => (c.sdpFmtpLine ?? "").includes("packetization-mode=1"));
  const high = h264s.find((c) => /profile-level-id=64/.test(c.sdpFmtpLine ?? ""));
  const base = h264s.find((c) => /profile-level-id=42e0/.test(c.sdpFmtpLine ?? "")) ?? h264s[0];
  const h264: Choice | null = high
    ? { codec: "h264", fmtp: high.sdpFmtpLine!, profile: "high", webrtc: true }
    : base
      ? { codec: "h264", fmtp: base.sdpFmtpLine ?? H264_BASE, profile: "baseline", webrtc: true }
      : null;
  const listed = { h264, h265, av1, vp9 };
  if (pref !== "auto" && listed[pref]) return listed[pref]!;
  if (h265 && (await efficient("video/H265", true))) return h265;
  if (av1 && (await efficient("video/AV1", true))) return av1;
  return h264 ?? vp9 ?? av1 ?? { codec: "h264", fmtp: H264_BASE, profile: "baseline", webrtc: true };
}

function splitNals(data: Uint8Array) {
  const out: Uint8Array[] = [];
  let start = -1;
  for (let i = 0; i + 3 < data.length; i++) {
    if (data[i] === 0 && data[i + 1] === 0 && (data[i + 2] === 1 || (data[i + 2] === 0 && data[i + 3] === 1))) {
      if (start >= 0) out.push(data.subarray(start, i));
      i += data[i + 2] === 1 ? 2 : 3;
      start = i + 1;
    }
  }
  if (start >= 0) out.push(data.subarray(start));
  return out;
}

function codecString(codec: Choice["codec"], key: Uint8Array) {
  if (codec !== "h264") return WC[codec];
  const sps = splitNals(key).find((n) => (n[0] & 0x1f) === 7);
  const hex = (b: number) => b.toString(16).padStart(2, "0");
  return sps ? `avc1.${hex(sps[1])}${hex(sps[2])}${hex(sps[3])}` : "avc1.640028";
}

export function Stream({
  name,
  codec: codecPref,
  kbps,
  onStatus,
  onStats,
  onCaps,
  fit,
  muted,
  ref,
}: {
  name: string;
  codec: CodecPref;
  kbps: number;
  onStatus: (s: ConsoleStatus, detail?: string) => void;
  onStats: (s: StreamStats | null) => void;
  onCaps: (c: ConsoleCaps) => void;
  fit: boolean;
  muted: boolean;
  ref?: Ref<ConsoleHandle>;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const send = useRef<(msg: object) => void>(() => {});
  const fb = useRef({ w: 0, h: 0 });
  const [mode, setMode] = useState<"webrtc" | "ws">("webrtc");
  const [flip, setFlip] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const status = useRef(onStatus);
  const stats = useRef(onStats);
  const capsCb = useRef(onCaps);
  const mutedRef = useRef(muted);
  const fitRef = useRef(fit);
  const caps = useRef<ConsoleCaps>({ audio: false, clipboard: false, fit: false });
  const clip = useRef({ pending: "", last: "" });
  status.current = onStatus;
  stats.current = onStats;
  capsCb.current = onCaps;
  mutedRef.current = muted;
  fitRef.current = fit;

  const sendFit = () => {
    const el = surface.current;
    if (!el || !fitRef.current || !caps.current.fit) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const w = Math.min(3840, Math.round(el.clientWidth * dpr));
    const h = Math.min(2160, Math.round(el.clientHeight * dpr));
    if (Math.abs(w - fb.current.w) > 8 || Math.abs(h - fb.current.h) > 8) send.current({ t: "fit", w, h });
  };

  const pushClipboard = (text: string) => {
    if (!text || text === clip.current.last) return;
    clip.current.last = text;
    send.current({ t: "clip", text });
  };

  useImperativeHandle(ref, () => ({
    cad: () => send.current({ t: "cad" }),
    type: (text: string) => send.current({ t: "type", text }),
    paste: (text: string) => {
      pushClipboard(text);
      send.current({ t: "type", text });
    },
    focus: () => surface.current?.focus(),
  }));

  useEffect(() => {
    if (video.current) video.current.muted = muted;
  }, [muted]);

  useEffect(() => {
    const el = surface.current;
    if (!el) return;
    let t = 0;
    const ro = new ResizeObserver(() => {
      clearTimeout(t);
      t = window.setTimeout(sendFit, 600);
    });
    ro.observe(el);
    if (fit) sendFit();
    return () => {
      clearTimeout(t);
      ro.disconnect();
    };
  }, [fit]);

  useEffect(() => {
    let disposed = false;
    let ws: WebSocket | null = null;
    let pc: RTCPeerConnection | null = null;
    let dc: RTCDataChannel | null = null;
    let decoder: VideoDecoder | null = null;
    let waitKey = true;
    let fallbackTimer = 0;
    let statsTimer = 0;
    let transport: "webrtc" | "ws" = "webrtc";
    let choice: Choice | null = null;
    let server = { fps: 0, kbps: 0, encoder: "" };
    let wsBytes = 0;
    let wsFrames = 0;
    let lastStats: { bytes: number; at: number } | null = null;
    const pendingIce: RTCIceCandidateInit[] = [];
    const ctx = () => canvas.current?.getContext("2d", { alpha: false, desynchronized: true }) ?? null;

    const raw = (msg: object) => {
      const s = JSON.stringify(msg);
      if (dc?.readyState === "open") dc.send(s);
      else if (ws?.readyState === WebSocket.OPEN) ws.send(s);
    };
    send.current = raw;

    const useWs = () => {
      if (transport === "ws") return;
      transport = "ws";
      setMode("ws");
      clearTimeout(fallbackTimer);
      pc?.close();
      pc = null;
      dc = null;
      waitKey = true;
      ws?.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ t: "transport", transport: "ws" }));
    };

    const decode = (buf: ArrayBuffer) => {
      const view = new DataView(buf);
      const key = (view.getUint8(0) & 1) === 1;
      const ts = Number(view.getBigUint64(1));
      const data = new Uint8Array(buf, 9);
      wsBytes += buf.byteLength;
      if (waitKey && !key) return;
      if (!decoder || decoder.state === "closed" || (key && waitKey)) {
        if (decoder && decoder.state !== "closed") decoder.close();
        decoder = new VideoDecoder({
          output: (frame) => {
            const c = canvas.current;
            const g = ctx();
            if (c && g) {
              if (c.width !== frame.displayWidth || c.height !== frame.displayHeight) {
                c.width = frame.displayWidth;
                c.height = frame.displayHeight;
              }
              g.drawImage(frame, 0, 0);
            }
            wsFrames++;
            frame.close();
          },
          error: () => {
            waitKey = true;
            raw({ t: "idr" });
          },
        });
        decoder.configure({ codec: codecString(choice!.codec, data), optimizeForLatency: true });
        waitKey = false;
      }
      if (decoder.decodeQueueSize > 8 && !key) {
        waitKey = true;
        raw({ t: "idr" });
        return;
      }
      decoder.decode(new EncodedVideoChunk({ type: key ? "key" : "delta", timestamp: ts, data }));
    };

    const startPc = async (sdp: string) => {
      pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }] });
      const media = new MediaStream();
      pc.ontrack = (e) => {
        const r = e.receiver as RTCRtpReceiver & { jitterBufferTarget?: number; playoutDelayHint?: number };
        try {
          r.jitterBufferTarget = 0;
        } catch {}
        try {
          r.playoutDelayHint = 0;
        } catch {}
        media.addTrack(e.track);
        const v = video.current;
        if (v) {
          if (v.srcObject !== media) v.srcObject = media;
          v.muted = mutedRef.current;
          v.play().catch(() => {
            v.muted = true;
            v.play().catch(() => {});
          });
        }
      };
      pc.ondatachannel = (e) => {
        dc = e.channel;
      };
      pc.onicecandidate = (e) => {
        if (e.candidate) ws?.send(JSON.stringify({ t: "ice", candidate: e.candidate.toJSON() }));
      };
      pc.onconnectionstatechange = () => {
        if (!pc) return;
        if (pc.connectionState === "connected") {
          clearTimeout(fallbackTimer);
          status.current("connected");
        }
        if (pc.connectionState === "failed") useWs();
      };
      await pc.setRemoteDescription({ type: "offer", sdp });
      for (const c of pendingIce.splice(0)) await pc.addIceCandidate(c).catch(() => {});
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      ws?.send(JSON.stringify({ t: "answer", sdp: answer.sdp }));
      fallbackTimer = window.setTimeout(() => pc?.connectionState !== "connected" && useWs(), 6000);
    };

    const pollStats = async () => {
      if (!choice) return;
      const base = { codec: LABEL[choice.codec], encoder: server.encoder };
      if (transport === "ws") {
        const now = performance.now();
        const kb = lastStats ? ((wsBytes - lastStats.bytes) * 8) / (now - lastStats.at) : 0;
        lastStats = { bytes: wsBytes, at: now };
        stats.current({ ...base, transport: "ws", fps: wsFrames, kbps: Math.round(kb), rtt: null, latency: null, decoder: "WebCodecs", hardware: null, path: "via space" });
        wsFrames = 0;
        return;
      }
      if (!pc || pc.connectionState !== "connected") return;
      const report = await pc.getStats();
      let fps = 0;
      let bytes = 0;
      let rtt: number | null = null;
      let latency: number | null = null;
      let decoderName = "";
      let hardware: boolean | null = null;
      let pairId = "";
      const byId = new Map<string, Record<string, unknown>>();
      report.forEach((s) => {
        byId.set(s.id, s);
        if (s.type === "inbound-rtp" && s.kind === "video") {
          fps = s.framesPerSecond ?? 0;
          bytes = s.bytesReceived ?? 0;
          decoderName = s.decoderImplementation ?? "";
          hardware = s.powerEfficientDecoder ?? null;
          if (s.jitterBufferEmittedCount) latency = (1000 * s.jitterBufferDelay) / s.jitterBufferEmittedCount;
        }
        if (s.type === "transport" && s.selectedCandidatePairId) pairId = s.selectedCandidatePairId;
        if (s.type === "candidate-pair" && (s.selected || s.nominated) && s.state === "succeeded" && !pairId) pairId = s.id;
      });
      const pair = byId.get(pairId);
      const rttRaw = pair?.currentRoundTripTime as number | undefined;
      if (rttRaw != null) rtt = Math.round(rttRaw > 5 ? rttRaw : rttRaw * 1000);
      const remote = pair ? byId.get(pair.remoteCandidateId as string) : undefined;
      const now = performance.now();
      const kb = lastStats ? ((bytes - lastStats.bytes) * 8) / (now - lastStats.at) : 0;
      lastStats = { bytes, at: now };
      stats.current({
        ...base,
        transport: "webrtc",
        fps: Math.round(fps),
        kbps: Math.round(kb),
        rtt,
        latency: latency == null ? null : Math.round(latency),
        decoder: decoderName,
        hardware,
        path: remote ? `${remote.candidateType === "host" ? "direct" : remote.candidateType === "relay" ? "relay" : "peer-to-peer"}` : "",
      });
    };

    (async () => {
      choice = await pickCodec(codecPref);
      if (disposed) return;
      transport = choice.webrtc ? "webrtc" : "ws";
      setMode(transport);
      status.current("connecting");
      const proto = location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${location.host}/api/vms/${encodeURIComponent(name)}/stream`);
      ws.binaryType = "arraybuffer";
      ws.onopen = () => {
        ws!.send(JSON.stringify({ t: "hello", codec: choice!.codec, fmtp: choice!.fmtp, profile: choice!.profile, transport, kbps, fps: 60 }));
      };
      ws.onmessage = (e) => {
        if (typeof e.data !== "string") {
          if (transport === "ws") decode(e.data as ArrayBuffer);
          return;
        }
        const m = JSON.parse(e.data);
        switch (m.t) {
          case "offer":
            startPc(m.sdp).catch(() => useWs());
            break;
          case "ice":
            if (pc?.remoteDescription) pc.addIceCandidate(m.candidate).catch(() => {});
            else pendingIce.push(m.candidate);
            break;
          case "transport":
            if (m.v === "ws") {
              useWs();
              status.current("connected");
            }
            break;
          case "size":
            fb.current = { w: m.w, h: m.h };
            waitKey = true;
            break;
          case "flip":
            setFlip(!!m.v);
            break;
          case "caps":
            caps.current = { audio: !!m.audio, clipboard: !!m.clipboard, fit: !!m.fit };
            capsCb.current(caps.current);
            setTimeout(sendFit, 1500);
            break;
          case "clip":
            clip.current.last = m.text;
            navigator.clipboard?.writeText(m.text).catch(() => {
              clip.current.pending = m.text;
            });
            break;
          case "cursor":
            if (surface.current) surface.current.style.cursor = m.w ? `url(data:image/png;base64,${m.png}) ${m.x} ${m.y}, default` : "none";
            break;
          case "stats":
            server = { fps: m.fps, kbps: m.kbps, encoder: m.encoder };
            break;
          case "error":
          case "bye":
            status.current("disconnected", m.msg);
            break;
        }
      };
      ws.onclose = () => {
        if (disposed) return;
        status.current("disconnected");
        stats.current(null);
        setTimeout(() => !disposed && setAttempt((a) => a + 1), 2500);
      };
      statsTimer = window.setInterval(pollStats, 1000);
    })();

    return () => {
      disposed = true;
      clearTimeout(fallbackTimer);
      clearInterval(statsTimer);
      send.current = () => {};
      ws?.close();
      pc?.close();
      if (decoder && decoder.state !== "closed") decoder.close();
      stats.current(null);
    };
  }, [name, codecPref, kbps, attempt]);

  useEffect(() => {
    const el = surface.current!;
    const kb = new Keyboard(el);
    kb.onkeyevent = (keysym: number, code: string, down: boolean) => send.current({ t: "k", s: keysym ?? 0, c: (XtScancode as Record<string, number>)[code] ?? 0, d: down ? 1 : 0 });
    kb.grab();
    const flushClip = () => {
      const p = clip.current.pending;
      if (!p) return;
      clip.current.pending = "";
      navigator.clipboard?.writeText(p).catch(() => {});
    };
    const readClip = async () => {
      if (!caps.current.clipboard || !navigator.clipboard?.readText) return;
      const state = await navigator.permissions?.query({ name: "clipboard-read" as PermissionName }).then((p) => p.state).catch(() => "denied");
      if (state !== "granted") return;
      const text = await navigator.clipboard.readText().catch(() => "");
      if (text) pushClipboard(text);
    };
    el.addEventListener("pointerdown", flushClip, true);
    el.addEventListener("keydown", flushClip, true);
    el.addEventListener("focus", readClip);
    addEventListener("focus", readClip);
    let move: { x: number; y: number } | null = null;
    let mask = 0;
    let raf = 0;
    let wheel = { dx: 0, dy: 0 };
    const map = (e: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect();
      const { w, h } = fb.current;
      if (!w || !h) return null;
      const scale = Math.min(r.width / w, r.height / h);
      const ox = r.left + (r.width - w * scale) / 2;
      const oy = r.top + (r.height - h * scale) / 2;
      return { x: Math.round(Math.min(w - 1, Math.max(0, (e.clientX - ox) / scale))), y: Math.round(Math.min(h - 1, Math.max(0, (e.clientY - oy) / scale))) };
    };
    const flush = () => {
      raf = 0;
      if (move) send.current({ t: "m", x: move.x, y: move.y, b: mask });
      move = null;
      if (wheel.dx || wheel.dy) send.current({ t: "w", dx: wheel.dx, dy: wheel.dy });
      wheel = { dx: 0, dy: 0 };
    };
    const buttons = (b: number) => (b & 1) | (b & 4 ? 2 : 0) | (b & 2 ? 4 : 0);
    const onMove = (e: PointerEvent) => {
      const p = map(e);
      if (!p) return;
      move = p;
      if (!raf) raf = requestAnimationFrame(flush);
    };
    const onButton = (e: PointerEvent) => {
      const p = map(e);
      if (!p) return;
      if (e.type === "pointerdown") {
        el.focus();
        el.setPointerCapture(e.pointerId);
      }
      mask = buttons(e.buttons);
      move = null;
      send.current({ t: "m", x: p.x, y: p.y, b: mask });
      e.preventDefault();
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const k = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 400 : 1;
      wheel.dx += e.deltaX * k;
      wheel.dy += e.deltaY * k;
      if (!raf) raf = requestAnimationFrame(flush);
    };
    const noMenu = (e: Event) => e.preventDefault();
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerdown", onButton);
    el.addEventListener("pointerup", onButton);
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("contextmenu", noMenu);
    el.focus();
    return () => {
      el.removeEventListener("pointerdown", flushClip, true);
      el.removeEventListener("keydown", flushClip, true);
      el.removeEventListener("focus", readClip);
      removeEventListener("focus", readClip);
      kb.ungrab();
      cancelAnimationFrame(raf);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerdown", onButton);
      el.removeEventListener("pointerup", onButton);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("contextmenu", noMenu);
    };
  }, []);

  return (
    <div ref={surface} tabIndex={0} className="absolute inset-0 outline-none" style={{ cursor: "none", touchAction: "none" }}>
      {mode === "webrtc" ? (
        <video
          ref={video}
          autoPlay
          playsInline
          muted
          disablePictureInPicture
          className="pointer-events-none h-full w-full object-contain"
          style={flip ? { transform: "scaleY(-1)" } : undefined}
        />
      ) : (
        <canvas ref={canvas} className="pointer-events-none h-full w-full object-contain" style={flip ? { transform: "scaleY(-1)" } : undefined} />
      )}
    </div>
  );
}
