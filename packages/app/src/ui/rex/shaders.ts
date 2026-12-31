/* How a box and the floor under it are lit: the same lights as Jeremy's stage icons, so the two read as one set. */

export const BOX_VERT = `#version 300 es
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
  for (int i = 0; i < 12; i++) {
    float a = float(i)*2.4, r = .0011*sqrt(float(i) + .5);
    s += texture(uShade, vec3(c.xy + r*vec2(cos(a), sin(a)), c.z - .0016));
  }
  return s/12.;
}`;

export const BOX_FRAG = `#version 300 es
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
    if (abs(vL.z) < vH.z - .3 && abs(dot(n, vZ)) < .5) {
      float k = 1. - smoothstep(0., w, abs(d)); n = normalize(n - vZ*sign(d)*k*.8); gap = k*.3;
    }
  }
  float face = clamp(-dot(n, rd), 0., 1.);
  if (as > 1.5 && as < 2.5) { float a = vA.x*pow(face, 2.2); o = vec4(pow(vC.rgb, vec3(1./2.2))*a, a); return; }
  vec3 L = normalize(vec3(-.5, .75, .65));
  if (as > .5 && as < 1.5) {
    vec3 e = abs(vL)/vH; float two = max(min(e.x, e.y), max(min(e.y, e.z), min(e.x, e.z)));
    float a = vA.x*mix(.16, 1., smoothstep(.86, .97, two));
    o = vec4(pow(mix(vC.rgb, vec3(1.), .12), vec3(1./2.2))*a, a); return;
  }
  float s = sun(vP, n), d = clamp(dot(n, L)*.75 + .25, 0., 1.)*mix(.42, 1., s), f = pow(1. - face, 4.);
  float low = mix(.72, 1., smoothstep(-.2, 3.5, vP.y + n.y*2.));
  vec3 c = vC.rgb*(d*1.35 + .24 + .22*n.y)*low + vC.rgb*.35*clamp(dot(n, normalize(vec3(.9, -.1, .3))), 0., 1.);
  c += env(reflect(rd, n))*mix(.045, .5, f)*low*mix(.5, 1., s);
  c = mix(c*(1. - gap), vC.rgb*1.15 + .1, clamp(vC.a, 0., 1.)*.8)*uDim;
  o = vec4(pow(clamp(c, 0., 1.), vec3(1./2.2)), 1.)*vA.x;
}`;

/** For the shadows, where only the depth is kept. */
export const DARK_FRAG = `#version 300 es
precision highp float; void main(){}`;

export const FLOOR_VERT = `#version 300 es
uniform mat4 uView; uniform vec4 uFloor; out vec3 vP;
void main(){
  vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1)*2. - 1.;
  vP = vec3(p.x*uFloor.x, uFloor.z, p.y*uFloor.y); gl_Position = uView*vec4(vP, 1.);
}`;

export const FLOOR_FRAG = `#version 300 es
precision highp float; in vec3 vP; uniform vec4 uFloor; out vec4 o;
${SHADE}
void main(){
  float a = (1. - sun(vP, vec3(0.)))*uFloor.w*smoothstep(1., .55, length(vP.xz/uFloor.xy));
  o = vec4(vec3(.01, .015, .06)*a, a);
}`;
