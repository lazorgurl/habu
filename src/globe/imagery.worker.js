// Imagery -> linear-ish albedo. Every source is re-toned against Blue Marble at low spatial frequency, so
// Sentinel-2, USGS orthophotos and Blue Marble agree in colour and only differ in detail.
//   z <= 8   Blue Marble Next Generation (NASA)
//   z 9..13  Sentinel-2 cloudless 2016 (EOX; its z14 is only z13 resampled), gain-matched to Blue Marble at ~5 km
//   z 14..16 USGS orthophotos, gain-matched to the toned Sentinel-2 at ~120 m, feathered over it wherever USGS is transparent
// Output alpha is a "this pixel looks like water" score.
const BM = 0, S2 = 1, US = 2, NIGHT = 3
const URLS = [
  (z, x, y) => `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_NextGeneration/default/GoogleMapsCompatible_Level8/${z}/${y}/${x}.jpeg`,
  (z, x, y) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/${z}/${y}/${x}.jpg`,
  (z, x, y) => `https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/${z}/${y}/${x}`,
  (z, x, y) => `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/default/GoogleMapsCompatible_Level8/${z}/${y}/${x}.png`
]
const LIN = new Float32Array(256)
for (let i = 0; i < 256; i++) { const c = i / 255; LIN[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }
const ENC = new Uint8Array(4097)
for (let i = 0; i <= 4096; i++) { const c = i / 4096; ENC[i] = Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)) }
const clamp = (v, a, b) => v < a ? a : v > b ? b : v
const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }

const canvas = new OffscreenCanvas(256, 256), g2d = canvas.getContext('2d', { willReadFrequently: true })
const cache = new Map()
let tick = 0
const live = new Map()

async function fetchTile(src, z, x, y, signal) {
  const r = await fetch(URLS[src](z, x, y), { signal })
  if (!r.ok) {
    if (r.status >= 500 || r.status === 429) throw new Error('http ' + r.status)
    return null
  }
  const blob = await r.blob()
  if (src === US && blob.size < 900 && blob.type === 'image/png') return null     // the fully transparent placeholder
  let bmp
  try { bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }) } catch { return null }
  g2d.globalCompositeOperation = 'copy'
  g2d.drawImage(bmp, 0, 0, 256, 256)
  bmp.close()
  const d = g2d.getImageData(0, 0, 256, 256).data
  if (src === US) {                         // fully transparent or black "no data" fill
    let any = false
    for (let i = 3; i < d.length; i += 4) if (d[i]) { any = true; break }
    if (!any) return null
  }
  return d
}

// Shared low-zoom reference tiles, never aborted: they are few and everyone needs them.
function ref(src, z, x, y) {
  const n = 2 ** z
  x = ((x % n) + n) % n; y = clamp(y, 0, n - 1)
  const key = ((y * 65536 + x) * 32 + z) * 4 + src
  let e = cache.get(key)
  if (!e) {
    e = { p: fetchTile(src, z, x, y), used: 0, done: false }
    e.p.then(() => { e.done = true }, () => cache.delete(key))
    cache.set(key, e)
    if (cache.size > 110) {
      const l = [...cache].filter(([, v]) => v.done).sort((a, b) => a[1].used - b[1].used)
      for (let i = 0; i < 24 && i < l.length; i++) cache.delete(l[i][0])
    }
  }
  e.used = ++tick
  return e.p
}

// Tiles of zoom z covering the pixel window [px0,px1]x[py0,py1] (+margin) -> accessor returning (tile, offset)
async function windowed(src, z, px0, py0, px1, py1, m) {
  const x0 = Math.floor((px0 - m) / 256), x1 = Math.floor((px1 + m) / 256), y0 = Math.floor((py0 - m) / 256), y1 = Math.floor((py1 + m) / 256)
  const list = []
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) list.push(ref(src, z, x, y))
  const t = await Promise.all(list), w = x1 - x0 + 1, lim = 256 * 2 ** z - 1
  return { t, get(px, py) { py = clamp(py, 0, lim); this.o = ((py & 255) * 256 + (px & 255)) * 4; return t[((py >> 8) - y0) * w + (px >> 8) - x0] }, o: 0 }
}

// Water score from raw display colour (0..255)
function waterScore(r, g, b) {
  const t = b - 0.5 * g - 0.55 * r
  if (t < 3) return 0
  return sstep(4, 13, t) * (1 - sstep(105, 150, (r + g * 2 + b) * 0.25))
}

// Blue Marble display colour -> albedo
function bmAlbedo(d, o, out) {
  let r = LIN[d[o]], g = LIN[d[o + 1]], b = LIN[d[o + 2]]
  const l = 0.25 * r + 0.6 * g + 0.15 * b, k = 0.76 + 0.20 * sstep(0.45, 0.85, l)
  const warm = r > g ? 0.74 : 0.80                    // the mosaic is display-saturated
  r = l + (r - l) * warm; g = l + (g - l) * 0.80; b = l + (b - l) * warm
  const w = 1 - sstep(0.4, 0.8, l)                       // nudge the mosaic's pinkish drylands towards dusty yellow
  out[0] = clamp(r * k * (1 - 0.06 * w) + 0.008, 0, 0.88); out[1] = clamp(g * k * (1 + 0.015 * w) + 0.009, 0, 0.88); out[2] = clamp(b * k * (1 - 0.05 * w) + 0.007, 0, 0.90)
}
const S2_DEF = [0.46, 0.49, 0.48]                // global Sentinel display -> albedo gain where there is no land reference
const LZ = 5, S2_MAX = 13

// gain lattice (G+1)^2 x 3 taking linear Sentinel-2 to albedo for tile z/x/y
async function s2Gain(z, x, y, G) {
  const s = 2 ** (LZ - z) * 256, px = x * s, py = y * s
  const [bm, s2] = await Promise.all([windowed(BM, LZ, px, py, px + s, py + s, 3), windowed(S2, LZ, px, py, px + s, py + s, 3)])
  const out = new Float32Array((G + 1) * (G + 1) * 3), tint = new Float32Array(out.length), a = [0, 0, 0]
  for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) {
    const cx = px + i / G * s - 0.5, cy = py + j / G * s - 0.5, ix = Math.floor(cx), iy = Math.floor(cy)
    const e = 0.0012
    let r1 = e * S2_DEF[0], g1 = e * S2_DEF[1], b1 = e * S2_DEF[2], r2 = e, g2 = e, b2 = e
    for (let v = -1; v <= 2; v++) for (let u = -1; u <= 2; u++) {
      const wx = 1 - Math.abs(ix + u - cx) / 2, wy = 1 - Math.abs(iy + v - cy) / 2
      if (wx <= 0 || wy <= 0) continue
      const A = bm.get(ix + u, iy + v), ao = bm.o, B = s2.get(ix + u, iy + v), bo = s2.o
      if (!A || !B) continue
      const w = wx * wy * (1 - waterScore(A[ao], A[ao + 1], A[ao + 2])) * (1 - waterScore(B[bo], B[bo + 1], B[bo + 2]))
      if (w <= 0) continue
      bmAlbedo(A, ao, a)
      r1 += w * a[0]; g1 += w * a[1]; b1 += w * a[2]
      r2 += w * LIN[B[bo]]; g2 += w * LIN[B[bo + 1]]; b2 += w * LIN[B[bo + 2]]
    }
    const k = (j * (G + 1) + i) * 3
    out[k] = clamp(r1 / r2, 0.25, 1.5); out[k + 1] = clamp(g1 / g2, 0.25, 1.5); out[k + 2] = clamp(b1 / b2, 0.25, 1.6)
    const l = 0.25 * r1 + 0.6 * g1 + 0.15 * b1
    tint[k] = r1 / l; tint[k + 1] = g1 / l; tint[k + 2] = b1 / l
  }
  out.tint = tint
  return out
}

const lat = (g, G, n, u, v, c) => {      // bilinear lattice lookup, u,v in 0..1
  const x = u * G, y = v * G, i = Math.min(G - 1, x | 0), j = Math.min(G - 1, y | 0), a = x - i, b = y - j, W = G + 1
  const k = j * W + i
  return (g[k * n + c] * (1 - a) + g[(k + 1) * n + c] * a) * (1 - b) + (g[(k + W) * n + c] * (1 - a) + g[(k + W + 1) * n + c] * a) * b
}

function applyGain(col, g, G, comps = 3) {       // incremental bilinear over a 256^2 linear rgb(a) buffer
  const cell = 256 / G
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
    const k = (j * (G + 1) + i) * comps, k2 = k + (G + 1) * comps
    for (let y = 0; y < cell; y++) {
      const v = (y + 0.5) / cell
      const l0 = g[k] + (g[k2] - g[k]) * v, l1 = g[k + 1] + (g[k2 + 1] - g[k + 1]) * v, l2 = g[k + 2] + (g[k2 + 2] - g[k + 2]) * v
      const r0 = g[k + comps] + (g[k2 + comps] - g[k + comps]) * v, r1 = g[k + comps + 1] + (g[k2 + comps + 1] - g[k + comps + 1]) * v, r2 = g[k + comps + 2] + (g[k2 + comps + 2] - g[k + comps + 2]) * v
      let o = ((j * cell + y) * 256 + i * cell) * 4
      for (let x = 0; x < cell; x++, o += 4) {
        const u = (x + 0.5) / cell
        col[o] *= l0 + (r0 - l0) * u; col[o + 1] *= l1 + (r1 - l1) * u; col[o + 2] *= l2 + (r2 - l2) * u
      }
    }
  }
}

function finish(col, id) {             // linear rgba floats -> sRGB8 mip chain
  const mips = [], xfer = []
  for (let s = 256, cur = col; ; s >>= 1) {
    const m = new Uint8Array(s * s * 4)
    for (let i = 0; i < m.length; i += 4) {
      m[i] = ENC[clamp(cur[i] * 4096, 0, 4096) | 0]; m[i + 1] = ENC[clamp(cur[i + 1] * 4096, 0, 4096) | 0]; m[i + 2] = ENC[clamp(cur[i + 2] * 4096, 0, 4096) | 0]
      m[i + 3] = clamp(cur[i + 3] * 255 + 0.5, 0, 255)
    }
    mips.push(m); xfer.push(m.buffer)
    if (s === 1) break
    const h = s >> 1, nx = new Float32Array(h * h * 4), row = s * 4
    for (let j = 0; j < h; j++) for (let i = 0; i < h; i++) {
      const a = j * 2 * row + i * 8, o = (j * h + i) * 4
      for (let c = 0; c < 4; c++) nx[o + c] = (cur[a + c] + cur[a + 4 + c] + cur[a + row + c] + cur[a + row + 4 + c]) * 0.25
    }
    cur = nx
  }
  self.postMessage({ id, ok: true, mips }, xfer)
}

// Some of the service's render blocks are misregistered by a few pixels: cross-fade each border with the neighbour's
// mirrored rows so both sides meet at the same values.
function heal(d, [w, e, n, s]) {
  const R = 7
  for (let k = 0; k < R; k++) {
    const a = 0.5 * (1 - sstep(0, 1, (k + 0.5) / R))
    for (let i = 0; i < 256; i++) for (let c = 0; c < 3; c++) {
      let o, q
      if (w) { o = (i * 256 + k) * 4 + c; q = (i * 256 + 255 - k) * 4 + c; d[o] += (w[q] - d[o]) * a }
      if (e) { o = (i * 256 + 255 - k) * 4 + c; q = (i * 256 + k) * 4 + c; d[o] += (e[q] - d[o]) * a }
      if (n) { o = (k * 256 + i) * 4 + c; q = ((255 - k) * 256 + i) * 4 + c; d[o] += (n[q] - d[o]) * a }
      if (s) { o = ((255 - k) * 256 + i) * 4 + c; q = (k * 256 + i) * 4 + c; d[o] += (s[q] - d[o]) * a }
    }
  }
}

const inUS = (z, x, y) => {
  const n = 2 ** z, lon = (x + 0.5) / n * 360 - 180, la = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / n))) * 180 / Math.PI
  return (la > 24.3 && la < 49.6 && lon > -125.2 && lon < -66.6) || (la > 18.7 && la < 22.5 && lon > -160.6 && lon < -154.6) ||
    (la > 17.5 && la < 18.7 && lon > -67.4 && lon < -64.4) || (la > 51 && la < 71.6 && lon > -170 && lon < -129)
}

// Sentinel albedo + water score for the tile, upsampled from z13 when deeper (Catmull-Rom keeps edges tight)
async function sentinel(z, x, y, signal) {
  const G = 16, col = new Float32Array(65536 * 4)
  const gain = await s2Gain(z, x, y, G)
  if (z <= S2_MAX) {
    const nb = z === S2_MAX ? [ref(S2, z, x - 1, y), ref(S2, z, x + 1, y), ref(S2, z, x, y - 1), ref(S2, z, x, y + 1)].map(p => p.catch(() => null)) : null
    const d = z === S2_MAX ? (await ref(S2, z, x, y))?.slice() : await fetchTile(S2, z, x, y, signal)
    if (!d) return null
    if (nb) heal(d, await Promise.all(nb))
    for (let i = 0; i < d.length; i += 4) {
      col[i] = LIN[d[i]]; col[i + 1] = LIN[d[i + 1]]; col[i + 2] = LIN[d[i + 2]]; col[i + 3] = waterScore(d[i], d[i + 1], d[i + 2])
    }
  } else {
    const s = 256 * 2 ** (S2_MAX - z), px = x * s, py = y * s
    const w = await windowed(S2, S2_MAX, px, py, px + s, py + s, 2)
    const n = s + 4, src = new Float32Array(n * n * 4)
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const d = w.get(px + i - 2, py + j - 2), o = w.o, k = (j * n + i) * 4
      if (!d) return null
      src[k] = LIN[d[o]]; src[k + 1] = LIN[d[o + 1]]; src[k + 2] = LIN[d[o + 2]]; src[k + 3] = waterScore(d[o], d[o + 1], d[o + 2])
    }
    const W = i => { const f = (i + 0.5) * s / 256 - 0.5, b = Math.floor(f), t = f - b
      return [b + 1, (-0.5 * t + t * t - 0.5 * t * t * t), 1 - 2.5 * t * t + 1.5 * t * t * t, 0.5 * t + 2 * t * t - 1.5 * t * t * t, -0.5 * t * t + 0.5 * t * t * t] }
    const ws = [...Array(256)].map((_, i) => W(i)), tmp = new Float32Array(n * 256 * 4)
    for (let j = 0; j < n; j++) for (let i = 0; i < 256; i++) for (let c = 0; c < 4; c++) {
      const q = ws[i], k = (j * n + q[0]) * 4 + c
      tmp[(j * 256 + i) * 4 + c] = src[k] * q[1] + src[k + 4] * q[2] + src[k + 8] * q[3] + src[k + 12] * q[4]
    }
    for (let j = 0; j < 256; j++) { const q = ws[j], r = 1024
      for (let i = 0; i < 1024; i++) { const k = q[0] * r + i; col[j * 1024 + i] = Math.max(0, tmp[k] * q[1] + tmp[k + r] * q[2] + tmp[k + 2 * r] * q[3] + tmp[k + 3 * r] * q[4]) } }
  }
  applyGain(col, gain, G)
  await retone(col, gain.tint, G, z, x, y)
  return col
}

// Sentinel's display stretch clips bright ground channel by channel, which turns deserts into hue islands: lean on the
// reference chroma, fully so near clipping. Also refill cloud-shadow leftovers on bright dry lakes from Blue Marble.
async function retone(col, tint, G, z, x, y) {
  const s = 256 * 2 ** (8 - z), px = x * s - 0.5, py = y * s - 0.5
  const bm = await windowed(BM, 8, px, py, px + s, py + s, 3), W = 17, floor = new Float32Array(W * W), a = [0, 0, 0]
  let anyFloor = false
  for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
    const cx = px + i / 16 * s, cy = py + j / 16 * s, ix = Math.floor(cx), iy = Math.floor(cy), fx = cx - ix, fy = cy - iy
    let l = 0, bl = 0, rd = 0
    for (let q = 0; q < 4; q++) {
      const A = bm.get(ix + (q & 1), iy + (q >> 1)), w = (q & 1 ? fx : 1 - fx) * (q >> 1 ? fy : 1 - fy)
      if (!A) continue
      bmAlbedo(A, bm.o, a); l += w * (0.25 * a[0] + 0.6 * a[1] + 0.15 * a[2]); bl += w * a[2]; rd += w * a[0]
    }
    const f = l * 0.86 * sstep(0.27, 0.36, l) * (1 - sstep(0.86, 0.96, bl / (rd + 1e-3)))
    floor[j * W + i] = f
    if (f > 0.02) anyFloor = true
  }
  for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
    const o = (j * 256 + i) * 4, u = (i + 0.5) / 256, v = (j + 0.5) / 256
    let r = col[o], g = col[o + 1], b = col[o + 2]
    const L = 0.25 * r + 0.6 * g + 0.15 * b + 1e-5
    if (b > r && col[o + 3] < 0.99) {                            // sky-lit snow and shadow: that blue is light, not surface
      const c = sstep(1.02, 1.35, b / (r + 1e-4)) * sstep(0.035, 0.09, L) * 0.85 * (1 - col[o + 3])
      r += (L * 0.99 - r) * c; g += (L - g) * c; b += (L * 1.03 - b) * c
    }
    const k = 0.30 + 0.60 * sstep(0.11, 0.27, L)
    const N = L > 0.38 ? 1 - 0.45 * sstep(0.38, 0.6, L) : 1     // salt is close to neutral
    const tr = 1 + (lat(tint, G, 3, u, v, 0) - 1) * N, tg = 1 + (lat(tint, G, 3, u, v, 1) - 1) * N, tb = 1 + (lat(tint, G, 3, u, v, 2) - 1) * N
    let L2 = L > 0.42 ? 0.42 + (L - 0.42) * 0.45 : L
    let f = 0
    if (anyFloor) { f = lat(floor, 16, 1, u, v, 0); if (f > L2) L2 += (f - L2) * 0.9; if (f > 0.12) col[o + 3] *= 1 - sstep(0.12, 0.2, f) }
    if (f < 0.12 && col[o + 3] > 0.3 && L < 0.12) continue
    const kk = L2 > L * 1.15 ? 1 : k, q = L2 / L
    col[o] = r * q * (1 - kk) + L2 * tr * kk; col[o + 1] = g * q * (1 - kk) + L2 * tg * kk; col[o + 2] = b * q * (1 - kk) + L2 * tb * kk
  }
}

async function usgs(z, x, y, signal) {
  const G = 16, W = G + 1
  const d = await fetchTile(US, z, x, y, signal)
  if (!d) return null
  // low-frequency tone match USGS -> Sentinel at zoom 10 pixels (~120 m), and coverage feather at zoom 13 (~15 m)
  const s = 256 * 2 ** (10 - z), px = x * s, py = y * s, sa = 256 * 2 ** (13 - z), ax = x * sa, ay = y * sa
  const [lu, ls, cov] = await Promise.all([
    windowed(US, 10, px, py, px + s, py + s, 4), windowed(S2, 10, px, py, px + s, py + s, 4), windowed(US, 13, ax, ay, ax + sa, ay + sa, 14)])
  const tone = new Float32Array(W * W * 3), feather = new Float32Array(W * W)
  let any = false, full = true
  for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) {
    const cx = px + i / G * s - 0.5, cy = py + j / G * s - 0.5, ix = Math.floor(cx), iy = Math.floor(cy)
    let ur = 0, ug = 0, ub = 0, sr = 0, sg = 0, sb = 0, sw = 0
    for (let v = -2; v <= 3; v++) for (let u = -2; u <= 3; u++) {
      const wx = 1 - Math.abs(ix + u - cx) / 3, wy = 1 - Math.abs(iy + v - cy) / 3
      if (wx <= 0 || wy <= 0) continue
      const A = lu.get(ix + u, iy + v), ao = lu.o, B = ls.get(ix + u, iy + v), bo = ls.o
      if (!A || !B || A[ao + 3] < 250) continue
      const w = wx * wy; sw += w
      ur += w * LIN[A[ao]]; ug += w * LIN[A[ao + 1]]; ub += w * LIN[A[ao + 2]]
      sr += w * LIN[B[bo]]; sg += w * LIN[B[bo + 1]]; sb += w * LIN[B[bo + 2]]
    }
    const k = j * W + i
    if (sw > 0.05) { tone[k * 3] = clamp(sr / (ur + 1e-4), 0.3, 3.2); tone[k * 3 + 1] = clamp(sg / (ug + 1e-4), 0.3, 3.2); tone[k * 3 + 2] = clamp(sb / (ub + 1e-4), 0.3, 3.2); any = true }
    else tone[k * 3] = -1
    let c = 0, cw = 0
    const qx = Math.floor(ax + i / G * sa), qy = Math.floor(ay + j / G * sa)
    for (let v = -12; v <= 12; v += 4) for (let u = -12; u <= 12; u += 4) {
      const A = cov.get(qx + u, qy + v), w = 1 - Math.hypot(u, v) / 18
      if (w > 0) { cw += w; if (A && A[cov.o + 3] > 250) c += w }
    }
    feather[k] = sstep(0.5, 0.98, c / cw)
    if (feather[k] < 1) full = false
  }
  if (!any) return null
  for (let k = 0; k < W * W; k++) if (tone[k * 3] < 0) {    // spread the nearest valid tone into the void
    let best = 1e9
    for (let q = 0; q < W * W; q++) if (tone[q * 3] > 0) { const e = ((q % W) - (k % W)) ** 2 + ((q / W | 0) - (k / W | 0)) ** 2; if (e < best) { best = e; feather[k] = Math.min(feather[k], 1); tone[k * 3 + 1] = tone[q * 3 + 1]; tone[k * 3 + 2] = tone[q * 3 + 2]; tone[k * 3] = -tone[q * 3] } }
  }
  for (let k = 0; k < W * W; k++) tone[k * 3] = Math.abs(tone[k * 3])
  const base = await sentinel(z, x, y, signal)
  if (!base) return null
  const col = new Float32Array(65536 * 4)
  let holes = false
  for (let i = 0; i < d.length; i += 4) { col[i] = LIN[d[i]]; col[i + 1] = LIN[d[i + 1]]; col[i + 2] = LIN[d[i + 2]]; if (d[i + 3] < 255) holes = true }
  applyGain(col, tone, G)
  const gain = await s2Gain(z, x, y, G)
  applyGain(col, gain, G)
  await retone(col, gain.tint, G, z, x, y)
  let own = null
  if (holes) {                         // erode + soften the tile's own alpha
    const R = 10, t = new Float32Array(65536)
    own = new Float32Array(65536)
    for (let j = 0; j < 256; j++) { let acc = 0
      for (let i = -R; i < 256 + R; i++) { acc += d[(j * 256 + clamp(i + R, 0, 255)) * 4 + 3]; if (i - R - 1 >= -R) acc -= d[(j * 256 + clamp(i - R - 1, 0, 255)) * 4 + 3]; if (i >= 0 && i < 256) t[j * 256 + i] = acc / (2 * R + 1) } }
    for (let i = 0; i < 256; i++) { let acc = 0
      for (let j = -R; j < 256 + R; j++) { acc += t[clamp(j + R, 0, 255) * 256 + i]; if (j - R - 1 >= -R) acc -= t[clamp(j - R - 1, 0, 255) * 256 + i]; if (j >= 0 && j < 256) own[j * 256 + i] = sstep(0.55, 1, acc / (2 * R + 1) / 255) } }
  }
  for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
    const p = j * 256 + i, k = p * 4
    let a = full ? 1 : lat(feather, G, 1, (i + 0.5) / 256, (j + 0.5) / 256, 0)
    if (own) a *= d[k + 3] < 250 ? 0 : own[p]
    if (a < 1) for (let c = 0; c < 3; c++) col[k + c] = base[k + c] + (col[k + c] - base[k + c]) * a
    col[k + 3] = base[k + 3]
  }
  return col
}

async function run({ id, kind, z, x, y }, signal) {
  if (kind === 'night') {
    const d = await fetchTile(NIGHT, z, x, y, signal)
    if (!d) return self.postMessage({ id, ok: true, none: true })
    let cur = new Float32Array(65536)
    for (let i = 0; i < 65536; i++) { const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2]; cur[i] = clamp((Math.min(r, g * 1.05) - Math.max(0, b - r) - 26) / 229, 0, 1) }
    const mips = []
    for (let s = 256; ; s >>= 1) {
      const m = new Uint8Array(s * s)
      for (let i = 0; i < m.length; i++) m[i] = cur[i] * 255 + 0.5
      mips.push(m)
      if (s === 1) break
      const h = s >> 1, nx = new Float32Array(h * h)
      for (let j = 0; j < h; j++) for (let i = 0; i < h; i++) nx[j * h + i] = (cur[j * 2 * s + i * 2] + cur[j * 2 * s + i * 2 + 1] + cur[(j * 2 + 1) * s + i * 2] + cur[(j * 2 + 1) * s + i * 2 + 1]) * 0.25
      cur = nx
    }
    return self.postMessage({ id, ok: true, mips }, mips.map(m => m.buffer))
  }
  let col = null
  if (z <= 8) {
    const d = await fetchTile(BM, z, x, y, signal)
    if (d) {
      col = new Float32Array(65536 * 4)
      const a = [0, 0, 0]
      for (let i = 0; i < d.length; i += 4) { bmAlbedo(d, i, a); col[i] = a[0]; col[i + 1] = a[1]; col[i + 2] = a[2]; col[i + 3] = waterScore(d[i], d[i + 1], d[i + 2]) }
    }
  } else {
    if (z >= 14 && inUS(z, x, y)) col = await usgs(z, x, y, signal)
    if (!col && z <= S2_MAX) col = await sentinel(z, x, y, signal)
  }
  if (signal.aborted) throw new Error('aborted')
  if (col) finish(col, id)
  else self.postMessage({ id, ok: true, none: true })
}

self.onmessage = ({ data: m }) => {
  if (m.type === 'cancel') { live.get(m.id)?.abort(); return }
  const ctrl = new AbortController()
  live.set(m.id, ctrl)
  run(m, ctrl.signal).catch(e => self.postMessage({ id: m.id, cancelled: ctrl.signal.aborted, error: String(e) })).finally(() => live.delete(m.id))
}
