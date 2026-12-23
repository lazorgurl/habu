// Terrain flattening shared verbatim by the terrain worker (mesh + normals) and the main thread (heightAt fallback),
// so physics and pixels see the same numbers.
import { DEG, WGS_A } from './mercator.js'

export function compileFlatten({ polygon, height, blend = 60, plane = null }) {
  const lat0 = polygon[0][0], lon0 = polygon[0][1]
  const kx = DEG * Math.cos(lat0 * DEG) * WGS_A, ky = DEG * WGS_A
  const px = [], py = []
  let latS = 90, latN = -90, lonW = 180, lonE = -180
  for (const [la, lo] of polygon) {
    px.push((lo - lon0) * kx); py.push((la - lat0) * ky)
    latS = Math.min(latS, la); latN = Math.max(latN, la); lonW = Math.min(lonW, lo); lonE = Math.max(lonE, lo)
  }
  const mLat = blend / ky, mLon = blend / kx
  return {
    lat0, lon0, kx, ky, px, py, height, blend, box: [latS - mLat, latN + mLat, lonW - mLon, lonE + mLon],
    plane: plane && { lat: plane.lat, lon: plane.lon, ke: plane.east * DEG * Math.cos(plane.lat * DEG) * WGS_A, kn: plane.north * DEG * WGS_A }
  }
}

// Signed distance (metres, negative inside) to the polygon.
export function polyDistance(f, lat, lon) {
  const x = (lon - f.lon0) * f.kx, y = (lat - f.lat0) * f.ky, { px, py } = f
  let best = Infinity, inside = false
  for (let i = 0, n = px.length, j = n - 1; i < n; j = i++) {
    const ex = px[j] - px[i], ey = py[j] - py[i], wx = x - px[i], wy = y - py[i]
    const t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (ex * ex + ey * ey || 1)))
    const dx = wx - ex * t, dy = wy - ey * t
    best = Math.min(best, dx * dx + dy * dy)
    if ((py[i] > y) !== (py[j] > y) && x < (px[j] - px[i]) * (y - py[i]) / (py[j] - py[i]) + px[i]) inside = !inside
  }
  const d = Math.sqrt(best)
  return inside ? -d : d
}

export const planeHeight = (f, lat, lon) =>
  f.plane ? f.height + f.plane.ke * (lon - f.plane.lon) + f.plane.kn * (lat - f.plane.lat) : f.height

export const inBox = (b, lat, lon) => lat >= b[0] && lat <= b[1] && lon >= b[2] && lon <= b[3]
export const boxHits = (b, latS, latN, lonW, lonE) => b[0] <= latN && b[1] >= latS && b[2] <= lonE && b[3] >= lonW

export function applyFlattens(list, lat, lon, h) {
  for (let i = 0; i < list.length; i++) {
    const f = list[i]
    if (!inBox(f.box, lat, lon)) continue
    const d = polyDistance(f, lat, lon)
    if (d <= 0) { h = planeHeight(f, lat, lon); continue }
    if (d >= f.blend) continue
    const t = 1 - d / f.blend, w = t * t * t * (t * (6 * t - 15) + 10)
    h += (planeHeight(f, lat, lon) - h) * w
  }
  return h
}
