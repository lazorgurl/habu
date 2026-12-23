// Weather state: presets, multi-second transitions, wind, gusts, turbulence, wetness, lightning timing.
import { Vector3 } from 'three'
import { enuBasis } from '../core/geo.js'

// Four cloud slots, always the same roles so presets can be interpolated:
//   low (stratus/cumulus), tall (cumulus/cumulonimbus), high (cirrus), ground (fog, or rain shafts under a storm)
// [coverage, base m AGL (MSL for high), thickness m, density, shape, detail, weatherExponent, bias, filterWidth]
const OFF_GROUND = [0, 0, 260, 0.02, 0.2, 0, 1, 0.5, 1]
const P = [
  { name: 'clear', label: 'Clear', low: [0, 1300, 600, 0.2, 1, 1, 1, 0.35, 0.6], tall: [0, 1300, 1100, 0.2, 1, 1, 1, 0.35, 0.6], high: [0.2, 8800, 500, 0.0022, 0.5, 0, 1, 0.35, 0.5], ground: OFF_GROUND,
    haze: 0.003, hazeH: 1.6, rain: 0, wind: 3, gust: 0.15, turb: 0.03, jet: 38, lightning: 0, temp: 15 },
  { name: 'scattered', label: 'Scattered cumulus', low: [0.25, 1250, 650, 0.2, 1, 1, 1, 0.35, 0.6], tall: [0.27, 1300, 1250, 0.2, 1, 1, 1, 0.35, 0.6], high: [0.16, 8800, 500, 0.002, 0.5, 0, 1, 0.35, 0.5], ground: OFF_GROUND,
    haze: 0.005, hazeH: 1.5, rain: 0, wind: 6, gust: 0.25, turb: 0.12, jet: 42, lightning: 0, temp: 15 },
  { name: 'broken', label: 'Broken', low: [0.4, 1050, 750, 0.2, 1, 1, 1, 0.35, 0.6], tall: [0.4, 1150, 1700, 0.2, 1, 1, 1, 0.35, 0.6], high: [0.32, 8600, 600, 0.0028, 0.5, 0, 1, 0.35, 0.5], ground: OFF_GROUND,
    haze: 0.008, hazeH: 1.4, rain: 0, wind: 9, gust: 0.35, turb: 0.2, jet: 48, lightning: 0, temp: 12 },
  { name: 'overcast', label: 'Overcast', low: [0.86, 850, 900, 0.14, 0.75, 0.7, 0.8, 0.45, 0.75], tall: [0.46, 950, 1500, 0.16, 1, 1, 1, 0.35, 0.6], high: [0.3, 8600, 600, 0.0028, 0.5, 0, 1, 0.35, 0.5], ground: OFF_GROUND,
    haze: 0.02, hazeH: 1.1, rain: 0, wind: 8, gust: 0.25, turb: 0.14, jet: 50, lightning: 0, temp: 8 },
  { name: 'storm', label: 'Thunderstorm', low: [0.78, 700, 1000, 0.2, 0.9, 0.8, 0.8, 0.45, 0.7], tall: [0.6, 850, 8400, 0.24, 1, 1, 1.1, 0.3, 0.5], high: [0.5, 9600, 900, 0.006, 0.45, 0, 1, 0.35, 0.6], ground: [0.56, 0, 800, 0.0017, 0.25, 0, 2, 1, 0.3],
    haze: 0.34, hazeH: 0.9, rain: 1, wind: 16, gust: 0.7, turb: 0.75, jet: 58, lightning: 1, temp: 12 },
  { name: 'cirrus', label: 'High cirrus', low: [0, 1300, 600, 0.2, 1, 1, 1, 0.35, 0.6], tall: [0, 1300, 1100, 0.2, 1, 1, 1, 0.35, 0.6], high: [0.5, 8800, 900, 0.0042, 0.55, 0, 1, 0.35, 0.6], ground: OFF_GROUND,
    haze: 0.004, hazeH: 1.5, rain: 0, wind: 5, gust: 0.2, turb: 0.05, jet: 60, lightning: 0, temp: 12 },
  { name: 'fog', label: 'Dawn fog', low: [0, 1300, 600, 0.2, 1, 1, 1, 0.35, 0.6], tall: [0, 1300, 1100, 0.2, 1, 1, 1, 0.35, 0.6], high: [0.3, 8800, 600, 0.0028, 0.5, 0, 1, 0.35, 0.5], ground: [0.9, 0, 230, 0.03, 0.35, 0, 0.7, 0.4, 1],
    haze: 0.05, hazeH: 0.35, rain: 0, wind: 1.5, gust: 0.05, turb: 0.02, jet: 36, lightning: 0, temp: 6 },
  { name: 'snow', label: 'Snow', low: [0.84, 650, 1000, 0.13, 0.75, 0.6, 0.8, 0.45, 0.75], tall: [0.45, 800, 1900, 0.15, 1, 1, 1, 0.35, 0.6], high: [0.35, 8400, 600, 0.0028, 0.5, 0, 1, 0.35, 0.5], ground: [0.55, 0, 650, 0.0035, 0.25, 0, 1.2, 1, 0.6],
    haze: 0.12, hazeH: 0.8, rain: 0.75, wind: 8, gust: 0.35, turb: 0.25, jet: 50, lightning: 0, temp: -6 }
]
export const SLOTS = ['low', 'tall', 'high', 'ground']
const NUM = ['haze', 'hazeH', 'rain', 'wind', 'gust', 'turb', 'jet', 'lightning', 'temp']
class Preset { constructor(p) { Object.assign(this, p) } toString() { return this.name } }
export const PRESETS = P.map(p => new Preset(p))

const e = new Vector3(), n = new Vector3(), u = new Vector3()
const smooth = x => x * x * (3 - 2 * x)

export class Weather {
  constructor() {
    this.preset = PRESETS[1]
    this.cur = clone(this.preset); this.from = clone(this.preset)
    this.t = 1; this.duration = 9
    this.time = 0; this.wet = 0; this.gustF = 0
    this.flash = 0; this.flashPos = new Vector3() /* ECEF */; this.bolt = 0; this.strikes = 0
    this.nextStrike = 3; this.strokes = []; this.thunder = []; this.listeners = new Set()
    this.wind = { east: 0, north: 0 }
    this.turbulence = 0; this.snow = 0
    this.rng = mulberry(7)
  }
  set(name, { immediate = false } = {}) {
    const p = PRESETS.find(q => q.name === String(name?.name ?? name))
    if (!p) { console.warn(`[sky] unknown weather "${name}"`); return }
    copy(this.from, this.cur); this.preset = p
    this.t = immediate ? 1 : 0
    if (immediate) { copy(this.cur, p); this.wet = p.temp > 1 ? Math.min(1, p.rain * 1.1) : 0; this.nextStrike = 1.5 }
  }
  // Jump to the end of a running transition (after a cut there is nothing on screen to blend from).
  finish() { if (this.t < 1) this.set(this.preset, { immediate: true }) }
  update(dt, cameraECEF, geo, density) {
    this.time += dt
    const c = this.cur, p = this.preset
    if (this.t < 1) {
      this.t = Math.min(1, this.t + dt / this.duration)
      const k = smooth(this.t)
      for (const key of NUM) c[key] = this.from[key] + (p[key] - this.from[key]) * k
      for (const s of SLOTS) {
        const a = this.from[s], b = p[s], o = c[s]
        // A slot that is absent on one side takes the other's geometry, so clouds grow in place instead of sliding.
        const ga = a[0] > 0.001 ? a : b, gb = b[0] > 0.001 ? b : a
        o[0] = a[0] + (b[0] - a[0]) * k
        for (let i = 1; i < 9; i++) o[i] = ga[i] + (gb[i] - ga[i]) * k
      }
    }
    const surfaceT = c.temp
    const raining = c.rain * (surfaceT > 1 ? 1 : 0)
    this.wet += ((raining > 0.05 ? Math.min(1, raining * 1.15) : 0) - this.wet) * (1 - Math.exp(-dt / (raining > 0.05 ? 14 : 60)))
    // precipitation phase at the camera (6.5 K/km)
    const tHere = surfaceT - Math.max(0, geo.h) * 0.0065
    this.snow = 1 - Math.min(1, Math.max(0, (tHere + 0.5) / 2.5))
    // gusts: three incommensurate sines, 0..1
    const t = this.time
    this.gustF = c.gust * (0.5 + 0.22 * Math.sin(t * 0.73) + 0.17 * Math.sin(t * 1.91 + 1.3) + 0.11 * Math.sin(t * 4.7 + 4))
    const h = Math.max(0, geo.h)
    const top = Math.max(c.low[0] > 0.02 ? c.low[1] + c.low[2] : 0, c.tall[0] > 0.02 ? c.tall[1] + c.tall[2] : 1500)
    const within = 1 - Math.min(1, Math.max(0, (h - top) / 1800))
    const jet = Math.exp(-(((h - 11000) / 2600) ** 2)) * 0.1 * (c.jet / 45)
    this.turbulence = Math.min(1, c.turb * within * (0.55 + 0.45 * this.gustF / Math.max(c.gust, 0.01)) + Math.min(0.35, density * 9) * within + jet + 0.008)
    this.updateLightning(dt, cameraECEF, geo)
  }
  windAt(alt) {
    const c = this.cur, h = Math.max(0, alt)
    const surface = c.wind * (1 + this.gustF * 0.8) * Math.min(1.8, 0.75 + 0.35 * Math.pow(h / 300, 0.4)) * Math.exp(-(((h - 1500) / 9000) ** 2) * (h > 1500 ? 1 : 0))
    const jet = c.jet * Math.exp(-(((h - 11000) / (h > 11000 ? 3600 : 4300)) ** 2))
    const strat = 7 * Math.min(1, Math.max(0, (h - 15000) / 6000))
    // surface wind blows from ~240 deg; the jet from ~265, meandering slowly
    const a = 0.52, b = 0.09 + 0.12 * Math.sin(this.time * 0.004)
    this.wind.east = surface * Math.cos(a) + jet * Math.cos(b) - strat
    this.wind.north = surface * Math.sin(a) + jet * Math.sin(b)
    return this.wind
  }
  updateLightning(dt, cam, geo) {
    const c = this.cur, r = this.rng
    this.bolt = Math.max(0, this.bolt - dt * 5)
    if (c.lightning > 0.3 && (this.nextStrike -= dt) <= 0) this.strike(cam, geo)
    let f = 0
    for (let i = this.strokes.length - 1; i >= 0; i--) {
      const s = this.strokes[i]; s.t += dt
      if (s.t > 0) f += s.a * Math.min(1, s.t / 0.012) * Math.exp(-s.t / s.d)
      if (s.t > 0 && !s.seen) { s.seen = true; if (s.ground) this.bolt = 1 }
      if (s.t > s.d * 7) this.strokes.splice(i, 1)
    }
    this.flash = Math.min(1.5, f)
    for (let i = this.thunder.length - 1; i >= 0; i--) {
      const th = this.thunder[i]
      if ((th.t -= dt) <= 0) { this.thunder.splice(i, 1); for (const fn of this.listeners) fn(th.d, th.delay) }
    }
  }
  // opts.distance (m), opts.bearing (rad): forced strike for tests
  strike(cam, geo, opts = {}) {
    const r = this.rng, c = this.cur
    enuBasis(geo.lat, geo.lon, e, n, u)
    const d = opts.distance ?? 1800 + 15000 * r() ** 1.5, b = opts.bearing ?? r() * Math.PI * 2
    const base = c.low[1] + (this.ground ?? 0)
    const hc = base + 500 + r() * Math.min(2600, c.tall[2] * 0.4)
    this.base = base; this.flashHeight = hc
    this.flashPos.copy(cam).addScaledVector(e, Math.sin(b) * d).addScaledVector(n, Math.cos(b) * d).addScaledVector(u, hc - geo.h - d * d / 12.74e6)
    const ground = opts.ground ?? r() < 0.55
    const k = 2 + Math.floor(r() * 3)
    let t = 0
    for (let i = 0; i < k; i++) { this.strokes.push({ t: -t, a: (i ? 0.45 : 0.9) + r() * 0.4, d: 0.05 + r() * 0.09, ground }); t += 0.05 + r() * 0.13 }
    this.strikes++
    this.thunder.push({ t: d / 340, d, delay: d / 340 })
    this.nextStrike = 2.5 + r() * 9
  }
}
function clone(p) { const o = {}; copy(o, p); return o }
function copy(o, p) { for (const k of NUM) o[k] = p[k]; for (const s of SLOTS) { o[s] ??= new Array(9); for (let i = 0; i < 9; i++) o[s][i] = p[s][i] } }
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 } }
