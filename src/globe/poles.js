// Caps beyond the web-mercator limit (85.05 deg). Same shader as the tiles, with two synthetic texture layers.
import { BufferAttribute, BufferGeometry, Mesh, Sphere, Vector3 } from 'three'
import { DEG, WGS_A, WGS_E2, MAX_LAT, NRM, IMG } from './mercator.js'

const RINGS = 48, SEG = 256, POLE_H = 2835
const half = v => { const f = new Float32Array([v]), x = new Uint32Array(f.buffer)[0], e = ((x >>> 23) & 255) - 112; return e <= 0 ? 0 : ((x >>> 16) & 0x8000) | (e << 10) | ((x >>> 13) & 0x3ff) }

export function createPoles({ imgPool, nrmPool, material, heightAt }) {
  const mipsImg = (r, g, b, a) => { const o = []; for (let s = IMG; s; s >>= 1) { const m = new Uint8Array(s * s * 4); for (let i = 0; i < m.length; i += 4) { m[i] = r; m[i + 1] = g; m[i + 2] = b; m[i + 3] = a } o.push(m) } return o }
  const mipsNrm = w => { const o = [], h = half(w); for (let s = NRM; s; s >>= 1) { const m = new Uint16Array(s * s * 4); for (let i = 0; i < m.length; i += 4) { m[i + 2] = 0x3c00; m[i + 3] = h } o.push(m) } return o }
  const caps = [1, -1].map(sgn => {
    const img = imgPool.alloc(), nrm = nrmPool.alloc()
    imgPool.upload(img, sgn > 0 ? mipsImg(12, 26, 44, 255) : mipsImg(236, 239, 242, 0))
    nrmPool.upload(nrm, mipsNrm(sgn > 0 ? 3500 : -2800))
    const nv = (RINGS + 2) * (SEG + 1), idx = []
    const g = new BufferGeometry(), grid = new Float32Array(nv * 3)
    for (let r = 0; r < RINGS + 2; r++) for (let i = 0; i <= SEG; i++) {
      const k = r * (SEG + 1) + i, rr = Math.max(0, r - 1) / RINGS, a = i / SEG * 2 * Math.PI, rad = 1 - rr
      grid[k * 3] = 0.5 + 0.5 * rad * Math.cos(a); grid[k * 3 + 1] = 0.5 + 0.5 * rad * Math.sin(a); grid[k * 3 + 2] = r === 0 ? 1 : 0
      if (r <= RINGS && i < SEG) { const b = k + 1, c = k + SEG + 1, d = c + 1; sgn > 0 ? idx.push(k, b, c, b, d, c) : idx.push(k, c, b, b, c, d) }
    }
    g.setIndex(idx)
    g.setAttribute('aGrid', new BufferAttribute(grid, 3)); g.setAttribute('aPos', new BufferAttribute(new Float32Array(nv * 4), 4)); g.setAttribute('aH', new BufferAttribute(new Float32Array(nv), 1))
    const m = new Mesh(g, material)
    m.frustumCulled = false; m.matrixAutoUpdate = false; m.matrixWorldAutoUpdate = false; m.visible = false
    const cap = {
      pole: true, sgn, ready: false, center: new Vector3(0, 0, sgn * (WGS_A * Math.sqrt(1 - WGS_E2))), sphere: new Sphere(new Vector3(), 6e5), edge: new Float32Array(SEG + 1),
      bind(uT) {
        uT[0].set(1, 0, 0, img); uT[1].copy(uT[0]); uT[2].set(nrm, -1, 0, 0); uT[3].set(1, 6000, 1, 131072)
        uT[4].set(0, 0, 4000, 4000); uT[5].set(1, 0, 0, -1); uT[6].set(cap.center.x, cap.center.y, cap.center.z, 0); uT[7].set(0, 0, 8000, 0); uT[8].set(9, 9, 0, 0)
      }
    }
    m.userData.tile = cap
    return m
  })
  const capH = (sgn, rr, edge) => sgn > 0 ? 0 : edge + (POLE_H - edge) * (rr * rr * (3 - 2 * rr))
  const api = {
    meshes: caps, dirty: true,
    heightAt(lat, lon) {
      if (lat > 0) return 0
      const e = caps[1].userData.tile.edge, u = (((lon % 360) + 360) % 360) / 360 * SEG, i = Math.min(SEG - 1, u | 0)
      return capH(-1, (-lat - MAX_LAT) / (90 - MAX_LAT), e[i] + (e[i + 1] - e[i]) * (u - i))
    },
    rebuild() {
      api.dirty = false
      for (const m of caps) {
        const cap = m.userData.tile, P = m.geometry.attributes.aPos, H = m.geometry.attributes.aH, sm = new Float32Array(SEG)
        for (let i = 0; i < SEG; i++) sm[i] = cap.sgn > 0 ? 0 : heightAt(-MAX_LAT + 0.002, i / SEG * 360)
        for (let i = 0; i <= SEG; i++) cap.edge[i] = sm[i % SEG]
        for (let r = 0; r < RINGS + 2; r++) for (let i = 0; i <= SEG; i++) {
          const k = r * (SEG + 1) + i, rr = Math.max(0, r - 1) / RINGS, lat = cap.sgn * (MAX_LAT + (90 - MAX_LAT) * rr) * DEG, lon = i / SEG * 2 * Math.PI
          const h = capH(cap.sgn, rr, cap.edge[i]), s = Math.sin(lat), c = Math.cos(lat), N = WGS_A / Math.sqrt(1 - WGS_E2 * s * s)
          P.setXYZW(k, (N + h) * c * Math.cos(lon), (N + h) * c * Math.sin(lon), (N * (1 - WGS_E2) + h) * s - cap.center.z, 0); H.setX(k, h)
        }
        P.needsUpdate = true; H.needsUpdate = true; cap.ready = true
      }
    }
  }
  return api
}
