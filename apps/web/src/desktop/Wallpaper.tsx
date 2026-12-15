import { useEffect, useRef, useState } from "react";
import { usePrefs } from "../lib/prefs";
import { SceneRenderer } from "./scene/Renderer";
import { QUAD_VERT, SCENE_FRAG } from "./scene/shaders";

export type SceneId = "saturn" | "gargantua" | "aurora" | "nebula";
export type WallpaperId = SceneId | `r:${string}` | `u:${string}`;

export const WALLPAPERS: { id: SceneId; name: string; scene: number; fallback: string }[] = [
  { id: "saturn", name: "Ringed Giant", scene: 1, fallback: "radial-gradient(120% 90% at 75% 110%, #8a6a45 0%, #2a2140 35%, #070814 70%)" },
  { id: "gargantua", name: "Gargantua", scene: 2, fallback: "radial-gradient(60% 40% at 52% 45%, #ffb15a 0%, #6b2a0a 30%, #050508 65%)" },
  { id: "aurora", name: "Aurora", scene: 3, fallback: "linear-gradient(180deg, #021015 0%, #0a4a3c 55%, #04080c 80%)" },
  { id: "nebula", name: "Nebula", scene: 0, fallback: "linear-gradient(135deg, #120a2a, #3b1d6e 45%, #0f6c8a)" },
];

export function wallpaperById(id: string) {
  return WALLPAPERS.find((w) => w.id === id) ?? WALLPAPERS[0];
}

export function imageUrl(id: string): string | null {
  const m = id.match(/^([ru]):([\w-]+)$/);
  return m ? `/api/wallpapers/image/${m[1]}/${m[2]}` : null;
}

export function isWallpaperId(id: unknown): id is WallpaperId {
  return typeof id === "string" && (WALLPAPERS.some((w) => w.id === id) || /^[ru]:[\w-]+$/.test(id));
}

export function Wallpaper({ id, paused }: { id: WallpaperId; paused: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<SceneRenderer | null>(null);
  const glassPref = usePrefs((p) => p.glass);
  const [failed, setFailed] = useState(false);
  const wp = wallpaperById(id);
  const image = imageUrl(id);

  useEffect(() => {
    try {
      const r = new SceneRenderer(canvas.current!);
      r.setScene(wp.scene);
      r.setImage(image);
      r.setMode(usePrefs.getState().glass);
      r.start();
      renderer.current = r;
    } catch (err) {
      console.warn("[space] WebGL2 wallpaper unavailable:", err);
      setFailed(true);
    }
    return () => {
      renderer.current?.destroy();
      renderer.current = null;
    };
  }, []);

  useEffect(() => renderer.current?.setScene(wp.scene), [wp.scene]);
  useEffect(() => renderer.current?.setImage(image), [image]);
  useEffect(() => renderer.current?.setPaused(paused), [paused]);
  useEffect(() => {
    if (renderer.current) renderer.current.setMode(glassPref);
    else document.documentElement.dataset.glass = glassPref === "liquid" ? "frosted" : glassPref;
  }, [glassPref, failed]);

  return (
    <>
      <canvas ref={canvas} className="fixed inset-0 h-full w-full" style={{ display: failed ? "none" : "block" }} />
      {failed && <div className="fixed inset-0 bg-cover bg-center" style={{ background: image ? `center / cover url(${image})` : wp.fallback }} />}
    </>
  );
}

const previews = new Map<number, string>();

export function scenePreview(scene: number, w = 320, h = 180): string | null {
  const hit = previews.get(scene);
  if (hit) return hit;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const gl = canvas.getContext("webgl2", { preserveDrawingBuffer: true });
  if (!gl) return null;
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, QUAD_VERT));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, SCENE_FRAG));
  gl.bindAttribLocation(prog, 0, "p");
  gl.linkProgram(prog);
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.viewport(0, 0, w, h);
  gl.uniform2f(gl.getUniformLocation(prog, "uRes"), w, h);
  gl.uniform1f(gl.getUniformLocation(prog, "uTime"), 40);
  gl.uniform2f(gl.getUniformLocation(prog, "uMouse"), 0, 0);
  gl.uniform1i(gl.getUniformLocation(prog, "uScene"), scene);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  const url = canvas.toDataURL("image/jpeg", 0.85);
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  previews.set(scene, url);
  return url;
}
