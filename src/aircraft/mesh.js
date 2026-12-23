// Tiny polygon-mesh toolkit: parametric grids that carry their chart coordinates, exact convex clipping, walls, lathes, merging.
import { BufferAttribute, BufferGeometry, Color } from 'three'

// A piece: v = flat array, stride 10: px py pz nx ny nz u v p q ; i = indices
export const STRIDE = 10
export const piece = () => ({ v: [], i: [] })
const push = (m, a) => { for (let k = 0; k < STRIDE; k++) m.v.push(a[k]); return m.v.length / STRIDE - 1 }

// surf(p,q,out[6]) fills position+normal; rows = [p], cols(p, rowIndex) = [q]; uv(p,q)->[u,v]
export function grid(surf, rows, cols, uv, flip = false) {
  const m = piece(), o = [0, 0, 0, 0, 0, 0]
  let n = 0
  rows.forEach((p, r) => {
    const Q = cols(p, r); n = Q.length
    for (const q of Q) { surf(p, q, o); const t = uv ? uv(p, q) : [0, 0]; m.v.push(o[0], o[1], o[2], o[3], o[4], o[5], t[0], t[1], p, q) }
  })
  for (let r = 0; r < rows.length - 1; r++) for (let c = 0; c < n - 1; c++) {
    const a = r * n + c, b = a + 1, d = a + n, e = d + 1
    // split along the shorter diagonal: matters on the swept edges
    const P = m.v, D = (i, j) => (P[i * 10] - P[j * 10]) ** 2 + (P[i * 10 + 1] - P[j * 10 + 1]) ** 2 + (P[i * 10 + 2] - P[j * 10 + 2]) ** 2
    const T = D(a, e) < D(b, d) ? [a, d, e, a, e, b] : [a, d, b, b, d, e]
    for (let k = 0; k < 6; k += 3) {
      const x = T[k], y = T[k + 1], z = T[k + 2]
      if (D(x, y) < 1e-12 || D(y, z) < 1e-12 || D(x, z) < 1e-12) continue
      flip ? m.i.push(x, z, y) : m.i.push(x, y, z)
    }
  }
  return m
}

// height field y=f(x,s): normal by central differences. sign +1 upper skin, -1 lower skin
export function heightSurf(f, z0, sign, lim) {
  const h = 2e-3
  return (s, x, o) => {
    const w = lim ? lim(s) : 1e9, xi = Math.min(Math.max(x, -w + 6e-3), w - 6e-3)
    o[0] = x; o[1] = f(x, s); o[2] = s - z0
    const dx = (f(xi + h, s) - f(xi - h, s)) / (2 * h), ds = (f(xi, s + h) - f(xi, s - h)) / (2 * h)
    const l = sign / Math.hypot(dx, 1, ds)
    o[3] = -dx * l; o[4] = l; o[5] = -ds * l
  }
}
// any parametric surface P(p,q,out3): normal from the cross product
export function paramSurf(P, sign = 1, h = 1e-3) {
  const a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0], d = [0, 0, 0]
  return (p, q, o) => {
    P(p, q, o); P(p + h, q, a); P(p - h, q, b); P(p, q + h, c); P(p, q - h, d)
    const ux = a[0] - b[0], uy = a[1] - b[1], uz = a[2] - b[2], vx = c[0] - d[0], vy = c[1] - d[1], vz = c[2] - d[2]
    let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; const l = sign / (Math.hypot(x, y, z) || 1)
    o[3] = x * l; o[4] = y * l; o[5] = z * l
  }
}

// Split by a convex polygon in chart space (p,q). Returns { inside, outside }.
export function cut(m, poly) {
  let area = 0
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; area += a[0] * b[1] - b[0] * a[1] }
  const P = area > 0 ? poly : [...poly].reverse()
  let p0 = 1e9, p1 = -1e9, q0 = 1e9, q1 = -1e9
  for (const [p, q] of P) { p0 = Math.min(p0, p); p1 = Math.max(p1, p); q0 = Math.min(q0, q); q1 = Math.max(q1, q) }
  const inside = piece(), outside = { v: m.v.slice(), i: [] }, V = m.v, mapIn = new Map(), edge = new Map()
  const toIn = i => { let j = mapIn.get(i); if (j === undefined) { j = push(inside, outside.v.slice(i * STRIDE, i * STRIDE + STRIDE)); mapIn.set(i, j) } return j }
  const split = (a, b, da, db, e) => {
    const key = a < b ? `${e}_${a}_${b}` : `${e}_${b}_${a}`; let k = edge.get(key)
    if (k !== undefined) return k
    if (a > b) { [a, b] = [b, a];[da, db] = [db, da] }
    const t = da / (da - db), w = [], v = outside.v
    for (let c = 0; c < STRIDE; c++) w[c] = v[a * STRIDE + c] + (v[b * STRIDE + c] - v[a * STRIDE + c]) * t
    const l = Math.hypot(w[3], w[4], w[5]) || 1; w[3] /= l; w[4] /= l; w[5] /= l
    k = push(outside, w); edge.set(key, k); return k
  }
  const fan = (dst, L, f) => { for (let i = 1; i < L.length - 1; i++) if (L[0] !== L[i] && L[i] !== L[i + 1] && L[0] !== L[i + 1]) dst.push(f(L[0]), f(L[i]), f(L[i + 1])) }
  const id = i => i
  for (let t = 0; t < m.i.length; t += 3) {
    let L = [m.i[t], m.i[t + 1], m.i[t + 2]]
    const p = L.map(i => V[i * STRIDE + 8]), q = L.map(i => V[i * STRIDE + 9])
    if (Math.max(...p) < p0 || Math.min(...p) > p1 || Math.max(...q) < q0 || Math.min(...q) > q1) { outside.i.push(...L); continue }
    for (let e = 0; e < P.length && L.length; e++) {
      const A = P[e], B = P[(e + 1) % P.length], nx = -(B[1] - A[1]), ny = B[0] - A[0]
      const d = L.map(i => { const v = nx * (outside.v[i * STRIDE + 8] - A[0]) + ny * (outside.v[i * STRIDE + 9] - A[1]); return Math.abs(v) < 1e-7 ? 0 : v })
      const I = [], O = []
      for (let i = 0; i < L.length; i++) {
        const j = (i + 1) % L.length
        if (d[i] >= 0) I.push(L[i]); if (d[i] <= 0) O.push(L[i])
        if (d[i] * d[j] < 0) { const k = split(L[i], L[j], d[i], d[j], e); I.push(k); O.push(k) }
      }
      if (O.length > 2 && d.some(x => x < 0)) fan(outside.i, O, id)
      L = d.some(x => x > 0) ? I : []
    }
    if (L.length > 2) fan(inside.i, L, toIn)
  }
  return { inside: compact(inside), outside: compact(outside) }
}
export function compact(m) {
  const map = new Int32Array(m.v.length / STRIDE).fill(-1), o = piece()
  for (const i of m.i) { if (map[i] < 0) { map[i] = o.v.length / STRIDE; for (let k = 0; k < STRIDE; k++) o.v.push(m.v[i * STRIDE + k]) } o.i.push(map[i]) }
  return o
}
export const densify = (poly, d = .08) => { const o = []; poly.forEach((a, i) => { const b = poly[(i + 1) % poly.length], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / d)); for (let k = 0; k < n; k++) o.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]) }); return o }

// Wall following a closed chart polygon on a surface, from offset a to offset b along -normal (or along dir if given). facing: 'in' | 'out'
export function wall(surf, poly, a, b, { facing = 'in', dir = null, open = false, uv = null } = {}) {
  const m = piece(), D = densify(poly), n = D.length, o = [0, 0, 0, 0, 0, 0], pts = D.map(([p, q]) => { surf(p, q, o); return o.slice() })
  let cx = 0, cy = 0, cz = 0; for (const p of pts) { cx += p[0] / n; cy += p[1] / n; cz += p[2] / n }
  const N = open ? n - 1 : n
  for (let i = 0; i < N; i++) {
    const A = pts[i], B = pts[(i + 1) % n], da = dir ?? [-A[3], -A[4], -A[5]], db = dir ?? [-B[3], -B[4], -B[5]]
    const q = [[A, da, a], [B, db, a], [B, db, b], [A, da, b]].map(([p, d, t]) => [p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t])
    const e = [B[0] - A[0], B[1] - A[1], B[2] - A[2]]
    let nx = e[1] * da[2] - e[2] * da[1], ny = e[2] * da[0] - e[0] * da[2], nz = e[0] * da[1] - e[1] * da[0]; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l
    const s = (nx * (cx - A[0]) + ny * (cy - A[1]) + nz * (cz - A[2]) > 0 ? 1 : -1) * (facing === 'in' ? 1 : -1)
    const k = m.v.length / STRIDE, t = uv ? uv(...D[i]) : [0, 0]
    for (const p of q) m.v.push(p[0], p[1], p[2], nx * s, ny * s, nz * s, t[0], t[1], 0, 0)
    // winding chosen from the normal
    const u1 = [q[1][0] - q[0][0], q[1][1] - q[0][1], q[1][2] - q[0][2]], u2 = [q[2][0] - q[0][0], q[2][1] - q[0][1], q[2][2] - q[0][2]]
    const w = ((u1[1] * u2[2] - u1[2] * u2[1]) * nx + (u1[2] * u2[0] - u1[0] * u2[2]) * ny + (u1[0] * u2[1] - u1[1] * u2[0]) * nz) * s
    w > 0 ? m.i.push(k, k + 1, k + 2, k, k + 2, k + 3) : m.i.push(k, k + 2, k + 1, k, k + 3, k + 2)
  }
  return m
}
// copy offset along the normal, optionally flipped to face the other way
export function shell(m, off, flip) {
  const o = { v: m.v.slice(), i: m.i.slice() }
  for (let k = 0; k < o.v.length; k += STRIDE) for (let c = 0; c < 3; c++) { o.v[k + c] += o.v[k + 3 + c] * off; if (flip) o.v[k + 3 + c] *= -1 }
  if (flip) for (let k = 0; k < o.i.length; k += 3) [o.i[k + 1], o.i[k + 2]] = [o.i[k + 2], o.i[k + 1]]
  return o
}
export function mirror(m) {
  const o = { v: m.v.slice(), i: m.i.slice() }
  for (let k = 0; k < o.v.length; k += STRIDE) { o.v[k] *= -1; o.v[k + 3] *= -1; o.v[k + 9] *= -1 }
  for (let k = 0; k < o.i.length; k += 3) [o.i[k + 1], o.i[k + 2]] = [o.i[k + 2], o.i[k + 1]]
  return o
}
export function reuv(src, uv) { const m = { v: src.v.slice(), i: src.i }; for (let k = 0; k < m.v.length; k += STRIDE) { const t = uv(m.v[k + 8], m.v[k + 9]); m.v[k + 6] = t[0]; m.v[k + 7] = t[1] } return m }
// 4x3 row-major affine
export function xform(m, M) {
  const o = { v: m.v.slice(), i: m.i.slice() }
  for (let k = 0; k < o.v.length; k += STRIDE) {
    const [x, y, z, a, b, c] = m.v.slice(k, k + 6)
    for (let r = 0; r < 3; r++) { o.v[k + r] = M[r * 4] * x + M[r * 4 + 1] * y + M[r * 4 + 2] * z + M[r * 4 + 3]; o.v[k + 3 + r] = M[r * 4] * a + M[r * 4 + 1] * b + M[r * 4 + 2] * c }
    const l = Math.hypot(o.v[k + 3], o.v[k + 4], o.v[k + 5]) || 1; o.v[k + 3] /= l; o.v[k + 4] /= l; o.v[k + 5] /= l
  }
  return o
}
// Affine frame: origin o, local +Y mapped to unit(b-a) etc.
export function frame(o, y, hint = [0, 0, 1]) {
  const n = v => { const l = Math.hypot(...v) || 1; return v.map(c => c / l) }, X = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  y = n(y); if (Math.abs(y[0] * hint[0] + y[1] * hint[1] + y[2] * hint[2]) > .98) hint = [1, 0, 0]
  const x = n(X(y, hint)), z = X(x, y)
  return [x[0], y[0], z[0], o[0], x[1], y[1], z[1], o[1], x[2], y[2], z[2], o[2]]
}
// Lathe about +Y. prof = [[r, y], ...]; sharp corners duplicate when the angle exceeds ~35 deg. Outside is to the right of travel direction (+y => outward).
export function lathe(prof, seg = 32, { flip = false, a0 = 0, a1 = Math.PI * 2, crease = .82, uv = null } = {}) {
  const m = piece(), rows = [], n = prof.length, N = []
  for (let i = 0; i < n - 1; i++) { const dr = prof[i + 1][0] - prof[i][0], dy = prof[i + 1][1] - prof[i][1], l = Math.hypot(dr, dy) || 1; N.push([dy / l, -dr / l]) }
  for (let i = 0; i < n; i++) {
    const a = N[i - 1], b = N[i]
    if (!a) rows.push([i, b, 1]); else if (!b) rows.push([i, a, 0])
    else if (a[0] * b[0] + a[1] * b[1] < crease) rows.push([i, a, 0], [i, b, 1])
    else { const x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y) || 1; rows.push([i, [x / l, y / l], 1]) }
  }
  const s = flip ? -1 : 1
  for (const [i, nn] of rows) for (let j = 0; j <= seg; j++) {
    const t = a0 + (a1 - a0) * j / seg, c = Math.cos(t), d = Math.sin(t), [r, y] = prof[i], q = uv ? uv(y, t) : [0, 0]
    m.v.push(r * c, y, r * d, nn[0] * c * s, nn[1] * s, nn[0] * d * s, q[0], q[1], y, t)
  }
  const w = seg + 1
  for (let k = 0; k < rows.length - 1; k++) {
    if (rows[k][0] === rows[k + 1][0]) continue
    for (let j = 0; j < seg; j++) { const a = k * w + j, b = a + 1, c = a + w, d = c + 1; flip ? m.i.push(a, b, c, b, d, c) : m.i.push(a, c, b, b, c, d) }
  }
  return m
}
export const tube = (a, b, r0, r1 = r0, seg = 14, caps = true) => {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...d)
  return xform(lathe(caps ? [[0, 0], [r0, 0], [r1, L], [0, L]] : [[r0, 0], [r1, L]], seg), frame(a, d))
}
export function box(cx, cy, cz, sx, sy, sz) {
  const m = piece(), h = [sx / 2, sy / 2, sz / 2]
  for (let a = 0; a < 3; a++) for (const s of [1, -1]) {
    const b = (a + 1) % 3, c = (a + 2) % 3, k = m.v.length / STRIDE
    for (const [u, w] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const p = [0, 0, 0], n = [0, 0, 0]; p[a] = s * h[a]; p[b] = u * h[b] * s; p[c] = w * h[c]; n[a] = s; m.v.push(p[0] + cx, p[1] + cy, p[2] + cz, ...n, 0, 0, 0, 0) }
    m.i.push(k, k + 1, k + 2, k, k + 2, k + 3)
  }
  return m
}
export function join(...L) { const o = piece(); for (const m of L.flat()) { if (!m) continue; const b = o.v.length / STRIDE; for (const x of m.v) o.v.push(x); for (const x of m.i) o.i.push(x + b) } return o }

// ---------- final assembly: pieces tagged with bone + material parameters -> one skinned BufferGeometry ----------
export class Batch {
  constructor() { this.L = []; this.nv = 0; this.ni = 0 }
  // mat: { c: hex|[r,g,b] linear, r, m, ao, g } ; shade(p) optional per-vertex AO multiplier from position
  add(m, bone = 0, mat = {}, shade = null) { if (!m.i.length) return; this.L.push([m, bone, mat, shade]); this.nv += m.v.length / STRIDE; this.ni += m.i.length }
  build(params = true) {
    const P = new Float32Array(this.nv * 3), N = new Float32Array(this.nv * 3), U = new Float32Array(this.nv * 2), I = new Uint32Array(this.ni)
    const S = new Uint8Array(this.nv * 4), W = new Uint8Array(this.nv * 4), C = params && new Float32Array(this.nv * 3), M = params && new Float32Array(this.nv * 4), col = new Color()
    let v = 0, i = 0
    for (const [m, bone, mat, shade] of this.L) {
      const b = v, n = m.v.length / STRIDE
      if (params) Array.isArray(mat.c) ? col.setRGB(...mat.c) : col.set(mat.c ?? 0x222222)
      for (let k = 0; k < n; k++, v++) {
        const o = k * STRIDE
        for (let c = 0; c < 3; c++) { P[v * 3 + c] = m.v[o + c]; N[v * 3 + c] = m.v[o + 3 + c] }
        U[v * 2] = m.v[o + 6]; U[v * 2 + 1] = m.v[o + 7]; S[v * 4] = bone; W[v * 4] = 255
        if (params) { C[v * 3] = col.r; C[v * 3 + 1] = col.g; C[v * 3 + 2] = col.b; M[v * 4] = mat.r ?? .5; M[v * 4 + 1] = mat.m ?? 0; M[v * 4 + 2] = (mat.ao ?? 1) * (shade ? shade(m.v[o], m.v[o + 1], m.v[o + 2]) : 1); M[v * 4 + 3] = mat.g ?? 0 }
      }
      for (const x of m.i) I[i++] = x + b
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(P, 3)); g.setAttribute('normal', new BufferAttribute(N, 3)); g.setAttribute('uv', new BufferAttribute(U, 2))
    g.setAttribute('skinIndex', new BufferAttribute(S, 4)); g.setAttribute('skinWeight', new BufferAttribute(W, 4, true))
    if (params) { g.setAttribute('color', new BufferAttribute(C, 3)); g.setAttribute('aMat', new BufferAttribute(M, 4)) }
    g.setIndex(new BufferAttribute(I, 1))
    return g
  }
}
