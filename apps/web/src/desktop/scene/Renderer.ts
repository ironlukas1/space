import { clipElements, coveredByWindow, effectiveOpacity, glassEntries, glassState, intersectClipRect, setGlassActive } from "../../glass/registry";
import { GLASS_FRAG, IMAGE_FRAG, MAX_GLASS, QUAD_VERT, SCENE_FRAG } from "./shaders";

type Uniforms = Record<string, WebGLUniformLocation | null>;
export type GlassMode = "liquid" | "frosted" | "lowpower";

function compile(gl: WebGL2RenderingContext, vert: string, frag: string, names: string[]) {
  const make = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader error");
    return s;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, make(gl.VERTEX_SHADER, vert));
  gl.attachShader(prog, make(gl.FRAGMENT_SHADER, frag));
  gl.bindAttribLocation(prog, 0, "p");
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? "link error");
  const u: Uniforms = {};
  for (const n of names) u[n] = gl.getUniformLocation(prog, n);
  return { prog, u };
}

export class SceneRenderer {
  private gl: WebGL2RenderingContext;
  private scene: ReturnType<typeof compile>;
  private glass: ReturnType<typeof compile>;
  private imageProg: ReturnType<typeof compile>;
  private image: { tex: WebGLTexture; w: number; h: number; url: string } | null = null;
  private imageUrl: string | null = null;
  onImageError?: (url: string) => void;
  private fbo: WebGLFramebuffer;
  private tex: WebGLTexture;
  private texSize = { w: 0, h: 0 };
  private raf = 0;
  private lastScene = 0;
  private lastSig = "";
  private time = 40;
  private mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  private sceneId = 1;
  private paused = false;
  private dirty = true;
  private css = { w: 0, h: 0, dpr: 1 };
  private quality = 0.85;
  private slowFrames = 0;
  private lastFrame = 0;
  private focus = 0;
  private lastTick = 0;
  private mode: GlassMode = "liquid";
  private activeUntil = 0;
  private sceneDirty = true;
  private glass_ = { count: 0, sig: "" };
  private observer: MutationObserver;
  private arrays = {
    rect: new Float32Array(MAX_GLASS * 4),
    shape: new Float32Array(MAX_GLASS * 4),
    tint: new Float32Array(MAX_GLASS * 4),
    fx: new Float32Array(MAX_GLASS * 4),
    fx2: new Float32Array(MAX_GLASS * 4),
    clip: new Float32Array(MAX_GLASS * 4),
  };
  private onMove = (e: PointerEvent) => {
    this.mouse.tx = e.clientX / innerWidth - 0.5;
    this.mouse.ty = 0.5 - e.clientY / innerHeight;
    if (!(e.target as Element | null)?.closest?.("[data-vm-console]")) this.wake();
  };
  private onResize = () => {
    this.dirty = true;
    this.wake();
  };
  private onActivity = () => this.wake();
  private onScroll = () => {
    const now = performance.now();
    this.activeUntil = Math.max(this.activeUntil, now + 800);
    this.frame(now);
    if (!this.raf) this.raf = requestAnimationFrame(this.loop);
  };
  private onTransition = () => this.wake(700);
  private loop = (now: number) => {
    this.raf = 0;
    if (this.frame(now)) this.raf = requestAnimationFrame(this.loop);
  };

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance", preserveDrawingBuffer: false });
    if (!gl) throw new Error("WebGL2 unavailable");
    this.gl = gl;
    this.scene = compile(gl, QUAD_VERT, SCENE_FRAG, ["uRes", "uTime", "uMouse", "uScene"]);
    this.imageProg = compile(gl, QUAD_VERT, IMAGE_FRAG, ["uImg", "uRes", "uImgSize", "uMouse"]);
    this.glass = compile(gl, QUAD_VERT, GLASS_FRAG, ["uScene", "uCss", "uDpr", "uCount", "uRect", "uShape", "uTint", "uFx", "uFx2", "uClip", "uFocus", "uTime", "uStars"]);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.tex = gl.createTexture()!;
    this.fbo = gl.createFramebuffer()!;
    addEventListener("pointermove", this.onMove, { passive: true });
    addEventListener("resize", this.onResize);
    for (const ev of ["pointerdown", "pointerup", "touchstart", "touchmove", "wheel", "keydown"]) addEventListener(ev, this.onActivity, { passive: true });
    document.addEventListener("scroll", this.onScroll, { capture: true, passive: true });
    document.addEventListener("visibilitychange", this.onActivity);
    document.addEventListener("transitionrun", this.onTransition, { passive: true });
    this.observer = new MutationObserver((records) => {
      if (records.some((r) => !(r.target as Element).closest?.("[data-win-content]"))) this.wake(700);
    });
    this.observer.observe(document.body, { childList: true, subtree: true });
  }

  wake(ms = 1200) {
    this.activeUntil = Math.max(this.activeUntil, performance.now() + ms);
    if (!this.raf) this.raf = requestAnimationFrame(this.loop);
  }

  private redraw() {
    this.sceneDirty = true;
    this.wake();
  }

  setScene(id: number) {
    if (this.sceneId !== id) {
      this.sceneId = id;
      this.redraw();
    }
  }

  setImage(url: string | null) {
    this.imageUrl = url;
    if (!url) {
      this.redraw();
      return;
    }
    if (this.image?.url === url) return;
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    img
      .decode()
      .then(() => {
        if (this.imageUrl !== url) return;
        const gl = this.gl;
        const tex = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        if (this.image) gl.deleteTexture(this.image.tex);
        this.image = { tex, w: img.naturalWidth, h: img.naturalHeight, url };
        this.redraw();
      })
      .catch(() => {
        if (this.imageUrl === url) {
          this.imageUrl = null;
          this.redraw();
        }
        this.onImageError?.(url);
      });
  }

  setPaused(paused: boolean) {
    if (this.paused === paused) return;
    this.paused = paused;
    this.wake();
  }

  setMode(mode: GlassMode) {
    document.documentElement.dataset.glass = mode;
    if (this.mode === mode) return;
    this.mode = mode;
    if (mode !== "liquid") for (const e of glassEntries()) delete e.el.dataset.glassFallback;
    this.dirty = true;
    this.wake();
  }

  start() {
    setGlassActive(true);
    document.documentElement.dataset.glass = this.mode;
    this.wake();
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.observer.disconnect();
    removeEventListener("pointermove", this.onMove);
    removeEventListener("resize", this.onResize);
    for (const ev of ["pointerdown", "pointerup", "touchstart", "touchmove", "wheel", "keydown"]) removeEventListener(ev, this.onActivity);
    document.removeEventListener("scroll", this.onScroll, true);
    document.removeEventListener("visibilitychange", this.onActivity);
    document.removeEventListener("transitionrun", this.onTransition);
    this.gl.getExtension("WEBGL_lose_context")?.loseContext(); // login ↔ desktop swaps the canvas; browsers cap live contexts
    setGlassActive(false);
    delete document.documentElement.dataset.glass;
    for (const e of glassEntries()) delete e.el.dataset.glassFallback;
  }

  private resize() {
    const gl = this.gl;
    const dpr = this.mode === "lowpower" ? 1 : Math.min(devicePixelRatio || 1, 1.5);
    const w = innerWidth;
    const h = innerHeight;
    this.css = { w, h, dpr };
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    const scale = Math.min(dpr, 1) * this.quality;
    const tw = Math.max(64, Math.round(w * scale));
    const th = Math.max(64, Math.round(h * scale));
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    const levels = Math.floor(Math.log2(Math.max(tw, th))) + 1;
    if (tw !== this.texSize.w || th !== this.texSize.h) {
      gl.deleteTexture(this.tex);
      this.tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, tw, th);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.texSize = { w: tw, h: th };
    }
    for (const e of glassEntries()) delete e.clipEls;
    this.sceneDirty = true;
    this.dirty = false;
  }

  private collectGlass(): { count: number; sig: string } {
    const a = this.arrays;
    let count = 0;
    let sig = "";
    if (document.documentElement.dataset.glass !== "liquid") return { count, sig: "off" };
    for (const entry of glassEntries()) {
      if (count >= MAX_GLASS) break;
      const r = entry.el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
      const o = entry.opts;
      if (o.overWindows && coveredByWindow(r)) {
        entry.el.dataset.glassFallback = "1";
        continue;
      }
      delete entry.el.dataset.glassFallback;
      const opacity = effectiveOpacity(entry.el) * (o.focusLayer ? 1 : 1 - this.focus);
      if (opacity <= 0.01) continue;
      const i = count * 4;
      a.rect.set([r.left, r.top, r.width, r.height], i);
      a.shape.set([o.radius, o.bezel ?? Math.min(26, Math.min(r.width, r.height) * 0.42), o.refraction ?? 0.9, o.frost ?? 0.6], i);
      a.tint.set(o.tint ?? [0.08, 0.1, 0.16, 0.12], i);
      a.fx.set([opacity, o.specular ?? 1, o.shadow ?? 0.5, o.chroma ?? 0.22], i);
      a.fx2.set([o.magnify ?? 0.03, 0, 0, 0], i);
      if (entry.clipEls === undefined) entry.clipEls = clipElements(entry.el);
      const c = intersectClipRect(entry.clipEls);
      a.clip.set(c ? [c.left, c.top, c.width, c.height] : [-1e4, -1e4, 2e4, 2e4], i);
      sig += `${r.left.toFixed(1)},${r.top.toFixed(1)},${r.width.toFixed(1)},${r.height.toFixed(1)},${opacity.toFixed(2)},${c ? `${c.left.toFixed(0)},${c.top.toFixed(0)},${c.width.toFixed(0)},${c.height.toFixed(0)}` : ""};`;
      count++;
    }
    return { count, sig };
  }

  private frame(now: number): boolean {
    if (document.hidden) return false;
    const gl = this.gl;
    if (this.dirty || this.canvas.width !== Math.round(innerWidth * this.css.dpr)) this.resize();

    const tick = this.lastTick ? Math.min(now - this.lastTick, 100) : 16;
    this.lastTick = now;
    const focusTarget = glassState.focus;
    const focusMoving = Math.abs(focusTarget - this.focus) > 0.002;
    if (focusMoving) this.focus += (focusTarget - this.focus) * (1 - Math.exp(-tick / 70));
    else this.focus = focusTarget;

    const still = this.paused || this.mode === "lowpower";
    const animating = !still && !this.imageUrl;
    const easing = !still && Math.abs(this.mouse.tx - this.mouse.x) + Math.abs(this.mouse.ty - this.mouse.y) > 0.001;
    const renderScene = this.sceneDirty || ((animating || easing) && now - this.lastScene >= 1000 / 30);
    const shooting = animating && this.sceneId !== 2 && (this.time / 9) % 1 < 0.125;
    if (now < this.activeUntil || focusMoving || this.sceneDirty) {
      const g = this.collectGlass();
      if (g.sig !== this.glass_.sig) this.activeUntil = Math.max(this.activeUntil, now + 250);
      this.glass_ = g;
    }
    const { count, sig } = this.glass_;
    const keepGoing = animating || easing || focusMoving || now < this.activeUntil;
    const fullSig = `${sig}|${this.focus.toFixed(3)}`;
    if (!renderScene && !shooting && fullSig === this.lastSig) return keepGoing;
    this.lastSig = fullSig;

    if (renderScene) {
      const gap = this.lastFrame ? now - this.lastFrame : 0;
      this.lastFrame = now;
      if (animating && gap > 55 && gap < 1000) this.slowFrames++;
      else if (gap && gap < 40) this.slowFrames = Math.max(0, this.slowFrames - 1);
      if (this.slowFrames > 45 && this.quality > 0.45) {
        this.quality = Math.max(0.45, this.quality - 0.15);
        this.slowFrames = 0;
        this.dirty = true;
        console.info(`[space] wallpaper quality lowered to ${this.quality.toFixed(2)}`);
      }
      const dt = this.lastScene ? Math.min(now - this.lastScene, 100) : 16;
      this.lastScene = now;
      if (animating) this.time += dt / 1000;
      this.sceneDirty = false;
      this.mouse.x += (this.mouse.tx - this.mouse.x) * 0.08;
      this.mouse.y += (this.mouse.ty - this.mouse.y) * 0.08;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      gl.viewport(0, 0, this.texSize.w, this.texSize.h);
      if (this.imageUrl && this.image?.url === this.imageUrl) {
        gl.useProgram(this.imageProg.prog);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.image.tex);
        gl.uniform1i(this.imageProg.u.uImg, 0);
        gl.uniform2f(this.imageProg.u.uRes, this.texSize.w, this.texSize.h);
        gl.uniform2f(this.imageProg.u.uImgSize, this.image.w, this.image.h);
        gl.uniform2f(this.imageProg.u.uMouse, this.mouse.x, this.mouse.y);
      } else {
        gl.useProgram(this.scene.prog);
        gl.uniform2f(this.scene.u.uRes, this.texSize.w, this.texSize.h);
        gl.uniform1f(this.scene.u.uTime, this.time);
        gl.uniform2f(this.scene.u.uMouse, this.mouse.x, this.mouse.y);
        gl.uniform1i(this.scene.u.uScene, this.imageUrl ? 0 : this.sceneId);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.generateMipmap(gl.TEXTURE_2D);
    }

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.glass.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    const u = this.glass.u;
    gl.uniform1i(u.uScene, 0);
    gl.uniform2f(u.uCss, this.css.w, this.css.h);
    gl.uniform1f(u.uDpr, this.canvas.width / this.css.w);
    gl.uniform1i(u.uCount, count);
    gl.uniform4fv(u.uRect, this.arrays.rect);
    gl.uniform4fv(u.uShape, this.arrays.shape);
    gl.uniform4fv(u.uTint, this.arrays.tint);
    gl.uniform4fv(u.uFx, this.arrays.fx);
    gl.uniform4fv(u.uFx2, this.arrays.fx2);
    gl.uniform4fv(u.uClip, this.arrays.clip);
    gl.uniform1f(u.uFocus, this.focus);
    gl.uniform1f(u.uTime, this.time + (animating ? Math.min(now - this.lastScene, 100) / 1000 : 0));
    gl.uniform1i(u.uStars, this.imageUrl || this.sceneId === 2 ? 0 : 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return keepGoing;
  }
}
