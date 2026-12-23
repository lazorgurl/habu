// Fly-by-wire style control law on top of the SAS: keys command flight-path rate and roll rate, releasing them holds the
// flight path and bank. Inner loops invert the known aerodynamics, then act through rate- and position-limited surfaces,
// so authority still fades honestly with dynamic pressure, Mach and engine-out yaw.
import { CL_DELTA, DEG, G0, SPEC, alphaForLift, alphaLimit, elevonPitchPower, elevonRollPower, gLimits, groundEffect, rudderPower } from './model.js'
import { DT } from './physics.js'

const clamp = (x, a, b) => x < a ? a : x > b ? b : x
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a))
const { S, b: SPAN, c: MAC } = SPEC
const lim = {}

export function createControl() {
  return {
    gammaRef: 0, phiRef: 0, thetaRef: 0, psiRef: 0, alphaCmd: 0.05, air: false, airTime: 0, groundTime: 0,
    pitchIdle: 9, rollIdle: 9, steerIdle: 9, limited: false, alphaLim: 0.2, trimLift: 0, apRate: 0, pitchHeld: 0, rollHeld: 0, rollMute: false, climbOut: false, levelling: false, gammaModel: 0, phiModel: 0, pathRate: 0, gentle: false, assists: true,
    gammaCmd: null, phiCmd: null,                        // autopilot targets (radians) or null
    trackBias: null,                                     // runway-centreline heading target on the ground, or null
    reset(b) {
      this.gammaRef = this.gammaModel = b.gamma; this.phiRef = this.phiModel = 0; this.pitchHeld = 0; this.climbOut = false; this.thetaRef = b.theta; this.psiRef = b.psi; this.alphaCmd = b.alpha
      this.air = !b.wow; this.airTime = this.air ? 10 : 0; this.groundTime = 0; this.pitchIdle = this.rollIdle = this.steerIdle = 9
      this.gammaCmd = this.phiCmd = null; this.limited = false; this.trackBias = null; this.trimLift = b.dPitch; this.apRate = 0; b.steer = 0
    },
    update(b, stick) { control(this, b, stick) }
  }
}

// stick: { pitch +up, roll +right, yaw +right } shaped, -1..1
function control(c, b, stick) {
  const dt = DT, { R } = b, V = Math.max(b.V, 20), M = b.mach
  const Mq = b.qbar * S * MAC, Mb = b.qbar * S * SPAN
  c.pitchIdle = Math.abs(stick.pitch) > 0.01 ? 0 : c.pitchIdle + dt
  c.rollIdle = Math.abs(stick.roll) > 0.01 ? 0 : c.rollIdle + dt

  if (b.wow) { c.groundTime += dt; if (c.groundTime > 0.12) { if (c.air) { c.thetaRef = b.theta; c.psiRef = b.psi; c.air = false }; c.airTime = 0 } } else {
    c.airTime += dt; c.groundTime = 0
    if (!c.air && c.airTime > 0.15) {
      c.air = true; c.phiRef = 0
      // Lift-off with the stick already released still climbs away instead of skimming the runway.
      c.climbOut = b.throttle > 0.55 && b.thrust > 0.15 * b.mass * G0
      c.gammaRef = c.climbOut ? Math.max(b.gamma, 5 * DEG) : Math.min(b.gamma, 0)
      c.gammaModel = b.gamma; c.phiModel = b.phi
    }
  }
  const aLim = c.alphaLim = (c.assists ? alphaLimit(M, b.h) : 21 * DEG)
  gLimits(M, b.mass, lim)

  // Velocity-vector rotation rate, resolved in body axes: rotating with it keeps alpha and beta constant.
  const iv2 = 1 / Math.max(400, b.vax * b.vax + b.vay * b.vay + b.vaz * b.vaz)
  const ox = (b.vay * b.az - b.vaz * b.ay) * iv2, oy = (b.vaz * b.ax - b.vax * b.az) * iv2, oz = (b.vax * b.ay - b.vay * b.ax) * iv2
  const qPath = R[0] * ox + R[3] * oy + R[6] * oz, rPath = -(R[1] * ox + R[4] * oy + R[7] * oz), pPath = -(R[2] * ox + R[5] * oy + R[8] * oz)

  let qDes, pDes, rDes, kq = 5.5
  if (c.air) {
    // --- flight path
    const rateMax = Math.min(4.2 * DEG, (lim.max - 1) * 0.92 * G0 / V), rateMin = Math.min(3.4 * DEG, (1 - lim.min) * 0.9 * G0 / V)
    const kg = clamp(190 / V, 0.28, 1.15)
    if (c.gammaCmd !== null && c.pitchIdle > 0) {
      const vmax = (c.gentle ? 0.24 : 0.36) * G0 / V
      c.apRate += (clamp((c.gammaCmd - c.gammaRef) * 0.9, -vmax, vmax) - c.apRate) * dt * 2.5
      c.gammaRef += c.apRate * dt; c.pitchHeld = 0
    } else {
      c.apRate = 0
      if (stick.pitch !== 0 && (stick.pitchOn || c.pitchHeld < 0.4)) {
        // The reference may run ahead of what g allows, so a tap still means something at Mach 3.
        c.gammaRef += stick.pitch * Math.max(stick.pitch > 0 ? rateMax : rateMin, 1.3 * DEG) * dt
        c.pitchHeld += dt
      } else if (c.pitchHeld > 0) {
        if (c.pitchHeld > 0.4) c.gammaRef = b.gamma + clamp((c.gammaRef - b.gamma), -c.pathRate * 0.55, c.pathRate * 0.55)  // stop where you let go
        c.pitchHeld = 0
      }
    }
    // Letting go of the stick at lift-off must not put the aircraft back on the runway.
    if (c.climbOut && (b.agl > 120 || stick.pitch < 0 || c.gammaCmd !== null || b.throttle < 0.5)) c.climbOut = false
    if (c.climbOut) c.gammaRef = Math.max(c.gammaRef, 5 * DEG)
    const lead = Math.max(0.7 * DEG, (c.gammaRef > b.gamma ? rateMax : rateMin) / kg)
    c.gammaRef = clamp(clamp(c.gammaRef, b.gamma - lead, b.gamma + lead), -40 * DEG, 50 * DEG)
    // Reference model: the aircraft tracks a path it can actually fly, which is what keeps taps free of overshoot.
    const gdot = clamp((c.gammaRef - c.gammaModel) / 0.4, -rateMin, rateMax)
    c.gammaModel = clamp(c.gammaModel + gdot * dt, b.gamma - lead, b.gamma + lead)
    c.pathRate = Math.max(rateMin, Math.abs(gdot))
    const gdes = gdot + kg * (c.gammaModel - b.gamma - gdot * 0.42)

    // required acceleration along the path normal (local vertical plane), including centrifugal relief
    const sg = Math.sin(b.gamma), cg = Math.cos(b.gamma)
    const v = Math.max(1, Math.hypot(b.gs, b.vs)), iv = 1 / v
    const nx = (b.ux - b.vx * iv * sg) / cg, ny = (b.uy - b.vy * iv * sg) / cg, nz = (b.uz - b.vz * iv * sg) / cg
    const gn = -(b.gx * nx + b.gy * ny + b.gz * nz) - b.gs * b.gs / b.radius * cg
    b.gn = gn
    const cphi = Math.max(0.42, Math.cos(b.phi))
    const nmin = lim.min * G0, nmax = lim.max * G0
    const aLift = clamp((gn + v * gdes) / cphi, nmin, nmax)
    c.trimLift += (b.dPitch - c.trimLift) * dt * 0.9        // slow: chasing elevon lift directly is a feedback loop
    const height = b.agl + b.contacts[1].y + 1.6
    const cl = (b.mass * aLift - b.thrust * Math.sin(b.alpha)) / Math.max(300, b.qbar * S) + CL_DELTA * c.trimLift * clamp(1.4 - 0.3 * M, 0.4, 1)
    let a = alphaForLift(M, cl, groundEffect(height), c.alphaCmd)
    c.limited = a > aLim
    if (c.limited) { a = aLim; if (c.gammaRef > b.gamma) c.gammaRef += (b.gamma - c.gammaRef) * dt * 2.5; if (c.gammaModel > c.gammaRef) c.gammaModel = c.gammaRef }
    a = Math.max(a, -5 * DEG)
    c.alphaCmd += clamp(a - c.alphaCmd, -14 * DEG * dt, 14 * DEG * dt)
    qDes = qPath + clamp(2.4 * (c.alphaCmd - b.alpha), -9 * DEG, 9 * DEG)

    // --- bank
    const pMax = (M < 1 ? 26 : M < 2.2 ? 26 - 13 * (M - 1) / 1.2 : 13 - 3 * Math.min(1, (M - 2.2) / 0.8)) * DEG * clamp(b.keas / 170, 0.4, 1)
    const phiMax = (c.assists ? (M < 1.5 ? 60 : M > 2.6 ? 45 : 60 - 15 * (M - 1.5) / 1.1) : 75) * DEG
    let roll = stick.roll
    if (stick.rollOn) { c.rollHeld += dt; c.rollMute = false } else if (c.rollHeld > 0) {        // stop where you let go
      if (c.rollHeld > 0.3) { c.phiRef = b.phi + b.p * 0.15; c.phiModel = b.phi + b.p * 0.05; c.rollMute = true }
      c.rollHeld = 0
    }
    if (roll !== 0) c.levelling = roll * c.phiRef < 0         // the wings-level detent only catches a roll back towards level
    if (c.rollMute) roll = 0
    let pc = roll * pMax
    if (c.phiCmd !== null && c.rollIdle > 0) pc += clamp((c.phiCmd - c.phiRef) * 1.4, -pMax * 0.45, pMax * 0.45)
    else if (c.rollIdle > 0.15 && Math.abs(c.phiRef) < (c.levelling ? 2.5 : 0.2) * DEG) pc += clamp(-c.phiRef * 1.5, -0.05, 0.05)       // wings-level detent
    c.phiRef = clamp(c.phiRef + pc * dt, -phiMax, phiMax)
    c.phiRef = clamp(c.phiRef, b.phi - 14 * DEG, b.phi + 14 * DEG)
    const pm = clamp((c.phiRef - c.phiModel) / 0.16, -pMax * 1.1, pMax * 1.1)
    c.phiModel += pm * dt
    const ps = pm + 1.9 * (c.phiModel - b.phi - pm * 0.24) - G0 * Math.tan(clamp(b.phi, -1.2, 1.2)) / V * Math.sin(b.gamma)

    // --- sideslip: zero unless the pedals ask for it
    const betaCmd = -stick.yaw * (M < 0.9 ? 7 : M < 2 ? 7 - 4.5 * (M - 0.9) / 1.1 : 2.5) * DEG * clamp(300 / Math.max(150, b.keas), 0.5, 1)
    pDes = pPath + ps * Math.cos(b.alpha)
    rDes = rPath + ps * Math.sin(b.alpha) + 1.5 * (b.beta - betaCmd)
    b.steer += (0 - b.steer) * dt * 4
    c.steerIdle = 9
  } else {
    // --- on the wheels: rotate / de-rotate, steer, keep straight
    const thr = b.throttle > 0.55
    const fast = clamp((b.keas - 60) / 80, 0, 1)
    if (stick.pitch > 0.01) c.thetaRef = Math.min(Math.max(c.thetaRef, b.theta) + 0, 10.5 * DEG)
    c.thetaRef += (stick.pitch > 0 ? stick.pitch * 5.5 : stick.pitch * 4) * DEG * dt
    if (c.thetaCmd != null) c.thetaRef += clamp(c.thetaCmd - c.thetaRef, -3 * DEG * dt, 3 * DEG * dt)
    else if (stick.pitch === 0 && !thr) c.thetaRef += clamp(-0.5 * DEG - c.thetaRef, -2.2 * DEG * dt, 2.2 * DEG * dt)
    if (b.noseDown && stick.pitch <= 0.01 && c.thetaCmd == null) c.thetaRef = Math.min(b.theta, c.thetaRef)
    c.thetaRef = clamp(c.thetaRef, -2 * DEG, 11.5 * DEG)
    c.thetaRef = clamp(c.thetaRef, b.theta - 4 * DEG, b.theta + 4 * DEG)
    qDes = clamp(2 * (c.thetaRef - b.theta), -3.2 * DEG, 4.5 * DEG)
    kq = 4
    c.phiRef = 0; pDes = -1.5 * b.phi * fast

    const s = clamp(stick.yaw + stick.roll, -1, 1)
    c.steerIdle = Math.abs(s) > 0.02 ? 0 : c.steerIdle + dt
    const spd = b.gs, maxA = (spd < 8 ? 34 : Math.max(2.2, 34 * 8 / spd * clamp(1.25 - spd / 160, 0.5, 1))) * DEG
    let steer
    if (c.steerIdle < 0.35) { c.psiRef = b.psi + b.r * 0.35; steer = s * maxA } else {
      if (c.trackBias !== null && c.assists) c.psiRef += clamp(wrap(c.trackBias - c.psiRef), -2.5 * DEG * dt, 2.5 * DEG * dt)
      steer = spd > 0.6 ? clamp(1.3 * wrap(c.psiRef - b.psi) - 0.55 * b.r, -maxA, maxA) : 0
    }
    b.steer += clamp(steer - b.steer, -70 * DEG * dt, 70 * DEG * dt)
    rDes = c.steerIdle < 0.35 ? s * 5 * DEG : clamp(1.4 * wrap(c.psiRef - b.psi), -4 * DEG, 4 * DEG)
    c.limited = false
  }

  // --- allocate to surfaces
  const Ip = b.Ip ?? SPEC.Ip, Iy = b.Iy ?? SPEC.Iy, Ir = b.Ir ?? SPEC.Ir
  const need = Ip * kq * (qDes - b.q) - b.mAero - (c.air ? 0 : b.mGear * 0.9)
  let dp = b.noseDown && !c.air && stick.pitch <= 0 && c.thetaCmd == null ? stick.pitch * 0.4 : need / Math.max(2e5, Mq * elevonPitchPower(M))
  dp = clamp(dp, -0.85, 1)
  const rollCmd = (Ir * 5 * (pDes - b.p) - b.lAero) / Math.max(1e5, Mb * elevonRollPower(M))
  const room = Math.max(0.35, 1 - Math.abs(dp))
  b.cmdRoll = clamp(rollCmd, -room, room)
  b.cmdPitch = clamp(dp, -1 + 0.3 * Math.abs(b.cmdRoll), 1 - 0.3 * Math.abs(b.cmdRoll))
  // Pure feedback in yaw (no knowledge of thrust asymmetry): an unstart kicks before the SAS catches it.
  const yawAuth = c.air ? clamp(1.15 - 0.2 * M, 0.45, 1) : 1
  b.cmdRudder = clamp((Iy * 2.6 * (rDes - b.r) - b.nAero) / Math.max(1e5, Mb * rudderPower(M)), -yawAuth, yawAuth)
}
