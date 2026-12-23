// Builds the single painter-ordered ground mesh of a field from baked polygons and polylines.
import { BufferAttribute, BufferGeometry, Mesh, ShapeUtils, Sphere, Vector2, Vector3 } from 'three'
import { K } from './groundMaterial.js'
export { K }

const LIFT = 0.012, D2R = Math.PI / 180

export class GroundBuilder {
  constructor(frame) { this.f = frame; this.p = []; this.a = []; this.k = []; this.s = []; this.i = []; this.lift = LIFT; this.yFn = frame.y }
  vert(e, n, u, v, edge, hw, k, sx = 0, sn = 0, sh = 0) {
    this.p.push(e, this.yFn(e, n) + this.lift, -n); this.a.push(u, v, edge, hw); this.k.push(k[0], k[1] ?? 0, k[2] ?? 0, k[3] ?? 0); this.s.push(sx, -sn, sh)
    return this.p.length / 3 - 1
  }
  // rings: [[e,n,e,n...], hole...]; o: slab orientation in degrees
  polygon(rings, k, o = 0, edge = 0) {
    const R = rings.map(r => { const q = []; for (let i = 0; i < r.length; i += 2) q.push(new Vector2(r[i], r[i + 1])); return q })
    if (ShapeUtils.isClockWise(R[0])) R[0].reverse()
    for (let i = 1; i < R.length; i++) if (!ShapeUtils.isClockWise(R[i])) R[i].reverse()
    const c = Math.cos(o * D2R), s = Math.sin(o * D2R), base = this.p.length / 3
    for (const r of R) for (const q of r) this.vert(q.x, q.y, q.x * c + q.y * s, -q.x * s + q.y * c, edge, 0, k)
    for (const t of ShapeUtils.triangulateShape(R[0], R.slice(1))) this.i.push(base + t[0], base + t[1], base + t[2])
  }
  // Polyline as a mitred strip from offset a (left, +) to b; k kind. grow: keep at least ~1.5 px wide.
  strip(pts, a, b, k, { hw = Math.max(Math.abs(a), Math.abs(b)), ea = 0, eb = 0, grow = false, step = 120, u0 = 0, closed = false } = {}) {
    const P = []
    for (let i = 0; i < pts.length; i += 2) {
      const x = pts[i], y = pts[i + 1], q = P.at(-1)
      if (q) { const l = Math.hypot(x - q[0], y - q[1]); if (l < 0.02) continue; const n = Math.ceil(l / step); for (let j = 1; j < n; j++) P.push([q[0] + (x - q[0]) * j / n, q[1] + (y - q[1]) * j / n]) }
      P.push([x, y])
    }
    const N = P.length; if (N < 2) return 0
    closed ||= N > 3 && Math.hypot(P[0][0] - P[N - 1][0], P[0][1] - P[N - 1][1]) < 0.05
    let u = u0, pa = -1, pb = -1
    for (let i = 0; i < N; i++) {
      const p = P[i], q = P[i - 1] ?? (closed ? P[N - 2] : null), r = P[i + 1] ?? (closed ? P[1] : null)
      let dx1 = q ? p[0] - q[0] : r[0] - p[0], dy1 = q ? p[1] - q[1] : r[1] - p[1], dx2 = r ? r[0] - p[0] : dx1, dy2 = r ? r[1] - p[1] : dy1
      const l1 = Math.hypot(dx1, dy1) || 1, l2 = Math.hypot(dx2, dy2) || 1
      dx1 /= l1; dy1 /= l1; dx2 /= l2; dy2 /= l2
      let nx = -(dy1 + dy2), ny = dx1 + dx2; const nl = Math.hypot(nx, ny)
      if (nl < 0.2) { nx = -dy1; ny = dx1 } else { nx /= nl; ny /= nl }
      const m = Math.min(1.9, 1 / Math.max(0.3, nx * -dy1 + ny * dx1))
      nx *= m; ny *= m
      if (i && P[i - 1]) u += Math.hypot(p[0] - P[i - 1][0], p[1] - P[i - 1][1])
      const va = this.vert(p[0] + nx * a, p[1] + ny * a, u, a, ea, hw, k, grow ? nx : 0, grow ? ny : 0, grow ? hw : 0)
      const vb = this.vert(p[0] + nx * b, p[1] + ny * b, u, b, eb, hw, k, grow ? -nx : 0, grow ? -ny : 0, grow ? hw : 0)
      if (i) this.i.push(pa, pb, va, pb, vb, va)
      pa = va; pb = vb
    }
    return u
  }
  // oriented rectangle centred at e,n; ang radians of +u axis
  rect(e, n, w, d, ang, k, { unit = false, edge = 0 } = {}) {
    const c = Math.cos(ang), s = Math.sin(ang), v = []
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const x = a * w / 2, y = b * d / 2
      v.push(this.vert(e + x * c - y * s, n + x * s + y * c, unit ? a : x, unit ? b : y, edge, d / 2, k))
    }
    this.i.push(v[0], v[1], v[2], v[0], v[2], v[3])
  }
  mesh(material) {
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.p), 3))
    g.setAttribute('aP', new BufferAttribute(new Float32Array(this.a), 4))
    g.setAttribute('aK', new BufferAttribute(new Float32Array(this.k), 4))
    g.setAttribute('aS', new BufferAttribute(new Float32Array(this.s), 3))
    g.setIndex(new BufferAttribute(new Uint32Array(this.i), 1))
    g.boundingSphere = new Sphere(new Vector3(), 1e5)
    const m = new Mesh(g, material)
    m.frustumCulled = false; m.renderOrder = -50; m.userData.skyLayer = "opaque"; m.receiveShadow = true; m.name = 'ground'
    return m
  }
}

const SIDE = { L: 1, R: 2, C: 3 }
export const designatorCode = id => parseInt(id) * 4 + (SIDE[id.slice(-1)] ?? 0)

export function buildGround(data, frame, rng) {
  const b = new GroundBuilder(frame), rw = data.runways, dirOf = r => { const l = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]); return [(r.b[0] - r.a[0]) / l, (r.b[1] - r.a[1]) / l, l] }
  const ribbon = (r, half, k, edge, hw = r.width / 2) => {
    const [dx, dy, L] = dirOf(r), n = Math.ceil(L / 120); let p0, p1
    for (let i = 0; i <= n; i++) {
      const t = i / n * (L + 2) - 1, x = r.a[0] + dx * t, y = r.a[1] + dy * t
      // v is positive to the right when looking along +u
      const l = b.vert(x - dy * half, y + dx * half, t, -half, edge, hw, k), q = b.vert(x + dy * half, y - dx * half, t, half, edge, hw, k)
      if (i) b.i.push(p0, p1, l, p1, q, l)
      p0 = l; p1 = q
    }
  }
  const salt = rw.filter(r => r.surface === 'salt'), paved = rw.filter(r => r.surface !== 'salt')
  if (salt.length) {
    const lake = data.flat[1]?.h ?? frame.h0; b.yFn = (e, n) => frame.yAbs(lake, e, n)
    for (const r of salt) {
      const [dx, dy, L] = dirOf(r), h = r.width / 2
      ribbon(r, h + 8, [K.SALTRUN], 0, h + 8)
      for (const s of [-1, 1]) b.strip([r.a[0] - dy * h * s, r.a[1] + dx * h * s, r.b[0] - dy * h * s, r.b[1] + dx * h * s], 1.3, -1.3, [K.SALT], { grow: true, step: 200 })
      for (let t = 0; t < L; t += 150) { const x = r.a[0] + dx * t, y = r.a[1] + dy * t; b.strip([x, y, x + dx * 40, y + dy * 40], 0.7, -0.7, [K.SALT], { grow: true }) }
    }
    b.yFn = frame.y
  }
  { // lamplight on the open ground between the buildings
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const h of data.bld) if (!h.z) { x0 = Math.min(x0, h.x); x1 = Math.max(x1, h.x); y0 = Math.min(y0, h.y); y1 = Math.max(y1, h.y) }
    if (x1 > x0) {
      x0 -= 80; y0 -= 80; const nx = Math.ceil((x1 + 80 - x0) / 60), ny = Math.ceil((y1 + 80 - y0) / 60), o = b.p.length / 3 // fine enough to follow the curved ground
      for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) b.vert(x0 + i * 60, y0 + j * 60, 0, 0, 0, 0, [K.GLOW])
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const q = o + j * (nx + 1) + i; b.i.push(q, q + 1, q + nx + 2, q, q + nx + 2, q + nx + 1) }
    }
  }
  for (const r of paved) if (!r.closed) { const [, , L] = dirOf(r); ribbon(r, r.width / 2 + 62, [K.GRADED, data.id === 'groom' ? 0.75 : 0.45, L], 0) }
  for (const p of data.pad) b.polygon(p.r, [K.PAD])
  for (const r of data.padEdge) b.strip(r, 0, -9, [K.PAD], { ea: 0.001, eb: 1 })
  for (const r of data.road) if (r[0]) b.strip(r.slice(2), r[1] / 2 + 0.7, -r[1] / 2 - 0.7, [K.DIRT], { hw: r[1] / 2 + 0.7 })
  for (const r of data.road) if (!r[0]) { const h = r[1] / 2; b.strip(r.slice(2), h + 2.6, h - 0.4, [K.SHOULDER, 0.8], { ea: 1, eb: 0 }); b.strip(r.slice(2), -h + 0.4, -h - 2.6, [K.SHOULDER, 0.8], { ea: 0, eb: 1 }) }
  for (const r of data.road) if (!r[0]) b.strip(r.slice(2), r[1] / 2, -r[1] / 2, [K.ROAD])
  for (const p of data.lot) b.polygon(p.r, [K.LOT], p.o)
  for (const r of paved) if (r.closed) {
    const h = r.width / 2, e = [r.a[0], r.a[1], r.b[0], r.b[1]]
    b.strip(e, h + 10, h - 0.5, [K.SHOULDER, 0.9], { ea: 1, eb: 0 }); b.strip(e, -h + 0.5, -h - 10, [K.SHOULDER, 0.9], { ea: 0, eb: 1 })
    ribbon(r, h + 0.5, [K.RUNWAY, designatorCode(r.ids[0]), dirOf(r)[2], designatorCode(r.ids[1])], 3)
  }
  for (const p of data.asp) b.polygon(p.r, [K.ASPHALT], p.o)
  for (const p of data.con) b.polygon(p.r, [K.CONCRETE], p.o)
  const main = paved.filter(r => !r.closed)
  for (const s of data.stop ?? []) {
    // orient away from the nearest runway so the chevrons point at the threshold
    let best = 1e9, w = 46, flip = false
    for (const r of main) for (const e of [r.a, r.b]) for (const f of [0, 1]) { const q = f ? s.slice(-2) : s, d = Math.hypot(q[0] - e[0], q[1] - e[1]); if (d < best) { best = d; w = r.width; flip = !!f } }
    if (best > 60) continue
    const q = []; for (let i = 0; i < s.length; i += 2) flip ? q.unshift(s[i], s[i + 1]) : q.push(s[i], s[i + 1])
    b.strip(q, w / 2 + 0.3, -w / 2 - 0.3, [K.CHEVRON], { hw: w / 2 })
  }
  for (const l of data.cl) b.strip(l, 5, -5, [K.WEAR, 1])
  // outlines run anticlockwise outside (interior to the left), so +offset is over the pavement
  for (const r of data.edge) b.strip(r, 2.2, -9, [K.SHOULDER, 1], { ea: -0.24, eb: 1, step: 60 })
  for (const r of main) ribbon(r, r.width / 2 + 0.6, [K.RUNWAY, designatorCode(r.ids[0]), dirOf(r)[2], designatorCode(r.ids[1])], r.ends === 'concrete' ? 2 : r.surface === 'concrete' ? 1 : 0)
  for (const l of data.tedge) b.strip(l, 0.5, -0.5, [K.DOUBLE, 0.6], { grow: true })
  for (const l of data.cl) b.strip(l, 0.5, -0.5, [K.LINE, 0.9], { grow: true })
  for (const h of data.hold) b.rect(h[0], h[1], 2.8, h[3] - 1.4, h[2] * D2R, [K.HOLD])
  // fuel, oil and hydraulic stains where aircraft stand
  const stains = (x, y, n, spread) => { for (let i = 0; i < n; i++) { const s = 0.5 + 2.6 * rng() ** 2; b.rect(x + (rng() - 0.5) * spread, y + (rng() - 0.5) * spread, s * 2, s * (1.2 + rng()), rng() * 6.3, [K.STAIN, rng(), rng(), 0.25 + 0.5 * rng()], { unit: true }) } }
  for (const p of data.park) stains(p[0], p[1], 9, 17)
  for (const h of data.bld) if (h.t === 'hangar' && h.s > 0.5) {
    const c = Math.cos(h.a), s = Math.sin(h.a), [nx, ny, l, o] = [[-s, c, h.w, h.d / 2], [s, -c, h.w, h.d / 2], [c, s, h.d, h.w / 2], [-c, -s, h.d, h.w / 2]][h.k]
    for (let i = 0; i < Math.min(12, l / 9); i++) { const t = (rng() - 0.5) * l * 0.85; stains(h.x + nx * (o + 6 + 20 * rng()) - ny * t, h.y + ny * (o + 6 + 20 * rng()) + nx * t, 2, 6) }
  }
  return b
}
