// Every lamp on a field is one Points draw. Colour depends on where it is seen from (threshold green/red, caution-zone amber,
// PAPI white/red by elevation angle); pools of light on the ground come from an irradiance map splatted once at build time.
import { AdditiveBlending, BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DataTexture, DataUtils, HalfFloatType, LinearFilter, Points, RGBAFormat, ShaderMaterial } from 'three'

const WHITE = [1, 0.86, 0.66], COOL = [0.92, 0.97, 1], AMBER = [1, 0.55, 0.12], GREEN = [0.05, 1, 0.42], RED = [1, 0.045, 0.02], BLUE = [0.06, 0.20, 1], SODIUM = [1, 0.62, 0.25]
const D2R = Math.PI / 180

const VERT = /* glsl */`
attribute vec4 aA, aB, aD, aM;   // colour+intensity seen from the front / behind, direction + beam exponent, type, param, physical size, always-on
uniform float uTime, uPx, uNight, uMurk, uLamp;
varying vec3 vCol; varying float vSoft;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
  vec3 toEye = (inverse(modelViewMatrix) * vec4(0., 0., 0., 1.)).xyz - position; float d = length(toEye); vec3 v = toEye / d;
  int t = int(aM.x + .5); float c = dot(v, aD.xyz), I; vec3 col;
  bool front = c >= 0. || dot(aD.xyz, aD.xyz) < .1;
  col = front ? aA.rgb : aB.rgb; I = front ? aA.a : aB.a;
  if (aD.w > 0.) I *= .03 + .97 * pow(abs(c), aD.w);
  float on = max(uNight, uMurk);
  if (t == 1) {                                  // PAPI unit: lens split at its set angle, usable by day as well
    float el = asin(clamp(v.y, -1., 1.)) * 57.29578; col = mix(vec3(1., .03, .012), vec3(1., .95, .86), smoothstep(aM.y - .035, aM.y + .035, el));
    I *= smoothstep(-.2, .4, el) * smoothstep(12., 8., el); on = max(on, .55);
  } else if (t == 2) {                           // rotating beacon, military split white then green
    float az = atan(v.x, v.z) - uTime * 1.2566; float w = pow(max(cos(az), 0.), 900.) + pow(max(cos(az - .24), 0.), 900.), g = pow(max(cos(az - 3.1416), 0.), 900.);
    col = (vec3(1., .96, .88) * w + vec3(.05, 1., .4) * g); I *= smoothstep(-.12, .0, v.y) * (.35 + .65 * smoothstep(.5, .1, v.y)); 
  } else if (t == 3) {                           // sequenced approach flashers, two runs a second toward the threshold
    I *= pow(max(1. - fract(uTime * 2. - aM.y) * 9., 0.), 1.5);
  } else if (t == 4) I *= .06 + .94 * smoothstep(-.1, .5, sin(uTime * 3.1 + aM.y));
  if (t == 5) on = uNight;
  float px = aM.z / (d * uPx), size = clamp(px, 2.6, 34.);
  float far = pow(min(1., 500. / d), .52) * mix(1., 6., uMurk);
  vCol = col * I * on * far * uLamp * min(1., .35 + d / 90.);
  vSoft = smoothstep(3., 9., size);
  gl_PointSize = size * mix(1., 1.9, vSoft);
  if (I * on < .002) gl_Position = vec4(2., 2., 2., 1.);
}`
const FRAG = /* glsl */`
varying vec3 vCol; varying float vSoft;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  gl_FragDepth -= 1.5e-4;
  #endif
  float r = length(gl_PointCoord - .5) * 2.; if (r > 1.) discard;
  float a = mix(1. - smoothstep(.55, 1., r), exp(-r * r * 9.) + .06 * (1. - r), vSoft);
  gl_FragColor = vec4(vCol * a, 1.);
}`

export function createLights({ data, frame, lm, floods, streets, beacon, obstruction }) {
  const p = [], A = [], B = [], Dv = [], Mv = []
  const add = (e, n, h, ca, ia, { cb = ca, ib = ia, dir = null, up = 0, k = 0, type = 0, par = 0, size = 0.5, y = null } = {}) => {
    p.push(e, y ?? frame.y(e, n) + h, -n); A.push(...ca, ia); B.push(...cb, ib)
    if (dir === null) Dv.push(0, 0, 0, 0); else Dv.push(Math.cos(dir) * Math.cos(up), Math.sin(up), -Math.sin(dir) * Math.cos(up), k)
    Mv.push(type, par, size, 0)
  }
  for (const r of data.runways) if (r.lights && !r.closed) runway(r, data.id === 'groom' ? [0, 1] : [1, 1], add)
  for (let i = 0; i < data.tl.length; i += 2) add(data.tl[i], data.tl[i + 1], 0.42, BLUE, 2.6, { size: 0.32 })
  for (const f of floods) {
    if (f.mast) add(f.le, f.ln, f.ly + 0.4, WHITE, 26, { dir: Math.atan2(f.n - f.ln, f.e - f.le), up: -0.35, k: 1.1, ib: 0.4, size: 3.4, type: 5 })
    else if (f.lamp) add(f.lamp.e, f.lamp.n, f.lh ?? f.h, WHITE, 1.6, { size: 0.7, type: 5 })
  }
  for (const s of streets) add(s.e, s.n, s.h - 0.1, SODIUM, 5, { size: 0.9, type: 5 })
  for (const o of obstruction) add(o.e, o.n, 0, RED, 7, { size: 0.6, type: 4, par: o.e, y: (o.z ? frame.yAbs(o.z, o.e, o.n) : frame.y(o.e, o.n)) + o.y })
  if (beacon) add(beacon.e, beacon.n, beacon.y, COOL, 160, { type: 2, size: 3 })

  const g = new BufferGeometry(), at = (n, a, s) => g.setAttribute(n, new BufferAttribute(new Float32Array(a), s))
  at('position', p, 3); at('aA', A, 4); at('aB', B, 4); at('aD', Dv, 4); at('aM', Mv, 4); g.computeBoundingSphere()
  const U = { uTime: { value: 0 }, uPx: { value: 1e-3 }, uNight: { value: 0 }, uMurk: { value: 0 }, uLamp: lm.lamp }
  const mat = new ShaderMaterial({ uniforms: U, vertexShader: VERT, fragmentShader: FRAG, blending: AdditiveBlending, transparent: true, depthWrite: false })
  const pts = new Points(g, mat); pts.name = 'field lights'; pts.userData.skyLayer = 'opaque'; pts.renderOrder = 6
  lightmap(lm, floods, streets)
  return {
    objects: [pts],
    update(env) {
      U.uTime.value = env.time % 3600; U.uPx.value = env.pixel; U.uNight.value = env.night; U.uMurk.value = env.murk
      pts.visible = true
    }
  }
}

function runway(r, als, add) {
  const L = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]), dx = (r.b[0] - r.a[0]) / L, dy = (r.b[1] - r.a[1]) / L, hw = r.width / 2
  const n = Math.round(L / 60), az = Math.atan2(dy, dx)
  // edge lights: seen from the front means looking from beyond end b back up the runway
  for (let i = 1; i < n; i++) for (const s of [-1, 1]) {
    const u = i * L / n, e = r.a[0] + dx * u - dy * s * (hw + 1.5), q = r.a[1] + dy * u + dx * s * (hw + 1.5)
    add(e, q, 0.4, u < 610 ? AMBER : WHITE, 12, { cb: L - u < 610 ? AMBER : WHITE, dir: az, k: 0.7, size: 0.4 })
  }
  for (const [p, s, on] of [[r.a, 1, als[0]], [r.b, -1, als[1]]]) {
    const ux = dx * s, uy = dy * s, out = az + (s > 0 ? Math.PI : 0), at = (u, v) => [p[0] + ux * u - uy * v, p[1] + uy * u + ux * v] // v left when landing
    for (let v = -hw; v <= hw + 0.1; v += r.width / 16) add(...at(-1.5, v), 0.35, GREEN, 15, { cb: RED, ib: 9, dir: out, k: 0.8, size: 0.4 })
    for (let j = 0; j < 4; j++) add(...at(330, hw + 15 + j * 9), 0.5, WHITE, 34, { ib: 0, dir: out, k: 24, up: 0.05, type: 1, par: 3.5 - (3 - j) * 0.333, size: 0.9 })
    if (L > 2400) for (let u = 30; u < L / 2; u += 30) add(...at(u, 0.6), 0.04, WHITE, 1.6, { cb: u < 305 ? RED : WHITE, ib: 2.2, dir: out, k: 1.6, size: 0.3 })
    if (L > 2400) for (let u = 30; u <= 900; u += 30) for (const q of [-1, 1]) for (let j = 0; j < 3; j++) add(...at(u, q * (hw * 0.42 + j * 1.5)), 0.04, WHITE, 1.7, { ib: 0, dir: out, k: 2, size: 0.3 })
    if (!on) continue
    for (let u = 60; u <= 427; u += 61) for (let v = -2; v <= 2; v++) add(...at(-u, v * 1.05), 0.7, WHITE, 22, { ib: 0.5, dir: out, up: 0.05, k: 3, size: 0.4 })
    for (const q of [-1, 1]) for (let j = 0; j < 5; j++) add(...at(-305, q * (6 + j * 1.6)), 0.7, WHITE, 22, { ib: 0.5, dir: out, up: 0.05, k: 3, size: 0.4 })
    for (let j = 0; j < 5; j++) add(...at(-488 - j * 61, 0), 0.8, COOL, 110, { ib: 0, dir: out, up: 0.06, k: 3, type: 3, par: (4 - j) * 0.07, size: 0.6 })
  }
}

// Lamp irradiance on the ground in display-referred units; the materials scale it by lm.lamp
function lightmap(lm, floods, streets) {
  const all = [...floods.map(f => ({ e: f.e, n: f.n, h: Math.max(5, f.h * (f.mast ? 0.85 : 1)), I: f.I * 0.055, c: f.warm ? WHITE : f.mast ? [1, 0.93, 0.8] : WHITE })), ...streets.map(s => ({ e: s.e, n: s.n, h: s.h, I: 58, c: SODIUM }))]
  if (!all.length) { const t = new DataTexture(new Uint16Array(4), 1, 1, RGBAFormat, HalfFloatType); t.needsUpdate = true; lm.map.value = t; return }
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9
  for (const l of all) { x0 = Math.min(x0, l.e); x1 = Math.max(x1, l.e); z0 = Math.min(z0, -l.n); z1 = Math.max(z1, -l.n) }
  x0 -= 220; x1 += 220; z0 -= 220; z1 += 220
  const N = 1024, W = x1 - x0, H = z1 - z0, buf = new Float32Array(N * N * 3), hf = new Uint16Array(N * N * 4)
  for (const l of all) {
    const R = Math.min(200, Math.sqrt(l.I * l.h / 0.004) ** (2 / 3) * 1.6 + 6), cx = (l.e - x0) / W * N, cz = (-l.n - z0) / H * N, rx = R / W * N, rz = R / H * N
    for (let j = Math.max(0, Math.floor(cz - rz)); j <= Math.min(N - 1, cz + rz); j++) for (let i = Math.max(0, Math.floor(cx - rx)); i <= Math.min(N - 1, cx + rx); i++) {
      const dx = (i + 0.5 - cx) * W / N, dz = (j + 0.5 - cz) * H / N, r2 = dx * dx + dz * dz; if (r2 > R * R) continue
      const w = (1 - r2 / (R * R)) ** 2, E = l.I * l.h / Math.pow(r2 + l.h * l.h, 1.5) * w, o = (j * N + i) * 3
      buf[o] += E * l.c[0]; buf[o + 1] += E * l.c[1]; buf[o + 2] += E * l.c[2]
    }
  }
  for (let i = 0; i < N * N; i++) { for (let k = 0; k < 3; k++) { const v = buf[i * 3 + k]; hf[i * 4 + k] = DataUtils.toHalfFloat(3 * v / (3 + v)) } hf[i * 4 + 3] = 15360 }
  const t = new DataTexture(hf, N, N, RGBAFormat, HalfFloatType); t.minFilter = t.magFilter = LinearFilter; t.wrapS = t.wrapT = ClampToEdgeWrapping; t.needsUpdate = true
  lm.map.value = t; lm.box.value.set(x0, z0, 1 / W, 1 / H)
}
