// SR-71 forward cockpit, built around the pilot's eye. createCockpit({ renderer, eye }) -> { group (body frame), update(ctx) }
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CircleGeometry, Color, DataTexture, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial,
  Quaternion, RepeatWrapping, RGBAFormat, ShaderMaterial, SphereGeometry, Vector3, LinearFilter, LinearMipmapLinearFilter
} from 'three'
import { DEG, enuBasis, greatCircle } from '../core/geo.js'
import { fontsReady } from '../ui/fonts.js'
import { Builder } from './geo.js'
import { interior, LIP_Z, POST_A, POST_B, uniforms } from './shade.js'
import { ADI, ANN, angleOf, ballSheet, cardSheet, CON, CONSOLE, consoleSheet, GAUGES, GEARLT, HSI, KNOBS, LiveSheet, PH, PW, staticSheet, SWITCHES, TDI } from './panel.js'

const KT = 1.943844, FT = 3.28084, LB = 2.204623
const clamp = (v, a, b) => v < a ? a : v > b ? b : v
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }

// panel plane: tilted so it faces the eye
const TILT = 17 * DEG, PO = new Vector3(0, -0.155, -0.655)
const PM = new Matrix4().makeBasis(new Vector3(1, 0, 0), new Vector3(0, Math.cos(TILT), -Math.sin(TILT)), new Vector3(0, Math.sin(TILT), Math.cos(TILT))).setPosition(PO)
const onPanel = (x, y, d = 0) => PM.clone().multiply(new Matrix4().makeTranslation(x, -y, d))

const arc = (th, z, k = 1) => [0.5 * k * Math.sin(th), -0.14 + 0.49 * k * Math.cos(th), z]
const front = x => -1.2 + Math.abs(x) * 1.4, lipZ = x => LIP_Z + 0.3 * Math.max(0, Math.abs(x) - 0.25), lipY = x => -0.124 - 0.014 * (x / 0.5) ** 2

// Optional, for the integrator: clipAirframe(aircraft.materials, eye) returns a uniform; set .value = 1 in the cockpit view and 0 otherwise.
// The airframe keeps a band of skin and a canopy rim on its root bone, inside the volume this cockpit fills; they are discarded there.
export function clipAirframe(materials, eye) {
  const on = { value: 0 }, lo = `vec3(-0.56, ${(eye.y - 0.7).toFixed(4)}, ${(eye.z - 1.26).toFixed(4)})`, hi = `vec3(0.56, ${(eye.y + 0.6).toFixed(4)}, ${(eye.z + 0.76).toFixed(4)})`
  for (const m of [materials.paint, materials.parts]) {
    if (!m) continue
    const prev = m.onBeforeCompile, key = m.customProgramCacheKey.bind(m)
    m.onBeforeCompile = (sh, r) => {
      prev.call(m, sh, r); sh.uniforms.uCkClip = on
      sh.vertexShader = 'varying vec3 vCkBody;\n' + sh.vertexShader.replace('#include <project_vertex>', 'vCkBody = transformed;\n#include <project_vertex>')
      sh.fragmentShader = 'uniform float uCkClip; varying vec3 vCkBody;\n' + sh.fragmentShader.replace('void main() {', `void main() {\n  if (uCkClip > 0.5 && all(greaterThan(vCkBody, ${lo})) && all(lessThan(vCkBody, ${hi}))) discard;`)
    }
    m.customProgramCacheKey = () => key() + '|ckclip'; m.needsUpdate = true
  }
  return on
}

function structure() {
  const b = new Builder()
  // coaming (anti-glare shroud), rolled lip, shadowed underside
  b.col(0.020, 0.020, 0.021)
  b.surf((u, v) => { const x = (u * 2 - 1) * 0.5, z = front(x) + (lipZ(x) - front(x)) * v; return [x, -0.165 + (lipY(x) + 0.165) * v + 0.012 * Math.sin(Math.PI * v), z] }, 40, 14, [0, 1, null])
  const lip = Array.from({ length: 41 }, (_, i) => { const x = -0.5 + i / 40; return [x, lipY(x) - 0.004, lipZ(x) + 0.001] })
  b.col(0.028, 0.027, 0.026).tube(lip, 0.0075, 10)
  b.col(0.008); b.surf((u, v) => { const x = (u * 2 - 1) * 0.5; return [x, lipY(x) - 0.01 + (-0.158 - lipY(x) + 0.01) * v, lipZ(x) + (-0.664 - lipZ(x)) * v] }, 20, 4, [null, -1, null])
  // side walls, floor, rear bulkhead
  for (const s of [-1, 1]) {
    b.col(0.030, 0.031, 0.031)
    b.surf((u, v) => { const z = -0.67 + u * 1.25, top = Math.min(-0.14, -0.2075 * Math.hypot(0.49, Math.min(z, -0.47))); return [s * 0.49, top + (-0.66 - top) * v, z] }, 40, 8, [0, null, null])
    // ribs, wire bundles and a map-light conduit on the walls
    for (let i = 0; i < 6; i++) b.col(0.036, 0.036, 0.035).box(s * 0.484, -0.22, -0.44 + i * 0.17, 0.014, 0.13, 0.022)
    b.col(0.055, 0.050, 0.040).tube(Array.from({ length: 16 }, (_, i) => [s * 0.474, -0.215 - 0.004 * Math.sin(i * 1.3), -0.6 + i * 0.075]), 0.0062, 8)
    b.col(0.018).tube(Array.from({ length: 16 }, (_, i) => [s * 0.475, -0.231 + 0.003 * Math.sin(i * 1.9), -0.6 + i * 0.075]), 0.0048, 7)
    // canopy sill: rail, seal, latch hooks
    b.col(0.034, 0.034, 0.034).sweep([[s * 0.49, -0.146, -0.497], [s * 0.49, -0.146, 0.1], [s * 0.49, -0.146, 0.58]], 0.05, 0.03)
    b.col(0.012).tube([[s * 0.474, -0.128, -0.47], [s * 0.474, -0.128, 0.56]], 0.006, 8)
    for (const z of [-0.3, -0.08, 0.14]) b.col(0.10, 0.10, 0.095).box(s * 0.466, -0.146, z, 0.012, 0.022, 0.036)
    // inner console flank
    b.col(0.030); b.surf((u, v) => [s * 0.27, -0.66 + v * 0.246, -0.47 + u * 0.87], 12, 4, [0, null, null]); b.surf((u, v) => [s * (0.27 + u * 0.22), -0.66 + v * 0.246, -0.47], 4, 4, [null, null, -1])
    b.col(0.05).tube([[s * 0.271, -0.414, -0.47], [s * 0.271, -0.414, 0.4]], 0.0045, 6)
  }
  b.col(0.022); b.quad([-0.5, -0.66, 0.5], [0.5, -0.66, 0.5], [0.5, -0.66, -0.9], [-0.5, -0.66, -0.9], 8, 8)
  b.col(0.026); b.surf((u, v) => [-0.5 + u, -0.66 + v * 1.02, 0.56], 10, 10, [null, null, 0])
  // rudder pedals in the footwell
  for (const s of [-1, 1]) b.col(0.09, 0.09, 0.088).box(s * 0.13, -0.56, -0.82, 0.10, 0.11, 0.012, new Matrix4().makeRotationX(-0.4))

  // windshield: centre post, base frames, bow
  b.col(0.022, 0.022, 0.023)
  b.sweep([POST_A, [0, 0.02, -0.92], POST_B], 0.017, 0.034, [0, 0.83, 0.55])
  b.col(0.012).sweep([[0, -0.158, -1.17], [0, 0.026, -0.894], [0, 0.352, -0.40]], 0.024, 0.006, [0, 0.83, 0.55])
  for (const s of [-1, 1]) {
    b.col(0.022, 0.022, 0.023).sweep(Array.from({ length: 9 }, (_, i) => { const x = i / 8 * 0.5; return [s * x, -0.158 + 0.008 * i / 8, front(x) + 0.012] }), 0.026, 0.024)
    b.col(0.09, 0.028, 0.018) // red sealant fillet along the glass, as on the real frames
    b.tube(Array.from({ length: 24 }, (_, i) => { const x = 0.02 + i / 23 * 0.47; return [s * x, -0.147 + 0.007 * i / 23 + 0.0016 * Math.sin(i * 2.7), front(x) + 0.004] }), i => 0.0036 + 0.0014 * Math.sin(i * 41), 6)
  }
  const bow = Array.from({ length: 73 }, (_, i) => arc((-90 + i * 2.5) * DEG, -0.44, 0.985))
  b.col(0.024, 0.024, 0.025).sweep(bow, 0.036, 0.03, (t, p) => [p[0], p[1] + 0.14, 0])
  b.col(0.045).sweep(bow.map(p => [p[0] * 0.972, (p[1] + 0.14) * 0.972 - 0.14, -0.424]), 0.006, 0.006, (t, p) => [p[0], p[1] + 0.14, 0])
  for (let i = 1; i < 36; i++) { const th = (-90 + i * 5) * DEG; b.at(new Matrix4().makeTranslation(...arc(th, -0.4246, 0.984)).multiply(new Matrix4().makeRotationZ(-th))).col(0.05).lathe([[0.0034, 0], [0.0028, 0.0012], [0, 0.0016]], 8); b.at(null) }
  // canopy: spine, side-window frames, aft shell
  const D0 = 15 * DEG
  b.col(0.020); b.surf((u, v) => arc(-D0 + u * 2 * D0, -0.43 + v * 0.7, 0.99), 8, 10, [0, -0.14, null])
  b.surf((u, v) => arc((-90 + u * 180) * DEG, 0.25 + v * 0.34, 0.99), 30, 5, [0, -0.3, null])
  b.col(0.024)
  for (const s of [-1, 1]) {
    b.sweep([arc(s * D0, -0.44, 0.975), arc(s * D0, 0.5, 0.975)], 0.03, 0.024, [s * 0.26, 0.96, 0])
    b.sweep([arc(s * 88 * DEG, -0.44, 0.98), arc(s * 88 * DEG, 0.5, 0.98)], 0.036, 0.024, [s, 0.05, 0])
    b.sweep(Array.from({ length: 13 }, (_, i) => arc(s * (15 + i * 6) * DEG, 0.255, 0.978)), 0.04, 0.026, (t, p) => [p[0], p[1] + 0.14, 0])
    b.col(0.05, 0.05, 0.048).tube([arc(s * 60 * DEG, 0.23, 0.93), arc(s * 40 * DEG, 0.2, 0.9), arc(s * 24 * DEG, 0.23, 0.93)], 0.008, 8); b.col(0.024)
  }
  return b.build()
}

function hardware() { // bezels, knobs, toggles, lamps: satin black and bare metal
  const b = new Builder()
  const ring = (g, r, h = 0.006, w = 0.0032) => { b.at(onPanel(g.x, g.y, 0)).col(0.017); b.lathe([[r + w, 0], [r + w, h * 0.7], [r + w * 0.5, h], [r + 0.0004, h], [r - 0.0014, 0.0004]], r > 0.04 ? 56 : 40); b.at(null) }
  for (const g of GAUGES) ring(g, g.r * 0.985)
  ring(ADI, ADI.r * 0.99, 0.014, 0.004); ring(HSI, HSI.r * 0.985, 0.007, 0.004)
  // case sides so the attitude indicator stands proud, like the real one
  for (const g of GAUGES) { b.at(onPanel(g.x, g.y, g.two ? 0.0036 : 0.0032)).col(0.022).lathe([[g.r * 0.12, -0.0022], [g.r * 0.12, 0.0004], [g.r * 0.09, 0.001], [0, 0.001]], 16); b.at(null) }
  const knob = (x, y, r, h, a, col = 0.02) => {
    b.at(onPanel(x, y).multiply(new Matrix4().makeRotationZ(-a * DEG))).col(col)
    const prof = [[r * 1.12, 0], [r * 1.12, h * 0.2], [r, h * 0.3], [r * 0.94, h * 0.94], [r * 0.82, h], [0, h]]
    b.lathe(prof, 22); b.col(col * 1.2).box(0, 0, h * 1.12, r * 0.42, r * 1.7, h * 0.5); b.col(0.75, 0.73, 0.66).box(0, r * 0.62, h * 1.375, r * 0.1, r * 0.46, 0.0004); b.at(null)
  }
  KNOBS.forEach(k => knob(k.x, k.y, k.r * 0.86, 0.013, k.a))
  knob(-0.0595, 0.29, 0.0075, 0.011, 20); knob(0.0595, 0.29, 0.0075, 0.011, -40); knob(0.0585, 0.151, 0.0065, 0.012, 0)
  knob(0.099, 0.117, 0.005, 0.009, 0)
  const toggle = (m, on) => {
    b.at(m).col(0.20, 0.20, 0.19).lathe([[0.0062, 0], [0.0062, 0.002], [0.0045, 0.0032], [0.0038, 0.0046], [0, 0.0046]], 12)
    b.at(m.clone().multiply(new Matrix4().makeRotationX(on ? -0.42 : 0.42))).col(0.42, 0.41, 0.39).lathe([[0.0018, 0.003], [0.0021, 0.012], [0.0031, 0.017], [0.0029, 0.0195], [0, 0.0205]], 10); b.at(null)
  }
  SWITCHES.forEach(s => toggle(onPanel(s.x, s.y), s.on))
  // red guard over the emergency switch, yellow drag-chute handle, gear lever with a wheel-shaped knob
  b.at(onPanel(0.44, 0.405)).col(0.36, 0.022, 0.014).box(0, 0.002, 0.014, 0.014, 0.03, 0.018).at(null)
  b.at(onPanel(-0.44, 0.256)).col(0.06).lathe([[0.006, 0], [0.006, 0.016]], 12).col(0.62, 0.42, 0.03).box(0, 0, 0.019, 0.05, 0.0145, 0.011).at(null)
  // console toggles and rotary knobs
  const onCon = (x, z) => new Matrix4().makeTranslation(x, CON.y, z).multiply(new Matrix4().makeRotationX(-Math.PI / 2))
  for (const o of CONSOLE) {
    const m = onCon(o.s * o.x, o.z)
    if (o.knob) b.at(m.clone().multiply(new Matrix4().makeRotationZ(o.z * 9))).col(0.02).lathe([[0.0125, 0], [0.012, 0.010], [0.010, 0.012], [0, 0.012]], 20).col(0.7, 0.68, 0.6).box(0, 0.006, 0.0122, 0.001, 0.008, 0.0004).at(null)
    else toggle(m, o.on)
  }
  // circuit breakers along both walls
  for (const s of [-1, 1]) {
    b.col(0.03, 0.031, 0.031).box(s * 0.484, -0.322, -0.14, 0.008, 0.066, 0.5)
    for (let r = 0; r < 2; r++) for (let i = 0; i < 17; i++) { b.at(new Matrix4().makeTranslation(s * 0.48, -0.308 - r * 0.028, -0.364 + i * 0.028).multiply(new Matrix4().makeRotationY(-s * Math.PI / 2))).col(0.13).lathe([[0.0058, 0], [0.0058, 0.0018], [0.0036, 0.0022]], 10).col(0.014).lathe([[0.0036, 0.0018], [0.0036, i % 7 === 3 ? 0.009 : 0.0065], [0, i % 7 === 3 ? 0.0094 : 0.0069]], 10); b.at(null) }
  }
  // quadrant friction plates
  b.col(0.10, 0.10, 0.095).box(-0.4085, CON.y + 0.002, -0.36, 0.0035, 0.006, 0.2).box(-0.3525, CON.y + 0.002, -0.36, 0.0035, 0.006, 0.2)
  // flood lamps on their brackets
  for (const s of [-1, 1]) {
    const m = new Matrix4().makeTranslation(s * 0.452, -0.108, -0.452).multiply(new Matrix4().makeRotationY(-s * 0.7)).multiply(new Matrix4().makeRotationX(Math.PI / 2 + 0.95)).multiply(new Matrix4().makeScale(0.62, 0.62, 0.62))
    b.at(m).col(0.022).lathe([[0, -0.031], [0.012, -0.03], [0.014, -0.026], [0.014, 0.02], [0.0165, 0.022], [0.0165, 0.03], [0.0135, 0.03]], 20); b.glow = 1; b.col(1, 0.62, 0.3).lathe([[0.0135, 0.027], [0, 0.0285]], 16); b.glow = 0; b.at(null)
    b.col(0.02).tube([[s * 0.452, -0.11, -0.455], [s * 0.462, -0.122, -0.46], [s * 0.472, -0.142, -0.46]], 0.0045, 8)
    b.col(0.03).tube([[s * 0.45, -0.1, -0.44], [s * 0.462, -0.096, -0.42], [s * 0.472, -0.115, -0.4], [s * 0.478, -0.14, -0.39]], 0.0022, 6)
  }
  // fixed aeroplane on the attitude indicator, lubber marks on the compass
  const bar = (x, y, d, w, h, a = 0) => { b.at(onPanel(x, y, d).multiply(new Matrix4().makeRotationZ(a))).col(0.80, 0.26, 0.05).box(0, 0, 0, w, h, 0.0008); b.at(null) }
  bar(ADI.x - 0.024, ADI.y, 0.013, 0.022, 0.0019); bar(ADI.x + 0.024, ADI.y, 0.013, 0.022, 0.0019)
  bar(ADI.x - 0.0088, ADI.y + 0.0031, 0.013, 0.0105, 0.0019, -0.62); bar(ADI.x - 0.0036, ADI.y + 0.0031, 0.013, 0.0085, 0.0019, 0.72); bar(ADI.x + 0.0036, ADI.y + 0.0031, 0.013, 0.0085, 0.0019, -0.72); bar(ADI.x + 0.0088, ADI.y + 0.0031, 0.013, 0.0105, 0.0019, 0.62)
  b.at(onPanel(HSI.x, HSI.y, 0.0046)).col(0.8, 0.78, 0.7).box(0, HSI.r * 0.93, 0, 0.0026, 0.0085, 0.0008).box(0, 0, 0, 0.0016, 0.02, 0.0008).box(0, 0, 0, 0.018, 0.0016, 0.0008).box(0, -0.007, 0, 0.008, 0.0016, 0.0008); b.at(null)
  return b.build()
}

function stick() {
  const b = new Builder(), py = -0.835, pz = -0.4
  const loc = new Matrix4().makeTranslation(0, py, pz)
  b.col(0.03).lathe([[0.06, 0], [0.05, 0.03], [0.03, 0.05]], 4)
  b.col(0.028); b.tube([[0, 0, 0], [0, 0.2, 0.0], [0, 0.34, -0.012], [0, 0.385, -0.02]], t => 0.017 - t * 0.003, 14)
  // contoured grip leaning forward
  const N = 18, S = 20, prof = t => [0.0185 + 0.007 * Math.sin(t * 9) * (1 - t) + 0.011 * smooth(0.72, 0.92, t), 0.022 + 0.005 * Math.cos(t * 7.5) + 0.012 * smooth(0.7, 0.95, t)]
  b.col(0.017)
  b.surf((u, v) => { const a = u * 6.28318, [rx, rz] = prof(v), k = v > 0.97 ? 1 - (v - 0.97) * 14 : 1; return [Math.cos(a) * rx * k, 0.375 + v * 0.115, -0.02 - v * 0.022 + Math.sin(a) * rz * k] }, S, N)
  b.surf((u, v) => { const a = u * 6.28318, [rx, rz] = prof(1), k = 0.58 * (1 - v); return [Math.cos(a) * rx * k, 0.4905 + 0.004 * v, -0.042 + Math.sin(a) * rz * k] }, S, 3)
  b.col(0.032).lathe([[0, 0]], 3)
  const at = (x, y, z, rx = 0) => new Matrix4().makeTranslation(x, y, z).multiply(new Matrix4().makeRotationX(rx))
  b.at(at(0.001, 0.482, -0.018, -0.5)).col(0.35, 0.345, 0.33).lathe([[0.0088, 0], [0.0088, 0.004], [0.006, 0.0075], [0.0035, 0.011], [0, 0.0115]], 18)
  b.at(at(-0.0185, 0.468, -0.022, -0.3)).col(0.42, 0.41, 0.39).lathe([[0.0062, 0], [0.0062, 0.006], [0, 0.007]], 14)
  b.at(at(0.0195, 0.474, -0.022, -0.3)).col(0.30, 0.02, 0.014).lathe([[0.005, 0], [0.005, 0.007], [0, 0.0078]], 14)
  b.at(at(0, 0.444, -0.076, 0.1)).col(0.05).box(0, 0, 0, 0.01, 0.03, 0.01); b.at(null)
  return { geo: b.build({ local: loc }), pivot: new Vector3(0, py, pz) }
}
function throttle(x) {
  const b = new Builder(), pivot = new Vector3(x, -0.515, -0.36)
  b.col(0.17, 0.17, 0.16).box(0, 0.085, 0, 0.0055, 0.17, 0.012)
  b.at(new Matrix4().makeTranslation(0, 0.178, 0).multiply(new Matrix4().makeRotationY(Math.PI / 2))).col(0.016)
  b.lathe([[0, -0.0215], [0.0125, -0.0215], [0.0163, -0.0185], [0.0172, -0.014], [0.0165, 0], [0.0172, 0.014], [0.0163, 0.0185], [0.0125, 0.0215], [0, 0.0215]], 26); b.at(null)
  b.col(0.72, 0.70, 0.63).box(0, 0.1953, 0, 0.012, 0.0008, 0.0014)
  return { geo: b.build({ local: new Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z) }), pivot }
}

function gearHandle() { // wheel-shaped knob on a short arm, authored about its slot on the panel
  const b = new Builder()
  b.at(new Matrix4().makeRotationX(0.0)).col(0.12).lathe([[0.0026, 0], [0.0026, 0.02]], 10)
  b.at(new Matrix4().makeTranslation(-0.0068, 0, 0.026).multiply(new Matrix4().makeRotationY(Math.PI / 2))).col(0.70, 0.68, 0.62).lathe([[0, 0], [0.0052, 0], [0.0056, 0.0012], [0.0098, 0.0012], [0.0116, 0.003], [0.0116, 0.0106], [0.0098, 0.0124], [0.0056, 0.0124], [0.0052, 0.0136], [0, 0.0136]], 28)
  return b.build({ local: onPanel(-0.386, 0.22) })
}

function noise() { // tileable crackle for roughness and bump
  const N = 256, d = new Uint8Array(N * N * 4); let s = 9
  const r = () => (s = s * 16807 % 2147483647) / 2147483647, f = new Float32Array(N * N)
  for (const [k, a] of [[8, 0.4], [32, 0.3], [128, 0.3]]) { const g = Array.from({ length: k * k }, r); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const u = x / N * k, v = y / N * k, i = u | 0, j = v | 0, fu = u - i, fv = v - j, q = (a, b) => g[(b % k) * k + a % k]; f[y * N + x] += a * ((q(i, j) * (1 - fu) + q(i + 1, j) * fu) * (1 - fv) + (q(i, j + 1) * (1 - fu) + q(i + 1, j + 1) * fu) * fv) } }
  for (let i = 0; i < N * N; i++) { const v = clamp(f[i] * 255, 0, 255); d[i * 4] = v; d[i * 4 + 1] = clamp(110 + v * 0.62, 0, 255); d[i * 4 + 2] = 255; d[i * 4 + 3] = 255 }
  const t = new DataTexture(d, N, N, RGBAFormat); t.wrapS = t.wrapT = RepeatWrapping; t.generateMipmaps = true; t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; t.needsUpdate = true
  return t
}

// needle: slim tapered pointer with counterweight tail, unit length along +Y
function needleGeo() {
  const w = 1, P = [[-0.5 * w, -0.28], [0.5 * w, -0.28], [0.42 * w, 0.2], [0.5 * w, 0.62], [0, 1], [-0.5 * w, 0.62], [-0.42 * w, 0.2]], b = new Builder(), h = 0.5
  b.col(1)
  const c = b.v(0, 0.2, h, 0, 0, 1), k = P.map(([x, y]) => b.v(x, y, h, 0, 0, 1))
  k.forEach((v, i) => b.i.push(c, v, k[(i + 1) % k.length]))
  P.forEach(([x, y], i) => { const [x1, y1] = P[(i + 1) % P.length], nx = y1 - y, ny = -(x1 - x), l = Math.hypot(nx, ny), q = [[x, y, h], [x1, y1, h], [x1, y1, -h], [x, y, -h]].map(p => b.v(...p, nx / l, ny / l, 0)); b.i.push(q[0], q[1], q[2], q[0], q[2], q[3]) })
  return b.build({ bake: false })
}

function glass() { // canopy panes and instrument covers in one additive draw
  const p = [], n = [], k = [], idx = []
  const add = (x, nrm, kind) => { p.push(...x); n.push(...nrm); k.push(kind); return p.length / 3 - 1 }
  const grid = (f, nu, nv, kind) => {
    const b = p.length / 3, a = new Vector3(), c = new Vector3(), e = 1e-3
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const u = i / nu, v = j / nv, q = f(u, v), q1 = f(u + e, v), q2 = f(u, v + e); a.set(q1[0] - q[0], q1[1] - q[1], q1[2] - q[2]); c.set(q2[0] - q[0], q2[1] - q[1], q2[2] - q[2]); a.cross(c).normalize(); if (a.x * q[0] + a.y * q[1] + a.z * q[2] > 0) a.negate(); add(q, [a.x, a.y, a.z], kind) }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const q = b + j * (nu + 1) + i, l = q + nu + 1; idx.push(q, q + 1, l, q + 1, l + 1, l) }
  }
  for (const s of [-1, 1]) {
    grid((u, v) => { const x = u * 0.5, B = [s * x, -0.158 + 0.008 * u, front(x)], T = arc(s * u * 90 * DEG, -0.44); return [0, 1, 2].map(i => B[i] + (T[i] - B[i]) * v) }, 12, 8, 0)
    grid((u, v) => arc(s * (15 + u * 74) * DEG, -0.43 + v * 0.68), 12, 6, 0)
  }
  const disc = (x, y, r, d) => { const m = onPanel(x, y, d), nn = [0, Math.sin(TILT), Math.cos(TILT)], v = new Vector3(), c = add(v.set(0, 0, 0).applyMatrix4(m).toArray(), nn, 1), N = 28; let first; for (let i = 0; i < N; i++) { const a = i / N * 6.28318, q = add(v.set(Math.cos(a) * r, Math.sin(a) * r, 0).applyMatrix4(m).toArray(), nn, 1 + 0.5 * Math.sin(a)); first ??= q; idx.push(c, q, i === N - 1 ? first : q + 1) } }
  for (const g of GAUGES) disc(g.x, g.y, g.r * 0.97, 0.0052)
  disc(HSI.x, HSI.y, HSI.r * 0.97, 0.006); disc(ADI.x, ADI.y, ADI.r * 0.97, 0.0135)
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3)); g.setAttribute('normal', new BufferAttribute(new Float32Array(n), 3)); g.setAttribute('aKind', new BufferAttribute(new Float32Array(k), 1)); g.setIndex(idx)
  const mat = new ShaderMaterial({
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: 2,
    uniforms: { uSun: uniforms.uCkSun, uSky: { value: new Vector3() }, uSunL: { value: 0 }, uWarm: { value: new Vector3() } },
    vertexShader: /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>
attribute float aKind; varying vec3 vP, vN; varying float vK;
void main() { vP = position; vN = normal; vK = aKind; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
#include <logdepthbuf_vertex>
}`,
    fragmentShader: /* glsl */`#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uSun, uSky, uWarm; uniform float uSunL; varying vec3 vP, vN; varying float vK;
float h(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
void main() {
#include <logdepthbuf_fragment>
  vec3 V = normalize(vP), N = normalize(vN); float nv = abs(dot(V, N)), F = 0.03 + 0.97 * pow(1.0 - nv, 5.0);
  vec3 c;
  if (vK < 0.5) {
    // haze and fine scratches light up around the sun; faint reflection of the lit cockpit after dark
    float s = max(dot(V, uSun), 0.0), d = vn(vP.xy * 90.0 + vP.z * 40.0) * 0.6 + vn(vP.yz * 310.0) * 0.4;
    float scr = smoothstep(0.93, 1.0, vn(vec2(atan(V.y - uSun.y, V.x - uSun.x) * 60.0, length(V - uSun) * 9.0)));
    c = vec3(1.0, 0.95, 0.86) * uSunL * (0.010 * pow(s, 24.0) * (0.5 + d) + 0.05 * pow(s, 420.0) + 0.02 * scr * pow(s, 60.0)) + uSky * F * 0.10 * (0.7 + 0.6 * d) + uWarm * F * 0.5;
  } else {
    vec3 R = reflect(V, N); float up = smoothstep(-0.1, 0.8, R.y);
    float sheen = smoothstep(0.35, 0.95, vK - 0.5) * 0.5 + 0.5, sp = pow(max(dot(R, uSun), 0.0), 900.0);
    c = uSky * F * up * sheen * 0.55 + uWarm * F * 0.3;
    c += vec3(1.0, 0.95, 0.86) * min(sp * uSunL * 0.6, 0.6);
  }
  gl_FragColor = vec4(c, 1.0);
}`
  })
  return { g, mat }
}

export function createCockpit({ renderer, eye = new Vector3(0, 1.35, -9.5) } = {}) {
  const group = new Group(); group.name = 'cockpit'
  const root = new Group(); root.position.copy(eye); group.add(root)
  const glow = { value: 0 }, floodGlow = { value: 0 }
  const rough = noise()
  const add = (g, m, name) => { const o = new Mesh(g, m); o.name = name; o.frustumCulled = false; o.castShadow = false; root.add(o); return o }
  // triplanar-free: the crackle map is only used where uv exists; vertex colour carries the paint
  const paint = (o = {}) => new MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.0, envMapIntensity: 1, ...o })
  add(structure(), interior(paint({ roughness: 0.86 }), { spec: 0.35 }), 'structure')
  add(hardware(), interior(paint({ roughness: 0.42, metalness: 0.15 }), { glow: floodGlow }), 'hardware')

  // panel sheet
  const pg = new Builder()
  pg.at(PM); pg.col(1); pg.quad([-PW / 2, -PH, 0], [PW / 2, -PH, 0], [PW / 2, 0, 0], [-PW / 2, 0, 0], 36, 20)
  const live = new LiveSheet()
  const panelMat = interior(new MeshStandardMaterial({ roughness: 0.62, metalness: 0, alphaTest: 0.5, roughnessMap: rough }), { spec: 0.5 })
  rough.repeat.set(14, 7)
  const panel = add(pg.build(), panelMat, 'panel')
  // consoles
  const cg = new Builder(); cg.col(1)
  cg.quad([-0.49, CON.y, CON.z1], [-0.27, CON.y, CON.z1], [-0.27, CON.y, CON.z0], [-0.49, CON.y, CON.z0], 6, 16, [0, 0, 0.5, 1])
  cg.quad([0.27, CON.y, CON.z1], [0.49, CON.y, CON.z1], [0.49, CON.y, CON.z0], [0.27, CON.y, CON.z0], 6, 16, [0.5, 0, 1, 1])
  const conMat = interior(new MeshStandardMaterial({ roughness: 0.66 }), { spec: 0.4 }); add(cg.build(), conMat, 'consoles')

  // live drums and lamps
  const lg = new Builder(); lg.col(1); lg.at(PM)
  const Q = (id, x, y, w, h, pw, ph, d = 0.0012) => { const uv = live.slot(id, pw, ph); lg.quad([x - w / 2, -y - h / 2, d], [x + w / 2, -y - h / 2, d], [x + w / 2, -y + h / 2, d], [x - w / 2, -y + h / 2, d], 2, 1, uv) }
  lg.glow = 1; Q('ann', ANN.x, ANN.y, ANN.w, ANN.h, 560, 520); for (let i = 0; i < 3; i++) Q('gear' + i, GEARLT.x + (i - 1) * GEARLT.pitch * (i === 1 ? 0 : 1), GEARLT.y + (i === 1 ? 0 : 0.021), 0.017, 0.017, 64, 64)
  lg.glow = 0
  TDI.win.forEach((dy, i) => Q('tdi' + i, TDI.x, TDI.y + dy, TDI.ww, TDI.wh, 420, 119))
  for (const g of GAUGES) if (g.drum) Q(g.id, g.x, g.y + g.drum.dy, g.drum.w, g.drum.h, Math.round(g.drum.w * 4600), Math.round(g.drum.h * 4600))
  Q('nm', HSI.x - 0.0542, HSI.y - 0.053, 0.0235, 0.0098, 110, 46); Q('brg', HSI.x + 0.0542, HSI.y - 0.053, 0.0205, 0.0098, 96, 46)
  const liveMat = interior(new MeshStandardMaterial({ map: live.tex, roughness: 0.5 }), { glow }); add(lg.build(), liveMat, 'live')

  // attitude ball: flattened towards the pilot so it stays inside its case
  const constAO = (g, v = 0.4) => { const N = g.attributes.position.count; g.setAttribute('aAO', new BufferAttribute(new Float32Array(N).fill(v), 1)); g.setAttribute('aGlow', new BufferAttribute(new Float32Array(N), 1)); return g }
  const ballBase = onPanel(ADI.x, ADI.y, -0.0135).multiply(new Matrix4().makeScale(1, 1, 0.35)), ballM = new Matrix4()
  const ballMat = interior(new MeshStandardMaterial({ roughness: 0.6 }), { local: ballM })
  const ball = add(constAO(new SphereGeometry(0.0655, 48, 32).rotateY(-Math.PI / 2)), ballMat, 'attitude'); ball.matrixAutoUpdate = false; ball.matrix = ballM
  const cardBase = onPanel(HSI.x, HSI.y, 0.0022), cardM = new Matrix4()
  const cardMat = interior(new MeshStandardMaterial({ roughness: 0.6 }), { local: cardM })
  const card = add(constAO(new CircleGeometry(HSI.r * 0.955, 56)), cardMat, 'compass'); card.matrixAutoUpdate = false; card.matrix = cardM

  // moving controls
  const mover = (part, name) => { const m = new Matrix4(), o = add(part.geo, interior(paint({ roughness: 0.4, metalness: 0.1 }), { local: m }), name); o.matrixAutoUpdate = false; o.matrix = m; return { m, pivot: part.pivot } }
  const st = mover(stick(), 'stick'), thL = mover(throttle(-0.4085), 'throttle-left'), thR = mover(throttle(-0.3525), 'throttle-right')

  const gearM = new Matrix4(), gearO = add(gearHandle(), interior(paint({ roughness: 0.35 }), { local: gearM }), 'gear-handle'); gearO.matrixAutoUpdate = false; gearO.matrix = gearM

  // needles
  const G = Object.fromEntries(GAUGES.map(g => [g.id, g])), needles = []
  const N = (id, len, w, col, fn, d = 0.0034) => needles.push({ g: typeof id === 'string' ? G[id] : id, len, w, col, fn, d, a: null, v: 0 })
  const W = 0xe9e6da, A = 0xe08a2a
  N('ias', 0.83, 0.075, W, v => v.keas); N('ias', 0.55, 0.05, A, v => v.machAsKeas, 0.0026); N('aoa', 0.82, 0.09, W, v => v.alpha)
  N('cit', 0.8, 0.1, W, v => v.cit); N('spike', 0.8, 0.1, W, v => v.spike0); N('spike', 0.62, 0.1, A, v => v.spike1, 0.0026); N('byp', 0.8, 0.1, W, v => v.byp0); N('byp', 0.62, 0.1, A, v => v.byp1, 0.0026)
  N('g', 0.8, 0.1, W, v => v.g); N('cip', 0.8, 0.1, W, v => v.cip); N('alt', 0.84, 0.075, W, v => v.altFt / 100 % 10); N('vsi', 0.82, 0.075, W, v => v.vs)
  for (const i of [0, 1]) { N('rpm' + i, 0.8, 0.11, W, v => v.rpm[i]); N('egt' + i, 0.8, 0.11, W, v => v.egt[i]); N('noz' + i, 0.8, 0.11, W, v => v.noz[i]); N('ff' + i, 0.8, 0.11, W, v => v.ff[i]) }
  N('fuel', 0.82, 0.075, W, v => v.fuel); N('cg', 0.8, 0.1, W, v => v.cg); N('hyd', 0.8, 0.1, W, v => v.hyd[0]); N('hyd', 0.62, 0.1, A, v => v.hyd[1], 0.0026); N('oil', 0.8, 0.1, W, v => v.oil[0]); N('oil', 0.62, 0.1, A, v => v.oil[1], 0.0026)
  const raw = f => ({ raw: f }) // direct angle in radians
  N('clock', 0.5, 0.12, W, raw(v => v.hour / 12 * 6.28319), 0.003); N('clock', 0.8, 0.09, W, raw(v => v.minute / 60 * 6.28319), 0.0036)
  N({ x: HSI.x, y: HSI.y, r: HSI.r }, 0.74, 0.045, A, raw(v => v.relBrg), 0.0036)
  // bars and pointers that translate: bank index, localizer and glideslope
  const special = needles.length
  const inst = new InstancedMesh(needleGeo(), interior(new MeshStandardMaterial({ roughness: 0.55 })), special + 3)
  inst.name = 'needles'; inst.frustumCulled = false; root.add(inst)
  const col = new Color(); needles.forEach((n, i) => inst.setColorAt(i, col.set(n.col)))
  inst.setColorAt(special, col.set(0xe0561f)); inst.setColorAt(special + 1, col.set(0xe8b23a)); inst.setColorAt(special + 2, col.set(0xe8b23a))

  const gm = glass(), pane = add(gm.g, gm.mat, 'glass'); pane.renderOrder = 5

  const paintSheets = () => {
    for (const [m, f] of [[panelMat, staticSheet], [conMat, consoleSheet], [ballMat, ballSheet], [cardMat, cardSheet]]) {
      const had = m.map; m.map = f(); had?.dispose(); if (!had) m.needsUpdate = true
      renderer?.initTexture?.(m.map)
    }
    live.last = {}
  }
  fontsReady.then(paintSheets)

  // ---------------------------------------------------------------- update
  const V = { keas: 0, machAsKeas: 0, alpha: 0, cit: 0, spike0: 0, spike1: 0, byp0: 0, byp1: 0, g: 1, cip: 14.7, altFt: 0, vs: 0, rpm: [0, 0], egt: [0, 0], noz: [0, 0], ff: [0, 0], fuel: 0, cg: 20, hyd: [0, 0], oil: [0, 0], hour: 0, minute: 0, relBrg: 0 }
  const M1 = new Matrix4(), M2 = new Matrix4(), sc = new Vector3(), sun = new Vector3(), qi = new Quaternion(), e = new Vector3(), n = new Vector3(), up = new Vector3()
  let acc = 1, navAt = 0, brg = 0, dst = 0, loc = 0, gs = 0, ils = false, thr = 0, roll = 0, pitch = 0, tick = 0
  const has = (w, re) => w.some(x => re.test(typeof x === 'string' ? x : x?.text ?? x?.id ?? ''))

  function lights(ctx, s) {
    const sky = ctx.sky, sd = sky?.sunDirection, ld = sky?.lightDir ?? sd, exposure = sky?.exposure || 10
    let elev = 0.6
    if (sd) { enuBasis(s.lat, s.lon, e, n, up); elev = sd.dot(up); sun.copy(ld).applyQuaternion(qi.copy(s.quaternion).invert()); uniforms.uCkSun.value.copy(sun) }
    const day = smooth(-0.1, 0.12, elev), flood = 1 - smooth(-0.07, 0.07, elev), fl = sky?.flash ?? 0
    uniforms.uCkFlood.value.set(1, 0.55, 0.23).multiplyScalar(0.85 * flood / exposure)
    uniforms.uCkFill.value.set(0.93, 0.97, 1.05).multiplyScalar((1.7 * day + 0.014 + fl * 0.3) / exposure)
    glow.value = (0.95 - 0.5 * flood) / exposure * 1.6; floodGlow.value = 1.5 * flood / exposure
    const g = gm.mat.uniforms
    g.uSky.value.set(0.75, 0.88, 1.05).multiplyScalar((0.9 * day + 0.01) / exposure); g.uSunL.value = 10 / exposure * smooth(-0.02, 0.05, elev) * 1.2; g.uWarm.value.set(1, 0.55, 0.23).multiplyScalar(0.012 * flood * 10 / exposure)
  }

  function readNav(ctx, s) {
    const nav = ctx.flight?.nav
    if (nav?.bearing != null && Number.isFinite(nav.distance)) { brg = nav.bearing; dst = nav.distance; ils = nav.ils === true || typeof nav.ils === 'object'; loc = nav.localizer ?? nav.ils?.loc ?? 0; gs = nav.glideslope ?? nav.ils?.gs ?? 0; return }
    ils = false; let best = Infinity
    for (const r of ctx.airfields?.runways ?? []) { const g = greatCircle(s.lat, s.lon, r.lat, r.lon); if (g.distance < best) { best = g.distance; brg = g.bearing } }
    dst = best
  }

  function digits(s) {
    const ws = s.warnings ?? [], L = s.lights ?? {}, E0 = s.engines[0], E1 = s.engines[1]
    const p = (v, w, d = 0) => { v = Math.max(0, v); return (d ? v.toFixed(d) : String(Math.round(v))).padStart(w, d ? '0' : '0').slice(-w) }
    live.drum('tdi0', p(s.keas, 3)); live.drum('tdi1', p(Math.round(V.altFt / 50) * 50, 5), { dim: 2 }); live.drum('tdi2', p(s.mach, 4, 2), { dim: 1 })
    live.drum('alt', p(Math.round(V.altFt / 20) * 20, 5), { dim: 2, size: 0.78 }); live.drum('fuel', p(Math.round(s.fuel * LB / 100) * 100, 5), { dim: 2, size: 0.78 })
    for (const i of [0, 1]) { live.drum('egt' + i, p(V.egt[i], 3)); live.drum('ff' + i, p(V.ff[i], 4, 1)) }
    live.drum('nm', dst < Infinity ? p(Math.min(999, dst / 1852), dst < 99e3 * 1.852 ? 4 : 3, dst < 99e3 * 1.852 ? 1 : 0) : '---'); live.drum('brg', p((brg % 360 + 360) % 360, 3))
    const on = [E0.unstart > 0.05, ws.length > 0 && tick % 8 < 5, E1.unstart > 0.05,
      s.stalled || s.alpha > 14 || has(ws, /alpha|stall/i), has(ws, /terrain|pull|ground|sink/i), s.keas > 450 || has(ws, /speed|keas|q lim/i),
      V.cit > 427 || has(ws, /cit|inlet temp/i), s.fuel * LB < 6000 || has(ws, /fuel/i), has(ws, /skin|heat|temp/i),
      E0.burner > 0.05, !!s.autopilot?.enabled, E1.burner > 0.05, s.brakes > 0.05, s.chute > 0.02, !!L.landing]
    on.forEach((v, i) => live.lamp(i, !!v, ANN.cols, ANN.rows))
    const gst = Math.abs(s.gear - s.gearTarget) > 0.01 ? 2 : s.gear > 0.98 ? 1 : 0
    for (let i = 0; i < 3; i++) {
      const id = 'gear' + i
      if (live.last[id] === gst) continue
      live.last[id] = gst; live.dirty = true
      const q = live.slots[id], c = live.c; c.fillStyle = '#000'; c.fillRect(q.x, q.y, q.w, q.h)
      const g = c.createRadialGradient(q.x + 32, q.y + 30, 2, q.x + 32, q.y + 32, 28), cc = [['#22231f', '#0c0d0b'], ['#9be07a', '#2f6b26'], ['#ff6b4a', '#7c1408']][gst]; g.addColorStop(0, cc[0]); g.addColorStop(1, cc[1])
      c.fillStyle = g; c.beginPath(); c.arc(q.x + 32, q.y + 32, 26, 0, 7); c.fill()
    }
    live.flush()
  }

  function update(ctx) {
    const s = ctx.state, dt = Math.min(0.1, ctx.realDt ?? ctx.dt ?? 0.016)
    lights(ctx, s)
    if ((navAt -= dt) <= 0) { navAt = 0.25; readNav(ctx, s) }
    const k = 1 - Math.exp(-dt * 9), lag = (key, v) => { V[key] += (v - V[key]) * k }, lagA = (key, i, v) => { V[key][i] += (v - V[key][i]) * k }
    const pst = s.mach > 0.08 ? s.dynamicPressure / (0.7 * s.mach * s.mach) : 101325 * Math.exp(-s.altitude / 7600)
    const Mi = s.mach
    V.altFt = s.altitude * FT; lag('keas', s.keas); lag('machAsKeas', clamp(s.mach / 3.6, 0, 1) * 500); lag('alpha', s.onGround && s.keas < 40 ? 0 : s.alpha); lag('cit', s.tit - 273.15); lag('g', s.gLoad); lag('vs', s.verticalSpeed * FT * 60 / 1000)
    lag('cip', clamp((Number.isFinite(pst) ? pst : 101325) * Math.pow(1 + 0.2 * Mi * Mi, 3.5) * (1 - 0.3 * clamp((Mi - 1) / 2.2, 0, 1)) / 6894.8, 0, 30)); lag('fuel', s.fuel * LB / 1000); lag('cg', s.cg * 100)
    for (const i of [0, 1]) {
      const E = s.engines[i], n1 = E.n1 > 2 ? E.n1 / 100 : E.n1
      V[i ? 'spike1' : 'spike0'] += (E.spike * 26 - V[i ? 'spike1' : 'spike0']) * k; V[i ? 'byp1' : 'byp0'] += (E.bypass * 100 - V[i ? 'byp1' : 'byp0']) * k
      lagA('rpm', i, n1 * 100); lagA('egt', i, E.egt > 1400 ? E.egt - 273 : E.egt); lagA('ff', i, E.fuelFlow * LB * 3.6)
      lagA('noz', i, E.running === false ? 90 : E.burner > 0.02 ? 30 + 65 * E.burner : clamp(85 - n1 * 78, 6, 85)); lagA('hyd', i, n1 > 0.2 ? 3.3 + i * 0.05 : 0); lagA('oil', i, clamp(n1 * 55, 0, 58))
    }
    const sd = ctx.sky?.date; const now = sd instanceof Date ? sd.getTime() / 1000 : Date.now() / 1000, solar = ((now / 3600) % 24 + s.lon / 15 + 24) % 24
    V.hour = solar % 12; V.minute = solar * 60 % 60
    let rb = (brg - s.heading + 540) % 360 - 180; V.relBrg = rb * DEG

    needles.forEach((nd, i) => {
      const g = nd.g, a = nd.fn.raw ? nd.fn.raw(V) : angleOf(g, nd.fn(V))
      if (nd.a !== null && Math.abs(a - nd.a) < 0.0006) return
      nd.a = a
      M1.makeRotationZ(-a); sc.set(g.r * nd.w, g.r * nd.len, 0.0007)
      M2.copy(PM).multiply(M1.setPosition(g.x, -g.y, nd.d)).scale(sc); inst.setMatrixAt(i, M2); inst.instanceMatrix.needsUpdate = true
    })
    // bank index rides the rim; course bars only when the beam is valid
    const br = -s.bank * DEG, R = ADI.r * 0.82
    M1.makeRotationZ(br).setPosition(ADI.x - Math.sin(br) * R, -ADI.y + Math.cos(br) * R, 0.0118); inst.setMatrixAt(special, M2.copy(PM).multiply(M1).scale(sc.set(0.007, 0.0075, 0.0006)))
    const bar = (i, x, y, rot, len) => { M1.makeRotationZ(rot).setPosition(x, y, 0.0124); inst.setMatrixAt(i, M2.copy(PM).multiply(M1).scale(sc.set(ils ? 0.0016 : 0, ils ? len : 0, 0.0005))) }
    bar(special + 1, ADI.x + clamp(loc, -1.1, 1.1) * 0.03, -ADI.y - 0.012, 0, 0.034); bar(special + 2, ADI.x - 0.012, -ADI.y + clamp(gs, -1.1, 1.1) * 0.03, -Math.PI / 2, 0.034)
    gearM.copy(PM).multiply(M1.makeTranslation(-0.386, -(0.196 + s.gear * 0.062), 0))
    inst.instanceMatrix.needsUpdate = true

    // ball: pitch about the wing axis, then bank about the line of sight
    M1.makeRotationZ(s.bank * DEG).multiply(M2.makeRotationX(s.pitch * DEG)); ballM.copy(ballBase).multiply(M1)
    cardM.copy(cardBase).multiply(M1.makeRotationZ(s.heading * DEG))

    // stick follows the elevons, throttles the lever
    const ks = 1 - Math.exp(-dt * 14), eL = s.elevon.left, eR = s.elevon.right
    pitch += (clamp((eL + eR) / 2, -1, 1) - pitch) * ks; roll += (clamp((eR - eL) / 2, -1, 1) - roll) * ks; thr += (clamp(s.throttle, 0, 1) - thr) * ks
    st.m.makeRotationX(pitch * 0.13).premultiply(M1.makeRotationZ(-roll * 0.16)).setPosition(st.pivot)
    for (const t of [thL, thR]) t.m.makeRotationX(0.5 - thr * 1.02).setPosition(t.pivot)

    if ((acc += dt) >= 1 / 25) { acc = 0; tick++; digits(s) }
  }
  return { group, update, eye: root.position, repaint: paintSheets, live }
}
