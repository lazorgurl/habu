// Interior light transport for the cockpit, in the eye frame (eye at the origin, body axes).
//  - the sun reaches a surface only through the glass: analytic shadowing by sills, coaming, windshield post, bow and spine
//  - sky light is scaled by a baked per-vertex openness (aAO)
//  - warm floodlamps after dark, evaluated per pixel (no extra three.js lights, so no shader permutations)
import { Matrix4, Vector3 } from 'three'
import { patchMaterial } from '../sky/lighting.js'

export const SILL = -0.14, LIP_Z = -0.535
export const POST_A = [0, -0.165, -1.2], POST_B = [0, 0.35, -0.42]

const V = a => `vec3(${a.map(x => x.toFixed(4)).join(', ')})`

export const uniforms = {
  uCkSun: { value: new Vector3(0, 1, 0) },     // body-frame unit vector to the sun
  uCkFlood: { value: new Vector3() },          // radiance scale of the flood lamps
  uCkFill: { value: new Vector3() }            // multi-bounce fill, scene units
}

export const GLSL = /* glsl */`
uniform vec3 uCkSun, uCkFlood, uCkFill;
varying vec3 vCkP; varying vec3 vCkN; varying float vCkAO;
float ckSeg(vec3 p, vec3 s, vec3 a, vec3 b) { // distance between the ray p+ts and segment ab
  vec3 u = b - a, w = p - a; float B = dot(s, u), C = dot(u, u), D = dot(s, w), E = dot(u, w), den = C - B * B;
  float k = clamp((E - B * D) / max(den, 1e-5), 0.0, 1.0);
  vec3 q = a + u * k; float t = max(dot(q - p, s), 0.0);
  return length(p + s * t - q);
}
float ckSun(vec3 p) {
  vec3 s = uCkSun, q = p; float v = 1.0;
  if (p.y < ${SILL.toFixed(3)}) {
    if (s.y <= 0.01) return 0.0;
    q = p + s * ((${SILL.toFixed(3)} - p.y) / s.y);
    v *= smoothstep(0.472, 0.462, abs(q.x)) * smoothstep(${(LIP_Z - 0.006).toFixed(3)}, ${(LIP_Z + 0.008).toFixed(3)}, q.z) * smoothstep(0.62, 0.55, q.z);
    if (v <= 0.0) return 0.0;
  }
  // exit point through the canopy shell, an elliptic cylinder along z
  vec2 e = vec2(q.x / 0.5, (q.y + 0.14) / 0.49), d = vec2(s.x / 0.5, s.y / 0.49);
  float A = max(dot(d, d), 1e-5), B = dot(e, d), C = dot(e, e) - 1.0;
  float t = (-B + sqrt(max(B * B - A * min(C, 0.0), 0.0))) / A;
  vec3 h = q + s * t;
  float aft = step(-0.44, h.z);
  v *= 1.0 - aft * smoothstep(0.125, 0.112, abs(h.x)) * step(0.0, h.y);
  v *= mix(1.0, smoothstep(0.27, 0.25, h.z), aft);
  v *= smoothstep(0.018, 0.026, abs(h.z + 0.44));
  v *= smoothstep(0.009, 0.015, ckSeg(q, s, ${V(POST_A)}, ${V(POST_B)}));
  v *= smoothstep(-0.17, -0.12, h.y);
  return v;
}
vec3 ckFlood(vec3 p, vec3 n) {
  float e = 0.0;
  vec3 l; float r;
  l = vec3(-0.40, -0.02, -0.34) - p; r = dot(l, l); e += max(dot(n, l) / sqrt(r), 0.0) / (r + 0.05);
  l = vec3( 0.40, -0.02, -0.34) - p; r = dot(l, l); e += max(dot(n, l) / sqrt(r), 0.0) / (r + 0.05);
  l = vec3( 0.0, 0.26, 0.12) - p; r = dot(l, l); e += 0.5 * max(dot(n, l) / sqrt(r), 0.0) / (r + 0.05);
  return uCkFlood * (e * 0.16 * mix(1.0, 0.4, smoothstep(-0.12, 0.05, p.y)) + 0.04 * vCkAO);
}
`

const VERT_PARS = /* glsl */`
attribute float aAO; attribute float aGlow; uniform mat4 uCkLocal; varying vec3 vCkP; varying vec3 vCkN; varying float vCkAO; varying float vCkGlow;
`
const VERT = /* glsl */`
  mat4 ckM = uCkLocal;
  #ifdef USE_INSTANCING
    ckM = ckM * instanceMatrix;
  #endif
  vCkP = (ckM * vec4(position, 1.0)).xyz; vCkN = mat3(ckM) * normal; vCkAO = aAO; vCkGlow = aGlow;
`
// Wraps patchMaterial so the sky module's cascades and cloud shadows still apply outside our own occlusion.
export function interior(mat, { local = new Matrix4(), glow = null, spec = 1 } = {}) {
  mat = patchMaterial(mat, { wet: false }) ?? mat
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey?.bind(mat)
  const uLocal = { value: local }, uGlow = glow ?? { value: 0 }
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r)
    Object.assign(sh.uniforms, uniforms, { uCkLocal: uLocal, uCkGlow: uGlow })
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + VERT_PARS).replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT)
    // only cloud shadow applies in here: the fuselage would otherwise shade its own interior
    sh.fragmentShader = sh.fragmentShader.replace(/float skyVis = skySunVisibilityN\([^;]*;/, 'float skyVis = skyCloudVisibility(skyWorldPos);')
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uCkGlow; varying float vCkGlow;\n' + GLSL)
      .replace('#include <lights_fragment_end>', /* glsl */`#include <lights_fragment_end>
        vec3 ckN = normalize(vCkN) * (gl_FrontFacing ? 1.0 : -1.0);
        float ckS = ckSun(vCkP + ckN * 0.003);
        reflectedLight.directDiffuse *= ckS; reflectedLight.directSpecular *= ckS;
        reflectedLight.indirectDiffuse *= vCkAO; reflectedLight.indirectSpecular *= vCkAO * vCkAO * ${spec.toFixed(2)};`)
      .replace('#include <emissivemap_fragment>', /* glsl */`#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * (ckFlood(vCkP, normalize(vCkN)) + uCkFill * (0.3 + vCkAO)) * (1.0 - vCkGlow) + diffuseColor.rgb * vCkGlow * uCkGlow;`)
  }
  mat.customProgramCacheKey = () => `ck1|${spec}|${prevKey ? prevKey() : ''}`
  return mat
}

// ---- the same occlusion, on the CPU, for baking openness
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
function open(px, py, pz, sx, sy, sz) {
  let qx = px, qy = py, qz = pz, v = 1
  if (sy <= 0.01) return 0
  if (py < SILL) {
    const t = (SILL - py) / sy; qx += sx * t; qy = SILL; qz += sz * t
    v *= smooth(0.472, 0.462, Math.abs(qx)) * smooth(LIP_Z - 0.006, LIP_Z + 0.008, qz) * smooth(0.62, 0.55, qz)
    if (v <= 0) return 0
  }
  const ex = qx / 0.5, ey = (qy + 0.14) / 0.49, dx = sx / 0.5, dy = sy / 0.49, A = Math.max(1e-5, dx * dx + dy * dy), B = ex * dx + ey * dy, C = Math.min(0, ex * ex + ey * ey - 1)
  const t = (-B + Math.sqrt(Math.max(0, B * B - A * C))) / A, hx = qx + sx * t, hz = qz + sz * t
  if (hz > -0.44) v *= (Math.abs(hx) < 0.12 ? 0 : 1) * smooth(0.27, 0.25, hz)
  return v
}
const DIRS = (() => {
  const d = [], n = 40, ga = Math.PI * (3 - Math.sqrt(5))
  for (let i = 0; i < n; i++) { const y = (i + 0.5) / n, r = Math.sqrt(1 - y * y), a = i * ga; d.push([Math.cos(a) * r, y, Math.sin(a) * r]) }
  return d
})()
export function openness(px, py, pz, nx, ny, nz) {
  let s = 0, w = 0
  for (const [x, y, z] of DIRS) { const c = nx * x + ny * y + nz * z; w += Math.abs(c) * 0.5; if (c > 0.02) s += c * open(px + nx * 0.004, py + ny * 0.004, pz + nz * 0.004, x, y, z) }
  return Math.min(1, 0.05 + 0.95 * s / w * 0.8)
}
