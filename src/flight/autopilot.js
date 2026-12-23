// Autopilot and autothrottle. Outputs flight-path angle, bank and throttle targets for control.js at 20 Hz.
// HOLD: altitude, heading, Mach. CLIMB: take-off, 400 KEAS / M0.90 to FL330, dive through Mach 1, 450 KEAS, M3.2 at 80,000 ft.
// LAND: descent, circle-to-gate, 3 degree approach, flare, chute, stop.
import { KT, RHO0, atmosphere } from './atmosphere.js'
import { DEG, G0, SPEC, inducedFactor } from './model.js'
import { GLIDE, alongOf, approachKeas, crossOf, surfaceOf } from './nav.js'

const clamp = (x, a, b) => x < a ? a : x > b ? b : x
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a))
export const AP_DT = 1 / 20
const FL800 = 24384, FL330 = 10058
const _a = {}

export function createAutopilot(navSystem, heightAt = () => 0) {
  return {
    mode: '', phase: '', enabled: false, altitude: 0, heading: 0, mach: 0, thrFilter: 0, sep: 0, side: 1, override: 0, message: null, gate: 21000, floor: -1e9, look: 0,
    engage(mode, b, throttle) {
      if (mode === 'LAND' && !navSystem.ends.length) return
      this.mode = mode; this.enabled = true; this.thrFilter = throttle
      this.sep = 0
      this.altitude = Math.max(b.h + b.vs * clamp(b.V / 60, 4, 12), b.h - b.agl + 150); this.heading = b.psi; this.mach = clamp(b.mach, 0.3, 3.2)
      this.phase = mode === 'CLIMB' ? (b.wow ? 'TAKEOFF' : b.mach > 1.22 ? 'SUPERSONIC' : b.h > FL330 - 200 && b.mach > 0.85 ? 'DASH' : 'SUBSONIC') : mode === 'LAND' ? 'DESCENT' : ''
      if (mode === 'LAND') {
        navSystem.locked = navSystem.current
        planArrival(this, b, navSystem, heightAt); this.floor = -1e9; this.look = 0
        this.idle = this.final = this.down = false; this.cruise = this.altitude; this.cruiseMach = this.mach
      } else navSystem.locked = null
    },
    disengage(control) {
      this.enabled = false; this.mode = this.phase = ''; navSystem.locked = null
      control.gammaCmd = control.phiCmd = control.thetaCmd = null
    },
    update(b, control, act, stick) { run(this, b, control, act, stick, navSystem, heightAt) }
  }
}

// KEAS schedule of the supersonic climb: 450 to M2.6, then easing off so that M3.2 meets FL800 at 350.
// (The manual's 10 KEAS per 0.1 Mach gives 390 KEAS at M3.2, about 75,000 ft; this ends at the requested cruise point.)
const climbKeas = m => m < 2.6 ? 450 : 450 - (m - 2.6) * 166
function climbSpeed(h, phase) {
  const atm = atmosphere(h, _a), k = Math.sqrt(RHO0 / atm.rho) * KT
  if (phase === 'SUBSONIC') return Math.min(400 * k, 0.9 * atm.a)
  let m = 450 * k / atm.a
  for (let i = 0; i < 5 && m > 2.6; i++) m += (climbKeas(m) * k / atm.a - m) * 0.6
  return Math.min(m, 3.2) * atm.a
}

function throttleFor(b, need) {                               // total thrust (N) -> lever position
  const r = b.ratings[0], F = need / 2
  if (!(r.max > 0)) return 0
  if (F <= r.mil) return 0.8 * Math.pow(clamp((F - r.idle) / (r.mil - r.idle), 0, 1), 0.8)
  return 0.8 + 0.2 * clamp((F - r.mil) / (r.max - r.mil), 0, 1)
}

// Terrain height at (s before the threshold, x right of the centreline) of a runway end.
function terrainAt(e, s, x, heightAt) {
  const h = e.heading * DEG, n = -s * Math.cos(h) - x * Math.sin(h), w = -s * Math.sin(h) + x * Math.cos(h)
  return heightAt(e.lat + n / 111200, e.lon + w / (111200 * Math.cos(e.lat * DEG)))
}
const CLEAR = 320                                            // metres kept above terrain until established

// Pick the runway end, the side and the length of final that keep the holding circle and the glidepath off the hills.
function planArrival(ap, b, navSystem, heightAt) {
  const near = navSystem.current, V = 170, R = V * V / (G0 * Math.tan(27 * DEG)) * 1.12 + 1200
  const lined = -alongOf(near, b) > 1500 && Math.abs(crossOf(near, b)) < -alongOf(near, b) * 0.12 && Math.abs(wrap(b.psi - near.heading * DEG)) < 0.5
  let best = Infinity
  for (const e of navSystem.ends) {
    if (e.airport !== near.airport || (e !== near && e.length < near.length * 0.8)) continue
    let bad = 0
    for (let s = 1500; s < 21000; s += 600) bad = Math.max(bad, 90 - (Math.tan(GLIDE) * (s + 330) + e.elevation - terrainAt(e, s, 0, heightAt)))
    const own = crossOf(e, b) >= 0 ? 1 : -1
    for (const side of [own, -own]) for (let gate = 21000; gate <= 39000; gate += 6000) {
      let top = -1e9
      for (let a = 0; a < 16; a++) top = Math.max(top, terrainAt(e, gate + R * Math.sin(a * Math.PI / 8), side * R + R * Math.cos(a * Math.PI / 8), heightAt))
      const hold = Math.max(1120, top + CLEAR - e.elevation), high = Math.max(0, hold - Math.tan(GLIDE) * (gate + 330) - 250)
      const score = Math.max(0, bad) * 1000 + high * 200 + (gate - 21000) + (side === own ? 0 : 9000) + (e === near ? (lined ? -50000 : 0) : 15000)
      if (score < best) { best = score; navSystem.locked = e; ap.side = side; ap.gate = gate }
    }
  }
}

function run(ap, b, c, act, stick, navSystem, heightAt) {
  if (!ap.enabled) return
  const dt = AP_DT, V = Math.max(b.V, 40), W = b.mass * G0
  // Control-wheel steering: the keys fly the aircraft, letting go captures what you were doing.
  if (stick.pitch !== 0) ap.pitchHand = 1.2; else if (ap.pitchHand > 0) { ap.pitchHand -= dt; if (ap.pitchHand <= 0) ap.altitude = b.h + b.vs * clamp(V / 60, 4, 12) }
  if (stick.roll !== 0) ap.rollHand = 1.0; else if (ap.rollHand > 0) { ap.rollHand -= dt; if (ap.rollHand <= 0) ap.heading = b.psi }
  // Drag as it would be in 1 g flight, so our own manoeuvring never feeds back into the energy balance.
  const qS = Math.max(1e5, b.qbar * SPEC.S), cl1 = b.mass * b.gn * Math.cos(b.gamma) / qS, cl = b.lift / qS
  const drag = Math.max(0.5 * b.drag, b.drag - qS * inducedFactor(b.mach) * (cl * cl - cl1 * cl1))
  const sep = (b.thrust - drag) / W
  ap.sep += (sep - ap.sep) * dt * 0.8

  const holdAltitude = (h, climb = 40) => Math.asin(clamp((h - b.h) * clamp(24 / V, 0.05, 0.16), -climb, climb) / V)
  const holdSpeed = (v, gamma, gain = 0.09) => drag + W * Math.sin(gamma) + b.mass * clamp((v - b.V) * gain, -2.5, 2.5)
  const bankFor = (psi, max) => {
    return clamp(Math.atan(wrap(psi - b.psi) * clamp(22 / V, 0.03, 0.22) * V / G0), -max, max)
  }
  const bankMax = (b.mach > 2 ? 32 : 30) * DEG
  let gamma = c.gammaCmd ?? b.gamma, thr = ap.thrFilter, bank = bankFor(ap.heading, bankMax), slew = b.mach > 2.4 ? 0.07 : 0.2

  if (ap.mode === 'HOLD') {
    gamma = holdAltitude(ap.altitude)
    thr = throttleFor(b, holdSpeed(ap.mach * b.atm.a, b.gamma, b.mach > 2 ? 0.05 : 0.12))
    ap.phase = 'ALT HDG MACH'
  } else if (ap.mode === 'CLIMB') {
    thr = 1; slew = 0.5
    if (ap.phase === 'TAKEOFF') {
      act.parking = false; act.brake = 0; bank = 0
      const vr = 178 * Math.sqrt(b.mass / 54000)
      if (b.wow) { c.thetaCmd = b.keas > vr ? 10 * DEG : null; gamma = 6 * DEG } else {
        c.thetaCmd = null; gamma = (b.agl < 90 ? 6 : 4.5) * DEG
        if (b.vs > 2.5 && b.agl > 12) act.gear = 0
        if (b.keas > 330) ap.phase = 'SUBSONIC'
      }
      ap.heading = b.wow ? b.psi : ap.heading
    } else {
      if (b.gearTarget > 0 && b.agl > 12) act.gear = 0
      if (ap.phase === 'SUBSONIC' && b.h > FL330 - 90 && b.mach > 0.86) ap.phase = 'DASH'
      if (ap.phase === 'DASH' && (b.keas > 434 || b.mach > 1.27)) ap.phase = 'SUPERSONIC'
      if (ap.phase === 'DASH') gamma = b.h < 8400 ? 0 : Math.asin(-14 / V)            // 2,750 ft/min down
      else if (ap.phase === 'SUPERSONIC' || ap.phase === 'SUBSONIC') {
        const v = climbSpeed(b.h, ap.phase), dv = (climbSpeed(b.h + 150, ap.phase) - v) / 150
        const s = (ap.sep - (v - b.V) * 0.05 / G0 * (b.V < v ? 1 : 0.8)) / Math.max(0.6, 1 + V / G0 * dv)
        const top = (ap.phase === 'SUBSONIC' ? 22 : 14) * DEG
        gamma = clamp(Math.asin(clamp(s, -0.3, 0.6)), (b.agl < 1500 && b.keas > 190 ? 2.5 : -2) * DEG, top)
        if (s > Math.sin(top)) thr = Math.max(0.8, throttleFor(b, holdSpeed(v, top)))
        const cap = holdAltitude(FL800, 90)
        if (cap < gamma || b.h > FL800 - 60) gamma = cap
        if (b.h > FL800 - 250 && b.mach > 3.12) { ap.phase = 'CRUISE'; ap.altitude = FL800; ap.mach = 3.2 }
        ap.altitude = FL800
      } else if (ap.phase === 'CRUISE') {
        gamma = holdAltitude(ap.altitude, 25)
        thr = throttleFor(b, holdSpeed(3.2 * b.atm.a, b.gamma, 0.05)); slew = 0.07
      }
    }
    ap.mach = 3.2; if (ap.phase !== 'CRUISE') ap.altitude = FL800
  } else if (ap.mode === 'LAND') {
    const e = navSystem.locked, s = -alongOf(e, b), x = crossOf(e, b), hw = b.h + b.contacts[1].y - surfaceOf(e, -s)
    const rw = b.psi + wrap(e.heading * DEG - b.psi)
    const track = Math.atan2(b.vx * b.ex + b.vy * b.ey, b.vx * b.nx + b.vy * b.ny + b.vz * b.nz)
    const drift = b.gs > 30 ? wrap(track - b.psi) : 0
    const GATE = ap.gate, R = Math.max(5500, b.gs * b.gs / (G0 * Math.tan(27 * DEG)) * 1.12)
    const vApp = approachKeas(b.fuel), eas = Math.sqrt(RHO0 / b.atm.rho) * KT
    let course, dist
    // Terrain ahead along the present turn, looked at twice a second.
    if (!ap.final && --ap.look <= 0) {
      ap.look = 10; ap.floor = -1e9
      const turn = b.gs > 60 ? G0 * Math.tan(b.phi) / b.gs : 0, coslat = Math.cos(b.lat * DEG)
      let t = track, n = 0, w = 0
      for (let i = 0; i < 14; i++) {
        ap.floor = Math.max(ap.floor, heightAt(b.lat + n / 111200, b.lon + w / (111200 * coslat)) + CLEAR)
        n += Math.cos(t) * b.gs * 5; w += Math.sin(t) * b.gs * 5; t += turn * 5
      }
    }
    if (!ap.final) {
      // Fly on to a circle tangent to the centreline at the gate; keep circling while too high or too fast.
      const cx = ap.side * R, dx = x - cx, ds = s - GATE, d = Math.hypot(dx, ds)
      const beta = Math.atan2(dx, -ds)                       // bearing from the circle centre, relative to the inbound course
      course = e.heading * DEG + beta + ap.side * (Math.PI / 2 + Math.atan(2.4 * (d - R) / R))
      let arc = ap.side * (-ap.side * Math.PI / 2 - beta); arc = ((arc % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
      dist = Math.max(0, d - R) + (d > 1.6 * R ? Math.min(arc, 2.2) : arc) * R + GATE
      const hdgErr = Math.abs(wrap(e.heading * DEG - track))
      const closing = hdgErr < 25 * DEG || Math.sin(track - e.heading * DEG) * x < 0
      const low = closing && hw < Math.tan(GLIDE) * (s + 330) + 500 && b.keas < 330
      // Already established, for example from the "10 km final" start: carry straight on.
      if (s > 2500 && hdgErr < 25 * DEG && Math.abs(x) < 0.1 * s && Math.abs(hw - Math.tan(GLIDE) * (s + 330)) < 120 + s * 0.012 && b.keas < 270) ap.final = true
      if (s > 11000 && low && hdgErr < 75 * DEG && Math.abs(x) < R * (1 - Math.cos(hdgErr)) + Math.max(400, 0.02 * s)) ap.final = true
      if (s > GATE + R && s < 60000 && low && hdgErr < 60 * DEG && Math.abs(x) < (s - 13000) * 0.6 && b.h > ap.floor - CLEAR * 0.5) ap.final = true
    } else {
      dist = Math.max(0, s)
      course = rw - clamp(x / (Math.max(60, b.gs) * 11), -0.62, 0.62)
      if (s < 9000 && s > 600 && (Math.abs(x) > 700 || hw > Math.tan(GLIDE) * (s + 330) + 350)) { ap.final = false; ap.message = 'Going around' }
    }
    const psiCmd = course - drift
    bank = b.wow ? 0 : bankFor(psiCmd, (hw < 60 ? 8 : 30) * DEG)
    ap.heading = b.psi + wrap(psiCmd - b.psi)

    const profile = dist < GATE ? Math.tan(GLIDE) * (dist + 330) : clamp(1120 + (dist - GATE - (ap.final ? 0 : 12000)) * 0.069, 1120, 7600)
    const vKeas = dist < 9500 ? vApp : dist < 17000 ? 215 : dist < 34000 ? 255 : 320
    const energy = b.h + b.V * b.V / (2 * G0) - 10900
    if (!ap.idle && b.mach > 1.05) {                         // supersonic: cruise until the glide reaches the field
      ap.phase = 'CRUISE'
      gamma = holdAltitude(ap.cruise, 25); thr = throttleFor(b, holdSpeed(ap.cruiseMach * b.atm.a, b.gamma, 0.05))
      if (dist < 95000 + energy * 6.2) ap.idle = true
    } else if (hw > profile + 250 && b.mach > 0.92 || hw > profile + 900) {
      ap.phase = 'DESCENT'
      const kt = b.mach > 1.1 ? 355 : 335, v = Math.min(kt * eas, b.mach < 1 ? 0.9 * b.atm.a : 9e9)
      const dvdh = b.mach > 0.95 || kt * eas < 0.9 * b.atm.a ? v / 15000 : 0
      gamma = clamp(Math.asin(clamp((ap.sep - (v - b.V) * 0.05 / G0) / (1 + V / G0 * dvdh), -0.3, 0.05)), -11 * DEG, 0)
      gamma = Math.max(gamma, Math.min(0.12, holdAltitude(ap.floor)))
      thr = 0; slew = 0.12
    } else {
      const v = Math.min(vKeas * eas, 0.9 * b.atm.a)
      ap.phase = ap.final ? 'APPROACH' : 'DESCENT'
      const slope = ap.final && dist < GATE ? -GLIDE : 0
      const err = profile - hw
      gamma = ap.final ? slope * (err > 120 ? 0 : 1) + clamp(err / Math.max(500, V * 7), -0.05, 0.05) : holdAltitude(Math.max(ap.floor, Math.min(b.h, profile + e.elevation - b.contacts[1].y)), b.h < ap.floor ? 45 : 22)
      if (ap.final && err > 120) gamma = clamp(gamma, 0, 0.03)
      thr = throttleFor(b, holdSpeed(v, b.gamma, 0.16)); slew = 0.3
      if (dist < 16500 && b.keas < 285 && ap.final) act.gear = 1
    }
    const hl = hw + (b.vs - (s < 0 ? e.slope * b.gs : 0)) * 0.7                               // where the wheels will be once the flare bites
    if (ap.final && hl < 24 && s < 2500 && !b.wow && !ap.down) {
      ap.phase = 'FLARE'
      gamma = Math.asin(clamp(-(Math.max(0, hl) / 5 + 0.45) / V + (s < 0 ? e.slope : 0), -0.06, 0.02))
      if (hw < 9) { thr = 0; slew = 0.5 }
    }
    if (b.wow && b.agl < 6) ap.down = true
    if (ap.down) {
      ap.phase = 'ROLLOUT'; thr = 0; slew = 0.8; c.thetaCmd = null; gamma = -1.5 * DEG
      if (b.keas < 200 && b.keas > 70) act.chute = true
      if (b.gs < 28) act.chute = false
      act.brake = b.noseDown ? clamp(b.gs * b.gs / 2 / Math.max(50, s + e.length - 500) / 1.7, 0.45, 1) : 0
      if (b.gs < 0.6) { act.done = true; act.parking = true }
    }
    ap.altitude = ap.phase === 'CRUISE' ? ap.cruise : Math.min(ap.cruise, profile + e.elevation); ap.mach = ap.phase === 'CRUISE' ? ap.cruiseMach : b.mach
  }

  c.gentle = ap.mode !== 'LAND'
  c.gammaCmd = ap.pitchHand > 0 && ap.mode === 'HOLD' ? null : gamma
  c.phiCmd = ap.rollHand > 0 ? null : bank
  ap.thrFilter += clamp(thr - ap.thrFilter, -slew * dt, slew * dt)
  act.throttle = ap.thrFilter
}
