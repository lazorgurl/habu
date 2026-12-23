// WGS84 geodesy in double precision. ECEF metres: +X = (0N,0E), +Y = (0N,90E), +Z = north pole.
import { Matrix4, Quaternion, Vector3 } from 'three'

export const DEG = Math.PI / 180
export const A = 6378137.0
export const F = 1 / 298.257223563
export const B = A * (1 - F)
export const E2 = F * (2 - F)
export const EP2 = (A * A - B * B) / (B * B)

export function geodeticToECEF(latDeg, lonDeg, h = 0, out = new Vector3()) {
  const lat = latDeg * DEG, lon = lonDeg * DEG
  const s = Math.sin(lat), c = Math.cos(lat)
  const N = A / Math.sqrt(1 - E2 * s * s)
  return out.set((N + h) * c * Math.cos(lon), (N + h) * c * Math.sin(lon), (N * (1 - E2) + h) * s)
}

// Bowring start + 2 fixed-point refinements: sub-mm up to orbital altitude.
export function ecefToGeodetic(p, out = {}) {
  const { x, y, z } = p
  const r = Math.hypot(x, y)
  const th = Math.atan2(z * A, r * B)
  let lat = Math.atan2(z + EP2 * B * Math.sin(th) ** 3, r - E2 * A * Math.cos(th) ** 3)
  let N = A
  for (let i = 0; i < 2; i++) {
    const s = Math.sin(lat)
    N = A / Math.sqrt(1 - E2 * s * s)
    lat = Math.atan2(z + E2 * N * s, r)
  }
  const s = Math.sin(lat), c = Math.cos(lat)
  N = A / Math.sqrt(1 - E2 * s * s)
  out.lat = lat / DEG
  out.lon = Math.atan2(y, x) / DEG
  out.h = r * c + z * s - A * A / N
  return out
}

export function enuBasis(latDeg, lonDeg, e = new Vector3(), n = new Vector3(), u = new Vector3()) {
  const lat = latDeg * DEG, lon = lonDeg * DEG
  const sl = Math.sin(lat), cl = Math.cos(lat), so = Math.sin(lon), co = Math.cos(lon)
  e.set(-so, co, 0); n.set(-sl * co, -sl * so, cl); u.set(cl * co, cl * so, sl)
  return { e, n, u }
}

// Rotation taking a local "map frame" (+X east, +Y up, -Z north; the three.js convention) to ECEF axes.
export function mapFrameQuaternion(latDeg, lonDeg, out = new Quaternion()) {
  const { e, n, u } = enuBasis(latDeg, lonDeg)
  return out.setFromRotationMatrix(new Matrix4().makeBasis(e, u, n.clone().negate()))
}

// Body frame: nose -Z, right wing +X, up +Y. heading clockwise from true north, pitch up +, bank right +. Degrees.
export function attitudeQuaternion(latDeg, lonDeg, headingDeg, pitchDeg, bankDeg, out = new Quaternion()) {
  mapFrameQuaternion(latDeg, lonDeg, out)
  const q = new Quaternion(), X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1)
  out.multiply(q.setFromAxisAngle(Y, -headingDeg * DEG))
  out.multiply(q.setFromAxisAngle(X, pitchDeg * DEG))
  return out.multiply(q.setFromAxisAngle(Z, -bankDeg * DEG))
}

const _e = new Vector3(), _n = new Vector3(), _u = new Vector3(), _f = new Vector3(), _r = new Vector3()
export function attitudeFromQuaternion(q, latDeg, lonDeg, out = {}) {
  enuBasis(latDeg, lonDeg, _e, _n, _u)
  _f.set(0, 0, -1).applyQuaternion(q)
  _r.set(1, 0, 0).applyQuaternion(q)
  out.heading = (Math.atan2(_f.dot(_e), _f.dot(_n)) / DEG + 360) % 360
  out.pitch = Math.asin(Math.max(-1, Math.min(1, _f.dot(_u)))) / DEG
  const hx = _f.dot(_n), hy = _f.dot(_e), hl = Math.hypot(hx, hy) || 1
  // level-right vector and its perpendicular
  _e.multiplyScalar(hx / hl).addScaledVector(_n, -hy / hl)
  const c = _r.dot(_e)
  _u.set(0, 1, 0).applyQuaternion(q)
  out.bank = Math.atan2(_u.dot(_e), c) / DEG
  return out
}

export function greatCircle(lat1, lon1, lat2, lon2) {
  const a = lat1 * DEG, b = lat2 * DEG, d = (lon2 - lon1) * DEG
  const h = Math.sin((b - a) / 2) ** 2 + Math.cos(a) * Math.cos(b) * Math.sin(d / 2) ** 2
  const distance = 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)))
  const bearing = (Math.atan2(Math.sin(d) * Math.cos(b), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(d)) / DEG + 360) % 360
  return { distance, bearing }
}
