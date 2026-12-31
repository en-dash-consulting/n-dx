/*
 * THE LITTLE STUDIO REX WORKS IN. Everything he stands on, holds or builds is
 * a rounded box, drawn with WebGL2 in one instanced call and lit with the same
 * lights as Jeremy's stage icons, so the two read as one set. One hidden canvas
 * does all the drawing and each scene on the page copies its picture from it.
 */
export type Vec = [number, number, number];
type Quat = [number, number, number, number];
export interface Turn { yaw?: number; pitch?: number; roll?: number; scale?: number }
export interface Look { r?: number; glow?: number; alpha?: number; as?: "solid" | "ghost" | "glow" | "cells"; roll?: number; yaw?: number; pitch?: number }
export interface Camera { at: Vec; yaw: number; pitch: number; wide: number; tall: number }

const STRIDE = 17, MOST = 1400;
const AS = { solid: 0, ghost: 1, glow: 2, cells: 3 } as const;
const { sin, cos, PI, tan, max, min, hypot } = Math;

const mul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const turned = (q: Quat, v: Vec): Vec => {
  const [x, y, z, w] = q, cx = y * v[2] - z * v[1] + w * v[0], cy = z * v[0] - x * v[2] + w * v[1], cz = x * v[1] - y * v[0] + w * v[2];
  return [v[0] + 2 * (y * cz - z * cy), v[1] + 2 * (z * cx - x * cz), v[2] + 2 * (x * cy - y * cx)];
};
const spin = ({ yaw = 0, pitch = 0, roll = 0 }: Turn): Quat => mul(mul([0, sin(yaw / 2), 0, cos(yaw / 2)], [sin(pitch / 2), 0, 0, cos(pitch / 2)]), [0, 0, sin(roll / 2), cos(roll / 2)]);
const known = new Map<string, Vec>();
/** "#6c41f0" as light, not as a screen value. */
export const ink = (hex: string): Vec => {
  let v = known.get(hex);
  if (!v) known.set(hex, (v = [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2) as Vec));
  return v;
};

/** What is on stage this frame. `at` moves everything drawn inside it. */
export class Set3D {
  data = new Float32Array(MOST * STRIDE); n = 0; clear = 0;
  private p: Vec = [0, 0, 0]; private q: Quat = [0, 0, 0, 1]; private s = 1;
  private see: number[] = [];
  begin() { this.n = 0; this.see.length = 0; this.p = [0, 0, 0]; this.q = [0, 0, 0, 1]; this.s = 1; }
  at(x: number, y: number, z: number, turn: Turn, draw: () => void) {
    const { p, q, s } = this, v = turned(q, [x * s, y * s, z * s]);
    this.p = [p[0] + v[0], p[1] + v[1], p[2] + v[2]]; this.q = mul(q, spin(turn)); this.s = s * (turn.scale ?? 1);
    draw();
    this.p = p; this.q = q; this.s = s;
  }
  /** A box centered on (x, y, z), w wide, h high and d deep. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, color: Vec, { r = 0.12, glow = 0, alpha = 1, as = "solid", roll = 0, yaw = 0, pitch = 0 }: Look = {}) {
    if (this.n >= MOST || w <= 0.01 || h <= 0.01 || d <= 0.01 || this.s <= 0.01) return;
    const s = this.s, v = turned(this.q, [x * s, y * s, z * s]), q = roll || yaw || pitch ? mul(this.q, spin({ roll, yaw, pitch })) : this.q;
    const row = [this.p[0] + v[0], this.p[1] + v[1], this.p[2] + v[2], r * s, ...q, (w / 2) * s, (h / 2) * s, (d / 2) * s, alpha, ...color, glow, AS[as]];
    if (as === "ghost" || as === "glow") this.see.push(...row); else this.data.set(row, this.n++ * STRIDE);
  }
  ball(x: number, y: number, z: number, size: number, color: Vec, look: Look = {}) { this.box(x, y, z, size, size, size, color, { r: size / 2, ...look }); }
  /** See-through boxes are drawn after the solid ones. */
  end() { this.clear = min(this.see.length / STRIDE, MOST - this.n); this.data.set(this.see.slice(0, this.clear * STRIDE), this.n * STRIDE); }
}

/* ----------------------------------------------------------------- shaders */

const BOX_VERT = `#version 300 es
in vec3 aN, aS; in vec4 iPos, iRot, iHalf, iCol; in float iAs;
uniform mat4 uView;
out vec3 vP, vN, vL; flat out vec3 vH, vZ; flat out vec4 vC; flat out vec2 vA;
vec3 rot(vec3 v){ return v + 2.*cross(iRot.xyz, cross(iRot.xyz, v) + iRot.w*v); }
void main(){
  float r = min(iPos.w, min(iHalf.x, min(iHalf.y, iHalf.z)));
  vL = aS*(iHalf.xyz - r) + aN*r; vH = iHalf.xyz; vN = rot(aN); vZ = rot(vec3(0., 0., 1.));
  vP = rot(vL) + iPos.xyz; vC = iCol; vA = vec2(iHalf.w, iAs);
  gl_Position = uView*vec4(vP, 1.);
}`;
const SHADE = `
uniform mat4 uSun; uniform highp sampler2DShadow uShade;
float sun(vec3 p, vec3 n){
  vec3 c = (uSun*vec4(p + n*.22, 1.)).xyz*.5 + .5; float s = 0.;
  for (int i = 0; i < 12; i++) { float a = float(i)*2.4, r = .0011*sqrt(float(i) + .5); s += texture(uShade, vec3(c.xy + r*vec2(cos(a), sin(a)), c.z - .0016)); }
  return s/12.;
}`;
const BOX_FRAG = `#version 300 es
precision highp float;
in vec3 vP, vN, vL; flat in vec3 vH, vZ; flat in vec4 vC; flat in vec2 vA;
uniform vec3 uEye; uniform float uDim;
out vec4 o;
${SHADE}
vec3 env(vec3 r){
  vec3 c = mix(vec3(.03, .035, .08), vec3(.34, .38, .55), smoothstep(-.6, 1., r.y));
  c += 1.9*smoothstep(.72, .9, dot(r, normalize(vec3(-.55, .65, .6))));
  return c + .7*smoothstep(.8, .95, dot(r, normalize(vec3(.95, .1, .25))));
}
void main(){
  vec3 n = normalize(vN), rd = normalize(vP - uEye); float as = vA.y, gap = 0.;
  if (as > 2.5) { // one long box that reads as a row of cells
    float d = vL.z - floor(vL.z + .5), w = max(.1, fwidth(vL.z)*1.2);
    if (abs(vL.z) < vH.z - .3 && abs(dot(n, vZ)) < .5) { float k = 1. - smoothstep(0., w, abs(d)); n = normalize(n - vZ*sign(d)*k*.8); gap = k*.3; }
  }
  float face = clamp(-dot(n, rd), 0., 1.);
  if (as > 1.5 && as < 2.5) { float a = vA.x*pow(face, 2.2); o = vec4(pow(vC.rgb, vec3(1./2.2))*a, a); return; }
  vec3 L = normalize(vec3(-.5, .75, .65));
  if (as > .5 && as < 1.5) {
    vec3 e = abs(vL)/vH, m = vec3(min(e.x, max(e.y, e.z)), 0., 0.); float two = max(min(e.x, e.y), max(min(e.y, e.z), min(e.x, e.z)));
    float a = vA.x*mix(.16, 1., smoothstep(.86, .97, two)); o = vec4(pow(mix(vC.rgb, vec3(1.), .12), vec3(1./2.2))*a, a); return;
  }
  float s = sun(vP, n), d = clamp(dot(n, L)*.75 + .25, 0., 1.)*mix(.42, 1., s), f = pow(1. - face, 4.);
  float low = mix(.72, 1., smoothstep(-.2, 3.5, vP.y + n.y*2.));
  vec3 c = vC.rgb*(d*1.35 + .24 + .22*n.y)*low + vC.rgb*.35*clamp(dot(n, normalize(vec3(.9, -.1, .3))), 0., 1.);
  c += env(reflect(rd, n))*mix(.045, .5, f)*low*mix(.5, 1., s);
  c = mix(c*(1. - gap), vC.rgb*1.15 + .1, clamp(vC.a, 0., 1.)*.8)*uDim;
  o = vec4(pow(clamp(c, 0., 1.), vec3(1./2.2)), 1.)*vA.x;
}`;
const DARK_FRAG = `#version 300 es
precision highp float; void main(){}`;
const FLOOR_VERT = `#version 300 es
uniform mat4 uView; uniform vec4 uFloor; out vec3 vP;
void main(){ vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1)*2. - 1.; vP = vec3(p.x*uFloor.x, uFloor.z, p.y*uFloor.y); gl_Position = uView*vec4(vP, 1.); }`;
const FLOOR_FRAG = `#version 300 es
precision highp float; in vec3 vP; uniform vec4 uFloor; out vec4 o;
${SHADE}
void main(){ float a = (1. - sun(vP, vec3(0.)))*uFloor.w*smoothstep(1., .55, length(vP.xz/uFloor.xy)); o = vec4(vec3(.01, .015, .06)*a, a); }`;

/** One rounded box: each face is a flat middle with a curved rim, so a long box keeps round corners. */
function mesh() {
  const M = 2, rim: [number, number][] = [];
  for (let i = 0; i <= M; i += 1) rim.push([-1, tan(((M - i) / M) * (PI / 4))]);
  for (let i = 0; i <= M; i += 1) rim.push([1, tan((i / M) * (PI / 4))]);
  const v: number[] = [], f: number[] = [], K = rim.length;
  for (let axis = 0; axis < 3; axis += 1) for (const side of [1, -1]) {
    const first = v.length / 6;
    for (const [sa, ta] of rim) for (const [sb, tb] of rim) {
      const n = [0, 0, 0], s = [0, 0, 0], a = (axis + 1) % 3, b = (axis + 2) % 3, l = hypot(1, ta, tb);
      n[axis] = side / l; n[a] = (sa * ta) / l; n[b] = (sb * tb) / l; s[axis] = side; s[a] = sa; s[b] = sb;
      v.push(...n, ...s);
    }
    for (let i = 0; i < K - 1; i += 1) for (let j = 0; j < K - 1; j += 1) {
      const p = first + i * K + j, q = p + K;
      f.push(...(side > 0 ? [p, q, q + 1, p, q + 1, p + 1] : [p, q + 1, q, p, p + 1, q + 1]));
    }
  }
  return { v: new Float32Array(v), f: new Uint16Array(f) };
}

/* ---------------------------------------------------------------- matrices */

const times = (a: number[], b: number[]) => { const o = new Array<number>(16).fill(0); for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) for (let k = 0; k < 4; k += 1) o[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!; return o; };
const unit = (v: Vec): Vec => { const l = hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function lookAt(eye: Vec, to: Vec) {
  const z = unit([eye[0] - to[0], eye[1] - to[1], eye[2] - to[2]]), x = unit(cross([0, 1, 0], z)), y = cross(z, x);
  return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1];
}

/* -------------------------------------------------------------- the studio */

const FOV = 0.36, SUN: Vec = unit([-0.5, 0.75, 0.65]), SHADOW = 2048;
interface Studio { gl: WebGL2RenderingContext; surface: HTMLCanvasElement; draw(set: Set3D, cam: Camera, w: number, h: number, opt: { floor: number; shade: number; dim: number }): void }
let studio: Studio | null | undefined;

function open(): Studio | null {
  const surface = document.createElement("canvas");
  const gl = surface.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: "low-power" });
  if (!gl) return null;
  const program = (vert: string, frag: string) => {
    const p = gl.createProgram()!;
    for (const [type, text] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]] as const) { const s = gl.createShader(type)!; gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? "shader"); }
    ["aN", "aS", "iPos", "iRot", "iHalf", "iCol", "iAs"].forEach((n, i) => gl.bindAttribLocation(p, i, n));
    gl.linkProgram(p);
    const at = new Map<string, WebGLUniformLocation | null>();
    return { p, u: (n: string) => { if (!at.has(n)) at.set(n, gl.getUniformLocation(p, n)); return at.get(n)!; } };
  };
  const boxes = program(BOX_VERT, BOX_FRAG), dark = program(BOX_VERT, DARK_FRAG), floor = program(FLOOR_VERT, FLOOR_FRAG);
  const m = mesh(), vao = gl.createVertexArray(), rows = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, m.v, gl.STATIC_DRAW);
  [0, 1].forEach((i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 24, i * 12); });
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.f, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, rows); gl.bufferData(gl.ARRAY_BUFFER, MOST * STRIDE * 4, gl.DYNAMIC_DRAW);
  const point = (from: number) => [4, 4, 4, 4, 1].forEach((size, i) => { gl.enableVertexAttribArray(i + 2); gl.vertexAttribDivisor(i + 2, 1); gl.vertexAttribPointer(i + 2, size, gl.FLOAT, false, STRIDE * 4, (from * STRIDE + i * 4) * 4); });
  const depth = gl.createTexture(), into = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, depth); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW, SHADOW);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
  gl.bindFramebuffer(gl.FRAMEBUFFER, into); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0); gl.drawBuffers([gl.NONE]);
  const count = m.f.length, all = (from: number, n: number) => { if (n < 1) return; point(from); gl.drawElementsInstanced(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0, n); };

  return {
    gl, surface,
    draw(set, cam, w, h, opt) {
      if (surface.width < w || surface.height < h) { surface.width = max(surface.width, w); surface.height = max(surface.height, h); }
      const wide = w / h, far = max(cam.tall / 2, cam.wide / 2 / wide) / tan(FOV / 2);
      const eye: Vec = [cam.at[0] + far * sin(cam.yaw) * cos(cam.pitch), cam.at[1] + far * sin(cam.pitch), cam.at[2] + far * cos(cam.yaw) * cos(cam.pitch)];
      const k = 1 / tan(FOV / 2), near = far * 0.4, end = far * 2.2;
      const view = times([k / wide, 0, 0, 0, 0, k, 0, 0, 0, 0, (end + near) / (near - end), -1, 0, 0, (2 * end * near) / (near - end), 0], lookAt(eye, cam.at));
      const R = max(cam.wide, cam.tall) * 0.62, reach = R * 4;
      const sun = times([1 / R, 0, 0, 0, 0, 1 / R, 0, 0, 0, 0, -2 / reach, 0, 0, 0, -1, 1], lookAt([cam.at[0] + SUN[0] * R * 2, cam.at[1] + SUN[1] * R * 2, cam.at[2] + SUN[2] * R * 2], cam.at));

      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, rows); gl.bufferSubData(gl.ARRAY_BUFFER, 0, set.data, 0, (set.n + set.clear) * STRIDE);
      gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.depthMask(true); gl.disable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, into); gl.viewport(0, 0, SHADOW, SHADOW); gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(dark.p); gl.uniformMatrix4fv(dark.u("uView"), false, sun); all(0, set.n);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h); gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.bindTexture(gl.TEXTURE_2D, depth);
      gl.useProgram(boxes.p); gl.uniformMatrix4fv(boxes.u("uView"), false, view); gl.uniformMatrix4fv(boxes.u("uSun"), false, sun); gl.uniform3fv(boxes.u("uEye"), eye); gl.uniform1f(boxes.u("uDim"), opt.dim);
      all(0, set.n);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      gl.useProgram(floor.p); gl.uniformMatrix4fv(floor.u("uView"), false, view); gl.uniformMatrix4fv(floor.u("uSun"), false, sun); gl.uniform4f(floor.u("uFloor"), cam.wide * 0.9, cam.wide * 0.6, opt.floor, opt.shade);
      gl.disable(gl.CULL_FACE); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.enable(gl.CULL_FACE);
      gl.useProgram(boxes.p); all(set.n, set.clear);
      gl.depthMask(true);
    },
  };
}
/** The one studio, or null where this computer has no WebGL2. */
export function theStudio(): Studio | null {
  if (studio === undefined) { try { studio = open(); } catch (e) { console.error("Rex cannot be drawn here:", e); studio = null; } }
  return studio;
}
