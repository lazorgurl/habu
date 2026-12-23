// Elevation: fetch + PNG decode (no canvas), mesh building in tile-centred ECEF, slope/AO/water-depth texture.
import {
  DEG, WGS_A, WGS_E2, CIRC, GRID, NV1, NVERT, NRM, lonOf, latOf, DEPRESSIONS
} from './mercator.js'
import { applyFlattens, polyDistance, boxHits } from './flatten.js'

const URL_E = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`
let flattens = [], masks = []
const cache = new Map()          // key -> { data, promise, waiters, ctrl, used }
const CACHE_MAX = 140
let tick = 0
const live = new Map()           // job id -> { cancelled, held:Set }

// ---------------------------------------------------------------- PNG
async function decodePNG(buf) {
  const v = new DataView(buf), u8 = new Uint8Array(buf)
  let p = 8, w = 0, h = 0, ch = 0
  const idat = []
  while (p < u8.length) {
    const len = v.getUint32(p), type = v.getUint32(p + 4)
    if (type === 0x49484452) {
      w = v.getUint32(p + 8); h = v.getUint32(p + 12)
      const depth = u8[p + 16], ct = u8[p + 17]
      ch = ct === 2 ? 3 : ct === 6 ? 4 : 0
      if (depth !== 8 || !ch || u8[p + 20]) throw new Error('unsupported png')
    } else if (type === 0x49444154) idat.push(u8.subarray(p + 8, p + 8 + len))
    p += 12 + len
  }
  const raw = new Uint8Array(await new Response(new Blob(idat).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer())
  const stride = w * ch, out = new Uint8Array(stride * h)
  for (let y = 0, r = 0, o = 0; y < h; y++, o += stride) {
    const f = raw[r++]
    const up = o - stride
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? out[o + i - ch] : 0, b = y ? out[up + i] : 0
      let pr = 0
      if (f === 1) pr = a
      else if (f === 2) pr = b
      else if (f === 3) pr = (a + b) >> 1
      else if (f === 4) {
        const c = y && i >= ch ? out[up + i - ch] : 0
        const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c)
        pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      out[o + i] = raw[r++] + pr
    }
  }
  const H = new Float32Array(w * h)
  for (let i = 0, j = 0; i < H.length; i++, j += ch) H[i] = out[j] * 256 + out[j + 1] + out[j + 2] / 256 - 32768
  return H
}

const upsample = (src, qx, qy) => {     // quadrant of a parent tile, bilinear x2
  const out = new Float32Array(65536)
  for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
    const fx = Math.max(0, Math.min(255, qx * 128 + i / 2 - 0.25)), fy = Math.max(0, Math.min(255, qy * 128 + j / 2 - 0.25))
    const x0 = Math.min(254, fx | 0), y0 = Math.min(254, fy | 0), a = fx - x0, b = fy - y0, k = y0 * 256 + x0
    out[j * 256 + i] = (src[k] * (1 - a) + src[k + 1] * a) * (1 - b) + (src[k + 256] * (1 - a) + src[k + 257] * a) * b
  }
  return out
}

// The deep levels hold corrupt coastal tiles (one constant wrong height, or spikes to -2000 m): hold each to its parent.
// Tiles that are constant over relief or disagree as a whole are dropped; single pixels are clamped to the parent's local range plus a margin.
function vet(H, P, qx, qy) {
  let flat = true
  for (let i = 1; i < 65536 && flat; i++) flat = H[i] === H[0]
  let lo = Infinity, hi = -Infinity
  const mn = new Float32Array(16384), mx = new Float32Array(16384)
  for (let j = 0; j < 128; j++) for (let i = 0; i < 128; i++) {
    let a = Infinity, b = -Infinity
    for (let v = -1; v < 2; v++) for (let u = -1; u < 2; u++) {
      const h = P[Math.max(0, Math.min(255, qy * 128 + j + v)) * 256 + Math.max(0, Math.min(255, qx * 128 + i + u))]
      if (h < a) a = h
      if (h > b) b = h
    }
    const m = 2 + 0.6 * (b - a), k = j * 128 + i
    mn[k] = a - m; mx[k] = b + m
    if (a < lo) lo = a
    if (b > hi) hi = b
  }
  if (flat && (hi - lo > 1 || Math.abs(H[0] - lo) > 1)) return upsample(P, qx, qy)
  let bad = 0
  for (let j = 0, o = 0; j < 256; j++) for (let i = 0; i < 256; i++, o++) {
    const k = (j >> 1) * 128 + (i >> 1), h = H[o]
    if (h < mn[k]) { H[o] = mn[k]; bad++ }
    else if (h > mx[k]) { H[o] = mx[k]; bad++ }
  }
  if (bad > 2600) return upsample(P, qx, qy)                     // over 4 %: the tile disagrees as a whole
  if (lo < 2) {                                                  // shorelines and sea floor stay the parent's, so neighbouring tiles agree
    const U = upsample(P, qx, qy)
    for (let o = 0; o < 65536; o++) if (U[o] < 2) { const t = Math.max(0, (U[o] + 0.5) / 2.5); H[o] = U[o] + (H[o] - U[o]) * t * t * (3 - 2 * t) }
  }
  return H
}

async function load(z, x, y, signal) {
  const pk = ((y >> 1) * 32768 + (x >> 1)) * 16 + z - 1
  const parent = z >= 13 ? cache.get(pk)?.data || load(z - 1, x >> 1, y >> 1, signal) : null
  if (parent?.catch) parent.catch(() => {})                      // awaited below; a failed fetch must not surface twice
  const r = await fetch(URL_E(z, x, y), { signal })
  if (r.ok) { try { const H = await decodePNG(await r.arrayBuffer()); return parent ? vet(H, await parent, x & 1, y & 1) : H } catch (e) { if (signal.aborted || z === 0) throw e } }
  else if (r.status >= 500 || r.status === 429 || z === 0) throw new Error('http ' + r.status)
  return upsample(await (parent || load(z - 1, x >> 1, y >> 1, signal)), x & 1, y & 1)   // permanently missing: best coarser data
}

function elev(z, x, y, job) {
  const key = (y * 32768 + x) * 16 + z
  let e = cache.get(key)
  if (!e) {
    const ctrl = new AbortController()
    e = { data: null, ctrl, waiters: 0, used: 0 }
    e.promise = load(z, x, y, ctrl.signal).then(d => { e.data = d; return d }, err => { cache.delete(key); throw err })
    cache.set(key, e)
  }
  e.used = ++tick
  if (!e.data && !job.held.has(e)) { job.held.add(e); e.waiters++ }
  return e.promise
}

function trim() {
  if (cache.size <= CACHE_MAX) return
  const list = [...cache].filter(([, e]) => e.data).sort((a, b) => a[1].used - b[1].used)
  for (let i = 0; i < list.length && cache.size > CACHE_MAX * 0.8; i++) cache.delete(list[i][0])
}

// ---------------------------------------------------------------- half float
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer)
function half(v) {
  f32[0] = v
  const x = u32[0], s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 255) - 112
  if (e <= 0) return e < -10 ? s : s | (((x & 0x7fffff) | 0x800000) >> (14 - e))
  return e >= 31 ? s | 0x7bff : s | (e << 10) | ((x >>> 13) & 0x3ff)
}

// ---------------------------------------------------------------- build
const PAD = 64, WS = NRM + 2 * PAD, win = new Float32Array(WS * WS)
const DIRS = [...Array(8)].map((_, i) => [Math.cos(i * Math.PI / 4), Math.sin(i * Math.PI / 4)])
const STEPS = [1.5, 4, 9, 18, 34, 60]
const AON = 33

async function build(z, x, y, job) {
  const ez = z - 1, en = 2 ** ez, ex = x >> 1, ey = y >> 1, qx = x & 1, qy = y & 1
  const nx = ex + (qx ? 1 : -1), ny = ey + (qy ? 1 : -1)
  const tx = ((nx % en) + en) % en, okY = ny >= 0 && ny < en
  const [t00, t10, t01, t11] = await Promise.all([
    elev(ez, ex, ey, job), elev(ez, tx, ey, job),
    okY ? elev(ez, ex, ny, job) : null, okY ? elev(ez, tx, ny, job) : null
  ])
  if (job.cancelled) return null
  // window of source pixels [-PAD, NRM+PAD) around the tile, in elevation pixels
  const ox = qx * 128 - PAD, oy = qy * 128 - PAD
  for (let j = 0; j < WS; j++) {
    let sy = oy + j, ta = t00, tb = t10
    if (sy < 0) { if (okY) { ta = t01; tb = t11; sy += 256 } else sy = 0 }
    else if (sy > 255) { if (okY) { ta = t01; tb = t11; sy -= 256 } else sy = 255 }
    for (let i = 0; i < WS; i++) {
      let sx = ox + i, t = ta
      if (sx < 0) { sx += 256; t = tb } else if (sx > 255) { sx -= 256; t = tb }
      win[j * WS + i] = t[sy * 256 + sx]
    }
  }
  const n = 2 ** z, latN = latOf(y, n), latS = latOf(y + 1, n), lonW = lonOf(x, n), lonE = lonOf(x + 1, n)
  const boxes = DEPRESSIONS.filter(b => boxHits(b, latS, latN, lonW, lonE))
  const pxM = CIRC / (n * NRM) * Math.cos((latN + latS) / 2 * DEG)     // metres per height texel
  const margin = (latN - latS) * 0.02
  const fl = flattens.filter(f => boxHits(f.box, latS - margin, latN + margin, lonW - margin, lonE + margin))
  const mk = masks.filter(f => boxHits(f.box, latS, latN, lonW, lonE))

  if (fl.length) for (let j = PAD - 2; j < NRM + PAD + 2; j++) {
    const la = latOf(y + (j - PAD + 0.5) / NRM, n)
    for (let i = PAD - 2; i < NRM + PAD + 2; i++) win[j * WS + i] = applyFlattens(fl, la, lonOf(x + (i - PAD + 0.5) / NRM, n), win[j * WS + i])
  }

  const level = (la, lo) => {   // undefined: ordinary sea-level rules. null: dry depression. number: inland sea level
    for (const b of boxes) if (la >= b[0] && la <= b[1] && lo >= b[2] && lo <= b[3]) return b[4]
    return undefined
  }

  // ---- mesh
  const heights = new Float32Array(NV1 * NV1), pos = new Float32Array(NVERT * 4), hv = new Float32Array(NVERT)
  const cosO = new Float64Array(NV1), sinO = new Float64Array(NV1), lons = new Float64Array(NV1)
  for (let i = 0; i < NV1; i++) { lons[i] = lonOf(x + i / GRID, n); cosO[i] = Math.cos(lons[i] * DEG); sinO[i] = Math.sin(lons[i] * DEG) }
  const step = NRM / GRID
  let minH = Infinity, maxH = -Infinity
  for (let j = 0; j < NV1; j++) {
    const la = latOf(y + j / GRID, n), wy = PAD + j * step
    for (let i = 0; i < NV1; i++) {
      const k = wy * WS + PAD + i * step
      let h = (win[k] + win[k - 1] + win[k - WS] + win[k - WS - 1]) * 0.25
      const lv = boxes.length ? level(la, lons[i]) : undefined
      if (lv === undefined) h = Math.max(h, 0)
      else if (lv !== null && h < lv + 2) h = lv
      if (fl.length) h = applyFlattens(fl, la, lons[i], h)
      heights[j * NV1 + i] = h
      if (h < minH) minH = h
      if (h > maxH) maxH = h
    }
  }
  const mid = heights[(GRID / 2) * NV1 + GRID / 2]
  const cLat = latOf(y + 0.5, n) * DEG, cLon = lonOf(x + 0.5, n) * DEG
  const cN = WGS_A / Math.sqrt(1 - WGS_E2 * Math.sin(cLat) ** 2)
  const cx = (cN + mid) * Math.cos(cLat) * Math.cos(cLon), cy = (cN + mid) * Math.cos(cLat) * Math.sin(cLon), cz = (cN * (1 - WGS_E2) + mid) * Math.sin(cLat)
  let r2 = 0
  const quad = pxM * step
  for (let j = 0; j < NV1; j++) {
    const laD = latOf(y + j / GRID, n), la = laD * DEG, s = Math.sin(la), c = Math.cos(la), N = WGS_A / Math.sqrt(1 - WGS_E2 * s * s)
    for (let i = 0; i < NV1; i++) {
      const k = j * NV1 + i
      let h = heights[k]
      for (const m of mk) if (polyDistance(m, laD, lons[i]) < -1.5 * quad) { h -= m.height; break }  // sink under paved overlays
      const X = (N + h) * c * cosO[i] - cx, Y = (N + h) * c * sinO[i] - cy, Z = (N * (1 - WGS_E2) + h) * s - cz
      pos[k * 4] = X; pos[k * 4 + 1] = Y; pos[k * 4 + 2] = Z; hv[k] = h
      r2 = Math.max(r2, X * X + Y * Y + Z * Z)
    }
  }
  // skirts repeat the border vertices: N, S, W, E
  for (let e = 0, o = NV1 * NV1; e < 4; e++) for (let i = 0; i < NV1; i++, o++) {
    const k = e === 0 ? i : e === 1 ? GRID * NV1 + i : e === 2 ? i * NV1 : i * NV1 + GRID
    pos[o * 4] = pos[k * 4]; pos[o * 4 + 1] = pos[k * 4 + 1]; pos[o * 4 + 2] = pos[k * 4 + 2]; hv[o] = hv[k]
  }

  // ---- sky visibility on a coarse global lattice (continuous across tiles)
  const ao = new Float32Array(AON * AON), ast = NRM / (AON - 1)
  for (let j = 0; j < AON; j++) for (let i = 0; i < AON; i++) {
    const px = PAD + i * ast, py = PAD + j * ast, h0 = (win[py * WS + px] + win[(py - 1) * WS + px - 1]) * 0.5
    let sum = 0
    for (let d = 0; d < 8; d++) {
      let t = 0
      for (let s = 0; s < 6; s++) {
        const l = STEPS[s], q = win[(py + DIRS[d][1] * l | 0) * WS + (px + DIRS[d][0] * l | 0)]
        const g = (Math.max(q, 0) - Math.max(h0, 0)) / (l * pxM)
        if (g > t) t = g
      }
      sum += t * t / (1 + t * t)
    }
    ao[j * AON + i] = 1 - sum / 8
  }

  // ---- slope E, slope N, sky visibility, signed water depth
  let cur = new Float32Array(NRM * NRM * 4)
  for (let j = 0; j < NRM; j++) {
    const la = latOf(y + (j + 0.5) / NRM, n), inv = 1 / (2 * CIRC / (n * NRM) * Math.cos(la * DEG))
    const aj = Math.min(AON - 2, (j + 0.5) / ast | 0), afy = (j + 0.5) / ast - aj
    for (let i = 0; i < NRM; i++) {
      const k = (j + PAD) * WS + i + PAD, o = (j * NRM + i) * 4, h = win[k]
      const lv = boxes.length ? level(la, lonOf(x + (i + 0.5) / NRM, n)) : undefined
      let se = 0, sn = 0, w
      if (lv === undefined) {
        se = (Math.max(win[k + 1], 0) - Math.max(win[k - 1], 0)) * inv; sn = (Math.max(win[k - WS], 0) - Math.max(win[k + WS], 0)) * inv
        w = -h
      } else {
        const f = lv === null ? -1e9 : lv + 2
        se = (Math.max(win[k + 1], f) - Math.max(win[k - 1], f)) * inv; sn = (Math.max(win[k - WS], f) - Math.max(win[k + WS], f)) * inv
        w = lv === null ? -40 : f - h
      }
      const ai = Math.min(AON - 2, (i + 0.5) / ast | 0), afx = (i + 0.5) / ast - ai, q = aj * AON + ai
      cur[o] = se; cur[o + 1] = sn
      cur[o + 2] = (ao[q] * (1 - afx) + ao[q + 1] * afx) * (1 - afy) + (ao[q + AON] * (1 - afx) + ao[q + AON + 1] * afx) * afy
      cur[o + 3] = Math.max(-40, Math.min(9000, w))
    }
  }
  const mips = []
  for (let s = NRM; ; s >>= 1) {
    const m = new Uint16Array(s * s * 4)
    for (let i = 0; i < m.length; i++) m[i] = half(cur[i])
    mips.push(m)
    if (s === 1) break
    const h = s >> 1, nx2 = new Float32Array(h * h * 4)
    for (let j = 0; j < h; j++) for (let i = 0; i < h; i++) for (let c = 0; c < 4; c++) {
      const a = (j * 2 * s + i * 2) * 4 + c
      nx2[(j * h + i) * 4 + c] = (cur[a] + cur[a + 4] + cur[a + s * 4] + cur[a + s * 4 + 4]) * 0.25
    }
    cur = nx2
  }
  return { pos, hv, heights, mips, center: [cx, cy, cz], radius: Math.sqrt(r2), minH, maxH }
}

self.onmessage = async ({ data: m }) => {
  if (m.type === 'config') { flattens = m.flattens; masks = m.masks; return }
  if (m.type === 'cancel') {
    const j = live.get(m.id)
    if (j) { j.cancelled = true; for (const e of j.held) if (--e.waiters <= 0 && !e.data) e.ctrl.abort() }
    return
  }
  const job = { cancelled: false, held: new Set() }
  live.set(m.id, job)
  try {
    const r = await build(m.z, m.x, m.y, job)
    if (!r) self.postMessage({ id: m.id, cancelled: true })
    else self.postMessage({ id: m.id, ok: true, ...r }, [r.pos.buffer, r.hv.buffer, r.heights.buffer, ...r.mips.map(a => a.buffer)])
  } catch (e) {
    self.postMessage({ id: m.id, cancelled: job.cancelled, error: String(e) })
  }
  live.delete(m.id)
  if (!job.cancelled) for (const e of job.held) e.waiters--
  trim()
}
