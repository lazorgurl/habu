// CPU-generated tileable noise and the runway character atlas. All shared by every field.
import { CanvasTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RedFormat, RepeatWrapping, RGBAFormat, UnsignedByteType } from 'three'

const hash = (x, y, s) => { let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296 }
const sm = t => t * t * (3 - 2 * t)
function vnoise(x, y, p, s) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = sm(x - xi), fy = sm(y - yi)
  const a = ((xi % p) + p) % p, b = (a + 1) % p, c = ((yi % p) + p) % p, d = (c + 1) % p
  return (hash(a, c, s) * (1 - fx) + hash(b, c, s) * fx) * (1 - fy) + (hash(a, d, s) * (1 - fx) + hash(b, d, s) * fx) * fy
}
function fbm(u, v, p, oct, s) { let a = 0.5, r = 0, n = 0; for (let i = 0; i < oct; i++) { r += a * vnoise(u * p, v * p, p, s + i); n += a; a *= 0.55; p *= 2 } return r / n }
// F2-F1 of a tileable Voronoi: thin at cell borders
function voro(u, v, p, s) {
  const x = u * p, y = v * p, xi = Math.floor(x), yi = Math.floor(y); let f1 = 9, f2 = 9, id = 0
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = ((xi + i) % p + p) % p, cy = ((yi + j) % p + p) % p
    const dx = xi + i + hash(cx, cy, s) - x, dy = yi + j + hash(cx, cy, s + 9) - y, d = Math.hypot(dx, dy)
    if (d < f1) { f2 = f1; f1 = d; id = hash(cx, cy, s + 5) } else if (d < f2) f2 = d
  }
  return [f1, f2 - f1, id]
}

let cache
export function sharedTextures(renderer) {
  if (cache) return cache
  const N = 512, a = new Uint8Array(N * N * 4), b = new Uint8Array(N * N * 4), H = new Float32Array(N * N), G = new Float32Array(N * N)
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N, i = y * N + x
    const wu = u + 0.03 * (fbm(u, v, 5, 3, 40) - 0.5), wv = v + 0.03 * (fbm(u, v, 5, 3, 50) - 0.5)
    const big = fbm(u, v, 4, 6, 1), mid = fbm(u, v, 16, 4, 11)
    const c1 = voro(wu, wv, 5, 21), c2 = voro(wu, wv, 14, 22), gate = fbm(u, v, 3, 2, 60)
    const crack = Math.max(1 - c1[1] / 0.022, (1 - c2[1] / 0.035) * sm(Math.min(1, Math.max(0, (gate - 0.5) * 6))), 0)
    const ag = voro(u, v, 90, 31), peb = voro(u, v, 34, 33)
    const grain = 0.55 * (1 - Math.min(1, ag[0] * 1.3)) + 0.45 * hash(x, y, 3)
    H[i] = grain * 0.6 - crack * 1.6; G[i] = (1 - Math.min(1, peb[0] * 1.25)) * (0.4 + 0.6 * peb[2])
    a.set([big * 255, grain * 255, Math.min(1, crack) * 255, mid * 255], i * 4)
  }
  const nx = (F, x, y) => F[y * N + (x + 1) % N] - F[y * N + (x + N - 1) % N], ny = (F, x, y) => F[((y + 1) % N) * N + x] - F[((y + N - 1) % N) * N + x]
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = (y * N + x) * 4
    b[i] = 128 + 110 * Math.max(-1, Math.min(1, nx(H, x, y))); b[i + 1] = 128 + 110 * Math.max(-1, Math.min(1, ny(H, x, y)))
    b[i + 2] = 128 + 120 * Math.max(-1, Math.min(1, nx(G, x, y) * 2)); b[i + 3] = G[y * N + x] * 255
  }
  const tex = d => {
    const t = new DataTexture(d, N, N, RGBAFormat, UnsignedByteType)
    t.wrapS = t.wrapT = RepeatWrapping; t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter
    t.generateMipmaps = true; t.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy()); t.colorSpace = NoColorSpace; t.needsUpdate = true
    return t
  }
  cache = { noise: tex(a), bump: tex(b), chars: charAtlas(renderer) }
  return cache
}

// FAA/ICAO-style block characters in a 20 x 60 box, stroked. Cells: 0-9 L R C, 7 per row.
function charAtlas(renderer) {
  const W = 192, HH = 512, c = document.createElement('canvas'); c.width = W * 7; c.height = HH * 2
  const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height)
  g.strokeStyle = '#fff'; g.lineJoin = 'miter'; g.miterLimit = 6; g.lineCap = 'butt'
  const oval = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); g.stroke() }
  const line = (...p) => { g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.stroke() }
  const L = 2.6, Rr = 17.4, T = 2.6, B = 57.4
  const glyph = [
    () => oval(L, T, Rr - L, B - T, 7),
    () => { line(11.5, 60, 11.5, 0); line(5, 9, 11.5, 2.2) },
    () => { g.beginPath(); g.moveTo(L, 17); g.lineTo(L, 10); g.quadraticCurveTo(L, T, 10, T); g.quadraticCurveTo(Rr, T, Rr, 11); g.quadraticCurveTo(Rr, 22, 12, 32); g.quadraticCurveTo(L, 46, L, B); g.lineTo(20, B); g.stroke() },
    () => { g.beginPath(); g.moveTo(L, 15); g.lineTo(L, 10); g.quadraticCurveTo(L, T, 10, T); g.quadraticCurveTo(Rr, T, Rr, 10); g.lineTo(Rr, 20); g.quadraticCurveTo(Rr, 28, 8, 28); g.quadraticCurveTo(Rr, 28, Rr, 38); g.lineTo(Rr, 50); g.quadraticCurveTo(Rr, B, 10, B); g.quadraticCurveTo(L, B, L, 50); g.lineTo(L, 45); g.stroke() },
    () => { line(14.5, 60, 14.5, 3, 3, 42); line(0, 42, 20, 42) },
    () => { g.beginPath(); g.moveTo(19, T); g.lineTo(L, T); g.lineTo(L, 27); g.quadraticCurveTo(5, 23, 10, 23); g.quadraticCurveTo(Rr, 23, Rr, 32); g.lineTo(Rr, 48); g.quadraticCurveTo(Rr, B, 10, B); g.quadraticCurveTo(L, B, L, 49); g.lineTo(L, 45); g.stroke() },
    () => { oval(L, 25, Rr - L, B - 25, 7); g.beginPath(); g.moveTo(L, 40); g.lineTo(L, 12); g.quadraticCurveTo(L, T, 10, T); g.quadraticCurveTo(Rr, T, Rr, 11); g.lineTo(Rr, 14); g.stroke() },
    () => line(1, T, Rr - 0.5, T, 7, 60),
    () => { oval(L + 0.6, T, Rr - L - 1.2, 25, 6.5); oval(L, 27.6, Rr - L, B - 27.6, 7) },
    () => { oval(L, T, Rr - L, 32, 7); g.beginPath(); g.moveTo(Rr, 20); g.lineTo(Rr, 48); g.quadraticCurveTo(Rr, B, 10, B); g.quadraticCurveTo(L, B, L, 49); g.lineTo(L, 46); g.stroke() },
    () => line(L, 0, L, B, 20, B),
    () => { line(L, 60, L, 0); g.beginPath(); g.moveTo(0, T); g.lineTo(10, T); g.quadraticCurveTo(Rr, T, Rr, 12); g.lineTo(Rr, 22); g.quadraticCurveTo(Rr, 31, 10, 31); g.lineTo(0, 31); g.stroke(); line(9, 31, Rr, 60) },
    () => { g.beginPath(); g.moveTo(Rr, 16); g.lineTo(Rr, 11); g.quadraticCurveTo(Rr, T, 10, T); g.quadraticCurveTo(L, T, L, 11); g.lineTo(L, 49); g.quadraticCurveTo(L, B, 10, B); g.quadraticCurveTo(Rr, B, Rr, 49); g.lineTo(Rr, 44); g.stroke() }
  ]
  glyph.forEach((f, i) => {
    g.save(); g.beginPath(); g.rect((i % 7) * W, Math.floor(i / 7) * HH, W, HH); g.clip()
    g.translate((i % 7) * W + 6, Math.floor(i / 7) * HH + 6); g.scale((W - 12) / 20, (HH - 12) / 60); g.lineWidth = 5; f(); g.restore()
  })
  const t = new CanvasTexture(c)
  t.colorSpace = NoColorSpace; t.format = RedFormat; t.generateMipmaps = true; t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter
  t.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy()); t.flipY = false
  return t
}
