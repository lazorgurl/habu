// Per-field local frame: x east, y up, z south (three.js map frame) around an ECEF anchor, plus the field's height plane.
import { Quaternion, Vector3 } from 'three'
import { A, DEG, E2, geodeticToECEF, mapFrameQuaternion } from '../core/geo.js'

export function createFrame(data, sloped) {
  const { lat, lon } = data, h0 = data.plane.h
  const s = Math.sin(lat * DEG), c = Math.cos(lat * DEG)
  const Rn = A / Math.sqrt(1 - E2 * s * s), Rm = Rn * (1 - E2) / (1 - E2 * s * s)
  const ge = sloped ? data.plane.e : 0, gn = sloped ? data.plane.n : 0
  const anchor = geodeticToECEF(lat, lon, h0)
  const quaternion = mapFrameQuaternion(lat, lon)
  const inverse = quaternion.clone().invert()
  // plane slopes are defined on contract metres (lon * cos(lat0) * A, lat * A); convert from true metres
  const ke = ge * A / (Rn + h0), kn = gn * A / (Rm + h0), tn = Math.tan(lat * DEG) / Rn
  const drop = (e, n) => (e * e / Rn + n * n / Rm) / 2
  return {
    lat, lon, h0, anchor, quaternion, inverse,
    plane: { lat, lon, east: ge, north: gn },
    drop,
    // local y of the field plane under (east, north) metres
    y: (e, n) => ke * e * (1 + n * tn) + kn * n - drop(e, n),
    // local y of an absolute height
    yAbs: (h, e, n) => h - h0 - drop(e, n),
    planeHeight: (la, lo) => h0 + ge * (lo - lon) * DEG * c * A + gn * (la - lat) * DEG * A,
    toLatLon(e, n) {
      let la = lat + n / (Rm + h0) / DEG
      la -= e * e * tn / (2 * (Rm + h0)) / DEG
      return { lat: la, lon: lon + e / ((Rn + h0) * Math.cos(la * DEG)) / DEG }
    },
    toLocal(la, lo, h, out = new Vector3()) { return geodeticToECEF(la, lo, h, out).sub(anchor).applyQuaternion(inverse) }
  }
}
export const identity = new Quaternion()
