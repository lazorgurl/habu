// Six-degree-of-freedom airframe, engines, inlets, landing gear and thermal state, integrated at a fixed step in ECEF.
// Velocity is Earth-relative, so centrifugal and Coriolis terms are included; with J2 gravity the resting vertical
// matches the WGS84 normal and nothing creeps on a level runway.
// Body axes: +X right, +Y up, -Z nose. p = roll right, q = pitch up, r = yaw right (rad/s).
import { A, B, E2, EP2 } from '../core/geo.js'
import { atmosphere, KT, RHO0 } from './atmosphere.js'
import {
  CL_DELTA, CM0, DEG, G0, SPEC, dragCoefficient, elevonPitchPower, elevonRollPower, engineRatings, groundEffect,
  liftCoefficient, neutralPoint, rudderPower, weathercock
} from './model.js'

export const DT = 1 / 240
const MU = 3.986004418e14, OMEGA = 7.292115e-5, J2 = 1.08262668e-3
const clamp = (x, a, b) => x < a ? a : x > b ? b : x
const { S, b: SPAN, c: MAC } = SPEC

// Gear: [nose, left, right]
export const K_STRUT = [5.4e5, 1.35e6, 1.35e6], C_IN = [5e4, 1.7e5, 1.7e5], C_OUT = [7.5e4, 3e5, 3e5]
const TRAVEL = 0.52, K_STOP = 6e6
const K_TYRE = [1.6e5, 5e5, 5e5], C_TYRE = [1.5e4, 5e4, 5e4]
const MU_SIDE = 0.62, MU_BRAKE = 0.17, MU_ROLL = 0.014, MU_ROUGH = 0.045
export const DEFAULT_CONTACTS = [{ x: 0, y: -1.88, z: -10.43 }, { x: -2.54, y: -1.93, z: 1.1 }, { x: 2.54, y: -1.93, z: 1.1 }]

export function mulberry(seed) {
  let s = seed >>> 0
  return () => {
    s = s + 0x6D2B79F5 | 0
    let t = Math.imul(s ^ s >>> 15, 1 | s)
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
    return ((t ^ t >>> 14) >>> 0) / 4294967296
  }
}

export function createBody(contactPoints) {
  const contacts = (contactPoints?.length === 3 ? contactPoints : DEFAULT_CONTACTS).map(p => ({ x: p.x, y: p.y, z: p.z }))
  const mainY = (contacts[1].y + contacts[2].y) / 2, mainZ = (contacts[1].z + contacts[2].z) / 2
  const tail = (z, x, name) => ({ x, y: mainY + 0.12 + Math.tan(14.6 * DEG) * (z - mainZ), z, name }) // scrapes at the manual's 14 deg
  return {
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, qx: 0, qy: 0, qz: 0, qw: 1, p: 0, q: 0, r: 0,
    ax: 0, ay: 0, az: 0,                                  // last total acceleration (ECEF)
    R: new Float64Array(9),                               // body->ECEF, row major: columns right, up, aft
    lat: 0, lon: 0, h: 0, ex: 0, ey: 0, nx: 0, ny: 0, nz: 0, ux: 0, uy: 0, uz: 0,
    atm: { T: 288.15, p: 101325, rho: 1.225, a: 340.3 }, V: 0, mach: 0, qbar: 0, keas: 0, alpha: 0, beta: 0,
    vax: 0, vay: 0, vaz: 0, gs: 0, vs: 0, gamma: 0, theta: 0, phi: 0, psi: 0,
    windE: 0, windN: 0, turbulence: 0, gustU: 0, gustV: 0, gustW: 0, buffet: 0,
    fuel: 0, payload: SPEC.payload, mass: 60000, cg: 0.22, lift: 0, drag: 0, thrust: 0, gLoad: 1, gn: 9.8,
    cmdPitch: 0, cmdRoll: 0, cmdRudder: 0, dPitch: 0, dRoll: 0, dRudder: 0, elevonL: 0, elevonR: 0,
    mAero: 0, lAero: 0, nAero: 0, mGear: 0,               // control-free moments for the control law
    throttle: 0, throttleRate: 0, eng: [0, 1].map(() => newEngine()),
    gear: 1, gearTarget: 1, brake: 0, steer: 0, chute: 0, chuteOut: false,
    contacts, comp: [0, 0, 0], load: [0, 0, 0], sx: [0, 0, 0], sy: [0, 0, 0], wow: false, noseDown: false, wheelSpeed: 0,
    body: [
      { x: 0, y: -0.35, z: contacts[0].z - 7, name: 'nose' }, tail(9.2, -4.9, 'tail'), tail(9.2, 4.9, 'tail'),
      { x: -8.4, y: 0, z: 7.5, name: 'wing' }, { x: 8.4, y: 0, z: 7.5, name: 'wing' }, { x: 0, y: -1.0, z: 0, name: 'belly' }
    ],
    ground: { px: 0, py: 0, pz: 0, nx: 0, ny: 0, nz: 1, valid: false, paved: true, height: 0 },
    agl: 0, skin: 288, tit: 288, hot: 0, stress: 0, unstartsEnabled: true,
    crash: '', touchdown: 0, touched: false, event: null, steps: 0, rnd: mulberry(71), ratings: [{}, {}], grab: 1
  }
}

function newEngine() {
  return { running: true, n1: 0.55, ab: 0, lit: false, light: 0, egt: 420, ff: 0, spike: 0, bypass: 1, unstart: 0, unstartT: -1, out: 0, teb: 16, thrust: 0, drag: 0 }
}
export function resetEngines(b, throttle, lit) {
  b.eng.forEach(e => {
    Object.assign(e, newEngine())
    e.n1 = idleN1(b.mach) + (1 - idleN1(b.mach)) * clamp(throttle / 0.8, 0, 1)
    e.lit = lit; e.ab = lit ? clamp((throttle - 0.8) / 0.2, 0, 1) : 0
    e.spike = spikeSchedule(b.mach)
  })
}
const idleN1 = mach => 0.54 + 0.38 * clamp((mach - 0.6) / 2.2, 0, 1)
export const spikeSchedule = mach => clamp((mach - 1.6) / 1.6, 0, 1)

export function geodesy(b) {
  const r = Math.hypot(b.x, b.y), th = Math.atan2(b.z * A, r * B), st = Math.sin(th), ct = Math.cos(th)
  let lat = Math.atan2(b.z + EP2 * B * st * st * st, r - E2 * A * ct * ct * ct)
  let s = Math.sin(lat)
  lat = Math.atan2(b.z + E2 * A / Math.sqrt(1 - E2 * s * s) * s, r)
  s = Math.sin(lat)
  const c = Math.cos(lat), w = Math.sqrt(1 - E2 * s * s), co = b.x / r, so = b.y / r
  b.h = r * c + b.z * s - A * w
  b.lat = lat / DEG; b.lon = Math.atan2(b.y, b.x) / DEG
  b.ex = -so; b.ey = co
  b.nx = -s * co; b.ny = -s * so; b.nz = c
  b.ux = c * co; b.uy = c * so; b.uz = s
  b.radius = A / w + b.h
}

export function rotation(b) {
  const { qx: x, qy: y, qz: z, qw: w, R } = b
  R[0] = 1 - 2 * (y * y + z * z); R[1] = 2 * (x * y - w * z); R[2] = 2 * (x * z + w * y)
  R[3] = 2 * (x * y + w * z); R[4] = 1 - 2 * (x * x + z * z); R[5] = 2 * (y * z - w * x)
  R[6] = 2 * (x * z - w * y); R[7] = 2 * (y * z + w * x); R[8] = 1 - 2 * (x * x + y * y)
}

// Everything derivable from position, velocity and attitude.
export function kinematics(b) {
  geodesy(b); rotation(b)
  const { R } = b, atm = atmosphere(b.h, b.atm)
  const wx = b.ex * b.windE + b.nx * b.windN, wy = b.ey * b.windE + b.ny * b.windN, wz = b.nz * b.windN
  const ax = b.vax = b.vx - wx, ay = b.vay = b.vy - wy, az = b.vaz = b.vz - wz
  // gusts live in body axes: right, up, aft
  const u = -(R[2] * ax + R[5] * ay + R[8] * az) - b.gustU, v = R[0] * ax + R[3] * ay + R[6] * az - b.gustV
  const w = -(R[1] * ax + R[4] * ay + R[7] * az) - b.gustW
  const V = b.V = Math.sqrt(u * u + v * v + w * w)
  b.mach = V / atm.a
  b.qbar = 0.5 * atm.rho * V * V
  b.keas = Math.sqrt(2 * b.qbar / RHO0) / KT
  const fade = clamp((V - 13) / 14, 0, 1)
  b.alpha = V > 13 ? Math.atan2(w, u) * fade : 0
  b.beta = V > 13 ? Math.asin(clamp(v / V, -1, 1)) * fade : 0
  b.vs = b.vx * b.ux + b.vy * b.uy + b.vz * b.uz
  const speed2 = b.vx * b.vx + b.vy * b.vy + b.vz * b.vz
  b.gs = Math.sqrt(Math.max(0, speed2 - b.vs * b.vs))
  b.gamma = speed2 > 4 ? Math.atan2(b.vs, b.gs) : 0
  const fe = -(R[2] * b.ex + R[5] * b.ey), fn = -(R[2] * b.nx + R[5] * b.ny + R[8] * b.nz), fu = -(R[2] * b.ux + R[5] * b.uy + R[8] * b.uz)
  const ru = R[0] * b.ux + R[3] * b.uy + R[6] * b.uz, uu = R[1] * b.ux + R[4] * b.uy + R[7] * b.uz
  b.theta = Math.asin(clamp(fu, -1, 1)); b.phi = Math.atan2(-ru, uu)
  b.psi = Math.atan2(fe, fn)
  b.mass = SPEC.empty + b.payload + b.fuel
  const g = b.ground
  b.agl = g.valid ? (b.x - g.px) * g.nx + (b.y - g.py) * g.ny + (b.z - g.pz) * g.nz : b.h - g.height
}

function stepEngine(b, e, i, dt, stressRate) {
  const m = b.mach, rate = b.ratings[i]
  engineRatings(m, b.atm, rate)
  const t = b.throttle, dry = clamp(t / 0.8, 0, 1), floor = idleN1(m)
  if (e.running && b.fuel <= 0) { e.running = false; e.out = -1 }
  const target = e.running ? floor + (1 - floor) * dry : clamp(0.12 + m * 0.24, 0.12, 0.8) * (b.V > 40 ? 1 : 0.15)
  const spool = e.running ? 0.10 + 0.38 * e.n1 * e.n1 : 0.09
  e.n1 += clamp((target - e.n1) * 3, -spool * 0.8, spool) * dt
  const x = clamp((e.n1 - floor) / (1 - floor), 0, 1)

  // Afterburner: TEB shot, light-up delay, then modulated. After 16 shots only the slow catalytic igniters remain.
  const want = e.running && t > (e.lit ? 0.792 : 0.803) && e.n1 > 0.93 && e.unstart < 0.3
  if (want && !e.lit) {
    if (e.light <= 0) e.light = e.teb > 0 ? 0.55 + i * 0.18 : 3
    e.light -= dt
    if (e.light <= 0) { e.lit = true; if (e.teb > 0) e.teb-- }
  } else if (!want) { e.lit = false; e.light = 0 }
  const abT = e.lit ? clamp((t - 0.8) / 0.2, 0, 1) : 0
  e.ab += clamp(abT - e.ab, -2.2 * dt, 0.75 * dt)

  // Inlet: spike aft with Mach; unstart expels the shock, then an automatic restart cycle.
  const sched = spikeSchedule(m)
  if (e.unstartT >= 0) {
    e.unstartT += dt
    const hold = 1.5 + 0.5 * i
    e.unstart = e.unstartT < 0.06 ? e.unstartT / 0.06 : e.unstartT < hold ? 1 : Math.max(0, 1 - (e.unstartT - hold) / 1.3)
    if (e.unstart === 0) e.unstartT = -1
  }
  const spikeT = sched * (1 - 0.9 * e.unstart)
  e.spike += clamp(spikeT - e.spike, -1.6 * dt, 0.5 * dt)
  const bypassT = m < 1.4 ? (b.gear > 0.5 ? 1 : 0.25) : clamp(0.55 - 0.45 * (m - 1.4) / 1.4 + e.unstart + (1 - x) * 0.4, 0, 1)
  e.bypass += clamp(bypassT - e.bypass, -1.2 * dt, 1.8 * dt)

  // Relight: windmilling plus a TEB shot.
  if (!e.running && b.fuel > 0) {
    if (e.out < 0) e.out = 0
    e.out += dt
    if (e.out > 4 && e.teb > 0 && e.unstart < 0.05 && b.keas > 120) { e.running = true; e.teb--; e.out = 0; b.event = b.event ?? { type: 'relight', side: i } }
  }

  const windmill = -0.03 * rate.max
  const dryT = rate.idle + (rate.mil - rate.idle) * Math.pow(x, 1.25)
  let F = e.running ? dryT + (rate.max - rate.mil) * e.ab : windmill
  const lost = e.unstart * clamp((m - 1.2) / 1, 0.3, 1)
  F = F * (1 - 0.95 * lost)
  e.thrust = F
  e.drag = lost * 0.0045 * b.qbar * S
  e.ff = e.running ? rate.ffIdle + (rate.ffMil - rate.ffIdle) * Math.pow(x, 1.3) + (rate.ffMax - rate.ffMil) * e.ab : 0
  const cit = b.tit - 273
  const egtT = e.running ? 370 + 425 * Math.pow(x, 1.5) + 10 * e.ab + e.unstart * 150 - 40 * (1 - x) * clamp(1 - m, 0, 1) : cit
  e.egt += (Math.max(egtT, cit) - e.egt) * Math.min(1, dt * (e.running ? 1.6 : 0.25))
  if (e.unstartT < 0 && stressRate > 0 && b.unstartsEnabled && b.steps % 24 === i * 7 && b.rnd() < stressRate * 0.1) triggerUnstart(b, i)
}

export function triggerUnstart(b, i) {
  const e = b.eng[i]
  if (e.unstartT >= 0) return
  e.unstartT = 0
  if (b.rnd() < 0.18 && e.teb > 0) { e.running = false; e.out = 0; e.lit = false }   // occasionally the fire goes out too
  b.event = { type: 'unstart', side: i }
}

export function step(b) {
  const dt = DT
  b.steps++
  kinematics(b)
  const { R, atm, mach: M, alpha, beta, qbar, V } = b, eng = b.eng
  const m = b.mass, qS = qbar * S

  // --- fuel, CG, temperatures
  let ff = 0
  const hard = Math.abs(b.gLoad - 1)
  // Inlet distortion: sideslip, g, roll rate, throttle chops, overtemperature. Only combinations or gross abuse reach the threshold.
  let stress = 0
  if (M > 2) stress = Math.abs(beta) / (2.6 * DEG) + Math.max(0, hard - 0.25) / 0.45 + Math.max(0, Math.abs(b.p) / DEG - 4) / 12 +
    Math.max(0, -b.throttleRate - 0.25) * 1.6 + Math.max(0, alpha / DEG - 7.4) + b.hot * 0.6
  b.stress += (stress - b.stress) * dt * 3
  const stressRate = b.stress > 0.9 ? (b.stress - 0.9) * 0.3 * clamp((M - 2) / 1, 0, 1) : 0
  for (let i = 0; i < 2; i++) { stepEngine(b, eng[i], i, dt, stressRate); ff += eng[i].ff }
  b.fuel = Math.max(0, b.fuel - ff * dt)
  const full = b.fuel / SPEC.fuelMax
  const cgT = 0.205 + 0.045 * clamp((M - 1) / 1.6, 0, 1) - 0.012 * (1 - full)           // fuel is pumped aft for supersonic trim
  b.cg += clamp(cgT - b.cg, -0.0006 * dt, 0.0006 * dt)
  b.tit = atm.T * (1 + 0.2 * M * M)
  const recovery = atm.T * (1 + 0.178 * M * M), radiative = 1 - 0.0125 * M * M / 3       // black paint sheds some heat
  b.skin += (recovery * radiative - b.skin) * dt * clamp(qbar / 20000, 0.03, 1.5) / 55
  b.hot = clamp((b.tit - SPEC.citLimit) / 40, 0, 1)

  // --- aerodynamics
  const height = b.agl + b.contacts[1].y + 1.6, ge = groundEffect(height)
  const kin = V > 1 ? 1 / (2 * V) : 0
  const cl = liftCoefficient(M, alpha, ge) - CL_DELTA * b.dPitch * clamp(1.4 - 0.3 * M, 0.4, 1)
  const cd = dragCoefficient(M, alpha, cl, b.dPitch, b.gear, ge) + 0.35 * beta * beta
  const L = b.lift = qS * cl, D = b.drag = qS * cd + eng[0].drag + eng[1].drag
  const Y = -0.62 * beta * qS + 0.12 * b.dRudder * qS * clamp(1.4 - 0.3 * M, 0.4, 1)
  const ca = Math.cos(alpha), sa = Math.sin(alpha), cb = Math.cos(beta), sb = Math.sin(beta)
  // body forces: right, up, forward
  let fr = Y * cb - D * sb, fu = L * ca + D * sa * cb, ff_ = L * sa - D * ca * cb
  const margin = neutralPoint(M) - b.cg
  const pitchUp = alpha > 0.27 ? (alpha - 0.27) * 1.1 : 0                                   // past ~15.5 deg the nose keeps going
  b.mAero = qS * MAC * (CM0 - margin * liftCoefficient(M, alpha, 0) + pitchUp - 0.9 * b.q * MAC * kin)
  b.lAero = qS * SPAN * (-0.22 * b.p * SPAN * kin - 0.05 * beta * (0.4 + clamp(alpha * 5, 0, 1)) + 0.03 * b.r * SPAN * kin)
  b.nAero = qS * SPAN * (weathercock(M) * beta - 0.30 * b.r * SPAN * kin - 0.02 * b.p * SPAN * kin)
  let mp = b.mAero + qS * MAC * elevonPitchPower(M) * b.dPitch
  let mr = b.lAero + qS * SPAN * elevonRollPower(M) * b.dRoll
  let my = b.nAero + qS * SPAN * rudderPower(M) * b.dRudder

  // --- propulsion. An unstart also drags its nacelle back: asymmetric yaw and a small roll.
  const T0 = eng[0].thrust, T1 = eng[1].thrust
  b.thrust = T0 + T1
  ff_ += b.thrust
  my += ((T0 - eng[0].drag) - (T1 - eng[1].drag)) * SPEC.engineY
  mr += (eng[1].unstart - eng[0].unstart) * 0.0016 * qS * SPAN
  mp -= (eng[0].unstart + eng[1].unstart) * 0.0010 * qS * MAC

  // --- drag chute: 0.5 g at a normal touchdown (manual)
  if (b.chute > 0) {
    const Fc = qbar * 40 * b.chute * b.chute
    ff_ -= Fc * cb * ca; fr -= Fc * sb; fu += Fc * sa
    my += Fc * sb * 14
  }

  // --- landing gear
  let gfx = 0, gfy = 0, gfz = 0, gmp = 0
  let wow = false
  const g = b.ground
  b.noseDown = false
  if (b.agl < 12 && g.valid) {
    const nr = R[0] * g.nx + R[3] * g.ny + R[6] * g.nz, nu = R[1] * g.nx + R[4] * g.ny + R[7] * g.nz, na = R[2] * g.nx + R[5] * g.ny + R[8] * g.nz
    const vr = R[0] * b.vx + R[3] * b.vy + R[6] * b.vz, vu = R[1] * b.vx + R[4] * b.vy + R[7] * b.vz, va = R[2] * b.vx + R[5] * b.vy + R[8] * b.vz
    const down = b.gear > 0.97 && nu > 0.3
    for (let i = 0; i < 3; i++) {
      const c = b.contacts[i]
      const depth = -(b.agl + c.x * nr + c.y * nu + c.z * na)
      if (!down || depth <= 0) { b.load[i] = 0; b.sx[i] = b.sy[i] = 0; b.comp[i] += (0 - b.comp[i]) * dt * 8; continue }
      const comp = depth / nu, cy = c.y + comp
      // contact patch velocity: v + w x r, in (right, up, aft); w = (q, -r, -p)
      const wx = b.q, wy = -b.r, wz = -b.p
      const cr = vr + wy * c.z - wz * cy, cu = vu + wz * c.x - wx * c.z, cz = va + wx * cy - wy * c.x
      const vn = cr * nr + cu * nu + cz * na, rate = -vn / nu
      let N = K_STRUT[i] * comp + (rate > 0 ? C_IN[i] : C_OUT[i]) * rate + (comp > TRAVEL ? K_STOP * (comp - TRAVEL) : 0)
      if (N < 0) N = 0
      if (!b.touched && i > 0) { b.touched = true; b.touchdown = Math.max(b.touchdown, -vn) }
      if (rate > 5.8 && comp > 0.02) b.crash = b.crash || `Landing gear collapsed: ${Math.round(rate * 196.85 / 10) * 10} ft/min at touchdown`
      b.comp[i] = Math.min(comp, TRAVEL + 0.05); b.load[i] = N
      // wheel heading in the ground plane
      const st = i === 0 ? b.steer : 0, cs = Math.cos(st), ss = Math.sin(st)
      let tr = ss, tu = 0, ta = -cs
      const tn = tr * nr + tu * nu + ta * na
      tr -= tn * nr; tu -= tn * nu; ta -= tn * na
      const tl = 1 / Math.hypot(tr, tu, ta); tr *= tl; tu *= tl; ta *= tl
      // side = forward x normal  (forward -Z, up +Y -> right +X)
      const lr = tu * na - ta * nu, lu = ta * nr - tr * na, la = tr * nu - tu * nr
      const vf = cr * tr + cu * tu + cz * ta, vl = cr * lr + cu * lu + cz * la
      // Brush tyre: tangential springs that saturate, so static friction holds exactly and nothing jitters.
      const brake = i > 0 ? b.brake : 0
      const limX = N * ((g.paved ? MU_ROLL : MU_ROUGH) + MU_BRAKE * b.grab * brake)
      const limY = N * MU_SIDE * Math.sqrt(1 - 0.55 * brake * brake) * (g.paved ? 1 : 0.8)
      b.sx[i] += vf * dt
      b.sy[i] = (b.sy[i] + vl * dt) / (1 + Math.abs(vf) * dt / 3)
      let Fx = -K_TYRE[i] * b.sx[i] - C_TYRE[i] * vf, Fy = -K_TYRE[i] * b.sy[i] - C_TYRE[i] * vl / (1 + Math.abs(vf) * 0.05)
      if (Fx > limX) { Fx = limX; b.sx[i] = clamp(-(Fx + C_TYRE[i] * vf) / K_TYRE[i], -0.4, 0.4) } else if (Fx < -limX) { Fx = -limX; b.sx[i] = clamp(-(Fx + C_TYRE[i] * vf) / K_TYRE[i], -0.4, 0.4) }
      if (Fy > limY) { Fy = limY; b.sy[i] = clamp(b.sy[i], -limY / K_TYRE[i], limY / K_TYRE[i]) } else if (Fy < -limY) { Fy = -limY; b.sy[i] = clamp(b.sy[i], -limY / K_TYRE[i], limY / K_TYRE[i]) }
      if (Math.abs(vf) < 0.5 && brake < 0.05 && Math.abs(b.sx[i]) * K_TYRE[i] > limX) b.sx[i] *= 0.98
      const Fr = N * nr + Fx * tr + Fy * lr, Fu = N * nu + Fx * tu + Fy * lu, Fa = N * na + Fx * ta + Fy * la
      gfx += Fr; gfy += Fu; gfz += Fa
      // moment r x F in (right, up, aft)
      const mx = cy * Fa - c.z * Fu, myy = c.z * Fr - c.x * Fa, mz = c.x * Fu - cy * Fr
      gmp += mx; my -= myy; mr -= mz
      if (i > 0) wow = true; else b.noseDown = true
      if (i === 1) b.wheelSpeed = Math.abs(vf)
    }
    for (const c of b.body) {
      const over = b.agl + c.x * nr + c.y * nu + c.z * na
      if (over > 0) continue
      if (c.name === 'tail' && b.gear > 0.97 && over > -0.35) {             // scrape, not a wreck
        const N = -over * 3e6 * 0.2; gfy += N; gmp -= c.z * N
        if (!b.scraped) { b.scraped = true; b.event = b.event ?? { type: 'tailstrike' } }
        continue
      }
      const sink = -(b.vx * g.nx + b.vy * g.ny + b.vz * g.nz)
      b.crash = b.crash || (b.gear < 0.97 && Math.abs(b.phi) < 0.2 && b.theta > -0.03 && sink < 8
        ? 'Landed with the gear up' : c.name === 'wing' ? 'Wing struck the ground' : c.name === 'tail' && b.gear > 0.97 ? 'Tail struck the ground'
          : c.name === 'nose' && b.gear > 0.97 && b.wow ? 'Nose struck the ground' : 'Flew into terrain')
      break
    }
  } else { for (let i = 0; i < 3; i++) { b.comp[i] *= 1 - dt * 8; b.load[i] = 0; b.sx[i] = b.sy[i] = 0 } }
  if (!wow) { b.wheelSpeed *= 1 - dt * 0.25; if (b.agl > 6 - b.contacts[1].y) { b.touched = false; b.touchdown = 0; b.scraped = false } }
  b.wow = wow
  b.mGear += (gmp - b.mGear) * dt * 30
  mp += gmp
  fr += gfx; fu += gfy; ff_ -= gfz
  b.gLoad = fu / (m * G0)

  // --- gravity (J2), centrifugal, Coriolis
  const r2 = b.x * b.x + b.y * b.y + b.z * b.z, r = Math.sqrt(r2), k = -MU / (r2 * r)
  const j = 1.5 * J2 * (A * A) / r2, zz = 5 * b.z * b.z / r2
  let ax = k * b.x * (1 + j * (1 - zz)) + OMEGA * OMEGA * b.x + 2 * OMEGA * b.vy
  let ay = k * b.y * (1 + j * (1 - zz)) + OMEGA * OMEGA * b.y - 2 * OMEGA * b.vx
  let az = k * b.z * (1 + j * (3 - zz))
  b.gx = ax; b.gy = ay; b.gz = az
  const im = 1 / m
  ax += (R[0] * fr + R[1] * fu - R[2] * ff_) * im
  ay += (R[3] * fr + R[4] * fu - R[5] * ff_) * im
  az += (R[6] * fr + R[7] * fu - R[8] * ff_) * im
  b.ax = ax; b.ay = ay; b.az = az

  // --- integrate (semi-implicit)
  b.vx += ax * dt; b.vy += ay * dt; b.vz += az * dt
  b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt
  const is = m / 60000, Ip = SPEC.Ip * (0.4 + 0.6 * is), Iy = SPEC.Iy * (0.4 + 0.6 * is), Ir = SPEC.Ir * (0.5 + 0.5 * is)
  b.Ip = Ip; b.Iy = Iy; b.Ir = Ir
  b.q += (mp - (Ir - Iy) * b.p * b.r) / Ip * dt
  b.p += (mr - (Iy - Ip) * b.q * b.r) / Ir * dt
  b.r += (my - (Ip - Ir) * b.p * b.q) / Iy * dt
  if (wow && b.gs < 0.05) { const d = 1 - dt * 4; b.p *= d; b.q *= d; b.r *= d }
  const hx = b.q * dt * 0.5, hy = -b.r * dt * 0.5, hz = -b.p * dt * 0.5
  const { qx, qy, qz, qw } = b
  let x = qx + qw * hx + qy * hz - qz * hy, y = qy + qw * hy + qz * hx - qx * hz, z = qz + qw * hz + qx * hy - qy * hx, w = qw - qx * hx - qy * hy - qz * hz
  const n = 1 / Math.sqrt(x * x + y * y + z * z + w * w)
  b.qx = x * n; b.qy = y * n; b.qz = z * n; b.qw = w * n

  // --- actuators
  const el = 1 - Math.exp(-22 * dt), rate = 3.2 * dt
  b.dPitch += clamp((b.cmdPitch - b.dPitch) * el, -rate, rate)
  b.dRoll += clamp((b.cmdRoll - b.dRoll) * el, -rate, rate)
  b.dRudder += clamp((b.cmdRudder - b.dRudder) * el, -rate * 0.6, rate * 0.6)
  b.elevonL = clamp(b.dPitch - b.dRoll, -1, 1); b.elevonR = clamp(b.dPitch + b.dRoll, -1, 1)
  // The lever may come up at once; the legs wait until the wheels are 3 m clear.
  if (b.gearTarget > b.gear || b.gear < 0.98 || (!b.wow && b.agl + b.contacts[1].y > 3)) b.gear += clamp(b.gearTarget - b.gear, -dt / 13, dt / 11)
  if (b.chuteOut) {
    b.chute = Math.min(1, b.chute + dt / 1.6)
    if (b.keas > SPEC.chuteLimitKeas + 6) { b.chuteOut = false; b.chute = 0; b.event = { type: 'chuteTorn' } }
  } else if (b.chute > 0) b.chute = 0

  // --- turbulence: first-order gusts with rms from the weather, fading out in the stratosphere
  const sigma = b.turbulence * 4.2 * clamp(1.5 - b.h / 15000, 0.12, 1) * clamp((V - 30) / 60, 0, 1)
  if (sigma > 0.001 || Math.abs(b.gustW) > 1e-4) {
    const Lg = 300 + Math.min(2200, Math.max(0, b.agl) * 0.6), a = V * dt / Lg, s = sigma * Math.sqrt(2 * a) * 3.46
    b.gustU += -b.gustU * a + s * (b.rnd() - 0.5)
    b.gustV += -b.gustV * a + s * (b.rnd() - 0.5)
    b.gustW += -b.gustW * a + s * 0.8 * (b.rnd() - 0.5)
  }
  const stallBuffet = clamp((alpha / DEG - (M < 0.95 ? 11.5 : 8.2)) / 5, 0, 1) * clamp(qbar / 4000, 0, 1)
  const transonic = clamp(1 - Math.abs(M - 0.99) / 0.07, 0, 1) * 0.35 * clamp(qbar / 20000, 0, 1)
  b.buffet = Math.min(1, stallBuffet + transonic + Math.min(0.6, b.turbulence * sigma * 0.12) + b.chute * 0.12 + b.gear * clamp((b.keas - 220) / 200, 0, 0.3))

  // --- structural limits
  if (b.keas > SPEC.breakKeas) b.crash = b.crash || `Structural break-up: ${Math.round(b.keas)} KEAS`
  else if (M > SPEC.breakMach) b.crash = b.crash || `Structural break-up: Mach ${M.toFixed(2)}, airframe overheated`
  else if (b.gLoad > 6.5 && !wow) b.crash = b.crash || `Structural break-up: ${b.gLoad.toFixed(1)} g`
}
