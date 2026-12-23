// Streaming web-mercator quadtree globe. See CONTRACTS.md for the public API.
import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Frustum, Group, Matrix4, Mesh, Sphere, Vector3 } from 'three'
import { ecefToGeodetic } from '../core/geo.js'
import { DEG, WGS_A, WGS_E2, CIRC, GRID, NV1, NVERT, NRM, IMG, MAX_LAT, lonOf, latOf, mercX, mercY } from './mercator.js'
import { compileFlatten, applyFlattens, polyDistance, planeHeight, boxHits } from './flatten.js'
import { LayerPool } from './gpu.js'
import { bakeDetail } from './detail.js'
import { createTerrainMaterial } from './material.js'
import { createTerrainShadow } from './shadow.js'
import { lightingUniforms } from '../sky/lighting.js'
import { createPoles } from './poles.js'

export const ATTRIBUTION = [
  'Elevation: Terrain Tiles, Mapzen/AWS Open Data. Sources include 3DEP and SRTM courtesy of the U.S. Geological Survey, GMTED2010 (USGS/NGA), ETOPO1 (NOAA), ArcticDEM (NSF/Polar Geospatial Center), EU-DEM (Copernicus), and national agencies listed at github.com/tilezen/joerd',
  'Imagery: Sentinel-2 cloudless 2016 by EOX IT Services GmbH (s2maps.eu), CC BY 4.0, contains modified Copernicus Sentinel data 2016',
  'US imagery: USGS The National Map, Orthoimagery (public domain)',
  'Blue Marble Next Generation and Black Marble 2016: NASA Earth Observatory / NASA EOSDIS GIBS'
]

const ROOT_Z = 2, MAX_Z = 16, IMG_MAX_WORLD = 13, IMG_MAX_US = 16, NIGHT_Z = 8
const FADE = 0.28                    // s, parent <-> child cross-fade
const HIDDEN = 0.32                  // off-screen tiles stay this much coarser
const NEW = 0, WAIT = 1, READY = 2

class Tile {
  constructor(z, x, y, parent) {
    this.z = z; this.x = x; this.y = y; this.parent = parent; this.children = null
    const n = 2 ** z
    this.lonW = lonOf(x, n); this.lonE = lonOf(x + 1, n); this.latN = latOf(y, n); this.latS = latOf(y + 1, n)
    this.lonC = (this.lonW + this.lonE) / 2
    this.minH = parent ? parent.minH : 0; this.maxH = parent ? parent.maxH : 9000
    this.state = NEW; this.terrain = null; this.imgDone = false; this.imgLayer = -1; this.nrmLayer = -1; this.mesh = null
    this.jobT = 0; this.jobI = 0; this.priority = 0; this.wanted = -1; this.used = -1; this.fails = 0; this.retryAt = 0
    this.split = 0; this.refined = false; this.err = 0; this.drawn = -1; this.stale = false
    this.pendT = null; this.pendI = null
    this.night = 0; this.nightLayer = -1; this.forced = false
    this.center = new Vector3(); this.radius = 0
    const s = parent ? 2 ** (z) : n
    this.unit = 2 ** (22 - z)
    this.ox = (x * this.unit) % 512; this.oy = -((y * this.unit) % 512)
    this.lx = (x * this.unit) % 8192; this.ly = -((y * this.unit) % 8192)
    this.cos = Math.cos((this.latN + this.latS) / 2 * DEG)
    this.sphere = new Sphere()
  }
}

export function createGlobe({ renderer, world, scene, quality = {} }) {
  const Q = { sse: 1.5, imgLayers: 600, nrmLayers: 768, detail: 1, detailRange: 9000, ...quality }
  const group = new Group(); group.name = 'globe'
  const imgPool = new LayerPool(renderer, { size: IMG, layers: Q.imgLayers, kind: 'rgba8' })
  const nrmPool = new LayerPool(renderer, { size: NRM, layers: Q.nrmLayers, kind: 'rgba16f' })
  const nightPool = new LayerPool(renderer, { size: 256, layers: 72, kind: 'r8' })
  const detail = bakeDetail(renderer)
  const shadow = createTerrainShadow({ renderer, sun: lightingUniforms.uSunDirWorld.value })
  const material = createTerrainMaterial({ img: imgPool.texture, nrm: nrmPool.texture, det: detail, night: nightPool.texture, shadow: shadow.uniforms })
  const uT = material.uniforms.uT.value
  material.uniforms.uQuality.value.set(Q.detail, Q.detailRange, 0, 0)

  // ---------------------------------------------------------------- shared grid
  const gridArr = new Float32Array(NVERT * 3)
  for (let j = 0, k = 0; j < NV1; j++) for (let i = 0; i < NV1; i++, k += 3) { gridArr[k] = i / GRID; gridArr[k + 1] = j / GRID }
  const idx = []
  for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
    const a = j * NV1 + i, b = a + 1, c = a + NV1, d = c + 1
    idx.push(a, c, d, a, d, b)                      // diagonal a-d, relied on by meshHeight() and the morph
  }
  for (let e = 0; e < 4; e++) for (let i = 0; i < NV1; i++) {
    const s = NV1 * NV1 + e * NV1 + i, k = e === 0 ? i : e === 1 ? GRID * NV1 + i : e === 2 ? i * NV1 : i * NV1 + GRID
    gridArr[s * 3] = gridArr[k * 3]; gridArr[s * 3 + 1] = gridArr[k * 3 + 1]; gridArr[s * 3 + 2] = 1
    if (i === GRID) continue
    const k2 = e < 2 ? k + 1 : k + NV1
    if (e === 0 || e === 3) idx.push(k, k2, s, k2, s + 1, s)
    else idx.push(k, s, k2, k2, s, s + 1)
  }
  const gridAttr = new BufferAttribute(gridArr, 3), indexAttr = new BufferAttribute(new Uint16Array(idx), 1)

  const meshPool = []
  function acquireMesh() {
    if (meshPool.length) return meshPool.pop()
    const g = new BufferGeometry()
    g.setIndex(indexAttr); g.setAttribute('aGrid', gridAttr)
    g.setAttribute('aPos', new BufferAttribute(new Float32Array(NVERT * 4), 4).setUsage(DynamicDrawUsage))
    g.setAttribute('aH', new BufferAttribute(new Float32Array(NVERT), 1).setUsage(DynamicDrawUsage))
    g.boundingSphere = new Sphere(new Vector3(), 1e7)
    const m = new Mesh(g, material)
    m.frustumCulled = false; m.matrixAutoUpdate = false; m.matrixWorldAutoUpdate = false; m.visible = false
    m.onBeforeRender = bindTile
    m.userData.shadow = shadow.mesh(g)
    group.add(m)
    return m
  }

  // ---------------------------------------------------------------- tiles
  const roots = []
  for (let y = 0; y < 2 ** ROOT_Z; y++) for (let x = 0; x < 2 ** ROOT_Z; x++) roots.push(new Tile(ROOT_Z, x, y, null))
  const loaded = new Set()
  const flattens = [], masks = []
  let frame = 0, time = 0, now = 0
  const poles = createPoles({ imgPool, nrmPool, material, heightAt: (la, lo) => dataHeight(la, lo) })
  for (const m of poles.meshes) { m.onBeforeRender = bindTile; group.add(m) }

  // Imagery / relief / night textures come from the deepest ancestor that owns one.
  const REF = { layer: 0, s: 1, ox: 0, oy: 0, texel: 1, tile: null }
  function imageRef(t) {
    let a = t, s = 1, ox = 0, oy = 0
    while (a.imgLayer < 0 && a.parent) { ox = (ox + (a.x & 1)) * 0.5; oy = (oy + (a.y & 1)) * 0.5; s *= 0.5; a = a.parent }
    REF.layer = Math.max(0, a.imgLayer); REF.s = s; REF.ox = ox; REF.oy = oy; REF.texel = CIRC / (IMG * 2 ** a.z) * t.cos; REF.tile = a
    return REF
  }
  function bindTile() {
    const t = this.userData.tile
    if (t.pole) t.bind(uT)
    else {
      let r = imageRef(t)
      uT[0].set(r.s, r.ox, r.oy, r.layer)
      const texel = r.texel
      const blend = t.parent ? t.parent.split : 1
      if (blend < 1) {
        r = imageRef(t.parent)
        uT[1].set(r.s * 0.5, r.ox + (t.x & 1) * 0.5 * r.s, r.oy + (t.y & 1) * 0.5 * r.s, r.layer)
        uT[2].set(t.nrmLayer, t.parent.nrmLayer, (t.x & 1) * 0.5, (t.y & 1) * 0.5)
      } else uT[2].set(t.nrmLayer, -1, 0, 0)
      uT[3].set(blend, t.skirt, t.cos, t.unit)
      uT[4].set(t.ox, t.oy, texel, r.texel)
      let a = t, s = 1, ox = 0, oy = 0
      while (a && a.nightLayer < 0) { ox = (ox + (a.x & 1)) * 0.5; oy = (oy + (a.y & 1)) * 0.5; s *= 0.5; a = a.parent }
      if (a) { uT[5].set(s, ox, oy, a.nightLayer); a.used = frame } else uT[5].set(1, 0, 0, -1)
      uT[6].set(t.center.x, t.center.y, t.center.z, t.z)
      uT[7].set(t.lx, t.ly, CIRC / (NRM * 2 ** t.z) * t.cos, 0)
      const w = 2 ** -t.z
      uT[8].set(t.x * w - shadow.ref.x, t.y * w - shadow.ref.y, w, 0)
    }
    material.uniformsNeedUpdate = true
  }

  // ---------------------------------------------------------------- workers
  const jobs = new Map()             // id -> { tile, kind, worker }
  let nextId = 1
  const tw = [0, 1].map(() => new Worker(new URL('./terrain.worker.js', import.meta.url), { type: 'module' }))
  const iw = [0, 1, 2].map(() => new Worker(new URL('./imagery.worker.js', import.meta.url), { type: 'module' }))
  const flight = { t: 0, i: 0 }
  const LIMIT = { t: 18, i: 20 }
  const done = []
  for (const w of [...tw, ...iw]) {
    w.load = 0
    w.onmessage = ({ data }) => {
      const j = jobs.get(data.id)
      jobs.delete(data.id); w.load--
      if (!j) return
      flight[j.kind === 'terrain' ? 't' : 'i']--
      const t = j.tile
      if (j.kind === 'terrain') t.jobT = 0; else if (j.kind === 'night') t.night = 0; else t.jobI = 0
      if (data.cancelled) return
      if (!data.ok) {
        stats.failures++
        if (j.kind === 'night') t.night = -1
        t.fails++; t.retryAt = now + Math.min(45, 0.7 * 2 ** t.fails)
        if (t.fails > 1 && t.z <= ROOT_Z + 1) offlineFallback(t, j.kind)
        return
      }
      stats.downloads++
      done.push({ t, kind: j.kind, data })
    }
    w.onerror = e => { console.error('globe worker', e.message); e.preventDefault?.() }
  }
  function post(tile, kind) {
    const id = nextId++
    let w
    if (kind === 'terrain') { w = tw[((tile.x >> 3) + (tile.y >> 3)) & 1]; tile.jobT = id; flight.t++ }
    else { w = iw[0]; for (const c of iw) if (c.load < w.load) w = c; if (kind === 'night') tile.night = id; else tile.jobI = id; flight.i++ }
    w.load++
    jobs.set(id, { tile, kind, w })
    w.postMessage({ type: 'job', id, kind, z: tile.z, x: tile.x, y: tile.y })
  }
  const cancel = id => { const j = jobs.get(id); if (j) j.w.postMessage({ type: 'cancel', id }) }

  // No network at all: smooth ellipsoid with neutral colours so the sim still runs.
  function offlineFallback(t, kind) {
    if (kind === 'terrain' && !t.terrain && !t.pendT) {
      const c = new Vector3(), n = 2 ** t.z, heights = new Float32Array(NV1 * NV1), pos = new Float32Array(NVERT * 4), hv = new Float32Array(NVERT)
      ecef(latOf(t.y + 0.5, n), t.lonC, 0, c)
      const v = new Vector3(); let r = 0
      for (let k = 0; k < NVERT; k++) { ecef(latOf(t.y + gridArr[k * 3 + 1], n), lonOf(t.x + gridArr[k * 3], n), 0, v).sub(c); pos[k * 4] = v.x; pos[k * 4 + 1] = v.y; pos[k * 4 + 2] = v.z; r = Math.max(r, v.length()) }
      const mips = []; for (let s = NRM; s >= 1; s >>= 1) { const m = new Uint16Array(s * s * 4); for (let i = 0; i < m.length; i += 4) { m[i + 2] = 0x3c00; m[i + 3] = 0xc900 } mips.push(m) }
      done.push({ t, kind, data: { pos, hv, heights, mips, center: [c.x, c.y, c.z], radius: r, minH: 0, maxH: 0 } })
      t.fallback = true
    } else if (kind === 'image' && !t.imgDone && !t.pendI) {
      const mips = []; for (let s = IMG; s >= 1; s >>= 1) { const m = new Uint8Array(s * s * 4); for (let i = 0; i < m.length; i += 4) { m[i] = 128; m[i + 1] = 117; m[i + 2] = 96 } mips.push(m) }
      done.push({ t, kind, data: { mips } })
      t.fallback = true
    }
  }

  // ---------------------------------------------------------------- residency
  const ecef = (lat, lon, h, out) => {
    const s = Math.sin(lat * DEG), c = Math.cos(lat * DEG), N = WGS_A / Math.sqrt(1 - WGS_E2 * s * s)
    return out.set((N + h) * c * Math.cos(lon * DEG), (N + h) * c * Math.sin(lon * DEG), (N * (1 - WGS_E2) + h) * s)
  }
  const usableImage = t => t.z <= IMG_MAX_WORLD || (t.z <= IMG_MAX_US && inUS(t))
  function inUS(t) {
    const la = (t.latN + t.latS) / 2, lo = t.lonC
    return (la > 24.3 && la < 49.6 && lo > -125.2 && lo < -66.6) || (la > 18.7 && la < 22.5 && lo > -160.6 && lo < -154.6) ||
      (la > 17.5 && la < 18.7 && lo > -67.4 && lo < -64.4) || (la > 51 && la < 71.6 && lo > -170 && lo < -129)
  }
  // Sentinel mosaics stop at the ice shelves (flat white or blue fill): keep Blue Marble there and let detail shading carry it.
  const noImagery = t => !usableImage(t) || (t.z > 8 && ((t.latN + t.latS) / 2 < -60 || (t.latN + t.latS) / 2 > 82.5))

  function finalize({ t, kind, data }) {
    if (kind === 'night') {
      if (data.none) { t.night = -2; return }
      let l = nightPool.alloc()
      if (l < 0) { evictNight(); l = nightPool.alloc() }
      if (l < 0) { t.night = 0; return }
      nightPool.upload(l, data.mips); t.nightLayer = l; nightTiles.add(t)
      return
    }
    if (kind === 'image') {
      if (!data.none) {
        const l = t.imgLayer >= 0 ? t.imgLayer : imgPool.alloc()
        if (l < 0) { t.retryAt = now + 0.5; return }
        imgPool.upload(l, data.mips); t.imgLayer = l
      }
      t.imgDone = true
    } else {
      const l = t.nrmLayer >= 0 ? t.nrmLayer : nrmPool.alloc()
      if (l < 0) { t.retryAt = now + 0.5; return }
      nrmPool.upload(l, data.mips); t.nrmLayer = l
      t.center.fromArray(data.center); t.radius = data.radius; t.minH = data.minH; t.maxH = data.maxH
      const m = t.mesh ?? acquireMesh()
      t.mesh = m; m.userData.tile = t; t.shadowMesh = m.userData.shadow
      m.geometry.attributes.aPos.array.set(data.pos); m.geometry.attributes.aPos.needsUpdate = true
      m.geometry.attributes.aH.array.set(data.hv); m.geometry.attributes.aH.needsUpdate = true
      t.terrain = { heights: data.heights }
      t.morphed = false; t.stale = false
      if (t.parent?.refined) morph(t)
      const size = CIRC / 2 ** t.z * t.cos
      t.skirt = Math.max(size * 0.012, (t.maxH - t.minH) * 0.10, 2) + size * size / 5e8
    }
    loaded.add(t); t.used = Math.max(t.used, frame - 1)
    if (t.terrain && t.imgDone && t.state !== READY) { t.state = READY; t.fails = 0; poles.dirty = poles.dirty || t.z <= 5 }
  }
  let pressure = 1, loading = true, version = 0, drawnHash = 0

  // Morph delta: where the parent's triangles lie relative to our vertices, along up.
  function morph(t) {
    const p = t.parent
    t.morphed = true
    const a = t.mesh.geometry.attributes.aPos, A = a.array
    if (!p || !p.mesh) return
    const P = p.mesh.geometry.attributes.aPos.array
    const dx = p.center.x - t.center.x, dy = p.center.y - t.center.y, dz = p.center.z - t.center.z
    const ox = (t.x & 1) * GRID / 2, oy = (t.y & 1) * GRID / 2
    for (let j = 0; j < NV1; j++) for (let i = 0; i < NV1; i++) {
      const o = (j * NV1 + i) * 4, a0 = ((oy + (j >> 1)) * NV1 + ox + (i >> 1)) * 4, a1 = ((oy + ((j + 1) >> 1)) * NV1 + ox + ((i + 1) >> 1)) * 4
      const X = A[o], Y = A[o + 1], Z = A[o + 2]
      let ux = t.center.x + X, uy = t.center.y + Y, uz = (t.center.z + Z) * 1.0067395
      const l = 1 / Math.sqrt(ux * ux + uy * uy + uz * uz)
      A[o + 3] = (((P[a0] + P[a1]) / 2 + dx - X) * ux + ((P[a0 + 1] + P[a1 + 1]) / 2 + dy - Y) * uy + ((P[a0 + 2] + P[a1 + 2]) / 2 + dz - Z) * uz) * l
    }
    for (let e = 0, o = NV1 * NV1; e < 4; e++) for (let i = 0; i < NV1; i++, o++) A[o * 4 + 3] = A[(e === 0 ? i : e === 1 ? GRID * NV1 + i : e === 2 ? i * NV1 : i * NV1 + GRID) * 4 + 3]
    a.needsUpdate = true
  }

  function unload(t) {
    imgPool.release(t.imgLayer); nrmPool.release(t.nrmLayer)
    if (t.mesh) { t.mesh.visible = false; t.mesh.userData.tile = null; meshPool.push(t.mesh) }
    t.imgLayer = t.nrmLayer = -1; t.mesh = null; t.shadowMesh = null; t.terrain = null; t.imgDone = false; t.state = NEW; t.split = 0; t.refined = false
    loaded.delete(t)
  }
  const hasLoadedChild = t => t.children && t.children.some(c => c.terrain || c.imgLayer >= 0 || c.children)
  const evictList = []
  function evict() {
    const needI = 28 - imgPool.free.length, needN = 36 - nrmPool.free.length
    if (needI <= 0 && needN <= 0) return
    evictList.length = 0
    for (const t of loaded) if (t.z > ROOT_Z && t.used < frame - 20 && !hasLoadedChild(t)) evictList.push(t)
    evictList.sort((a, b) => a.used - b.used)
    let i = needI, n = needN
    if (evictList.length < Math.max(i, n)) {            // pool smaller than the wish list: sacrifice deep off-screen tiles
      const spare = []
      for (const t of loaded) if (t.z > 5 && !t.vis && t.used >= frame - 20 && !hasLoadedChild(t)) spare.push(t)
      spare.sort((a, b) => b.z - a.z || a.err - b.err)
      evictList.push(...spare)
    }
    for (const t of evictList) {
      if (i <= 0 && n <= 0) break
      if (t.imgLayer >= 0) i--
      n--
      unload(t)
      stats.evictions++
      const p = t.parent
      if (p?.children && p.children.every(c => !c.terrain && c.imgLayer < 0 && !c.children && !c.jobT && !c.jobI && c.nightLayer < 0 && c.used < frame - 20)) { p.children = null; p.refined = false; p.split = 0 }
    }
  }
  const nightTiles = new Set()
  function evictNight() {
    let o = null
    for (const t of nightTiles) if (t.z > ROOT_Z && t.used < frame - 5 && (!o || t.used < o.used)) o = t
    if (o) { nightPool.release(o.nightLayer); o.nightLayer = -1; o.night = 0; nightTiles.delete(o) }
  }

  // ---------------------------------------------------------------- selection
  const view = { ecef: new Vector3(), lat: 0, lon: 0, h: 0, pix: 0.001, dh: 0 }
  const frustum = new Frustum(), pm = new Matrix4(), tmp = new Vector3(), geo = {}
  const requests = [], drawList = []
  const setView = (v, p) => { v.ecef.copy(p); ecefToGeodetic(p, geo); v.lat = geo.lat; v.lon = geo.lon; v.h = geo.h; const h = Math.max(0, geo.h) + 600; v.dh = Math.sqrt(h * (2 * 6356752 + h)) }

  function nearest(t, v) {           // distance from the eye to the closest point of the tile's height slab
    const lat = v.lat < t.latS ? t.latS : v.lat > t.latN ? t.latN : v.lat
    let d = v.lon - t.lonC; d -= Math.round(d / 360) * 360
    const hw = (t.lonE - t.lonW) / 2, lon = t.lonC + (d < -hw ? -hw : d > hw ? hw : d)
    const h = v.h < t.minH ? t.minH : v.h > t.maxH ? t.maxH : v.h
    const s = Math.sin(lat * DEG), c = Math.cos(lat * DEG), N = WGS_A / Math.sqrt(1 - WGS_E2 * s * s)
    const x = (N + h) * c * Math.cos(lon * DEG) - v.ecef.x, y = (N + h) * c * Math.sin(lon * DEG) - v.ecef.y, z = (N * (1 - WGS_E2) + h) * s - v.ecef.z
    t.cosN = c
    return Math.sqrt(x * x + y * y + z * z)
  }
  // > 1: this tile is too coarse. Texel size over pixel size.
  const errorOf = (t, d, v) => {
    let e = CIRC / (IMG * 2 ** t.z) * t.cosN / (Math.max(d, 1) * v.pix * Q.sse) * pressure
    if (t.z >= IMG_MAX_WORLD && !inUS(t)) e *= 0.8
    if (t.forced && d < 70000) e *= 3.5     // keep airfield flattening crisp from afar
    return e
  }
  const below = (t, d, v) => d > v.dh + Math.sqrt(2 * 6378137 * Math.max(0, t.maxH + 600) ) + 1000

  function visible(t) {
    if (!t.radius) return true
    t.sphere.center.copy(t.center).sub(world.origin); t.sphere.radius = t.radius + t.skirt
    return frustum.intersectsSphere(t.sphere)
  }
  function kids(t) {
    if (!t.children) {
      const x = t.x * 2, y = t.y * 2, z = t.z + 1
      t.children = [new Tile(z, x, y, t), new Tile(z, x + 1, y, t), new Tile(z, x, y + 1, t), new Tile(z, x + 1, y + 1, t)]
      for (const c of t.children) { markForced(c) }
    }
    return t.children
  }
  const markForced = t => { t.forced = flattens.some(f => boxHits(f.box, t.latS, t.latN, t.lonW, t.lonE)) }

  // Everything out to the horizon gets its coarse levels before anything local is sharpened.
  const rank = (t, e, vis) => (t.z <= 10 ? (12 - t.z) * (vis ? 1000 : 60) : 0) + Math.min(e, 50) * (vis ? 3 : 1)
  function hasImage(t) { for (let a = t; a; a = a.parent) if (a.imgLayer >= 0) return true; return false }
  function want(t, prio) {
    if (t.wanted !== frame) {
      t.wanted = frame; t.priority = prio
      // while loading, relief shows as soon as it exists, tinted by an ancestor's photo
      if (loading && t.state !== READY && t.terrain && t.z <= 12 && hasImage(t)) t.state = READY
      if (t.state !== READY || !t.imgDone || t.stale) requests.push(t); else counts.have++
      counts.want++
    }
    else if (prio > t.priority) t.priority = prio
    t.used = frame
  }
  const counts = { want: 0, have: 0, lag: 0, lagMax: 0, fading: 0, behind: 0 }

  // request-only descent: everything the given eye would like, whatever is resident now
  function dream(t, v, bias, depthLeft) {
    const d = nearest(t, v)
    if (below(t, d, v)) return
    const e = errorOf(t, d, v) * bias
    want(t, e * 0.5 / (1 + t.z * 0.02))
    if (e > 1 && t.z < MAX_Z && depthLeft > 0) for (const c of kids(t)) dream(c, v, bias, depthLeft - 1)
  }

  function visit(t, dt, merge) {
    const d = nearest(t, view), hid = below(t, d, view), vis = !hid && visible(t)
    const e = hid ? 0 : errorOf(t, d, view) * (vis ? 1 : HIDDEN)
    t.err = e; t.vis = vis
    want(t, rank(t, e, vis))
    let go = !merge && t.z < MAX_Z && e > (t.refined ? 0.82 : 1)
    if (go || t.refined) {
      const c = kids(t)
      let ready = true
      for (let i = 0; i < 4; i++) if (c[i].state !== READY) { ready = false; break }
      if (!t.refined && go) {
        if (ready) {
          t.refined = true; t.split = vis && !loading ? 0 : 1
          for (let i = 0; i < 4; i++) if (!c[i].morphed) morph(c[i])
        } else {
          for (let i = 0; i < 4; i++) request(c[i], vis)
          if (vis) { counts.lag = Math.max(counts.lag, Math.log2(e)); counts.behind++ }
        }
      }
      if (t.refined) {
        if (!ready) { t.refined = false; t.split = 0 }           // something was evicted underneath: fall back to ourselves
        else {
          if (go) { t.split = Math.min(1, t.split + (vis && !loading ? dt / FADE * Math.min(8, Math.max(1, e - 0.5)) : 1)); if (t.split < 1) counts.fading++ }
          else {
            let leaf = true
            for (let i = 0; i < 4; i++) if (c[i].refined) leaf = false
            if (leaf) { t.split -= vis ? dt / FADE : 1; if (t.split <= 0) { t.split = 0; t.refined = false } }
          }
          if (t.refined) {
            const hold = !go || t.split < 1
            for (let i = 0; i < 4; i++) visit(c[i], dt, hold)
            return
          }
        }
      }
    }
    if (!hid) drawList.push(t)
  }
  // descend into not-yet-drawable territory so several zooms stream in parallel
  function request(t, pvis) {
    const d = nearest(t, view)
    if (below(t, d, view)) { want(t, 0.2); return }
    const vis = pvis && visible(t), e = errorOf(t, d, view) * (vis ? 1 : HIDDEN)
    want(t, rank(t, t.parent.err, vis)); t.err = e
    if (e > 1 && t.z < MAX_Z) for (const c of kids(t)) request(c, vis)
  }

  // ---------------------------------------------------------------- preload
  const preloads = []
  const pv = { ecef: new Vector3(), lat: 0, lon: 0, h: 0, pix: 0.00115, dh: 0 }
  function preloadPass(p) {
    pv.lat = p.lat; pv.lon = p.lon; pv.h = Math.max(dataHeight(p.lat, p.lon), 0) + 60; pv.pix = view.pix
    ecef(pv.lat, pv.lon, pv.h, pv.ecef); pv.dh = Math.sqrt(2 * 6.4e6 * (Math.max(pv.h, 0) + 300))
    p.want = p.have = 0
    const rec = t => {
      const d = nearest(t, pv)
      if (t.z > ROOT_Z && d > pv.dh + Math.sqrt(12.8e6 * Math.max(0, t.maxH))) return
      p.want++; if (t.state === READY && t.imgDone && !t.stale) p.have++
      // sharp inside the radius, one to two levels softer from there to the horizon
      const e = errorOf(t, Math.max(d, 400), pv) * (d < p.radius * 0.35 ? 0.8 : d < p.radius ? 0.55 : 0.3)
      want(t, rank(t, e, true) + 5)
      if (e > 1 && t.z < MAX_Z) for (const c of kids(t)) rec(c)
    }
    const m = 2 ** ROOT_Z
    const r = roots[Math.min(m - 1, Math.floor(mercY(p.lat) * m)) * m + Math.min(m - 1, Math.floor(mercX(p.lon) * m))]
    for (const q of roots) if (q === r || nearest(q, pv) < pv.dh) rec(q)
    if ((p.have === p.want && ++p.stable > 2) || now > p.deadline) { p.settled = true; p.resolve() }
  }

  // ---------------------------------------------------------------- heights
  function deepest(mx, my) {
    const m = 2 ** ROOT_Z
    let t = roots[Math.min(m - 1, Math.max(0, Math.floor(my * m))) * m + (((Math.floor(mx * m) % m) + m) % m)]
    if (!t.terrain) return null
    for (;;) {
      if (!t.children) return t
      const n = 2 ** (t.z + 1), c = t.children[(Math.floor(my * n) & 1) * 2 + (Math.floor(mx * n) & 1)]
      if (!c.terrain) return t
      t = c
    }
  }
  // Same triangles the GPU draws.
  function meshHeight(t, mx, my) {
    const n = 2 ** t.z, u = Math.max(0, Math.min(GRID, (mx * n - t.x) * GRID)), v = Math.max(0, Math.min(GRID, (my * n - t.y) * GRID))
    const i = Math.min(GRID - 1, Math.floor(u)), j = Math.min(GRID - 1, Math.floor(v)), a = u - i, b = v - j, H = t.terrain.heights, k = j * NV1 + i
    const A = H[k], D = H[k + NV1 + 1]
    return b > a ? A + (H[k + NV1] - A) * b + (D - H[k + NV1]) * a : A + (H[k + 1] - A) * a + (D - H[k + 1]) * b
  }
  function dataHeight(lat, lon) {
    const mx = mercX(((lon + 180) % 360 + 360) % 360 - 180), my = mercY(lat), t = deepest(mx, my)
    return t ? meshHeight(t, mx, my) : 0
  }
  function heightAt(lat, lon) {
    if (lat > MAX_LAT || lat < -MAX_LAT) return poles.heightAt(lat, lon)
    const mx = mercX(((lon + 180) % 360 + 360) % 360 - 180), my = mercY(lat), t = deepest(mx, my)
    const h = t ? meshHeight(t, mx, my) : 0
    // Coarse or stale data under a flatten: use the exact target instead (deep meshes already contain it).
    if (flattens.length && (!t || t.z < 15 || t.stale)) return applyFlattens(flattens, lat, lon, h)
    return h
  }

  function rebuild(f) {
    for (const w of tw) w.postMessage({ type: 'config', flattens, masks })
    const go = t => {
      if (!boxHits(f.box, t.latS, t.latN, t.lonW, t.lonE)) return
      markForced(t)
      if (t.jobT) { cancel(t.jobT); const j = jobs.get(t.jobT); if (j) { jobs.delete(t.jobT); flight.t--; } t.jobT = 0 }
      if (t.terrain) t.stale = true
      for (let i = done.length - 1; i >= 0; i--) if (done[i].t === t && done[i].kind === 'terrain') done.splice(i, 1)
      t.children?.forEach(go)
    }
    roots.forEach(go)
  }
  function addFlatten(o) { const f = compileFlatten(o); flattens.push(f); rebuild(f); addDark(o.polygon); return f }

  // Airfields bring their own lights: capsules around each flattened polygon (and Groom's valley) carry no city glow.
  const darks = [], DARK = 8, darkA = material.uniforms.uDarkA.value, darkB = material.uniforms.uDarkB.value
  function pushDark(la0, lo0, la1, lo1, r) { const d = { a: ecef(la0, lo0, 0, new Vector3()), b: ecef(la1, lo1, 0, new Vector3()), r, d: 0 }; darks.push(d) }
  function addDark(poly) {
    const P = poly.map(q => ecef(q[0], q[1], 0, new Vector3()))
    let L = -1, a = 0, b = 0
    for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) { const l = P[i].distanceTo(P[j]); if (l > L) { L = l; a = i; b = j } }
    if (L <= 0) return
    const ax = P[b].clone().sub(P[a]).divideScalar(L), v = new Vector3()
    let w = 0
    for (const q of P) { v.copy(q).sub(P[a]); w = Math.max(w, v.addScaledVector(ax, -v.dot(ax)).length()) }
    const inset = Math.min(w, L * 0.45) / L, m = (i, j, k) => poly[i][k] + (poly[j][k] - poly[i][k]) * inset
    pushDark(m(a, b, 0), m(a, b, 1), m(b, a, 0), m(b, a, 1), w + 120)
  }
  pushDark(37.24, -115.81, 37.24, -115.81, 6500)
  function placeDarks() {
    for (const d of darks) d.d = d.a.distanceToSquared(view.ecef)
    if (darks.length > DARK) darks.sort((a, b) => a.d - b.d)
    for (let i = 0; i < DARK; i++) {
      const d = darks[i]
      if (!d) { darkA[i].set(0, 0, 0, 0); continue }
      world.toWorld(d.a, tmp); darkA[i].set(tmp.x, tmp.y, tmp.z, d.r)
      world.toWorld(d.b, tmp); darkB[i].copy(tmp)
    }
  }
  // Sinks the drawn terrain a little under paved overlays (inset from the edge), never opening a hole. heightAt is unaffected.
  function addMask({ polygon, depth = 0.35 }) { const f = compileFlatten({ polygon, height: depth, blend: 0 }); masks.push(f); rebuild(f); return f }

  // ---------------------------------------------------------------- per frame
  const vel = new Vector3(), ahead = { ecef: new Vector3(), lat: 0, lon: 0, h: 0, pix: 0.001, dh: 0 }
  const stats = { drawn: 0, triangles: 0, loaded: 0, pending: 0, inflight: 0, behind: 0, lag: 0, downloads: 0, failures: 0, evictions: 0, uploads: 0, cpuMs: 0, uploadMs: 0, offline: false }
  const size = new Vector3()
  const byPriority = (a, b) => b.priority - a.priority
  let first = true

  function update(ctx) {
    const t0 = performance.now(), { camera } = ctx, dt = Math.min(0.1, ctx.dt || 0)
    frame++; time += dt; now = t0 / 1000
    camera.updateMatrixWorld()
    world.toECEF(tmp.setFromMatrixPosition(camera.matrixWorld), tmp)
    setView(view, tmp)
    renderer.getDrawingBufferSize(size)
    const H = ctx.renderHeight ?? size.y
    // LOD does not chase device-pixel supersampling beyond ~1100 lines: imagery is the limit, not pixels.
    view.pix = 2 * Math.tan(camera.getEffectiveFOV() * DEG / 2) / Math.min(H, 1100)
    pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    frustum.setFromProjectionMatrix(pm, camera.coordinateSystem, camera.reversedDepth)

    // finished downloads -> GPU, within a time budget; coarse first
    if (done.length) {
      const budget = first || preloads.length ? 9 : 2.6
      done.sort((a, b) => a.t.z - b.t.z)
      let k = 0
      do { finalize(done[k++]); stats.uploads++ } while (k < done.length && performance.now() - t0 < budget)
      done.splice(0, k)
    }
    stats.uploadMs = performance.now() - t0

    requests.length = 0; drawList.length = 0
    counts.want = counts.have = counts.lag = counts.behind = counts.fading = 0; loading = first || preloads.length > 0
    for (const r of roots) visit(r, dt, false)

    // look ahead along the velocity vector
    const s = ctx.state
    if (s?.velocity && s.velocity.lengthSq() > 6400) {
      vel.copy(s.velocity).multiplyScalar(ctx.state.timeScale || 1)
      for (let i = 1; i <= 2; i++) {
        tmp.copy(view.ecef).addScaledVector(vel, i * 5)
        tmp.setLength(view.ecef.length())              // follow the curve at constant height
        setView(ahead, tmp); ahead.pix = view.pix
        for (const r of roots) dream(r, ahead, i === 1 ? 0.8 : 0.6, 20)
      }
    }
    for (let i = preloads.length - 1; i >= 0; i--) { preloadPass(preloads[i]); if (preloads[i].settled) preloads.splice(i, 1) }

    // issue / cancel
    if (requests.length > 1) requests.sort(byPriority)
    let hold = false                                             // coarse elevation for the whole view goes before any finer photo
    if (loading) for (const t of requests) if (t.z <= 9 && !t.terrain) { hold = true; break }
    for (const t of requests) {
      if (t.retryAt > now) continue
      if (flight.t >= LIMIT.t && flight.i >= LIMIT.i) break
      const roomN = nrmPool.free.length - flight.t - 4, roomI = imgPool.free.length - flight.i - 4
      if ((!t.terrain || t.stale) && !t.jobT && flight.t < LIMIT.t && roomN > 0 && !inDone(t, 'terrain')) post(t, 'terrain')
      if (!t.imgDone && !t.jobI && !(hold && t.z > 5) && !inDone(t, 'image')) {
        if (noImagery(t)) { t.imgDone = true; if (t.terrain) t.state = READY; loaded.add(t) } else if (flight.i < LIMIT.i && roomI > 0) post(t, 'image')
      }
    }
    if ((frame & 7) === 0) {
      for (const [id, j] of jobs) if (j.kind !== 'night' && j.tile.wanted < frame - 45 && !j.cancelled) { j.cancelled = true; cancel(id) }
      evict()
      requestNight()
    }

    pressure = counts.want > nrmPool.layers * 0.82 ? Math.max(0.4, pressure * 0.985) : counts.want < nrmPool.layers * 0.70 ? Math.min(1, pressure * 1.004) : pressure
    stats.want = counts.want; stats.pressure = pressure

    // place
    for (const m of group.children) m.visible = false
    let n = 0, hash = 0
    const o = world.origin
    for (const t of drawList) hash = (hash * 31 + t.x * 7 + t.y * 13 + t.z) % 1e9
    if (hash !== drawnHash) { drawnHash = hash; version++ }
    if (Q.shadows !== false) shadow.update(view, drawList, version, frame, tmp.copy(view.ecef).normalize())
    for (const t of drawList) {
      if (!t.vis || !t.mesh || t.state !== READY) continue
      place(t.mesh, t.center, o); n++
    }
    if (poles.dirty && (frame & 31) === 0) poles.rebuild()
    for (const m of poles.meshes) { const p = m.userData.tile; tmp.copy(p.center).sub(o); p.sphere.center.copy(tmp); if (p.ready && frustum.intersectsSphere(p.sphere)) { place(m, p.center, o); n++ } }

    const u = material.uniforms
    u.uPix.value = 2 * Math.tan(camera.getEffectiveFOV() * DEG / 2) / H
    u.uTime.value = (ctx.time ?? time) % 3000
    placeDarks()
    stats.drawn = n; stats.triangles = n * idx.length / 3; stats.loaded = loaded.size; stats.pending = requests.length; stats.inflight = flight.t + flight.i
    stats.behind = counts.behind; stats.fading = counts.fading; stats.lag = counts.lag; stats.freeImg = imgPool.free.length; stats.freeNrm = nrmPool.free.length
    stats.offline = stats.downloads === 0 && stats.failures > 6
    let pw = counts.want, ph = counts.have
    if (preloads.length) { pw = preloads[0].want; ph = preloads[0].have }
    api.progress = pw ? ph / pw : 0
    if (first && counts.want > 16 && counts.have / counts.want > 0.98) first = false
    stats.cpuMs = performance.now() - t0
  }
  const inDone = (t, kind) => { for (let i = 0; i < done.length; i++) if (done[i].t === t && done[i].kind === kind) return true; return false }
  function place(m, c, o) {
    const e = m.matrixWorld.elements
    e[12] = c.x - o.x; e[13] = c.y - o.y; e[14] = c.z - o.z
    m.visible = true
  }
  const sun = material.uniforms.uSunDirWorld
  function requestNight() {
    for (const t of drawList) {
      if (!t.vis || !t.mesh) continue
      tmp.copy(t.center).normalize()
      if (tmp.dot(sun.value) > 0.08 + t.radius / WGS_A) continue
      let a = t
      while (a.z > NIGHT_Z) a = a.parent
      a.used = frame
      if (a.night === 0 && a.nightLayer < 0 && flight.i < LIMIT.i + 4) post(a, 'night')
    }
  }

  function preload(lat, lon, radiusM = 5000) {
    return new Promise(resolve => preloads.push({ lat, lon, radius: radiusM, resolve, want: 1, have: 0, stable: 0, settled: false, deadline: performance.now() / 1000 + 45 }))
  }
  function setQuality(q) { if (q.sse) Q.sse = q.sse; if (q.detail !== undefined) material.uniforms.uQuality.value.x = q.detail; if (q.detailRange) material.uniforms.uQuality.value.y = q.detailRange }

  const api = {
    group, update, heightAt, preload, addFlatten, addMask, stats, progress: 0, supportsFlattenPlane: true,
    setQuality, material, attribution: ATTRIBUTION, _debug: { roots, loaded, drawList, deepest, view }
  }
  scene?.add(group)
  return api
}
