import { useEffect, useRef } from "react";

export type WallpaperId = "nebula" | "aurora" | "ember" | "deep";

export const WALLPAPERS: { id: WallpaperId; name: string; colors: [string, string, string]; preview: string }[] = [
  { id: "nebula", name: "Nebula", colors: ["#3b1d6e", "#0f6c8a", "#c2477d"], preview: "linear-gradient(135deg,#120a2a,#3b1d6e 45%,#0f6c8a)" },
  { id: "aurora", name: "Aurora", colors: ["#0b5d4f", "#2fa36b", "#5a3fa0"], preview: "linear-gradient(135deg,#04140f,#0b5d4f 45%,#5a3fa0)" },
  { id: "ember", name: "Ember", colors: ["#6b1d2f", "#c2551f", "#3a1f6b"], preview: "linear-gradient(135deg,#140608,#6b1d2f 45%,#c2551f)" },
  { id: "deep", name: "Deep Field", colors: ["#0d1f4d", "#1f3f8a", "#2a1550"], preview: "linear-gradient(135deg,#02040c,#0d1f4d 45%,#2a1550)" },
];

const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p,0.,1.); }`;

const FRAG = `
precision highp float;
uniform vec2 u_res;
uniform float u_time;
uniform vec2 u_mouse;
uniform vec3 u_c1;
uniform vec3 u_c2;
uniform vec3 u_c3;

float hash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f*f*(3.-2.*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), u.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), u.x), u.y);
}
float fbm(vec2 p){
  float v = 0., a = .5;
  mat2 r = mat2(.8,.6,-.6,.8);
  for(int i=0;i<6;i++){ v += a*noise(p); p = r*p*2.02 + 3.1; a *= .5; }
  return v;
}

vec3 stars(vec2 uv, float scale, float density, float t){
  vec2 g = uv*scale;
  vec2 id = floor(g), f = fract(g)-.5;
  float h = hash(id);
  if(h > density) return vec3(0.);
  vec2 off = vec2(hash(id+1.3), hash(id+7.7)) - .5;
  float d = length(f - off*.7);
  float tw = .55 + .45*sin(t*(1.5+h*3.) + h*40.);
  float core = smoothstep(.06, 0., d) * tw;
  float glow = smoothstep(.35, 0., d) * .12 * tw;
  vec3 tint = mix(vec3(.75,.85,1.), vec3(1.,.85,.7), hash(id+3.1));
  return tint * (core + glow) * (.4 + 1.6*h/density);
}

void main(){
  vec2 uv = gl_FragCoord.xy / u_res.y;
  vec2 c = (gl_FragCoord.xy - .5*u_res) / u_res.y;
  float t = u_time;
  vec2 par = u_mouse * .015;

  vec2 q = uv*1.3 + par + vec2(t*.004, t*.002);
  vec2 w = vec2(fbm(q + t*.01), fbm(q + 5.2 - t*.008));
  float n = fbm(q + 2.2*w);
  float band = exp(-pow((c.y + c.x*.35 + .05)*2.4, 2.));
  float dust = smoothstep(.45, .9, fbm(q*2.3 + w*1.5));

  vec3 col = vec3(.008,.01,.025);
  col += u_c1 * pow(n, 2.2) * 1.15;
  col += u_c2 * pow(w.x, 3.) * .9 * (.4 + band);
  col += u_c3 * pow(max(w.y - .35, 0.), 2.) * 1.6;
  col += vec3(.9,.92,1.) * band * pow(n, 4.) * .35;
  col *= 1. - dust*band*.55;

  col += stars(uv + par*.5, 70., .10, t);
  col += stars(uv + par, 140., .08, t*1.3) * .8;
  col += stars(uv + par*1.6, 280., .06, t*1.7) * (.6 + band);

  float horizon = smoothstep(-.55, -.15, -c.y - .35);
  col += mix(u_c3, vec3(1.,.55,.4), .5) * horizon * .12;

  float vig = smoothstep(1.25, .25, length(c*vec2(.9,1.1)));
  col *= .35 + .65*vig;
  col = 1. - exp(-col*1.35);
  gl_FragColor = vec4(pow(col, vec3(.95)), 1.);
}`;

function hex(c: string): [number, number, number] {
  const v = parseInt(c.slice(1), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

export function Wallpaper({ id, paused }: { id: WallpaperId; paused: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const paletteRef = useRef(id);
  paletteRef.current = id;

  useEffect(() => {
    const el = canvas.current!;
    const gl = el.getContext("webgl", { antialias: false, alpha: false, powerPreference: "low-power" });
    if (!gl) return;
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const u = (n: string) => gl.getUniformLocation(prog, n);
    const uRes = u("u_res"), uTime = u("u_time"), uMouse = u("u_mouse");
    const uC = [u("u_c1"), u("u_c2"), u("u_c3")];

    const scale = 0.7;
    const resize = () => {
      el.width = Math.round(innerWidth * scale);
      el.height = Math.round(innerHeight * scale);
      gl.viewport(0, 0, el.width, el.height);
    };
    resize();
    addEventListener("resize", resize);

    const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
    const onMove = (e: PointerEvent) => {
      mouse.tx = e.clientX / innerWidth - 0.5;
      mouse.ty = 0.5 - e.clientY / innerHeight;
    };
    addEventListener("pointermove", onMove);

    let raf = 0;
    let last = 0;
    let t = 0;
    let drawnOnce = false;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = now - last;
      if (dt < 1000 / 30) return;
      last = now;
      if ((pausedRef.current || document.hidden) && drawnOnce) return;
      t += Math.min(dt, 100) / 1000;
      mouse.x += (mouse.tx - mouse.x) * 0.05;
      mouse.y += (mouse.ty - mouse.y) * 0.05;
      const wp = WALLPAPERS.find((w) => w.id === paletteRef.current) ?? WALLPAPERS[0];
      wp.colors.forEach((c, i) => gl.uniform3fv(uC[i], hex(c)));
      gl.uniform2f(uRes, el.width, el.height);
      gl.uniform1f(uTime, t + 40);
      gl.uniform2f(uMouse, mouse.x, mouse.y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      drawnOnce = true;
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener("resize", resize);
      removeEventListener("pointermove", onMove);
    };
  }, []);

  return <canvas ref={canvas} className="fixed inset-0 h-full w-full" style={{ imageRendering: "auto" }} />;
}
