// SR-71A master geometry as analytic surfaces.
// Coordinates here: s = metres aft of the pitot tip, x = metres right of the centreline, y = metres above the CG plane.
// Body frame z = s - CG_S. Stations were measured off NASA's public-domain three-view EG-0075-02 (scaled to 32.74 m x 16.94 m).
export const CG_S = 21.1
export const LENGTH = 32.74, SPAN = 16.94
export const GROUND_Y = -1.73                       // static ground plane: fin tips end up 5.64 m above it

// ---------- 1-D curves: monotone cubic through control points, optionally gaussian-smoothed, sampled to a table ----------
export function curve(pts, smooth = 0, step = 0.02) {
  const n = pts.length, X = pts.map(p => p[0]), Y = pts.map(p => p[1]), d = [], m = []
  for (let i = 0; i < n - 1; i++) d[i] = (Y[i + 1] - Y[i]) / (X[i + 1] - X[i])
  m[0] = d[0]; m[n - 1] = d[n - 2]
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) { m[i] = 0; continue }
    const a = X[i] - X[i - 1], b = X[i + 1] - X[i], w1 = 2 * b + a, w2 = b + 2 * a
    m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])
  }
  const raw = x => {
    if (x <= X[0]) return Y[0] + m[0] * (x - X[0])
    if (x >= X[n - 1]) return Y[n - 1] + m[n - 1] * (x - X[n - 1])
    let i = 0; while (x > X[i + 1]) i++
    const h = X[i + 1] - X[i], t = (x - X[i]) / h, t2 = t * t, t3 = t2 * t
    return Y[i] * (2 * t3 - 3 * t2 + 1) + m[i] * h * (t3 - 2 * t2 + t) + Y[i + 1] * (3 * t2 - 2 * t3) + m[i + 1] * h * (t3 - t2)
  }
  const x0 = X[0] - 3 * step, N = Math.ceil((X[n - 1] - X[0]) / step) + 7
  let T = new Float64Array(N)
  for (let i = 0; i < N; i++) T[i] = raw(x0 + i * step)
  if (smooth > 0) {
    const R = Math.ceil(smooth * 2.5 / step), K = []
    for (let k = -R; k <= R; k++) K.push(Math.exp(-0.5 * (k * step / smooth) ** 2))
    const S = K.reduce((a, b) => a + b), U = new Float64Array(N)
    for (let i = 0; i < N; i++) {
      let v = 0
      for (let k = -R; k <= R; k++) { const j = i + k; v += K[k + R] * (j >= 0 && j < N ? T[j] : raw(x0 + j * step)) }
      U[i] = v / S
    }
    T = U
  }
  return x => {
    let f = (x - x0) / step; f = f < 1 ? 1 : f > N - 3 ? N - 3 : f
    const i = f | 0, t = f - i, a = T[i - 1], b = T[i], c = T[i + 1], e = T[i + 2]
    return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - e + t * (3 * (b - c) + e - a)))
  }
}
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v
export const lerp = (a, b, t) => a + (b - a) * t
export const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }
// C2 smooth maximum
const smax = (a, b, k) => { if (k < 1e-5) return a > b ? a : b; const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.max(a, b) + h * h * h * k / 6 }
function polyDist(P, s, x) {
  let best = 1e9
  for (let i = 0; i < P.length - 1; i++) {
    const [as, ax] = P[i], bs = P[i + 1][0] - as, bx = P[i + 1][1] - ax
    const t = clamp(((s - as) * bs + (x - ax) * bx) / (bs * bs + bx * bx), 0, 1)
    const u = s - as - bs * t, v = x - ax - bx * t, q = u * u + v * v
    if (q < best) best = q
  }
  return Math.sqrt(best)
}

// ---------- nacelle ----------
export const NAC = { lip: 18.45, end: 28.9 }
export const nacR = curve([[18.45, .772], [18.6, .788], [19.4, .832], [20.8, .885], [22.2, .925], [23.3, .945], [25, .955], [27, .952], [28.2, .935], [28.9, .912], [30, .87]], .12)
export const nacX = curve([[18.4, 4.15], [20, 4.18], [21.5, 4.21], [23.3, 4.24], [28.9, 4.22], [30, 4.20]], .3)
export const nacY = curve([[18.4, .115], [21, .205], [23.3, .29], [27, .45], [28.9, .51], [30, .56]], .3)
// ---------- centre body: forebody + chine + fuselage + inner wing + tail cone ----------
const T30 = Math.tan(Math.PI / 6)
const LE_IN = [16.55, 1.875]
const chine = curve([[1.0, .075], [1.12, .15], [1.49, .345], [1.86, .505], [2.23, .65], [2.61, .78], [2.98, .90], [3.35, 1.01], [3.72, 1.105], [4.47, 1.28], [5.21, 1.43], [5.96, 1.56], [6.7, 1.66], [7.45, 1.735], [8.19, 1.795], [8.94, 1.835], [10, 1.86], [12, 1.865], [17, 1.865]], .1)
export const bodyR = curve([[1, .05], [1.5, .1], [2, .18], [3, .36], [4.6, .60], [6.2, .74], [8, .815], [9.5, .825], [20, .83], [26, .84], [29.3, .80], [30.3, .72], [31.2, .60], [31.75, .49], [32.3, .345], [32.74, .165]], .12)
const TE_IN = [[28.95, 3.30], [29.83, 3.22], [30.95, 2.70], [31.48, .56]]
const xOnTE = s => { for (let i = 0; i < 3; i++) { const [a, b] = TE_IN[i], [c, d] = TE_IN[i + 1]; if (s <= c) return lerp(b, d, clamp((s - a) / (c - a), 0, 1)) } return .56 }
export function bodyW(s) {
  if (s < 16.3) return chine(s)
  if (s < 16.8) { const t = (s - 16.3) / .5; return 1.865 + .5 * T30 * .5 * t * t * 1.0 }   // small fillet into the 60 deg leading edge
  if (s < 19.4) return Math.min(1.865 + .144 + (s - 16.8) * T30, 3.55)
  if (s < 28.6) return lerp(3.55, 3.40, sstep(26.8, 27.5, s))            // stay outside the ejector shroud
  if (s < 28.95) return lerp(3.40, 3.30, (s - 28.6) / .35)
  if (s <= 31.48) return Math.max(xOnTE(s), bodyR(s))
  return bodyR(s)
}
const LE_LINE = (() => { const P = []; for (let s = 1; s < 16.3; s += .45) P.push([s, chine(s)]); for (const s of [16.3, 16.42, 16.55, 16.67, 16.8, 19.5]) P.push([s, s < 16.81 ? bodyW(s) : 1.865 + .144 + (s - 16.8) * T30]); return P })()
const spine = curve([[1.0, -.165], [1.4, -.06], [1.86, .055], [2.6, .22], [3.35, .365], [4.2, .505], [4.9, .61], [6, .77], [7, .90], [8, .995], [9.3, 1.055], [11, 1.07], [26, 1.07], [28.5, 1.05], [30, .985], [31.27, .885], [32, .81], [32.74, .73]], .25)
const keel = curve([[1.0, -.295], [1.86, -.375], [2.6, -.445], [3.35, -.505], [4.5, -.565], [5.6, -.595], [8, -.605], [22, -.605], [25, -.575], [27.5, -.45], [29.5, -.215], [30.5, -.05], [31.65, .19], [32.39, .375], [32.74, .455]], .25)
export const edgeY = curve([[1, -.23], [3, -.155], [6, -.10], [11, -.07], [16.5, -.055], [24, .02], [30, .13], [31.3, .20], [31.8, .36], [32.3, .50], [32.74, .592]], .2)
const bellyW = curve([[16, 1.865], [17, 1.80], [18.5, 1.6], [20, 1.42], [24, 1.25], [29, .98], [30.5, .80], [31.5, .56]], .3)
// canopy ridge line and its width/slope
const ridge = curve([[4.3, .20], [4.72, .555], [5.0, .735], [5.35, .945], [5.62, 1.055], [5.95, 1.115], [6.5, 1.135], [7.3, 1.15], [7.8, 1.145], [8.3, 1.115], [8.9, 1.07], [9.6, 1.0], [10.4, .86]], .07)
const ridgeA = curve([[4.3, .02], [5.2, .025], [5.5, .06], [5.9, .15], [7.5, .2], [8.4, .32], [9.6, .6], [10.4, .8]], .06)
const ridgeM = curve([[4.3, 1.35], [5.3, 1.35], [6, 1.42], [7.6, 1.5], [9, 1.5], [10.4, 1.5]], .1)

export function bodyTop(x, s) {
  x = Math.abs(x)
  const w = bodyW(s), r = bodyR(s), ye = edgeY(s), yt = spine(s)
  if (s > 31.48) { const q = Math.min(x / w, 1); return ye + (yt - ye) * Math.sqrt(1 - q * q) }
  const tail = sstep(29, 31.45, s), q0 = lerp(.93, .9985, tail)
  const yc = ye + .31 * Math.min(r / .82, 1) * (1 - tail), q = x / r
  const cyl = q < q0 ? yc + (yt - yc) * Math.sqrt(1 - q * q) : yc + (yt - yc) * (Math.sqrt(1 - q0 * q0) - (q - q0) * q0 / Math.sqrt(1 - q0 * q0))
  const e = polyDist(LE_LINE, s, x)
  let h = .175 * (1 - Math.exp(-e / .62)) * Math.min(1, .35 + w / 2.6)
  if (s > 23) h *= 1 - Math.exp(-polyDist(TE_IN, s, x) / 1.15)
  let y = ye + h
  let k = lerp(.16 + .30 * Math.min(w / 1.86, 1), .05, tail) * clamp((w - x) / .35, 0, 1)
  if (s > 16.5) k *= lerp(1, .8, sstep(16.5, 20, s))
  y = smax(y, cyl, k)
  if (s > 4.3 && s < 10.4) { const a = ridgeA(s); const o = Math.max(x - .42, 0); y = smax(y, ridge(s) - ridgeM(s) * (Math.sqrt(x * x + a * a) - a) - 2.2 * o * o, .05 + .25 * sstep(8, 10, s)) }
  return y
}
export function bodyBot(x, s) {
  x = Math.abs(x)
  const w = bodyW(s), ye = edgeY(s), yb = keel(s)
  if (s > 31.48) { const q = Math.min(x / w, 1); return ye - (ye - yb) * Math.sqrt(1 - q * q) }
  const wb = s < 16 ? w : bellyW(s), q = x / wb, tail = sstep(29.5, 31.45, s)
  const par = q < 1.3 ? 1 - q * q : -.69 - 2.6 * (q - 1.3)
  const belly = (ye - yb) * lerp(par, Math.sqrt(Math.max(1 - q * q, 0)) - Math.max(q - 1, 0) * 8, tail)
  const e = polyDist(LE_LINE, s, x)
  let h = .12 * (1 - Math.exp(-e / .55)) * Math.min(1, w / 1.5)
  if (s > 23) h *= 1 - Math.exp(-polyDist(TE_IN, s, x) / 1.15)
  let d = smax(h, belly, .22 * clamp((w - x) / .5, 0, 1) * (1 - tail) * sstep(1, 4, s))
  return ye - d
}

// ---------- outer wing (right side) ----------
const LE_A = [24.3, 6.10]
const OUT = [[18.62, 4.955], [18.75, 5.06], [19.2, 5.235], [19.73, 5.425], [20.48, 5.655], [21.22, 5.835], [21.97, 5.945], [22.71, 6.03], [23.4, 6.08], [24.0, 6.10], LE_A,
  [28.38, 8.33], [28.58, 8.41], [28.76, 8.452], [28.92, 8.47], [29.08, 8.462], [29.25, 8.42], [29.42, 8.33], [29.57, 8.2], [29.68, 8.04], [29.745, 7.86], [29.80, 7.65], [30.3, 5.58]]
const OUT_LE = OUT.slice(0, 19), OUT_TE = [...OUT.slice(18), [29.53, 5.22], [28.9, 5.10]]
export const wingOuterX = (() => {
  const a = curve(OUT.slice(0, 10), .05), P = OUT.slice(9)
  return s => { if (s < 24) return a(s); for (let i = 0; i < P.length - 1; i++) if (s <= P[i + 1][0]) return lerp(P[i][1], P[i + 1][1], (s - P[i][0]) / (P[i + 1][0] - P[i][0])); return 5.58 }
})()
export const wingInnerX = s => s < 28.6 ? nacX(s) + lerp(.8, .885, sstep(26.8, 27.5, s)) * nacR(s) : s < 28.9 ? lerp(nacX(28.6) + .885 * nacR(28.6), 5.10, (s - 28.6) / .3) : s < 29.53 ? lerp(5.10, 5.22, (s - 28.9) / .63) : lerp(5.22, 5.58, (s - 29.53) / .77)
export const WING_ROWS = OUT.map(p => p[0])
const wingY = curve([[18.4, -.035], [21, .01], [24.3, .07], [28, .14], [30.4, .195]], .3)
function wingHalf(x, s, sign) {
  const eL = polyDist(OUT_LE, s, x), eT = polyDist(OUT_TE, s, x)
  const h = (sign > 0 ? .135 : .10) * (1 - Math.exp(-eL / .55)) * (1 - Math.exp(-eT / 1.0))
  let droop = 0
  if (x > 5.6) { const L = .42 * (x - 5.2), u = clamp(1 - eL / L, 0, 1); droop = .062 * (x - 5.2) * u * u * sstep(5.6, 6.6, x) }   // conical camber
  const y = wingY(s) - droop
  return y + sign * h
}
export const wingTop = (x, s) => wingHalf(x, s, 1), wingBot = (x, s) => wingHalf(x, s, -1)

// ---------- nacelle skin: revolved, param (s, th) th=0 outboard, +90 deg top (right side) ----------
export function nacellePoint(s, th, out, dr = 0) {
  const r = nacR(s) + dr, c = Math.cos(th), n = Math.sin(th), k = clamp(1 - (s - NAC.lip) / 1.6, 0, 1)
  out[0] = nacX(s) + r * c; out[1] = nacY(s) + r * n; out[2] = s - .095 * n * k * k - CG_S
  return out
}

// Rolling-ball fillet between the nacelle circle and a wing skin. out=+1 outboard / -1 inboard, up=+1 upper / -1 lower skin.
// Returns [[x,y,nx,ny], ...] from the nacelle to the wing in the plane s = const.
export function fillet(s, out, up, skin, rho, n) {
  const R = nacR(s), cx = nacX(s), cy = nacY(s)
  let xw = cx + out * R, bx = 0, by = 0, yw = 0
  for (let i = 0; i < 8; i++) { yw = skin(xw, s); by = yw + up * rho; const d = (R + rho) ** 2 - (by - cy) ** 2; bx = cx + out * Math.sqrt(Math.max(d, 0)); xw = bx }
  const h = 1e-3, m = (skin(xw + h, s) - skin(xw - h, s)) / (2 * h), l = Math.hypot(m, 1)
  let a0 = Math.atan2(cy - by, cx - bx), a1 = Math.atan2(-up / l, up * m / l), d = a1 - a0
  while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI
  const P = []; for (let i = 0; i <= n; i++) { const a = a0 + d * i / n; P.push([bx + rho * Math.cos(a), by + rho * Math.sin(a), -Math.cos(a), -Math.sin(a)]) }
  return P
}

// ---------- all-moving fin (right side): param (s, h), h along the 15 deg canted span ----------
export const FIN = { cant: 15 * Math.PI / 180, x: 4.06, y: 1.415, split: h => h, hingeS: 28.45, top: 2.583 }
export const finLE = h => 25.42 + h * (27.58 - 25.42) / 2.52
export const finTE = h => h > .42 ? 30.46 - (h - .42) * (30.46 - 30.02) / (2.583 - .42) : 29.95 + (h - .02) * (.51 / .40)
export const finSplit = s => .43 + (s - 25.8) * .018
export const finTopH = s => 2.583 - .055 * ((s - 28.95) / 1.4) ** 2
export function finHalf(s, h) {
  const a = finLE(h), b = finTE(h), c = b - a, u = clamp((s - a) / c, 0, 1)
  let t = lerp(.085, .036, clamp(h / 2.6, 0, 1)) * Math.pow(4 * u * (1 - u), .85)
  t *= Math.sqrt(clamp((finTopH(s) - h) / .05, 0, 1)) || 0
  return t + (h < .5 ? .10 * Math.exp(-Math.max(h, -.05) / .07) * Math.pow(4 * u * (1 - u), .5) : 0)
}
export const finPoint = (s, h, side, out) => {        // side +1 = outboard face of the right fin
  const t = finHalf(s, h) * side, c = Math.cos(FIN.cant), n = Math.sin(FIN.cant)
  out[0] = FIN.x - n * h + c * t; out[1] = FIN.y + c * h + n * t; out[2] = s - CG_S
  return out
}

// ---------- arc-length charts so the texture is not stretched on the steep fuselage walls ----------
export function arcChart(f, sA, sB, xA, xB, ds = .12, dx = .05) {
  const ns = Math.ceil((sB - sA) / ds) + 1, nx = Math.ceil((xB - xA) / dx) + 1, T = new Float32Array(ns * nx)
  for (let i = 0; i < ns; i++) {
    const s = sA + i * ds, lim = f.limit ? f.limit(s) : 1e9
    let a = 0, y0 = f(xA, s)
    for (let j = 1; j < nx; j++) {
      const x = xA + j * dx, y = x < lim ? f(x, s) : y0
      a += Math.min(Math.hypot(dx, y - y0), dx * 2.6); y0 = y; T[i * nx + j] = a
    }
  }
  return (x, s) => {
    const sg = xA === 0 && x < 0 ? -1 : 1; x = xA === 0 ? Math.abs(x) : x
    const u = clamp((s - sA) / ds, 0, ns - 1.001), v = clamp((x - xA) / dx, 0, nx - 1.001), i = u | 0, j = v | 0, a = u - i, b = v - j, o = i * nx + j
    return sg * lerp(lerp(T[o], T[o + 1], b), lerp(T[o + nx], T[o + nx + 1], b), a)
  }
}
bodyTop.limit = bodyBot.limit = bodyW

// ---------- cut-outs in chart space [s, x]; convex, used for the mesh, the doors and the paint ----------
export const mirrorPoly = P => P.map(([s, x]) => [s, -x]).reverse()
const rrect = (s0, s1, x0, x1, r = .06, n = 4) => {
  const P = [], c = [[s1 - r, x1 - r, 0], [s0 + r, x1 - r, 1], [s0 + r, x0 + r, 2], [s1 - r, x0 + r, 3]]
  for (const [a, b, q] of c) for (let i = 0; i <= n; i++) { const t = (q + i / n) * Math.PI / 2; P.push([a + r * Math.cos(t), b + r * Math.sin(t)]) }
  return P
}
export const CUT = {
  elevonIn: [[29.915, .89], [29.33, 3.15], [32, 3.15], [32, .89]],
  elevonOut: [[28.58, 5.24], [28.58, 7.93], [31, 7.93], [31, 5.24]],
  canopyF: [[5.33, -.425], [6.02, -.505], [6.45, -.44], [6.76, -.26], [6.76, .26], [6.45, .44], [6.02, .505], [5.33, .425]],
  canopyR: rrect(6.86, 7.74, -.455, .455, .09),
  windF: [[5.415, .185], [5.40, .385], [6.0, .425], [6.10, .36], [6.10, .205]],         // side window, right
  windR: rrect(7.03, 7.44, .20, .385, .035, 3),
  shield: [[4.80, .018], [5.285, .018], [5.285, .345], [5.22, .34]],                     // one pane of the V windscreen
  noseWell: rrect(9.12, 11.0, -.30, .30, .05),
  mainWell: rrect(21.76, 22.66, .46, 2.74, .05),
  chuteBay: rrect(24.6, 25.72, -.29, .29, .06)
}
