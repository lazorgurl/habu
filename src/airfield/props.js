// Vehicles, ground equipment and the parked airliners. Nose / front along +a. All merged into the field's structure mesh.
import { M } from './mesher.js'
const BLK = [0.02, 0.02, 0.022], GLS = [0.012, 0.016, 0.018], CHR = [0.4, 0.4, 0.41], YEL = [0.58, 0.39, 0.04], WHT = [0.66, 0.66, 0.63], GRN = [0.10, 0.13, 0.08], GRY = [0.3, 0.3, 0.3]

function wheels(m, xs, y, r = 0.36, w = 0.25) { for (const x of xs) for (const s of [-1, 1]) { m.hcyl([x, s * (y - w), r], [x, s * y, r], r, 10, M.PAINT, BLK); m.hcyl([x, s * (y - 0.02), r], [x, s * (y + 0.01), r], r * 0.5, 8, M.PAINT, CHR) } }
// tapered cabin: bottom rect, top rect
function cab(m, x0, x1, w0, y0, tx0, tx1, w1, y1, col) {
  const b = [[x0, -w0, y0], [x1, -w0, y0], [x1, w0, y0], [x0, w0, y0]], t = [[tx0, -w1, y1], [tx1, -w1, y1], [tx1, w1, y1], [tx0, w1, y1]]
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; m.quad(b[i], b[j], t[j], t[i], M.PAINT, GLS) }
  m.quad(...t.map(p => [p[0], p[1], p[2]]), M.PAINT, col); m.box((tx0 + tx1) / 2, 0, y1, tx1 - tx0 + 0.1, w1 * 2 + 0.06, 0.05, M.PAINT, col)
}
const lamps = (m, x0, x1, y, w) => { for (const s of [-1, 1]) { m.box(x1, s * w, y, 0.05, 0.28, 0.16, M.PAINT, [0.6, 0.6, 0.6]); m.box(x0, s * w, y, 0.05, 0.2, 0.22, M.PAINT, [0.3, 0.01, 0.01]) } }
export function sedan(m, col) { m.box(0, 0, 0.32, 4.6, 1.8, 0.55, M.PAINT, col); cab(m, -1.7, 1.0, 0.86, 0.87, -1.35, 0.35, 0.70, 1.45, col); wheels(m, [-1.4, 1.4], 0.92, 0.33); lamps(m, -2.3, 2.3, 0.6, 0.66) }
export function pickup(m, col) { m.box(0, 0, 0.48, 5.6, 1.9, 0.5, M.PAINT, col); m.box(1.9, 0, 0.98, 1.75, 1.84, 0.18, M.PAINT, col); for (const s of [-1, 1]) m.box(-1.65, s * 0.9, 0.98, 2.3, 0.1, 0.42, M.PAINT, col); m.box(-2.75, 0, 0.98, 0.1, 1.9, 0.42, M.PAINT, col); cab(m, -0.5, 1.35, 0.90, 0.98, -0.42, 0.8, 0.76, 1.82, col); wheels(m, [-1.75, 1.8], 0.97, 0.40); lamps(m, -2.8, 2.8, 0.75, 0.75) }
export function crewVan(m) { const c = [0.05, 0.09, 0.22]; m.box(-0.3, 0, 0.42, 5.0, 2.0, 0.75, M.PAINT, WHT); m.box(2.45, 0, 0.42, 0.6, 1.9, 0.62, M.PAINT, WHT); m.box(-0.3, 0, 0.62, 5.02, 2.03, 0.14, M.PAINT, c); cab(m, -2.8, 2.2, 0.99, 1.17, -2.7, 1.5, 0.88, 1.85, WHT); m.box(-0.6, 0, 1.85, 4.2, 1.8, 0.35, M.PAINT, WHT); wheels(m, [-1.8, 1.8], 1.02, 0.38); lamps(m, -2.8, 2.76, 0.7, 0.75) }
export function bus(m) { m.box(0, 0, 0.5, 12, 2.55, 1.25, M.PAINT, WHT); m.box(0, 0, 1.75, 11.9, 2.5, 0.95, M.PAINT, GLS); m.box(0, 0, 2.7, 12, 2.55, 0.4, M.PAINT, WHT); m.box(0, 0, 1.0, 12.02, 2.57, 0.18, M.PAINT, [0.05, 0.09, 0.22]); for (let i = -4; i < 6; i++) m.box(i * 1.15, 0, 1.75, 0.09, 2.54, 0.95, M.PAINT, WHT); wheels(m, [-3.8, 4.0], 1.3, 0.5, 0.3); lamps(m, -6, 6, 0.8, 1.0) }
export function fuelTruck(m, col) {
  m.box(3.9, 0, 0.75, 1.9, 2.4, 1.0, M.PAINT, col); cab(m, 2.95, 4.85, 1.18, 1.75, 3.0, 4.5, 1.05, 2.65, col); m.box(-0.8, 0, 0.75, 7.6, 1.2, 0.3, M.PAINT, BLK)
  m.hcyl([-4.5, 0, 2.05], [2.5, 0, 2.05], 1.15, 16, M.PAINT, col); m.box(-1, 0, 3.15, 5, 0.7, 0.14, M.METAL, GRY); m.box(1.9, 0, 1.05, 1.0, 2.4, 0.9, M.PAINT, GRY); wheels(m, [-3.6, -2.3, 3.7], 1.22, 0.52, 0.34); lamps(m, -4.6, 4.88, 1.0, 0.95)
}
export function tug(m) { m.box(0, 0, 0.4, 4.4, 2.2, 0.75, M.PAINT, YEL); m.box(-1.5, 0, 1.15, 1.2, 2.1, 0.25, M.PAINT, YEL); cab(m, 0.2, 1.7, 0.95, 1.15, 0.3, 1.5, 0.85, 2.05, YEL); wheels(m, [-1.4, 1.4], 1.15, 0.5, 0.34); m.beam([2.2, 0, 0.5], [5.2, 0, 0.42], 0.06, M.PAINT, YEL); lamps(m, -2.2, 2.2, 0.8, 0.85) }
// AG-330 style start cart: twin V8s in a low yellow box with a vertical drive probe
export function startCart(m) {
  m.box(0, 0, 0.45, 3.9, 1.9, 0.95, M.PAINT, YEL); m.box(0, 0, 1.4, 3.7, 1.7, 0.08, M.PAINT, GRY)
  for (const s of [-1, 1]) { m.box(-0.4, s * 0.45, 1.45, 1.5, 0.62, 0.38, M.METAL, [0.22, 0.22, 0.23]); for (let i = 0; i < 4; i++) m.hcyl([-1.0 + i * 0.38, s * 0.80, 1.62], [-1.0 + i * 0.38, s * 1.12, 1.72], 0.045, 6, M.METAL, [0.3, 0.2, 0.14]); m.box(0.9, s * 0.5, 1.45, 0.55, 0.5, 0.5, M.METAL, CHR) }
  m.cyl(1.55, 0, 1.4, 0.16, 1.5, 10, M.METAL, CHR); m.cyl(1.55, 0, 2.9, 0.1, 0.35, 8, M.METAL, GRY); m.box(-1.75, 0, 1.45, 0.3, 1.2, 0.55, M.PAINT, GRY); wheels(m, [-1.3, 1.3], 1.0, 0.32, 0.22); m.beam([1.95, 0, 0.5], [3.4, 0, 0.35], 0.045, M.PAINT, YEL)
}
export function gpu(m) { m.box(0, 0, 0.5, 2.8, 1.5, 1.35, M.PAINT, YEL); m.box(0, 0, 1.85, 2.6, 1.3, 0.06, M.PAINT, GRY); m.wall(-0.9, -0.77, 0.9, -0.77, 0.8, 1.6, M.ROLLUP, GRY); m.cyl(-0.9, 0.3, 1.9, 0.07, 0.5, 6, M.METAL, GRY); wheels(m, [-0.95, 0.95], 0.82, 0.32, 0.2); m.beam([1.4, 0, 0.45], [2.7, 0, 0.3], 0.04, M.PAINT, YEL) }
export function stairs(m) {
  const n = 9; for (let i = 0; i < n; i++) m.box(-2.0 + i * 0.36, 0, 0.35 + i * 0.27, 0.36, 1.1, 0.05, M.PAINT, GRY)
  for (const s of [-0.55, 0.55]) { m.beam([-2.1, s, 0.3], [1.1, s, 2.7], 0.05, M.PAINT, YEL); m.beam([-2.1, s, 1.25], [1.1, s, 3.65], 0.03, M.PAINT, YEL); m.beam([1.1, s, 0.2], [1.1, s, 3.65], 0.05, M.PAINT, YEL); m.beam([2.0, s, 2.7], [2.0, s, 3.65], 0.03, M.PAINT, YEL); m.beam([1.1, s, 3.65], [2.0, s, 3.65], 0.03, M.PAINT, YEL); m.beam([-2.1, s, 0.3], [1.1, s, 0.3], 0.05, M.PAINT, YEL) }
  m.box(1.55, 0, 2.68, 1.0, 1.15, 0.06, M.PAINT, GRY, { bottom: true }); wheels(m, [-1.6, 0.9], 0.7, 0.2, 0.14)
}

// Plain white twin-jet with a red cheat line, 737-600 proportions: length 31.2, span 34.3, height 12.6
export function airliner(m) {
  const R = 1.95, N = 20, W = [0.70, 0.70, 0.68], RED = [0.46, 0.025, 0.02]
  const S = [[15.2, 0.05, 2.7], [14.9, 0.55, 2.72], [14.2, 1.05, 2.82], [13.0, 1.52, 3.0], [11.4, 1.83, 3.15], [9.8, R, 3.25], [-4.5, R, 3.25], [-8.5, 1.72, 3.5], [-12, 1.05, 4.05], [-15, 0.42, 4.6], [-16, 0.12, 4.75]]
  const rings = S.map(([x, r, y]) => Array.from({ length: N }, (_, i) => { const t = i / N * 2 * Math.PI; return [x, Math.cos(t) * r, y + Math.sin(t) * r * 1.04] }))
  m.loft(rings, M.PAINT, (j, i) => { const a = (i + 0.5) / N; const band = a < 0.05 || a > 0.95 || Math.abs(a - 0.5) < 0.05; return j < 1 ? [0.5, 0.5, 0.48] : band && j > 1 && j < 9 ? RED : W })
  for (const s of [-1, 1]) {
    for (let i = 0; i < 24; i++) { const x = 8.6 - i * 0.72; if (i > 8 && i < 11) continue; const y0 = 3.72, y1 = 4.04, b = s * (R * 0.978), b1 = s * (R * 0.93), q = [[x + 0.12, b, y0], [x - 0.12, b, y0], [x - 0.12, b1, y1], [x + 0.12, b1, y1]]; s > 0 ? m.quad(...q, M.PAINT, GLS) : m.quad(q[1], q[0], q[3], q[2], M.PAINT, GLS) }
    // wing, stabiliser: two-segment tapered boxes
    slab(m, [3.6, s * 1.6, 2.2], [-3.6, s * 1.6, 2.2], [-3.3, s * 5.6, 2.55], [0.6, s * 5.6, 2.55], 0.65, 0.42, W, s); slab(m, [0.6, s * 5.6, 2.55], [-3.3, s * 5.6, 2.55], [-6.2, s * 17.1, 3.55], [-4.6, s * 17.1, 3.55], 0.42, 0.14, W, s)
    slab(m, [-4.7, s * 17.05, 3.5], [-6.2, s * 17.05, 3.5], [-6.6, s * 17.3, 5.6], [-6.0, s * 17.3, 5.6], 0.14, 0.06, W, s)
    slab(m, [-12.0, s * 0.6, 4.6], [-15.2, s * 0.5, 4.6], [-16.4, s * 7.1, 5.2], [-15.0, s * 7.1, 5.2], 0.34, 0.12, W, s)
    m.hcyl([1.2, s * 4.9, 1.55], [4.2, s * 4.9, 1.45], 0.72, 16, M.PAINT, W, 0.92); m.hcyl([4.2, s * 4.9, 1.45], [4.32, s * 4.9, 1.45], 0.94, 16, M.METAL, CHR, 0.86); m.hcyl([4.31, s * 4.9, 1.45], [4.34, s * 4.9, 1.45], 0.78, 16, M.PAINT, BLK, 0.78); m.hcyl([-0.3, s * 4.9, 1.6], [1.2, s * 4.9, 1.55], 0.42, 12, M.METAL, GRY, 0.7); m.beam([2.6, s * 4.9, 2.2], [-0.2, s * 4.9, 2.5], 0.12, M.PAINT, W)
    for (const x of [-1.6]) { m.beam([x, s * 2.85, 0.5], [x, s * 2.85, 2.2], 0.1, M.METAL, GRY); for (const o of [-0.42, 0.12]) m.hcyl([x, s * 2.85 + o, 0.55], [x, s * 2.85 + o + 0.3, 0.55], 0.55, 12, M.PAINT, BLK) }
  }
  // fin
  const fin = [[-8.6, 5.2], [-14.6, 5.15], [-16.6, 12.4], [-14.9, 12.4]]
  m.quad([fin[0][0], 0.2, fin[0][1]], [fin[1][0], 0.12, fin[1][1]], [fin[2][0], 0.06, fin[2][1]], [fin[3][0], 0.08, fin[3][1]], M.PAINT, W); m.quad([fin[1][0], -0.12, fin[1][1]], [fin[0][0], -0.2, fin[0][1]], [fin[3][0], -0.08, fin[3][1]], [fin[2][0], -0.06, fin[2][1]], M.PAINT, W)
  m.quad([fin[0][0], -0.2, fin[0][1]], [fin[0][0], 0.2, fin[0][1]], [fin[3][0], 0.08, fin[3][1]], [fin[3][0], -0.08, fin[3][1]], M.PAINT, W); m.quad([fin[1][0], 0.12, fin[1][1]], [fin[1][0], -0.12, fin[1][1]], [fin[2][0], -0.06, fin[2][1]], [fin[2][0], 0.06, fin[2][1]], M.PAINT, W)
  m.beam([10.8, 0, 0.4], [10.8, 0, 1.9], 0.07, M.METAL, GRY); for (const s of [-1, 1]) m.hcyl([10.8, s * 0.14, 0.36], [10.8, s * 0.36, 0.36], 0.36, 10, M.PAINT, BLK)
  // flight-deck glazing
  for (const s of [-1, 1]) { const q = [[13.55, s * 0.12, 3.62], [12.95, s * 1.12, 3.62], [12.35, s * 1.0, 4.25], [12.75, s * 0.1, 4.33]]; const p = q.map(v => [v[0] + 0.10, v[1] * 1.03, v[2] + 0.12]); s > 0 ? m.quad(...p, M.PAINT, GLS) : m.quad(p[1], p[0], p[3], p[2], M.PAINT, GLS) }
}
// swept slab: root leading, root trailing, tip trailing, tip leading; thickness at root and tip
function slab(m, a, b, c, d, t0, t1, col, s) {
  const up = (p, t) => [p[0], p[1], p[2] + t / 2], dn = (p, t) => [p[0], p[1], p[2] - t / 2], A = up(a, t0), B = up(b, t0 * 0.3), C = up(c, t1 * 0.3), D = up(d, t1), a1 = dn(a, t0), b1 = dn(b, t0 * 0.3), c1 = dn(c, t1 * 0.3), d1 = dn(d, t1)
  const Q = (p, q, r, t) => s > 0 ? m.quad(t, r, q, p, M.PAINT, col) : m.quad(p, q, r, t, M.PAINT, col)
  Q(A, B, C, D); Q(d1, c1, b1, a1); Q(D, d1, a1, A); Q(B, b1, c1, C); Q(D, C, c1, d1)
}
