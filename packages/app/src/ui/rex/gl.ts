import { BOX_FRAG, BOX_VERT, DARK_FRAG, FLOOR_FRAG, FLOOR_VERT } from "./shaders.js";
import { MOST, STRIDE, type Set3D, type Vec } from "./set.js";

/*
 * THE LITTLE STUDIO REX WORKS IN. It draws a set of boxes with WebGL2 in one
 * instanced call. One hidden canvas does all the drawing and each scene on the
 * page copies its picture from it, so a page of scenes is one WebGL context.
 */
export interface Camera { at: Vec; yaw: number; pitch: number; wide: number; tall: number }
export interface Light {
  /** How high the floor is, and how dark a shadow on it. */
  floor: number;
  shade: number;
  /** 1 is full light. */
  dim: number;
}
export interface Studio {
  gl: WebGL2RenderingContext;
  surface: HTMLCanvasElement;
  draw(set: Set3D, cam: Camera, w: number, h: number, light: Light): void;
}

const { sin, cos, PI, tan, max, hypot } = Math;

/** One rounded box: each face is a flat middle with a curved rim, so a long box keeps round corners. */
function mesh() {
  const M = 2, rim: [number, number][] = [];
  for (let i = 0; i <= M; i += 1) rim.push([-1, tan(((M - i) / M) * (PI / 4))]);
  for (let i = 0; i <= M; i += 1) rim.push([1, tan((i / M) * (PI / 4))]);
  const v: number[] = [], f: number[] = [], K = rim.length;
  for (const axis of [0, 1, 2]) {
    for (const side of [1, -1]) {
      const first = v.length / 6, a = (axis + 1) % 3, b = (axis + 2) % 3;
      for (const [sa, ta] of rim) {
        for (const [sb, tb] of rim) {
          const n = [0, 0, 0], s = [0, 0, 0], l = hypot(1, ta, tb);
          n[axis] = side / l;
          n[a] = (sa * ta) / l;
          n[b] = (sb * tb) / l;
          s[axis] = side;
          s[a] = sa;
          s[b] = sb;
          v.push(...n, ...s);
        }
      }
      for (let i = 0; i < K - 1; i += 1) {
        for (let j = 0; j < K - 1; j += 1) {
          const p = first + i * K + j, q = p + K;
          f.push(...(side > 0 ? [p, q, q + 1, p, q + 1, p + 1] : [p, q + 1, q, p, p + 1, q + 1]));
        }
      }
    }
  }
  return { v: new Float32Array(v), f: new Uint16Array(f) };
}

/* ---------------------------------------------------------------- matrices */

const times = (a: number[], b: number[]) => Array.from({ length: 16 }, (_, i) => {
  const c = i >> 2, r = i % 4;
  return [0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + r]! * b[c * 4 + k]!, 0);
});
const unit = (v: Vec): Vec => {
  const l = hypot(...v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function lookAt(eye: Vec, to: Vec) {
  const z = unit([eye[0] - to[0], eye[1] - to[1], eye[2] - to[2]]), x = unit(cross([0, 1, 0], z)), y = cross(z, x);
  return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1];
}

const FOV = 0.36, SUN: Vec = unit([-0.5, 0.75, 0.65]), SHADOW = 2048;

/** Where the camera stands, and what it and the sun see. */
function views(cam: Camera, ratio: number) {
  const far = max(cam.tall / 2, cam.wide / 2 / ratio) / tan(FOV / 2), near = far * 0.4, end = far * 2.2, k = 1 / tan(FOV / 2);
  const [x, y, z] = cam.at, flat = far * cos(cam.pitch);
  const eye: Vec = [x + flat * sin(cam.yaw), y + far * sin(cam.pitch), z + flat * cos(cam.yaw)];
  const lens = [k / ratio, 0, 0, 0, 0, k, 0, 0, 0, 0, (end + near) / (near - end), -1, 0, 0, (2 * end * near) / (near - end), 0];
  const R = max(cam.wide, cam.tall) * 0.62, flatten = [1 / R, 0, 0, 0, 0, 1 / R, 0, 0, 0, 0, -2 / (R * 4), 0, 0, 0, -1, 1];
  const above: Vec = [x + SUN[0] * R * 2, y + SUN[1] * R * 2, z + SUN[2] * R * 2];
  return { eye, view: times(lens, lookAt(eye, cam.at)), sun: times(flatten, lookAt(above, cam.at)) };
}

/* -------------------------------------------------------------- the studio */

const INPUTS = ["aN", "aS", "iPos", "iRot", "iHalf", "iCol", "iAs"];
function program(gl: WebGL2RenderingContext, vert: string, frag: string) {
  const p = gl.createProgram();
  for (const [type, text] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, text);
    gl.compileShader(s);
    gl.attachShader(p, s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
  }
  INPUTS.forEach((name, i) => gl.bindAttribLocation(p, i, name));
  gl.linkProgram(p);
  const at = new Map<string, WebGLUniformLocation | null>();
  return {
    p,
    u: (name: string) => {
      if (!at.has(name)) at.set(name, gl.getUniformLocation(p, name));
      return at.get(name)!;
    },
  };
}

/** The texture the sun's view is drawn into, to know what is in shadow. */
function shadows(gl: WebGL2RenderingContext) {
  const depth = gl.createTexture(), into = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, depth);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW, SHADOW);
  for (const [k, v] of [
    [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL],
  ] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
  gl.bindFramebuffer(gl.FRAMEBUFFER, into);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
  gl.drawBuffers([gl.NONE]);
  return { depth, into };
}

/** The buffers every box is drawn from, and the call that draws `n` of them from the one at `from`. */
function boxesIn(gl: WebGL2RenderingContext) {
  const m = mesh(), vao = gl.createVertexArray(), rows = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, m.v, gl.STATIC_DRAW);
  for (const i of [0, 1]) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 24, i * 12);
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.f, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, rows);
  gl.bufferData(gl.ARRAY_BUFFER, MOST * STRIDE * 4, gl.DYNAMIC_DRAW);
  return {
    load(set: Set3D) {
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, rows);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, set.data, 0, (set.n + set.clear) * STRIDE);
    },
    draw(from: number, n: number) {
      if (n < 1) return;
      [4, 4, 4, 4, 1].forEach((size, i) => {
        gl.enableVertexAttribArray(i + 2);
        gl.vertexAttribDivisor(i + 2, 1);
        gl.vertexAttribPointer(i + 2, size, gl.FLOAT, false, STRIDE * 4, (from * STRIDE + i * 4) * 4);
      });
      gl.drawElementsInstanced(gl.TRIANGLES, m.f.length, gl.UNSIGNED_SHORT, 0, n);
    },
  };
}

function open(): Studio | null {
  const surface = document.createElement("canvas");
  const gl = surface.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: "low-power" });
  if (!gl) return null;
  const box = program(gl, BOX_VERT, BOX_FRAG), dark = program(gl, BOX_VERT, DARK_FRAG), floor = program(gl, FLOOR_VERT, FLOOR_FRAG);
  const boxes = boxesIn(gl), { depth, into } = shadows(gl);

  return {
    gl, surface,
    draw(set, cam, w, h, light) {
      if (surface.width < w || surface.height < h) {
        surface.width = max(surface.width, w);
        surface.height = max(surface.height, h);
      }
      const { eye, view, sun } = views(cam, w / h);
      boxes.load(set);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.disable(gl.SCISSOR_TEST);
      // What the sun sees.
      gl.bindFramebuffer(gl.FRAMEBUFFER, into);
      gl.viewport(0, 0, SHADOW, SHADOW);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(dark.p);
      gl.uniformMatrix4fv(dark.u("uView"), false, sun);
      boxes.draw(0, set.n);
      // The solid boxes.
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.bindTexture(gl.TEXTURE_2D, depth);
      gl.useProgram(box.p);
      gl.uniformMatrix4fv(box.u("uView"), false, view);
      gl.uniformMatrix4fv(box.u("uSun"), false, sun);
      gl.uniform3fv(box.u("uEye"), eye);
      gl.uniform1f(box.u("uDim"), light.dim);
      boxes.draw(0, set.n);
      // The shadow on the floor, then what can be seen through.
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.useProgram(floor.p);
      gl.uniformMatrix4fv(floor.u("uView"), false, view);
      gl.uniformMatrix4fv(floor.u("uSun"), false, sun);
      gl.uniform4f(floor.u("uFloor"), cam.wide * 0.9, cam.wide * 0.6, light.floor, light.shade);
      gl.disable(gl.CULL_FACE);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.enable(gl.CULL_FACE);
      gl.useProgram(box.p);
      boxes.draw(set.n, set.clear);
      gl.depthMask(true);
    },
  };
}

let studio: Studio | null | undefined;
/** The one studio, or null where this computer has no WebGL2. */
export function theStudio(): Studio | null {
  if (studio !== undefined) return studio;
  try {
    studio = open();
  } catch (why) {
    console.error("The picture of a build can't be drawn here:", why);
    studio = null;
  }
  return studio;
}
