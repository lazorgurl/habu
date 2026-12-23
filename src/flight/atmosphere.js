// 1976 US Standard Atmosphere to 86 km (geometric altitude in, geopotential layers inside).
const R = 287.05287, G0 = 9.80665, RE = 6356766
const HB = [0, 11000, 20000, 32000, 47000, 51000, 71000, 84852]
const LB = [-0.0065, 0, 0.001, 0.0028, 0, -0.0028, -0.002, 0]
const TB = [288.15], PB = [101325]
const layerP = (i, T, dH) => LB[i] === 0
  ? PB[i] * Math.exp(-G0 * dH / (R * TB[i]))
  : PB[i] * Math.pow(TB[i] / T, G0 / (R * LB[i]))
for (let i = 0; i < 7; i++) {
  TB[i + 1] = TB[i] + LB[i] * (HB[i + 1] - HB[i])
  PB[i + 1] = layerP(i, TB[i + 1], HB[i + 1] - HB[i])
}

export const RHO0 = 1.225, P0 = 101325
export const KT = 0.514444444, FT = 0.3048

// Writes { T (K), p (Pa), rho (kg/m3), a (m/s) } into out.
export function atmosphere(z, out = {}) {
  const H = Math.min(84852, Math.max(-2000, RE * z / (RE + z)))
  let i = 0
  while (i < 6 && H >= HB[i + 1]) i++
  const T = TB[i] + LB[i] * (H - HB[i])
  out.T = T
  out.p = layerP(i, T, H - HB[i])
  out.rho = out.p / (R * T)
  out.a = Math.sqrt(1.4 * R * T)
  return out
}

const _a = {}
// Geometric altitude at which `mach` gives `keas` (knots). Monotonic in altitude, so bisect.
export function altitudeFor(mach, keas) {
  const q = 0.5 * RHO0 * (keas * KT) ** 2, p = q / (0.7 * mach * mach)
  let lo = -1000, hi = 45000
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; atmosphere(m, _a).p > p ? lo = m : hi = m }
  return (lo + hi) / 2
}
