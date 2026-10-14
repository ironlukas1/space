export const QUAD_VERT = `#version 300 es
in vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const COMMON = `
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3. - 2. * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0., a = .5;
  mat2 r = mat2(.8, .6, -.6, .8);
  for (int i = 0; i < 6; i++) { v += a * noise(p); p = r * p * 2.03 + 7.1; a *= .5; }
  return v;
}
float fbm3(vec2 p) {
  float v = 0., a = .5;
  mat2 r = mat2(.8, .6, -.6, .8);
  for (int i = 0; i < 3; i++) { v += a * noise(p); p = r * p * 2.03 + 7.1; a *= .5; }
  return v;
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
`;

export const SCENE_FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform vec2 uMouse;
uniform int uScene;
out vec4 outColor;
${COMMON}

vec3 starLayer(vec2 uv, float scale, float density, float t, float bright) {
  vec2 g = uv * scale;
  vec2 id = floor(g);
  vec2 f = fract(g) - .5;
  float h = hash12(id);
  if (h > density) return vec3(0);
  vec2 o = (hash22(id) - .5) * .7;
  vec2 d = f - o;
  float r = length(d) * scale / 70.;
  float mag = pow(hash12(id + 3.7), 6.);
  float tw = .65 + .35 * sin(t * (1. + h * 5.) + h * 60.);
  float core = exp(-r * r * 9000.) * (0.6 + 3. * mag);
  float glow = exp(-r * 140.) * (0.08 + .6 * mag);
  float spike = 0.;
  if (mag > .35) {
    vec2 a = abs(d) * scale / 70.;
    spike = (exp(-a.x * 900.) * exp(-a.y * 45.) + exp(-a.y * 900.) * exp(-a.x * 45.)) * mag * 1.4;
  }
  vec3 tint = mix(vec3(.7, .82, 1.), vec3(1., .86, .7), hash12(id + 9.1));
  return tint * (core + glow + spike) * tw * bright;
}

vec3 stars(vec2 uv, float t, float amount) {
  return starLayer(uv, 60., .16, t, 1.) * amount
       + starLayer(uv + 3.1, 130., .12, t * 1.3, .75) * amount
       + starLayer(uv + 7.7, 260., .09, t * 1.7, .5) * amount;
}

vec3 nebulaBg(vec2 c, float t, vec3 c1, vec3 c2, vec3 c3, float strength) {
  vec2 q = c * 1.4 + uMouse * .02 + vec2(t * .004, t * .002);
  vec2 w = vec2(fbm(q + t * .01), fbm(q + 5.2 - t * .008));
  float n = fbm(q + 2.4 * w);
  float band = exp(-pow((c.y + c.x * .4 + .05) * 2.2, 2.));
  float dust = smoothstep(.45, .85, fbm(q * 2.6 + w * 1.7));
  vec3 col = vec3(.006, .008, .02);
  col += c1 * pow(n, 2.) * 1.5 * strength;
  col += c2 * pow(w.x, 3.) * 1.2 * (.4 + band) * strength;
  col += c3 * pow(max(w.y - .3, 0.), 2.) * 2.2 * strength;
  col += vec3(.95, .9, 1.) * band * pow(n, 3.5) * .55 * strength;
  col *= 1. - dust * band * .6;
  return col;
}

vec3 sceneNebula(vec2 c, vec2 uv, float t) {
  vec3 col = nebulaBg(c, t, vec3(.42, .2, .78), vec3(.05, .55, .72), vec3(.9, .28, .52), 1.15);
  col += stars(uv + uMouse * .01, t, 1.);
  return col;
}

vec3 sceneSaturn(vec2 c, vec2 uv, float t) {
  vec3 col = nebulaBg(c * .9, t, vec3(.18, .16, .45), vec3(.05, .3, .5), vec3(.55, .25, .35), .75);
  col += stars(uv + uMouse * .006, t, 1.);

  vec2 center = vec2(.42, -.46) - uMouse * .03;
  float R = .5;
  vec2 p = c - center;
  vec3 L = normalize(vec3(-.75, .55, .45));
  float tilt = -.32;
  vec2 q = rot(tilt) * p;
  float k = .2;
  float rr = length(vec2(q.x, q.y / k)) / R;

  float ringBand = smoothstep(1.28, 1.32, rr) * smoothstep(2.35, 2.25, rr);
  float rings = (.55 + .45 * noise(vec2(rr * 60., 0.))) * (.6 + .4 * noise(vec2(rr * 230., 3.)));
  rings *= 1. - .92 * smoothstep(.035, .0, abs(rr - 1.93));
  rings *= 1. - .6 * smoothstep(.02, .0, abs(rr - 1.55));
  rings *= ringBand;
  vec3 ringCol = mix(vec3(.85, .74, .6), vec3(.62, .55, .5), noise(vec2(rr * 18., 1.)));
  float ringLight = .55 + .45 * clamp(dot(normalize(vec2(-q.x, -q.y)), normalize(L.xy)) * .5 + .5, 0., 1.);

  float d = length(p);
  bool behind = q.y > 0.;
  float planetShadowOnRing = 1.;
  {
    vec2 sp = p + normalize(L.xy) * .0;
    vec2 toward = -normalize(L.xy);
    float along = dot(sp, toward);
    float perp = abs(dot(sp, vec2(-toward.y, toward.x)));
    if (along > 0. && perp < R * .98) planetShadowOnRing = .12;
  }
  vec3 ringRGB = ringCol * ringLight * planetShadowOnRing;
  float ringA = rings * .9;

  if (behind) col = mix(col, ringRGB, ringA);

  float atmo = exp(-max(d - R, 0.) * 38.) * smoothstep(R - .01, R + .002, d);
  vec3 nrmFlat = vec3(normalize(p + 1e-5), 0.);
  float atmoLit = clamp(dot(nrmFlat, L) * .8 + .35, 0., 1.);
  col += vec3(.35, .55, 1.) * atmo * atmoLit * .9;

  if (d < R) {
    vec2 sp = p / R;
    float z = sqrt(max(1. - dot(sp, sp), 0.));
    vec3 n = vec3(sp, z);
    vec3 nt = vec3(rot(tilt) * n.xy, n.z);
    float lat = nt.y;
    float lon = atan(nt.x, nt.z) + t * .012;
    float swirl = fbm(vec2(lon * 2.2, lat * 9.) + vec2(t * .004, 0.));
    float bands = sin(lat * 46. + swirl * 6.) * .5 + .5;
    float fine = sin(lat * 150. + swirl * 12.) * .5 + .5;
    vec3 base = mix(vec3(.78, .6, .42), vec3(.97, .89, .74), bands);
    base *= .9 + .12 * fine;
    float storm = smoothstep(.06, .0, length(vec2((lon - 1.1) * .35, lat + .28) * vec2(1., 2.2)));
    base = mix(base, vec3(.92, .55, .38), storm * .8);
    base = mix(base, vec3(.62, .45, .33), smoothstep(.55, .8, fbm(vec2(lon * 4., lat * 30.))) * .45);
    base = mix(base, vec3(.55, .62, .72), smoothstep(.7, .95, abs(lat)) * .6);
    float diff = clamp(dot(n, L), 0., 1.);
    float terminator = smoothstep(-.05, .25, dot(n, L));
    vec2 sq = rot(tilt) * (sp - normalize(L.xy) * z * .55);
    float srr = length(vec2(sq.x, sq.y / k));
    float ringShadow = 1. - .45 * smoothstep(1.3, 1.36, srr) * smoothstep(2.3, 2.15, srr) * (.6 + .4 * noise(vec2(srr * 60., 0.)));
    vec3 planet = base * (diff * .95 + .03) * terminator * ringShadow;
    float rim = pow(1. - z, 3.);
    planet += vec3(.4, .6, 1.) * rim * clamp(dot(n, L) + .3, 0., 1.) * .7;
    float edge = smoothstep(R, R - .002, d);
    col = mix(col, planet, edge);
  }

  if (!behind) col = mix(col, ringRGB, ringA);
  return col;
}

vec3 sceneGargantua(vec2 c, vec2 uv, float t) {
  vec2 center = vec2(.5, .1) + uMouse * .02;
  vec2 p = c - center;
  float rs = .1;
  float d = length(p);
  vec2 lensed = p + normalize(p) * (rs * rs * 2.2) / max(d, rs * .6);
  vec2 luv = (lensed + center) * .5 + .5;
  vec3 col = nebulaBg(lensed + center, t, vec3(.12, .08, .3), vec3(.04, .12, .3), vec3(.3, .1, .2), .7);
  col += stars(luv, t, 1.1);

  float tiltA = .09;
  vec2 q = rot(tiltA) * p;
  float k = .16;
  float rd = length(vec2(q.x, q.y / k));
  float ang = atan(q.y / k, q.x);
  float speed = 1. / pow(max(rd / rs, 1.), 1.5);
  float tex = fbm(vec2(rd * 40., ang * 3. - t * speed * 1.2));
  float tex2 = noise(vec2(rd * 140., ang * 8. - t * speed * 2.));
  float diskMask = smoothstep(rs * 1.6, rs * 2.0, rd) * smoothstep(rs * 6.5, rs * 3., rd);
  float heat = smoothstep(rs * 6., rs * 1.8, rd);
  vec3 diskCol = mix(vec3(.9, .3, .05), vec3(1., .85, .55), heat);
  diskCol = mix(diskCol, vec3(1., .97, .9), pow(heat, 4.));
  float doppler = 1. + .55 * (-q.x / max(rd, 1e-3));
  float disk = diskMask * (.45 + .9 * tex) * (.7 + .5 * tex2) * doppler;

  float ringR = rs * 1.75;
  float arc = exp(-pow((d - ringR) / (rs * .55), 2.)) ;
  float pa = atan(p.y, p.x);
  float arcTex = fbm(vec2(pa * 3. + t * .15, d * 50.));
  float vertical = pow(abs(sin(pa)), .6);
  float back = arc * vertical * (.55 + .8 * arcTex) * (1. + .4 * cos(pa));
  vec3 backCol = mix(vec3(1., .55, .2), vec3(1., .9, .7), .5) * back * 1.6;

  float photon = exp(-pow((d - rs * 1.08) / (rs * .05), 2.)) * 1.4;
  float shadow = smoothstep(rs * 1.02, rs * .96, d);

  col += backCol * (1. - step(0., -q.y) * diskMask * .3);
  col = mix(col, vec3(0), shadow);
  col += vec3(1., .85, .6) * photon * (1. - shadow * .5);
  if (q.y < 0. || d > rs * 1.2) col += diskCol * disk * 1.7;
  col += vec3(1., .6, .25) * exp(-max(d - rs, 0.) * 10.) * .12;
  return col;
}

vec3 sceneAurora(vec2 c, vec2 uv, float t) {
  float y = c.y;
  vec3 sky = mix(vec3(.01, .05, .07), vec3(.0, .01, .04), smoothstep(-.5, .5, y));
  sky += vec3(.02, .12, .12) * smoothstep(.1, -.4, y);
  vec3 col = sky + stars(uv + uMouse * .005, t, .9);

  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float x = c.x * (1.1 + fi * .3) + fi * 2.7;
    float curve = .12 + fi * .07 + .1 * sin(x * 1.3 + t * .05 + fi) + .06 * fbm3(vec2(x * 2., t * .03 + fi));
    float dy = y - curve;
    float rays = .5 + .5 * fbm3(vec2(x * 22. + t * .2, fi * 7.));
    float body = exp(-max(dy, 0.) * (5. - fi)) * smoothstep(-.02, .015, dy);
    float lower = exp(-max(-dy, 0.) * 60.);
    float a = (body * .8 + lower * .6) * rays;
    vec3 green = vec3(.15, 1., .55);
    vec3 violet = vec3(.55, .2, .9);
    vec3 auroraCol = mix(green, violet, smoothstep(.0, .35, dy) * .9);
    col += auroraCol * a * (.55 - fi * .12);
  }

  float m1 = -.18 + .12 * fbm3(vec2(c.x * 1.6 + 3., 1.)) + .08 * sin(c.x * 2.5);
  float m2 = -.3 + .1 * fbm3(vec2(c.x * 3. + 9., 2.)) + .05 * sin(c.x * 4. + 1.);
  float m3 = -.4 + .06 * fbm3(vec2(c.x * 5. + 1., 3.));
  vec3 haze = vec3(.04, .14, .14);
  col = mix(col, vec3(.02, .05, .07) + haze * .4, smoothstep(.002, -.002, y - m1));
  col = mix(col, vec3(.012, .03, .045) + haze * .15, smoothstep(.002, -.002, y - m2));
  col = mix(col, vec3(.005, .012, .02), smoothstep(.002, -.002, y - m3));
  return col;
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 c = (frag - .5 * uRes) / uRes.y;
  vec2 uv = frag / uRes.y;
  float t = uTime;
  vec3 col;
  if (uScene == 1) col = sceneSaturn(c, uv, t);
  else if (uScene == 2) col = sceneGargantua(c, uv, t);
  else if (uScene == 3) col = sceneAurora(c, uv, t);
  else col = sceneNebula(c, uv, t);
  float vig = smoothstep(1.3, .2, length(c * vec2(.85, 1.05)));
  col *= .45 + .55 * vig;
  col = 1. - exp(-col * 1.4);
  col += (hash12(frag + fract(t)) - .5) / 255.;
  outColor = vec4(col, 1.);
}`;

export const IMAGE_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uImg;
uniform vec2 uRes;
uniform vec2 uImgSize;
uniform vec2 uMouse;
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  float sr = uRes.x / uRes.y;
  float ir = uImgSize.x / uImgSize.y;
  vec2 scale = sr > ir ? vec2(1., ir / sr) : vec2(sr / ir, 1.);
  vec2 p = (uv - .5) * scale / 1.035 + .5 - uMouse * vec2(.012, -.012);
  vec3 col = texture(uImg, vec2(p.x, 1. - p.y)).rgb;
  outColor = vec4(col, 1.);
}`;

export const MAX_GLASS = 12;

export const GLASS_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform vec2 uCss;
uniform float uDpr;
uniform int uCount;
uniform vec4 uRect[${MAX_GLASS}];
uniform vec4 uShape[${MAX_GLASS}];
uniform vec4 uTint[${MAX_GLASS}];
uniform vec4 uFx[${MAX_GLASS}];
uniform vec4 uFx2[${MAX_GLASS}];
uniform vec4 uClip[${MAX_GLASS}];
uniform float uFocus;
uniform float uTime;
uniform int uStars;
out vec4 outColor;

vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }

vec3 shootingStar(vec2 c, float t) {
  float period = 9.;
  float k = floor(t / period);
  float ph = fract(t / period);
  if (ph > .12) return vec3(0);
  vec2 rnd = hash22(vec2(k, 4.2));
  vec2 start = vec2(mix(-.6, .5, rnd.x), mix(.15, .45, rnd.y));
  vec2 dir = normalize(vec2(1., -.45 - rnd.y * .3));
  float prog = ph / .12;
  vec2 head = start + dir * prog * .9;
  vec2 rel = c - head;
  float along = dot(rel, -dir);
  float across = abs(dot(rel, vec2(-dir.y, dir.x)));
  float tail = smoothstep(.3, 0., along) * smoothstep(-.004, 0., along);
  float fade = smoothstep(1., .6, prog) * smoothstep(0., .1, prog);
  float w = exp(-across * across * 4e5) * tail * tail + exp(-dot(rel, rel) * 6e4) * .9;
  return vec3(.9, .95, 1.) * w * fade * 1.5;
}

float clipMask(int i, vec2 P) {
  vec4 c = uClip[i];
  vec2 lo = c.xy, hi = c.xy + c.zw;
  vec2 m = smoothstep(lo - .5, lo + .5, P) * (1. - smoothstep(hi - .5, hi + .5, P));
  return m.x * m.y;
}

float sdRound(vec2 p, vec2 b, float r) {
  r = min(r, min(b.x, b.y));
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r;
}

vec3 scene(vec2 css, float lod) {
  vec2 uv = vec2(css.x / uCss.x, 1. - css.y / uCss.y);
  return textureLod(uScene, clamp(uv, vec2(.001), vec2(.999)), lod).rgb;
}

vec3 frosted(vec2 css, float lod) {
  if (lod < .05) return scene(css, 0.);
  float r = exp2(lod) * .6;
  return (scene(css + vec2(r, r * .3), lod) + scene(css + vec2(-r * .3, r), lod) + scene(css + vec2(-r, -r * .3), lod) + scene(css + vec2(r * .3, -r), lod)) * .25;
}

vec3 heavyBlur(vec2 css) {
  vec3 acc = vec3(0);
  for (int i = 0; i < 8; i++) {
    float a = float(i) * .785 + .39;
    acc += scene(css + vec2(cos(a), sin(a)) * 26., 5.2);
  }
  return acc / 8.;
}

void main() {
  vec2 P = vec2(gl_FragCoord.x, uCss.y * uDpr - gl_FragCoord.y) / uDpr;
  vec3 base = scene(P, 0.);
  if (uStars == 1) {
    vec2 c = vec2(P.x - .5 * uCss.x, .5 * uCss.y - P.y) / uCss.y;
    vec3 st = shootingStar(c, uTime);
    base += (1. - base) * (1. - exp(-st * 1.4));
  }
  if (uFocus > .001) base = mix(base, heavyBlur(P) * .5, uFocus);
  vec3 col = base;
  float shadow = 0.;

  int hit = -1;
  float hitD = 1e9;
  for (int i = 0; i < ${MAX_GLASS}; i++) {
    if (i >= uCount) break;
    vec4 r = uRect[i];
    vec2 half_ = r.zw * .5;
    vec2 center = r.xy + half_;
    float rad = uShape[i].x;
    float clip = clipMask(i, P);
    float opacity = uFx[i].x * clip;
    float sh = uFx[i].z;
    float d = sdRound(P - center, half_, rad);
    if (sh > 0. && d > 0.) {
      float ds = sdRound(P - center - vec2(0., 10.), half_ - 4., rad);
      shadow = max(shadow, sh * opacity * (1. - smoothstep(-14., 34., ds)) * smoothstep(0., 6., d));
    }
    if (d < 1. && opacity > .001) { hit = i; hitD = d; }
  }

  if (hit >= 0) {
    vec4 r = uRect[hit];
    vec2 half_ = r.zw * .5;
    vec2 center = r.xy + half_;
    float rad = uShape[hit].x;
    float bezel = max(uShape[hit].y, 1.);
    float refr = uShape[hit].z;
    float frost = uShape[hit].w;
    float opacity = uFx[hit].x * clipMask(hit, P);
    float spec = uFx[hit].y;
    float chroma = uFx[hit].w;
    float magnify = uFx2[hit].x;
    vec2 rel = P - center;
    float d = hitD;
    float e = -d;

    vec2 eps = vec2(.5, 0.);
    vec2 grad = vec2(sdRound(rel + eps.xy, half_, rad) - sdRound(rel - eps.xy, half_, rad), sdRound(rel + eps.yx, half_, rad) - sdRound(rel - eps.yx, half_, rad));
    grad = normalize(grad + 1e-6);

    // The rim behaves like the rounded edge of a thick lens: it gathers light from just outside
    // the shape and squeezes it into the bezel. Sampling outward keeps the mapping monotonic, so
    // it can be as strong as we like without folding into a visible seam.
    float x = clamp(e / bezel, 0., 1.);
    float s = 1. - x;
    float circle = 1. - sqrt(max(1. - s * s, 0.));
    float prof = mix(s * s * s, circle, .7);
    vec2 off = grad * bezel * refr * .62 * prof;

    vec2 sp = center + rel * (1. - magnify) + off;
    float lod = frost + prof * 1.2;
    vec3 g;
    if (chroma > 0. && prof > .002) {
      g = vec3(frosted(sp - off * chroma, lod).r, frosted(sp, lod).g, frosted(sp + off * chroma * 1.6, lod).b);
    } else {
      g = frosted(sp, lod);
    }

    float luma = dot(g, vec3(.299, .587, .114));
    g = mix(vec3(luma), g, 1.25);
    g = g * 1.07 + .012;
    vec4 tint = uTint[hit];
    g = mix(g, tint.rgb, tint.a);
    float bright = dot(g, vec3(.299, .587, .114));
    g = mix(g, tint.rgb, smoothstep(.22, .8, bright) * .5 * step(.001, tint.a));

    vec2 L = normalize(vec2(-.55, -.85));
    float facing = dot(grad, L);
    float rimMask = smoothstep(2.2, 0., e) * smoothstep(-1., .2, e);
    float rimTop = pow(max(facing, 0.), 1.4);
    float rimBottom = pow(max(-facing, 0.), 1.8) * .55;
    g += (rimTop + rimBottom) * rimMask * spec * .9;
    float bevel = smoothstep(0., 1., prof) * (.05 + .12 * max(facing, 0.) + .05 * max(-facing, 0.));
    g += bevel * spec;
    float sheen = smoothstep(.0, 1., 1. - (P.y - r.y) / max(r.w, 1.)) * .03 * spec;
    g += sheen;

    float aa = clamp(.5 - d * uDpr, 0., 1.) * opacity;
    col = mix(base * (1. - shadow * .45), g, aa);
  } else {
    col *= 1. - shadow * .45;
  }
  outColor = vec4(col, 1.);
}`;
