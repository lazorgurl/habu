// SR-71 aerodynamic and J58 propulsion model: pure functions of the flight condition.
// Tuned against the SR-71A-1 flight manual (speeds, AoA/g limits, climb schedule) and crew-published performance.
import { P0 } from './atmosphere.js'

export const DEG = Math.PI / 180
export const G0 = 9.80665
export const SPEC = {
  S: 167.2, b: 16.94, c: 11.49,            // m2, span, MAC
  empty: 27200, payload: 1500,             // kg; crew, oils, sensors
  fuelMax: 36400, massMax: 78000,          // JP-7: 80,280 lb. massMax is the structural figure
  engineY: 4.9,                            // nacelle offset from the centreline, m
  Ip: 2.05e6, Iy: 2.30e6, Ir: 3.1e5,       // pitch, yaw, roll inertia at 60 t, kg m2
  maxMach: 3.2, redMach: 3.3, maxKeas: 450, redKeas: 500, breakKeas: 640, breakMach: 3.65,
  citLimit: 700.15,                        // 427 C
  gearLimitKeas: 300, chuteLimitKeas: 210
}

// Piecewise-linear table with C1 smoothing (Catmull-Rom limited to monotone segments).
function table(xs, ys) {
  const n = xs.length, m = new Array(n)
  const d = i => (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i])
  m[0] = d(0); m[n - 1] = d(n - 2)
  for (let i = 1; i < n - 1; i++) {
    const a = d(i - 1), b = d(i)
    m[i] = a * b <= 0 ? 0 : 2 * a * b / (a + b)
  }
  return x => {
    if (x <= xs[0]) return ys[0]
    if (x >= xs[n - 1]) return ys[n - 1]
    let i = 0
    while (x > xs[i + 1]) i++
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, u = 1 - t
    return ys[i] * (1 + 2 * t) * u * u + ys[i + 1] * t * t * (3 - 2 * t) + h * (m[i] * t * u * u - m[i + 1] * t * t * u)
  }
}

// --- Aerodynamics ---------------------------------------------------------------------------------------------
const tCLa = table([0, 0.6, 0.95, 1.1, 1.4, 2, 2.6, 3.2, 3.6], [2.18, 2.24, 2.45, 2.5, 2.2, 1.75, 1.5, 1.34, 1.26])
const tVortex = table([0, 0.8, 1.2, 2, 3.2], [2.9, 2.7, 1.6, 0.8, 0.4])   // chine + leading-edge vortex lift
const tCD0 = table([0, 0.8, 0.92, 1.05, 1.2, 1.5, 2, 2.6, 3.2, 3.6], [0.0100, 0.0101, 0.0128, 0.0208, 0.0198, 0.0162, 0.0124, 0.0100, 0.0090, 0.0089])
const tK = table([0, 0.8, 1.05, 1.5, 2, 2.6, 3.2, 3.6], [0.23, 0.23, 0.30, 0.42, 0.54, 0.65, 0.73, 0.78]) // induced drag factor
const tNP = table([0, 0.8, 1.2, 2, 3.2], [0.255, 0.26, 0.305, 0.30, 0.285])          // neutral point, fraction MAC
const tCmD = table([0, 0.8, 1.2, 2, 3.2, 3.6], [0.125, 0.125, 0.105, 0.072, 0.048, 0.044]) // pitching moment at full elevon
const tClD = table([0, 0.9, 1.3, 2, 3.2], [0.042, 0.042, 0.03, 0.02, 0.0135])
const tCnB = table([0, 0.9, 1.3, 2, 3.2], [0.085, 0.09, 0.10, 0.075, 0.05])
const tCnD = table([0, 0.9, 1.3, 2, 3.2], [0.036, 0.036, 0.03, 0.021, 0.013])
const ALPHA_BREAK = 17 * DEG

export function liftCoefficient(mach, alpha, ground = 0) {
  const s = Math.sin(alpha), c = Math.cos(alpha)
  let cl = tCLa(mach) * s * c * c + tVortex(mach) * c * s * Math.abs(s)
  const over = Math.abs(alpha) - ALPHA_BREAK       // vortex breakdown: gentle, then deep
  if (over > 0) cl *= 1 / (1 + 14 * over * over + 1.6 * over)
  return cl * (1 + 0.17 * ground)
}

// Angle of attack for a lift coefficient (secant, warm-started).
export function alphaForLift(mach, cl, ground, guess) {
  let a = guess
  for (let i = 0; i < 3; i++) {
    const f = liftCoefficient(mach, a, ground) - cl
    const g = (liftCoefficient(mach, a + 0.002, ground) - cl - f) / 0.002
    a -= f / Math.max(0.8, g)
    if (a > 0.3) a = 0.3; else if (a < -0.2) a = -0.2
  }
  return a
}

export function dragCoefficient(mach, alpha, cl, elevon, gear, ground) {
  const stall = Math.max(0, Math.abs(alpha) - ALPHA_BREAK)
  const vortexDrag = tVortex(mach) > 1 ? 0.35 * cl * cl * Math.min(0.2, Math.abs(alpha)) : 0
  return tCD0(mach) + tK(mach) * cl * cl * (1 - 0.42 * ground) + vortexDrag +
    0.011 * elevon * elevon + 0.021 * gear + 1.5 * stall
}

export const inducedFactor = tK
export const neutralPoint = tNP
export const elevonPitchPower = tCmD
export const elevonRollPower = tClD
export const weathercock = tCnB
export const rudderPower = tCnD
export const CL_DELTA = 0.16                     // lift lost at full trailing-edge-up elevon
export const CM0 = 0.004

// 1 on the runway -> 0 a span above it
export const groundEffect = height => {
  if (height > 40) return 0
  const r = Math.max(0, height) / SPEC.b * 2.2
  return 1 / (1 + r * r * r * 1.6 + r)
}

export function alphaLimit(mach, altitude) {      // manual Section V: 14 low, 10 above FL250, 8 supersonic
  const sub = altitude < 6500 ? 13.5 : altitude > 7800 ? 10 : 13.5 - 3.5 * (altitude - 6500) / 1300
  if (mach < 0.95) return sub * DEG
  if (mach > 1.2) return 8 * DEG
  return (sub + (8 - sub) * (mach - 0.95) / 0.25) * DEG
}
export function gLimits(mach, mass, out) {         // manual figure 5-5, simplified
  const low = mass > 56000 ? 2.0 : 2.5
  out.max = mach < 1.9 ? low : mach < 2.1 ? low + (2.0 - low) * (mach - 1.9) / 0.2 : mach < 2.55 ? 2.0 : mach > 2.75 ? 1.5 : 2.0 - 2.5 * (mach - 2.55)
  out.min = mach < 2 ? 0 : 0.3
  return out
}

// --- J58 with mixed-compression inlet and ejector --------------------------------------------------------------
// Net installed thrust = T_SL * delta(ambient) * g(Mach). At Mach 3.2 most of g is inlet recovery and ejector.
const T_MAX = 151000
const tG = table([0, 0.3, 0.6, 0.9, 1.1, 1.4, 1.8, 2.2, 2.6, 3.0, 3.2, 3.35, 3.6], [1, 0.98, 1.10, 1.42, 1.72, 2.35, 3.65, 5.5, 7.9, 10.6, 11.9, 12.0, 8.5])
const tDry = table([0, 0.6, 0.9, 1.5, 2, 2.6, 3.2], [0.72, 0.66, 0.60, 0.50, 0.40, 0.29, 0.19])
const tIdle = table([0, 0.5, 0.9, 1.5, 3.2], [0.045, 0.0, -0.035, -0.045, -0.035])
const tSfcMax = table([0, 0.9, 1.5, 2.2, 3.2], [53, 60, 66, 66, 67])         // g/(kN s); 28.3 = 1 lb/lbf/h
const tSfcDry = table([0, 0.9, 1.5, 2.2, 3.2], [22.5, 29, 36, 46, 60])

// Per-engine thrust points (N) and fuel flows (kg/s) at a condition: idle, military, max burner.
export function engineRatings(mach, atm, out) {
  const delta = atm.p / P0
  const cold = Math.pow(288.15 / Math.max(216, atm.T), 0.25)                 // static cold-day gain fades with ram heating
  const max = T_MAX * delta * tG(mach) * (mach < 1 ? 1 + (cold - 1) * (1 - mach) : 1)
  out.max = max
  out.mil = max * tDry(mach)
  out.idle = max * tIdle(mach)
  out.ffMax = max * tSfcMax(mach) * 1e-6
  out.ffMil = Math.min(out.ffMax * 0.8, out.mil * tSfcDry(mach) * 1e-6)
  const ram = delta * Math.pow(1 + 0.2 * mach * mach, 2.2)
  out.ffIdle = Math.min(0.62 * Math.max(0.16, Math.min(1.1, ram)), out.ffMil * 0.8)
  return out
}
