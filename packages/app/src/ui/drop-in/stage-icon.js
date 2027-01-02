/**
 * <stage-icon>: real-time 3D icons for a kanban-style board. No dependencies.
 *
 *   <script type="module" src="/stage-icon.js"></script>
 *   <stage-icon kind="ideas"></stage-icon>
 *   <stage-icon kind="building" progress="0.66"></stage-icon>
 *   <stage-icon kind="done" count="5"></stage-icon>
 *
 * Attributes
 *   kind      "ideas" | "building" | "done"
 *   progress  building only, 0 to 1. Fills that share of the 8 blocks. Omit it to loop.
 *   count     any number. When it goes up, the icon plays its reaction.
 *   paused    holds a still frame.
 *
 * Method    play()   run the reaction now (flash, bump, or flip with confetti)
 * CSS       width / height set the size (default 56px)
 *           --stage-color, --stage-accent override the colors
 *
 * All icons share one WebGL context, so many can be on a page. Drawing stops when an
 * icon is off screen or the tab is hidden, and prefers-reduced-motion gets a still frame.
 * Children are the fallback shown when WebGL2 is missing.
 */
if (typeof window !== 'undefined' && !customElements.get('stage-icon')) {
  const BLEED = 1.6;       // canvas is larger than the host box so bursts are not cut off
  const HALF = 1.3;        // world units from the center to the edge of the host box
  const MAX_FX = 12;
  const REST = 1e3;        // "seconds since play()" when nothing is playing

  /* ---------------------------------------------------------------- shaders */

  const VERT = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`;

  const HEAD = `#version 300 es
precision highp float;
uniform vec2 R; uniform mat3 Q; uniform vec3 O; uniform vec4 U; uniform vec3 C1, C2;
uniform vec4 F[${MAX_FX}]; uniform int NF;
out vec4 outColor;

float smin(float a, float b, float k){ float h = max(k - abs(a - b), 0.) / k; return min(a, b) - h*h*k*.25; }
float box(vec3 p, vec3 b, float r){ vec3 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, max(q.y, q.z)), 0.) - r; }
float seg(vec2 p, vec2 a, vec2 b){ vec2 d = b - a, e = p - a; return length(e - d*clamp(dot(e, d)/dot(d, d), 0., 1.)); }

// Particles: ids start at 20.
vec2 fx(vec3 p, vec2 h){
  for (int i = 0; i < ${MAX_FX}; i++) {
    if (i >= NF) break;
    if (F[i].w <= .001) continue;
    float d = length(p - F[i].xyz) - F[i].w;
    if (d < h.x) h = vec2(d, 20. + float(i));
  }
  return h;
}
vec3 fxColor(float id){ float k = mod(id, 3.); return k < .5 ? C1 : k < 1.5 ? C2 : vec3(1.); }

// Studio lighting, r in world space.
vec3 env(vec3 r){
  vec3 c = mix(vec3(.03, .035, .08), vec3(.34, .38, .55), smoothstep(-.6, 1., r.y));
  c += 1.9 * smoothstep(.72, .9, dot(r, normalize(vec3(-.55, .65, .6))));
  c += .7 * smoothstep(.8, .95, dot(r, normalize(vec3(.95, .1, .25))));
  return c;
}`;

  const TAIL = `
vec2 march(vec3 ro, vec3 rd){
  float t = 5.;
  for (int i = 0; i < 80; i++) {
    vec2 h = map(ro + rd*t);
    if (h.x < .0015) return vec2(t, h.y);
    t += h.x * .92;
    if (t > 11.) break;
  }
  return vec2(-1.);
}
vec3 normalAt(vec3 p){
  vec2 e = vec2(.002, -.002);
  return normalize(e.xyy*map(p + e.xyy).x + e.yyx*map(p + e.yyx).x + e.yxy*map(p + e.yxy).x + e.xxx*map(p + e.xxx).x);
}
float ao(vec3 p, vec3 n){
  float a = 0.;
  for (int i = 1; i < 5; i++) { float h = .07*float(i); a += (h - map(p + n*h).x) / float(i); }
  return clamp(1. - 1.5*a, .25, 1.);
}
// n and rd in world space
vec3 lit(vec3 n, vec3 rd, vec3 albedo, float occ, float gloss){
  vec3 L = normalize(vec3(-.5, .75, .65));
  float d = clamp(dot(n, L)*.75 + .25, 0., 1.);
  float fres = pow(1. - clamp(-dot(n, rd), 0., 1.), 4.);
  vec3 c = albedo * (d*1.35 + .22 + .22*n.y) * occ;
  c += albedo * .35 * clamp(dot(n, normalize(vec3(.9, -.1, .3))), 0., 1.);
  c += env(reflect(rd, n)) * mix(.05, .6, fres) * gloss * occ;
  return c;
}
void main(){
  vec2 uv = (2.*gl_FragCoord.xy - R) / R.y * ${(HALF * BLEED).toFixed(3)};
  vec3 rw = normalize(vec3(uv, -8.));
  vec3 ro = (vec3(0., 0., 8.) - O) * Q, rd = rw * Q;
  vec4 c = render(ro, rd, rw, uv);
  c.rgb = pow(clamp(c.rgb, 0., 1.), vec3(1./2.2));
  outColor = vec4(c.rgb * c.a, c.a);
}`;

  const BULB = `
float glass(vec3 p){
  float d = length(p - vec3(0., .3, 0.)) - .84;
  vec2 q = abs(vec2(length(p.xz), p.y + .52)) - vec2(.33, .2);
  return smin(d, length(max(q, 0.)) + min(max(q.x, q.y), 0.) - .04, .5);
}
float ray(vec3 q, float len, float w){ return max((length(q.yz) - w*(1. - q.x/len))*.9, q.x - len); }
vec2 map(vec3 p){
  // screw base with a helical thread
  float a = atan(p.z, p.x), r = length(p.xz);
  vec2 q = abs(vec2(r, p.y + .93)) - vec2(.33 + .035*sin(p.y*42. + a), .2);
  float d = (length(max(q, 0.)) + min(max(q.x, q.y), 0.) - .03) * .7;
  d = smin(d, length((p - vec3(0., -1.16, 0.))*vec3(1., 1.5, 1.)) - .19, .06);
  vec2 h = vec2(d, 1.);
  // the spark
  vec3 s = abs(p - vec3(0., .3, 0.));
  float k = 1. + .14*U.x;
  float e = smin(ray(s.yzx, .56*k, .15), smin(ray(s, .42*k, .13), ray(s.zxy, .42*k, .13), .12), .12);
  if (e < h.x) h = vec2(e, 2.);
  return fx(p, h);
}
#define RENDER
`;

  const BULB_RENDER = `
vec4 render(vec3 ro, vec3 rd, vec3 rw, vec2 uv){
  vec3 col = vec3(0.); float al = 0.;
  vec2 h = march(ro, rd);
  if (h.x > 0.) {
    vec3 p = ro + rd*h.x, n = Q*normalAt(p);
    if (h.y < 1.5) { col = lit(n, rw, vec3(.34, .35, .46), ao(p, normalAt(p)), 1.) + .5*env(reflect(rw, n))*vec3(.8, .82, 1.); col += C1*.35*U.x*smoothstep(-1.1, -.6, p.y); }
    else if (h.y < 2.5) col = mix(C2, vec3(1.), .55 + .35*clamp(-dot(n, rw), 0., 1.));
    else col = mix(fxColor(h.y), vec3(1.), .25);
    al = 1.;
  }
  // light spilling from the spark
  vec3 c0 = vec3(0., .3, 0.);
  float m = length(cross(rd, c0 - ro));
  float g = (exp(-m*m*7.)*.85 + exp(-m*m*1.5)*.34) * U.x;
  // glass in front of it
  float t = 5.; bool hit = false;
  for (int i = 0; i < 56; i++) { float d = glass(ro + rd*t); if (d < .002) { hit = true; break; } t += d; if (t > 11.) break; }
  bool front = hit && (h.x < 0. || t < h.x);
  if (front) {
    vec3 p = ro + rd*t; vec2 e = vec2(.003, -.003);
    vec3 n = Q*normalize(e.xyy*glass(p + e.xyy) + e.yyx*glass(p + e.yyx) + e.yxy*glass(p + e.yxy) + e.xxx*glass(p + e.xxx));
    float f = pow(1. - clamp(-dot(n, rw), 0., 1.), 2.2);
    vec3 rr = reflect(rw, n);
    float hi = .8*smoothstep(.945, .985, dot(rr, normalize(vec3(-.62, .7, .3)))) + .35*smoothstep(.97, .99, dot(rr, normalize(vec3(.8, -.2, .3))));
    vec3 gc = mix(C1*.6, mix(C1, vec3(1.), .3), f) + hi;
    float ga = clamp(.16 + .75*f + hi, 0., .96);
    col = mix(col*al, gc, ga) / max(al + ga - al*ga, .001);
    al = al + ga - al*ga;
  } else g *= hit ? 1. : .55;
  g *= smoothstep(2.05, 1.2, length(uv));
  float na = clamp(al + g*(1. - al), 0., 1.);
  col = (col*al + mix(C1, C2, .5)*g) / max(na, .001);
  return vec4(col, na);
}`;

  const BLOCKS = `
uniform vec4 B[8]; uniform float E[8];
vec2 map(vec3 p){
  vec2 h = vec2(1e3, 0.);
  for (int i = 0; i < 8; i++) {
    float s = B[i].w; if (s < .02) continue;
    float d = box(p - B[i].xyz, vec3(.325*s), .075*s);
    if (d < h.x) h = vec2(d, float(i));
  }
  return fx(p, h);
}
vec4 render(vec3 ro, vec3 rd, vec3 rw, vec2 uv){
  vec2 h = march(ro, rd);
  if (h.x < 0.) return vec4(0.);
  if (h.y > 19.) return vec4(mix(fxColor(h.y), vec3(1.), .2), 1.);
  vec3 p = ro + rd*h.x, no = normalAt(p), n = Q*no;
  int i = int(h.y + .5);
  float e = E[i];
  vec3 alb = mix(C1 * (i > 3 ? 1.12 : .8), C2, e);
  vec3 c = lit(n, rw, alb, ao(p, no), 1.) + C2*e*.16;
  // soft shadow from the key light
  vec3 L = normalize(vec3(-.5, .75, .65)) * Q; float s = 1., t = .06;
  for (int k = 0; k < 14; k++) { float d = map(p + L*t).x; s = min(s, 9.*d/t); t += clamp(d, .04, .2); if (s < .01) break; }
  c *= mix(.5, 1., clamp(s, 0., 1.));
  return vec4(c, 1.);
}`;

  const COIN = `
float tick(vec2 p){
  vec2 a = vec2(-.42, .02), b = vec2(-.12, -.3), c = vec2(.44, .32);
  float k = U.x * 1.27;                       // lengths: short stroke .44, long stroke .83
  float d = seg(p, a, mix(a, b, clamp(k/.44, .001, 1.)));
  if (k > .44) d = min(d, seg(p, b, mix(b, c, clamp((k - .44)/.83, .001, 1.))));
  return d;
}
vec2 map(vec3 p){
  float r = length(p.xy), z = abs(p.z);
  vec2 q = abs(vec2(r, p.z)) - vec2(1.0, .13);
  float disc = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - .07;
  // sink the face, leaving a raised rim
  vec2 w = vec2(r - .8, .125 - z);
  disc = max(disc, -(length(max(w, 0.)) + min(max(w.x, w.y), 0.) - .02));
  vec2 h = vec2(disc, r > .79 ? 1. : 2.);
  if (U.x > .001) {
    vec2 f = vec2(p.x * (p.z < 0. ? -1. : 1.), p.y);   // reads correctly on both sides
    vec2 e = vec2(tick(f) - .085, z - .2);
    float d = length(max(e, 0.)) + min(max(e.x, e.y), 0.) - .045;
    if (d < h.x) h = vec2(d*.9, 3.);
  }
  return fx(p, h);
}
vec4 render(vec3 ro, vec3 rd, vec3 rw, vec2 uv){
  vec2 h = march(ro, rd);
  if (h.x < 0.) return vec4(0.);
  if (h.y > 19.) return vec4(mix(fxColor(h.y), vec3(1.), .15), 1.);
  vec3 p = ro + rd*h.x, no = normalAt(p), n = Q*no;
  vec3 alb = h.y < 1.5 ? C1 : h.y < 2.5 ? C1*vec3(.14, .2, .26) : mix(C2, vec3(1.), .5);
  vec3 c = lit(n, rw, alb, ao(p, no), h.y > 1.5 && h.y < 2.5 ? .22 : 1.2);
  if (h.y > 2.5) c += C2*.22;
  if (h.y < 2.5 && h.y > 1.5) c += C1*.3*exp(-9.*max(tick(vec2(p.x*(p.z < 0. ? -1. : 1.), p.y)) - .1, 0.))*step(.001, U.x);
  c += C1*U.y;
  return vec4(c, 1.);
}`;

  /* ----------------------------------------------------------- choreography */

  const { sin, cos, PI, min, max, exp, floor } = Math;
  const clamp01 = (x) => min(1, max(0, x));
  const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const outCubic = (x) => 1 - (1 - clamp01(x)) ** 3;
  const outBack = (x) => { x = clamp01(x) - 1; return 1 + 2.4 * x ** 3 + 1.4 * x * x; };

  // Column-major Rz * Rx * Ry, taking object space to world space.
  const rotation = (yaw, pitch, roll = 0) => {
    const [cy, sy, cx, sx, cz, sz] = [cos(yaw), sin(yaw), cos(pitch), sin(pitch), cos(roll), sin(roll)];
    return [
      cz * cy - sz * sx * sy, sz * cy + cz * sx * sy, -cx * sy,
      -sz * cx, cz * cx, sx,
      cz * sy + sz * sx * cy, sz * sy - cz * sx * cy, cx * cy,
    ];
  };
  const toObject = (Q, O, x, y, z) => {
    const v = [x - O[0], y - O[1], z - O[2]];
    return [0, 3, 6].map((c) => Q[c] * v[0] + Q[c + 1] * v[1] + Q[c + 2] * v[2]);
  };

  // World-space burst: n particles thrown outward, slowed by drag, pulled down, then gone.
  const burst = (scene, age, n, { reach, gravity, life, size, from = 0 }) => {
    if (age < 0 || age > life) return;
    for (let i = 0; i < n; i++) {
      const a = i * 2.39996 + 0.6, r = from + reach * (0.72 + 0.28 * sin(i * 7.1)) * (1 - exp(-4.2 * age));
      const pos = toObject(scene.Q, scene.O, cos(a) * r, sin(a) * r - gravity * age * age, 0.5 * sin(i * 3.7) + 0.25);
      scene.F.push(...pos, size * (0.7 + 0.3 * sin(i * 5.3)) * (1 - (age / life) ** 2));
    }
  };

  const KINDS = {
    ideas: {
      frag: HEAD + BULB.replace('#define RENDER\n', '') + TAIL.replace('void main', BULB_RENDER + '\nvoid main'),
      colors: ['#ff9d5c', '#ffd98a'],
      still: 0.7,
      frame({ t, since, tilt }) {
        const hop = since < 0.7 ? 0.22 * sin(PI * outCubic(since / 0.7)) : 0;
        const O = [0.02, 0.16 + 0.05 * sin(t * 1.7) + hop, 0];
        const Q = rotation(t * 0.8, 0.16 + tilt[1] * 0.35, -0.2 + 0.05 * sin(t * 1.1) - tilt[0] * 0.3);
        const s = { O, Q, F: [], U: [0.72 + 0.2 * sin(t * 2.4) + 1.3 * exp(-since * 2.6), 0, 0, 0] };
        for (let i = 0; i < 3; i++) {
          const a = t * 1.15 + (i * 2 * PI) / 3, x = 1.16 * cos(a), z = 1.16 * sin(a);
          s.F.push(...toObject(Q, O, x, 0.42 + 0.34 * x + 0.12 * z, z), 0.06 + 0.02 * sin(t * 3 + i * 2));
        }
        burst(s, since, 9, { reach: 0.95, gravity: 0.1, life: 0.95, size: 0.075, from: 0.85 });
        return s;
      },
    },

    building: {
      frag: HEAD + BLOCKS.split('vec4 render')[0] + TAIL.replace('void main', 'vec4 render' + BLOCKS.split('vec4 render')[1] + '\nvoid main'),
      colors: ['#6b74e8', '#5fe3bd'],
      still: 3.0,
      frame({ t, since, tilt, progress }) {
        const B = [], E = [];
        const slot = (i) => [(i & 1 ? 1 : -1) * 0.335, (i > 3 ? 1 : -1) * 0.335, (i & 2 ? 1 : -1) * 0.335];
        const put = (i, lift, scale, glow) => { const [x, y, z] = slot(i); B.push(x, y + lift, z, scale); E.push(glow); };
        let turn = 0;

        if (progress == null) {
          // Loop: 8 drops, a quarter turn while the finished cube lights up, then a staggered exit.
          const STEP = 0.4, FULL = 8 * STEP + 0.25, LOOP = FULL + 2.1, c = t % LOOP;
          turn = (floor(t / LOOP) + smooth(FULL, FULL + 0.9, c)) * (PI / 2);
          put(0, 0, 1, smooth(FULL - 0.1, FULL + 0.3, c) * (1 - smooth(FULL + 0.8, FULL + 1.3, c)));   // always there, so the icon is never blank
          for (let i = 1; i < 8; i++) {
            const a = (c - i * STEP) / 0.42;
            const out = smooth(FULL + 1.35 + i * 0.05, FULL + 1.7 + i * 0.05, c);
            const fall = a < 0.72 ? 1 - (a / 0.72) ** 2 : 0.1 * sin(PI * clamp01((a - 0.72) / 0.28));
            const wave = smooth(FULL - 0.1, FULL + 0.3, c - i * 0.03) * (1 - smooth(FULL + 0.8, FULL + 1.3, c));
            put(i, max(0, fall) * 0.95 - out * 0.25, a <= 0 ? 0 : outBack(a / 0.55) * (1 - out), max(1 - smooth(0.9, 2.2, a), wave));
          }
        } else {
          // Data mode: solid blocks are finished work, the hovering one is the step in hand.
          const p = clamp01(progress), n = p >= 1 ? 8 : min(7, Math.round(p * 8));
          const tap = (t * 0.9) % 1, bob = 0.2 + 0.32 * Math.abs(sin(tap * PI));
          for (let i = 0; i < 8; i++) {
            if (i < n) {
              const isNew = i === n - 1 && since < 0.9;
              put(i, isNew ? 0.5 * (1 - outBack(since / 0.4)) : 0, 1, n === 8 ? 0.9 : isNew ? 1 - smooth(0.3, 0.9, since) : 0);
            } else put(i, i === n ? bob : 0, i === n ? 0.86 : 0, 1);
          }
          turn = p >= 1 ? smooth(0, 0.9, since) * (PI / 2) : 0;
        }
        const bump = since < 0.5 ? 0.12 * sin((PI * since) / 0.5) : 0;
        const O = [0, -0.08 + bump, 0];
        const Q = rotation(PI / 4 + 0.16 * sin(t * 0.7) + turn + tilt[0] * 0.4, 0.58 + tilt[1] * 0.25);
        const s = { O, Q, B, E, F: [], U: [0, 0, 0, 0] };
        burst(s, since - 0.12, 7, { reach: 0.6, gravity: 0.35, life: 0.7, size: 0.06, from: 0.8 });
        return s;
      },
    },

    done: {
      frag: HEAD + COIN.split('vec4 render')[0] + TAIL.replace('void main', 'vec4 render' + COIN.split('vec4 render')[1] + '\nvoid main'),
      colors: ['#3fd6a6', '#8ff5d6'],
      still: 0.6,
      frame({ t, since, tilt }) {
        const LOOP = 7, spin = smooth(LOOP - 1.5, LOOP - 0.2, t % LOOP) * 2 * PI;
        const playing = since < 1.7;
        const yaw = 0.42 * sin(t * 0.9) + (playing ? outCubic(since / 1.2) * 4 * PI : spin) + tilt[0] * 0.5;
        const O = [0, 0.03 * sin(t * 1.4) + (since < 0.8 ? 0.24 * sin((PI * since) / 0.8) : 0), 0];
        const Q = rotation(yaw, -0.12 + 0.08 * sin(t * 0.7) + tilt[1] * 0.4, 0.05 * sin(t * 0.6));
        const s = { O, Q, F: [], U: [playing ? smooth(0.45, 0.95, since) : 1, 0.35 * exp(-max(0, since - 0.5) * 4) * (since > 0.5 ? 1 : 0), 0, 0] };
        burst(s, since - 0.4, 12, { reach: 1.0, gravity: 0.5, life: 1.2, size: 0.085, from: 0.8 });
        return s;
      },
    },
  };

  /* ------------------------------------------------- one shared GL renderer */

  const surface = document.createElement('canvas');
  let gl, programs = {};

  const context = () => {
    if (gl !== undefined) return gl;
    gl = surface.getContext('webgl2', { alpha: true, antialias: false, depth: false, powerPreference: 'low-power' });
    if (!gl) return (gl = null);
    const quad = () => {
      programs = {};
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    };
    quad();
    surface.addEventListener('webglcontextlost', (e) => e.preventDefault());
    surface.addEventListener('webglcontextrestored', () => { quad(); icons.forEach((i) => i.draw()); });
    return gl;
  };

  // Returns null while the driver is still compiling in the background; draw() tries again.
  const program = (kind) => {
    const made = programs[kind] ||= link(kind);
    if (made.u) return made;
    const { id } = made, async = gl.getExtension('KHR_parallel_shader_compile');
    if (async && !gl.getProgramParameter(id, async.COMPLETION_STATUS_KHR)) return null;
    if (!gl.getProgramParameter(id, gl.LINK_STATUS)) {
      if (gl.isContextLost()) return null;
      throw new Error(`stage-icon "${kind}": ${gl.getAttachedShaders(id).map((s) => gl.getShaderInfoLog(s)).join('\n')}`);
    }
    made.u = {};
    for (const n of ['R', 'Q', 'O', 'U', 'C1', 'C2', 'F', 'NF', 'B', 'E']) made.u[n] = gl.getUniformLocation(id, n);
    return made;
  };

  const link = (kind) => {
    const id = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, KINDS[kind].frag]]) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      gl.attachShader(id, sh);
    }
    gl.bindAttribLocation(id, 0, 'p');
    gl.linkProgram(id);
    return { id, u: null };
  };

  const render = (kind, scene, colors, px) => {
    const ready = program(kind);
    if (!ready) return false;
    const { id, u } = ready;
    if (surface.width < px || surface.height < px) surface.width = surface.height = px;   // only ever grows (n-dx: a new canvas is 300 by 150, so the height counts too)
    gl.useProgram(id);
    gl.viewport(0, 0, px, px);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, px, px);
    gl.uniform2f(u.R, px, px);
    gl.uniformMatrix3fv(u.Q, false, scene.Q);
    gl.uniform3fv(u.O, scene.O);
    gl.uniform4fv(u.U, scene.U);
    gl.uniform3fv(u.C1, colors[0]);
    gl.uniform3fv(u.C2, colors[1]);
    gl.uniform1i(u.NF, scene.F.length / 4);
    if (scene.F.length) gl.uniform4fv(u.F, scene.F);
    if (scene.B) { gl.uniform4fv(u.B, scene.B); gl.uniform1fv(u.E, scene.E); }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  };

  // Any CSS color to linear RGB.
  const swatch = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const linear = (css) => {
    swatch.clearRect(0, 0, 1, 1);
    swatch.fillStyle = css;
    swatch.fillRect(0, 0, 1, 1);
    return [...swatch.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => (v / 255) ** 2.2);
  };

  /* ------------------------------------------------------------- scheduling */

  const icons = new Set();
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const pointer = { x: null, y: null };
  let raf = 0;

  const tick = (now) => {
    raf = 0;
    let live = false;
    for (const i of icons) if (i.moving) { i.draw(now / 1000); live = true; }
    if (live) raf = requestAnimationFrame(tick);
  };
  const wake = () => { if (!raf) raf = requestAnimationFrame(tick); };

  addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { pointer.x = e.clientX; pointer.y = e.clientY; } }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => { pointer.x = null; });
  calm.addEventListener('change', () => { icons.forEach((i) => i.draw()); wake(); });

  const seen = new IntersectionObserver((list) => {
    for (const e of list) { e.target.visible = e.isIntersecting; if (e.isIntersecting) e.target.draw(); }
    wake();
  }, { rootMargin: '40px' });
  const sized = new ResizeObserver((list) => list.forEach((e) => e.target.draw()));

  /* ---------------------------------------------------------------- element */

  class StageIcon extends HTMLElement {
    static observedAttributes = ['kind', 'progress', 'count', 'paused', 'style', 'class'];

    visible = false;
    #started = 0;
    #playedAt = -REST;
    #tilt = [0, 0];
    #last = 0;
    #colors = null;
    #canvas; #ctx;

    constructor() {
      super();
      this.attachShadow({ mode: 'open' }).innerHTML = `<style>
        :host{display:inline-block;position:relative;width:56px;height:56px;flex:none;vertical-align:middle}
        :host([hidden]){display:none}
        canvas{position:absolute;left:50%;top:50%;width:${BLEED * 100}%;height:${BLEED * 100}%;transform:translate(-50%,-50%);pointer-events:none}
        slot{display:none}:host(.no-webgl) slot{display:grid;place-items:center;height:100%}:host(.no-webgl) canvas{display:none}
      </style><canvas></canvas><slot></slot>`;
      this.#canvas = this.shadowRoot.querySelector('canvas');
      this.#ctx = this.#canvas.getContext('2d');
      this.addEventListener('pointerenter', () => { if (this.#since() > 1.5) this.play(); });
    }

    get #kind() { return KINDS[this.getAttribute('kind')] ? this.getAttribute('kind') : 'ideas'; }
    get still() { return calm.matches || (this.getAttribute('paused') ?? 'false') !== 'false'; }
    get moving() { return this.visible && !this.still && !!gl; }

    connectedCallback() {
      if (!this.hasAttribute('aria-hidden') && !this.hasAttribute('aria-label')) this.setAttribute('aria-hidden', 'true');
      if (!context()) { this.classList.add('no-webgl'); return; }
      this.#started ||= performance.now() / 1000;
      icons.add(this);
      seen.observe(this);
      sized.observe(this);
    }

    disconnectedCallback() {
      icons.delete(this);
      seen.unobserve(this);
      sized.unobserve(this);
      this.visible = false;
    }

    attributeChangedCallback(name, before, after) {
      if (before === after) return;
      if (name === 'kind' || name === 'style' || name === 'class') this.#colors = null;
      if (before !== null && after !== null && (name === 'count' || name === 'progress') && +after > +before) this.play();
      if (this.isConnected && gl) { if (this.still) this.draw(); wake(); }
    }

    play() { this.#playedAt = performance.now() / 1000; wake(); }

    #since(now = performance.now() / 1000) { return min(REST, now - this.#playedAt); }

    draw(now = performance.now() / 1000) {
      const css = this.clientWidth;
      if (!gl || gl.isContextLost() || !css || !this.isConnected) return;
      const kind = KINDS[this.#kind];

      const dpr = min(devicePixelRatio || 1, 2), out = Math.round(css * BLEED * dpr);
      const px = min(1000, Math.round(out * (css <= 96 ? 2 : 1.35)));    // supersample for clean edges
      if (this.#canvas.width !== out) this.#canvas.width = this.#canvas.height = out;

      if (!this.#colors) {
        const s = getComputedStyle(this);
        this.#colors = ['--stage-color', '--stage-accent'].map((v, i) => linear(s.getPropertyValue(v).trim() || kind.colors[i]));
      }

      // Lean toward the cursor, more as it gets closer.
      let aim = [0, 0];
      if (pointer.x !== null && !this.still) {
        const b = this.getBoundingClientRect(), dx = pointer.x - b.x - b.width / 2, dy = pointer.y - b.y - b.height / 2;
        const near = exp(-Math.hypot(dx, dy) / 420), len = Math.hypot(dx, dy) + 60;
        aim = [(dx / len) * near, (dy / len) * near];
      }
      const ease = 1 - exp(-min(0.1, now - this.#last) * 7);
      this.#tilt = this.#tilt.map((v, i) => v + (aim[i] - v) * ease);
      this.#last = now;

      const progress = this.getAttribute('progress');
      const scene = kind.frame({
        t: this.still ? kind.still : now - this.#started,
        since: this.still ? REST : this.#since(now),
        tilt: this.still ? [0, 0] : this.#tilt,
        progress: progress === null || progress === '' || isNaN(progress) ? null : +progress,
      });
      scene.F.length = min(scene.F.length, MAX_FX * 4);
      if (!render(this.#kind, scene, this.#colors, px)) {
        if (!this.moving) setTimeout(() => this.draw(), 60);
        return;
      }
      this.#ctx.clearRect(0, 0, out, out);
      this.#ctx.imageSmoothingQuality = 'high';
      this.#ctx.drawImage(surface, 0, surface.height - px, px, px, 0, 0, out, out);
    }
  }

  customElements.define('stage-icon', StageIcon);
}
