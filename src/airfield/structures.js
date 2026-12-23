// Turns baked footprints into buildings, and dresses the field: masts, poles, fences, vehicles, ground equipment.
import { BufferAttribute, BufferGeometry, Color, DoubleSide, LineBasicMaterial, LineSegments, Mesh, MeshStandardMaterial } from 'three'
import { patchMaterial } from '../sky/lighting.js'
import { createStructureMaterial, M, Mesher } from './mesher.js'
import { K } from './groundMaterial.js'
import { airliner, crewVan, fuelTruck, pickup, bus, stairs, startCart, tug, gpu, sedan } from './props.js'
import { createWindsock } from './windsock.js'

const TAN = [0.44, 0.37, 0.27], SAND = [0.52, 0.45, 0.34], WHITE = [0.68, 0.67, 0.63], GREY = [0.40, 0.40, 0.39], DARK = [0.10, 0.10, 0.105], STEEL = [0.33, 0.34, 0.35], GALV = [0.46, 0.47, 0.48]
const BROWN = [0.24, 0.17, 0.11], GREEN = [0.13, 0.17, 0.12], YEL = [0.60, 0.40, 0.04], RED = [0.42, 0.035, 0.025], ORANGE = [0.62, 0.16, 0.02], PALE = [0.60, 0.585, 0.54]
const LAMP = [3.2, 2.7, 1.9], COOL = [2.6, 2.9, 3.1]
const PI = Math.PI

export function* buildStructures({ data, frame, rng, tex, lm }) {
  const m = new Mesher(frame), groom = data.id === 'groom', soil = { groom: [0.46, 0.375, 0.27], beale: [0.27, 0.225, 0.13], palmdale: [0.36, 0.28, 0.19], edwards: [0.42, 0.34, 0.25], kadena: [0.17, 0.19, 0.085], mildenhall: [0.14, 0.165, 0.065], eielson: [0.21, 0.20, 0.135] }[data.id]
  const floods = [], streets = [], obstruction = [], floors = [], C = { m, rng, floods, streets, obstruction, floors, frame, data }
  let n = 0, beacon = null
  for (const b of data.bld) { building(C, b); if (++n % 40 === 0) yield }
  yield
  if (data.tower) beacon = controlTower(C, data.tower[0], data.tower[1])
  else { const h = data.bld.find(b => b.t === 'hangar'); if (h) beacon = controlTower(C, h.x + 70, h.y + 75) }
  masts(C, groom); streetLamps(C)
  yield
  const wires = poles(C)
  for (const k of data.misc) misc(C, k)
  runwayFurniture(C); lampPosts(C)
  yield
  if (groom) dressGroom(C)
  parkCars(C)
  yield
  const mat = createStructureMaterial(tex, soil, lm), objects = m.meshes(mat), parts = []
  const f = fence(data, frame); if (f) objects.push(f)
  if (wires) objects.push(wires)
  const socks = []
  for (const r of data.runways) if (!r.closed && r.surface !== 'salt') {
    const L = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]), dx = (r.b[0] - r.a[0]) / L, dy = (r.b[1] - r.a[1]) / L
    for (const [p, s] of [[r.a, 1], [r.b, -1]]) socks.push([p[0] + dx * 330 * s - dy * (r.width / 2 + 48) * s, p[1] + dy * 330 * s + dx * (r.width / 2 + 48) * s])
  }
  if (groom) socks.push([-1020, 1255])
  const ws = createWindsock(frame, socks); objects.push(...ws.objects); parts.push(ws)
  return {
    objects, parts, floods, streets, beacon, obstruction,
    ground: g => {
      for (const f of floors) g.rect(f.e, f.n, f.w, f.d, f.ang, [K.FLOOR, f.irr])
      for (const f of floors) for (const s of [-1, 1]) {
        const c = Math.cos(f.ang), q = Math.sin(f.ang), o = s * (f.w / 2 - 2.4), A = [f.e + c * o + q * (f.d / 2 - 3), f.n + q * o - c * (f.d / 2 - 3)], B = [f.e + c * o - q * (f.d / 2 - 1), f.n + q * o + c * (f.d / 2 - 1)]
        g.strip([...A, ...B], 0.06, -0.06, [K.BOX, 0.55, 0.37, 0.04], { grow: true, ea: f.irr, eb: f.irr })
      }
    }
  }
}

function building(C, b) {
  const { m, rng } = C
  m.at(b.x, b.y, b.a, b.z); m.irr = 0
  const { w, d, h } = b, r = rng()
  switch (b.t) {
    case 'hangar': return hangar(C, b)
    case 'office': return office(C, b, r)
    case 'fire': return firehouse(C, b)
    case 'ware': case 'plant': return warehouse(C, b, r)
    case 'dorm': return dorm(C, b, r)
    case 'quonset': return arch(m, w, d, h, M.CORR, GALV, M.CORR, GALV)
    case 'igloo': return igloo(C, b)
    case 'tank': return tank(C, 0, 0, Math.min(w, d) / 2, h, w > 12)
    case 'dish': return dish(C, 0, 0, Math.min(6, w * 0.35), h, r * 6)
    case 'rcs': { for (let i = 0; i < 1; i++) m.lathe(0, 0, [[2.2, -1], [1.7, 6], [1.0, 18], [0.55, h], [0.01, h]], 10, M.PAINT, WHITE); return }
    default: return shed(C, b, r)
  }
}
const pick = (r, a) => a[Math.floor(r * a.length) % a.length]

function gable(m, w, d, eave, rise, wall, wc, roof, rc, { over = 0.35, seed = 0, y = -1 } = {}) {   // ridge along a
  const W = w / 2, D = d / 2, o = over, k = rise / D
  m.wall(-W, -D, W, -D, y, eave, wall, wc, { seed }); m.wall(W, D, -W, D, y, eave, wall, wc, { seed })
  m.wall(W, -D, W, D, y, eave, wall, wc, { seed }); m.wall(-W, D, -W, -D, y, eave, wall, wc, { seed })
  for (const s of [1, -1]) m.tri([s * W, -s * D, eave], [s * W, s * D, eave], [s * W, 0, eave + rise], wall === M.SMALLWIN || wall === M.WINDOWS ? M.RIB : wall, wc)
  const e = eave - o * k
  m.quad([-W - o, -D - o, e], [W + o, -D - o, e], [W + o, 0, eave + rise + 0.05], [-W - o, 0, eave + rise + 0.05], roof, rc)
  m.quad([W + o, D + o, e], [-W - o, D + o, e], [-W - o, 0, eave + rise + 0.05], [W + o, 0, eave + rise + 0.05], roof, rc)
  // fascia
  m.wall(-W - o, -D - o, W + o, -D - o, e - 0.22, e, M.PAINT, WHITE); m.wall(W + o, D + o, -W - o, D + o, e - 0.22, e, M.PAINT, WHITE)
}
function arch(m, w, d, h, wall, wc, roof, rc, seg = 14, y = -1) {                                  // barrel along a
  const D = d / 2, W = w / 2, p = []
  for (let i = 0; i <= seg; i++) { const t = PI * i / seg; p.push([-D * Math.cos(t), h * Math.sin(t) ** 0.85]) }
  p[0][1] = p[seg][1] = y
  let u = 0
  for (let i = 0; i < seg; i++) {
    const [b0, y0] = p[i], [b1, y1] = p[i + 1], l = Math.hypot(b1 - b0, y1 - y0)
    m.quad([-W, b0, y0], [W, b0, y0], [W, b1, y1], [-W, b1, y1], roof, rc, { uv: [[0, u], [w, u], [w, u + l], [0, u + l]] }); u += l
    for (const s of [1, -1]) { const q = [[s * W, b0, y], [s * W, b1, y], [s * W, b1, Math.max(y + 0.01, y1)], [s * W, b0, Math.max(y + 0.01, y0)]]; s > 0 ? m.quad(...q, wall, wc) : m.quad(q[1], q[0], q[3], q[2], wall, wc) }
  }
}
function hvac(m, a, b, y, s, rng) {
  m.box(a, b, y, s * 1.6, s, s * 0.8, M.PAINT, GALV); m.cyl(a - s * 0.35, b, y + s * 0.8, s * 0.32, 0.12, 8, M.PAINT, DARK); m.cyl(a + s * 0.4, b, y + s * 0.8, s * 0.32, 0.12, 8, M.PAINT, DARK)
  if (rng() < 0.5) m.box(a + s * 1.6, b, y + 0.1, s * 1.8, 0.5, 0.45, M.METAL, GALV)
}
function door(m, a, b, side, w = 1.0, h = 2.15, col = DARK) { // side: outward b sign
  const o = b + side * 0.03; side < 0 ? m.wall(a - w / 2, o, a + w / 2, o, 0, h, M.PAINT, col) : m.wall(a + w / 2, o, a - w / 2, o, 0, h, M.PAINT, col)
}
function shed(C, b, r) {
  const { m, rng } = C, { w, d, h } = b
  if (r < 0.25 && w / d > 1.8 && w * d < 90) { m.box(0, 0, -0.5, w, d, h + 0.3, M.RIB, pick(rng(), [TAN, GREEN, GREY, ORANGE.map(v => v * 0.6), WHITE])); return }
  if (r < 0.7) gable(m, w, d, h, d * 0.14, M.RIB, pick(rng(), [TAN, SAND, PALE, GREY]), M.SEAM, pick(rng(), [WHITE, GALV, BROWN]))
  else { m.box(0, 0, -1, w, d, h + 1, M.STUCCO, SAND, { top: M.MEMBRANE, tcol: PALE }); if (w > 6) hvac(m, 0, 0, h, 1.2, rng) }
  door(m, w * 0.2, -d / 2, -1)
}
function dorm(C, b, r) {
  const { m, rng } = C, { w, d, h } = b, col = r < 0.6 ? SAND : r < 0.85 ? PALE : TAN
  gable(m, w, d, h, d * 0.16, M.SMALLWIN, col, M.SEAM, pick(r * 7 % 1, [WHITE, WHITE, [0.55, 0.50, 0.42]]), { seed: Math.floor(r * 90), over: 0.6 })
  for (let i = 0; i < w / 6.8; i++) { const a = -w / 2 + 4 + i * 6.8; m.box(a, d / 2 + 0.3, 0.9, 0.75, 0.5, 0.5, M.PAINT, GALV) }
  for (const s of [-1, 1]) { m.box(s * (w / 2 + 0.9), 0, -0.5, 1.8, 2.6, 0.75, M.CONCRETE, GREY); m.box(s * (w / 2 + 0.9), 0, 2.5, 1.9, 2.8, 0.1, M.PAINT, WHITE); s > 0 ? m.wall(w / 2 + 0.04, -0.5, w / 2 + 0.04, 0.5, 0.25, 2.35, M.PAINT, BROWN) : m.wall(-w / 2 - 0.04, 0.5, -w / 2 - 0.04, -0.5, 0.25, 2.35, M.PAINT, BROWN)
    m.box(s * (w / 2 + 0.12), 0.9, 2.2, 0.2, 0.25, 0.2, M.EMIT, LAMP) }
  void rng
}
function office(C, b, r) {
  const { m, rng } = C, { w, d, h } = b, col = pick(r, [SAND, PALE, TAN, SAND, [0.50, 0.41, 0.31]]), seed = Math.floor(r * 80) + 1, y1 = h + 0.7
  let ring
  if (b.p) { // polygon footprint, given in field coordinates
    ring = []; for (let i = 0; i < b.p.length; i += 2) { const e = b.p[i] - b.x, n = b.p[i + 1] - b.y; ring.push([e * m.c + n * m.s, -e * m.s + n * m.c]) }
    let A = 0; ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; A += p[0] * q[1] - q[0] * p[1] }); if (A < 0) ring.reverse()
  } else ring = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]
  ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; m.wall(...p, ...q, -1, h, M.WINDOWS, col, { seed }); m.wall(...p, ...q, h, y1, M.STUCCO, col.map(v => v * 0.8)); m.wall(...q, ...p, h - 0.02, y1, M.STUCCO, col) })
  capPolygon(m, ring, h, M.MEMBRANE, PALE)
  const inside = (a, c) => { let k = false; ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; if ((p[1] > c) !== (q[1] > c) && a < (q[0] - p[0]) * (c - p[1]) / (q[1] - p[1]) + p[0]) k = !k }); return k }
  for (let i = 0; i < Math.min(10, 1 + w * d / 260); i++) { const a = (rng() - 0.5) * w * 0.8, c = (rng() - 0.5) * d * 0.7; if (inside(a, c)) hvac(m, a, c, h, 1.3 + rng(), rng) }
  m.box(w * 0.1, -d / 2 - 1.2, 2.6, 4.5, 2.4, 0.22, M.PAINT, WHITE); m.wall(w * 0.1 - 1.2, -d / 2 - 0.05, w * 0.1 + 1.2, -d / 2 - 0.05, 0, 2.4, M.GLASS, DARK, { seed: 1.2 })
  m.box(w * 0.1, -d / 2 - 1.2, 2.55, 1.2, 0.3, 0.05, M.EMIT, LAMP, { bottom: true })
}
function capPolygon(m, ring, y, kind, col) { // ear clip, small rings
  const V = ring.map((_, i) => i), cr = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  let guard = 0
  while (V.length > 2 && guard++ < 400) for (let i = 0; i < V.length; i++) {
    const a = ring[V[(i + V.length - 1) % V.length]], b = ring[V[i]], c = ring[V[(i + 1) % V.length]]
    if (cr(a, b, c) <= 0 && V.length > 3) continue
    if (V.length > 3 && V.some(j => { const p = ring[j]; return p !== a && p !== b && p !== c && cr(a, b, p) >= 0 && cr(b, c, p) >= 0 && cr(c, a, p) >= 0 })) continue
    m.tri([...a, y], [...b, y], [...c, y], kind, col); V.splice(i, 1); break
  }
}
function firehouse(C, b) {
  const { m, rng } = C, { w, d, h } = b; m.box(0, 0, -1, w, d, h + 1, M.STUCCO, SAND, { top: M.MEMBRANE, tcol: PALE })
  const n = Math.max(2, Math.floor(w / 5.5)); for (let i = 0; i < n; i++) { const a = -w / 2 + (i + 0.5) * w / n; for (const s of [-1, 1]) { const o = s * (d / 2 + 0.04); s < 0 ? m.wall(a - 1.9, o, a + 1.9, o, 0, 4.2, M.ROLLUP, RED) : m.wall(a + 1.9, o, a - 1.9, o, 0, 4.2, M.ROLLUP, RED) } m.box(a, -d / 2 - 0.2, 4.7, 0.5, 0.3, 0.25, M.EMIT, LAMP) }
  hvac(m, 0, 0, h, 1.8, rng)
}
function warehouse(C, b, r) {
  const { m, rng, floods } = C, { w, d, h } = b, col = pick(r, [TAN, SAND, PALE, GREY])
  gable(m, w, d, h, d * 0.07, M.RIB, col, M.SEAM, pick(r * 5 % 1, [WHITE, WHITE, GALV]))
  const n = Math.floor(w / 9)
  for (let i = 0; i < n; i++) if (rng() < 0.7) { const a = -w / 2 + (i + 0.5) * w / n; m.wall(a - 1.8, -d / 2 - 0.04, a + 1.8, -d / 2 - 0.04, 0, 3.7, M.ROLLUP, GALV); m.box(a, -d / 2 - 0.25, 4.1, 0.4, 0.3, 0.22, M.EMIT, LAMP) }
  for (let i = 0; i < w / 14; i++) turbine(m, -w / 2 + 7 + i * 14, 0, h + d * 0.035)
  if (b.t === 'plant') for (let i = 0; i < 3; i++) { m.cyl(w * 0.3 - i * 4, d * 0.3, h, 0.7, 11, 12, M.METAL, GALV, { r1: 0.62 }); m.cyl(-w / 2 - 5, -d * 0.3 + i * 6, 0, 2.4, 7, 16, M.PAINT, WHITE) }
  if (!b.z) floods.push({ ...pt(m, 0, -d / 2 - 6), h: 6, I: 260, lamp: pt(m, 0, -d / 2 - 0.5) })
}
const pt = (m, a, b) => { const [e, n] = m.world(a, b); return { e, n } }
function turbine(m, a, b, y) { m.cyl(a, b, y - 0.4, 0.3, 1.0, 8, M.METAL, GALV); m.lathe(a, b, [[0.35, y + 0.6], [0.55, y + 0.9], [0.45, y + 1.2], [0.01, y + 1.3]], 8, M.METAL, GALV) }

// ------------------------------------------------------------------------------------------------------------- hangars
function hangar(C, b) {
  const { m, rng, floods, floors } = C
  // front frame: x along the door face, z depth away from the door; map to (a, b)
  const [fx, fd] = b.k < 2 ? [b.w, b.d] : [b.d, b.w], turn = [0, PI, -PI / 2, PI / 2][b.k]     // rotate so +b is the door side
  m.at(b.x, b.y, b.a + turn, b.z)
  const n = b.bays ?? (fx / Math.max(1, b.h) > 6 ? Math.max(1, Math.round(fx / 34)) : 1), bw = fx / n, big = b.style === 'big', shelter = b.style === 'shelter'
  const col = big ? [0.50, 0.44, 0.34] : pick(rng(), [TAN, SAND, PALE, TAN]), rc = WHITE, D = fd / 2, back = -D, front = D
  const barrel = !b.bays && !big && !shelter && rng() < 0.35 && fd > 18
  const rise = big ? 1.6 : Math.min(bw * 0.10, 4.2), eave = b.h - rise, usable = b.s > 0.2 || b.bays || big
  if (shelter) return scootHide(m, fx, fd, b.h, floods)
  for (let i = 0; i < n; i++) {
    const c = -fx / 2 + (i + 0.5) * bw, L = c - bw / 2, R = c + bw / 2, open = b.open && i === 1
    const dh = eave * (big ? 0.86 : 0.80), dw = bw - (big ? 7 : 3.4), dl = c - dw / 2, dr = c + dw / 2
    if (barrel) { barrelHangar(m, c, bw, fd, b.h, dw, b.h * 0.62, col, usable); if (usable) floods.push({ ...pt(m, c, front + 9), h: b.h * 0.8, I: 900, lamp: pt(m, c, front + 0.9), lh: b.h * 0.62 + 0.7 }); continue }
    // roof, two slopes, ridge front to back
    const o = 0.4, k = rise / (bw / 2)
    m.quad([L - (i ? 0 : o), front + o, eave - (i ? 0 : o * k)], [L - (i ? 0 : o), back - o, eave - (i ? 0 : o * k)], [c, back - o, b.h + 0.04], [c, front + o, b.h + 0.04], M.SEAM, rc)
    m.quad([R + (i < n - 1 ? 0 : o), back - o, eave - (i < n - 1 ? 0 : o * k)], [R + (i < n - 1 ? 0 : o), front + o, eave - (i < n - 1 ? 0 : o * k)], [c, front + o, b.h + 0.04], [c, back - o, b.h + 0.04], M.SEAM, rc)
    // gable walls
    m.wall(L, back, R, back, -1, eave, M.RIB, col); m.tri([L, back, eave], [R, back, eave], [c, back, b.h], M.RIB, col)
    m.tri([R, front, eave], [L, front, eave], [c, front, b.h], M.RIB, col)
    if (!usable) { m.wall(R, front, L, front, -1, eave, M.RIB, col); m.wall(c + 2.2, front + 0.04, c - 2.2, front + 0.04, 0, 4.4, M.ROLLUP, GALV); continue }
    m.wall(R, front, dr, front, -1, eave, M.RIB, col); m.wall(dl, front, L, front, -1, eave, M.RIB, col); m.wall(dr, front, dl, front, dh, eave, M.RIB, col)
    m.box(c, front + 0.35, dh, dw + 1.5, 0.7, 0.55, M.PAINT, STEEL)                                  // door head rail
    for (const s of [0, 0.45]) m.box(c, front - 0.35 - s, -0.05, (dw + (big ? 26 : 1.2)), 0.12, 0.075, M.METAL, DARK) // floor tracks
    // leaves
    const leaves = Math.max(4, Math.round(dw / (big ? 9 : 5)) & ~1), lw = dw / leaves
    if (open) {
      const ow = dw / 8 // eight leaves stacked four a side: 19 m clear, a Blackbird needs 17
      for (const s of [-1, 1]) for (let j = 0; j < 4; j++) leaf(m, c + s * (dw / 2 - ow * 0.5 - j * 0.12), front - 0.12 - j * 0.16, ow, dh, DOORCOL(col), 1)
      for (const [x, s] of [[dl, 1], [dr, -1]]) s > 0 ? m.wall(x, front, x, front - 0.75, 0, dh, M.PAINT, STEEL) : m.wall(x, front - 0.75, x, front, 0, dh, M.PAINT, STEEL)
      m.quad([dr, front, dh], [dl, front, dh], [dl, front - 0.75, dh], [dr, front - 0.75, dh], M.PAINT, STEEL)
      interior(C, c, bw, back, front, eave, b.h, dh, dl, dr)
      floors.push({ ...pt(m, c, 0), w: bw - 0.6, d: fd - 0.2, ang: m.ang, irr: 0.75 })
      floods.push({ ...pt(m, c, front + 7), h: 7, I: 1500, warm: 1 })
    } else {
      const ajar = rng() < 0.3 ? lw * 0.7 : 0, dc = DOORCOL(col)
      m.wall(dr, front - 0.18, c + ajar, front - 0.18, 0, dh, M.DOOR, dc, { seed: lw }); m.wall(c - ajar, front - 0.42, dl, front - 0.42, 0, dh, M.DOOR, dc, { seed: lw })
      if (ajar) m.wall(c + ajar, front - 1.4, c - ajar, front - 1.4, 0, dh, M.PAINT, [0.012, 0.012, 0.012])
      m.quad([dr, front, dh], [dl, front, dh], [dl, front - 0.6, dh], [dr, front - 0.6, dh], M.PAINT, DARK) // soffit
      for (const [x, s] of [[dl, 1], [dr, -1]]) s > 0 ? m.wall(x, front, x, front - 0.6, 0, dh, M.PAINT, STEEL) : m.wall(x, front - 0.6, x, front, 0, dh, M.PAINT, STEEL)
    }
    if (big) for (const s of [-1, 1]) for (let j = 0; j < 3; j++) { const a = c + s * (bw / 2 + 2 + j * 4.5); m.beam([a, front + 0.1, 0], [a, front + 0.1, dh + 0.3], 0.18, M.METAL, STEEL); m.beam([a, front + 0.1, dh * 0.8], [a + s * 4.5, front + 0.1, 0], 0.09, M.METAL, STEEL); if (j < 2) m.beam([a, front + 0.1, dh + 0.3], [a + s * 4.5, front + 0.1, dh + 0.3], 0.2, M.METAL, STEEL) }
    // lights over the door, number, side details
    for (const s of [-0.32, 0, 0.32]) { const a = c + s * dw; m.box(a, front + 0.55, dh + 0.62, 0.55, 0.4, 0.24, M.PAINT, DARK); m.box(a, front + 0.72, dh + 0.60, 0.45, 0.16, 0.05, M.EMIT, [5, 4.4, 3.2], { bottom: true }) }
    floods.push({ ...pt(m, c, front + 8), h: dh, I: big ? 2600 : 1100, lamp: pt(m, c, front + 0.9), lh: dh + 0.6 })
    const num = hangarNumber(b, i, n); if (num) glyph(m, num, c, front + 0.06, eave - 0.25, Math.min(rise * 0.75, 2.2))
    // ridge vents and skylights
    for (let j = 0; j < fd / 9; j++) { const z = back + 5 + j * 9; big ? m.box(c, z, b.h, 2.2, 5, 1.1, M.PAINT, GALV) : turbine(m, c, z, b.h) }
    for (let j = 0; j < fd / 8 - 1; j++) for (const s of [-1, 1]) { const x0 = c + s * bw * 0.16, x1 = c + s * bw * 0.34, z = back + 5 + j * 8, y0 = b.h - Math.abs(x0 - c) * k + 0.07, y1 = b.h - Math.abs(x1 - c) * k + 0.07; s > 0 ? m.quad([x1, z, y1], [x1, z + 1.1, y1], [x0, z + 1.1, y0], [x0, z, y0], M.PAINT, [0.42, 0.45, 0.44]) : m.quad([x0, z, y0], [x0, z + 1.1, y0], [x1, z + 1.1, y1], [x1, z, y1], M.PAINT, [0.42, 0.45, 0.44]) }
    door(m, dr + (R - dr) / 2, front, 1)
  }
  if (barrel) return
  const X = fx / 2
  m.wall(X, back, X, front, -1, eave, M.RIB, col); m.wall(-X, front, -X, back, -1, eave, M.RIB, col)
  for (const s of [-1, 1]) for (let j = 0; j <= fd / 12; j++) m.box(s * (X + 0.08), back + 0.4 + j * (fd - 0.8) / Math.floor(fd / 12 + 1), 0, 0.12, 0.14, eave - 0.2, M.PAINT, WHITE) // downpipes
  // lean-to shops along the back
  if (rng() < 0.7 && !b.z) { const aw = fx * (0.4 + 0.5 * rng()), ad = 4.5; m.box((fx - aw) * (rng() - 0.5), back - ad / 2, -1, aw, ad, 4.4, M.RIB, col, { top: M.SEAM, tcol: rc }); hvac(m, 0, back - ad / 2, 3.4, 1.2, rng) }
  if (big) C.obstruction.push({ ...pt(m, 0, 0), y: b.h + 1.4 })
}
const DOORCOL = c => c.map(v => Math.min(0.75, v * 1.12 + 0.04))
function leaf(m, a, b, w, h, col, lit) {
  m.wall(a + w / 2, b + 0.06, a - w / 2, b + 0.06, 0.02, h, M.DOOR, col, { seed: w }); const k = m.irr; m.irr = lit ? 0.55 : 0
  m.wall(a - w / 2, b - 0.06, a + w / 2, b - 0.06, 0.02, h, M.DOOR, col, { seed: w }); m.irr = k
  m.wall(a - w / 2, b + 0.06, a - w / 2, b - 0.06, 0.02, h, M.PAINT, STEEL); m.wall(a + w / 2, b - 0.06, a + w / 2, b + 0.06, 0.02, h, M.PAINT, STEEL)
}
function hangarNumber(b, i, n) {
  const N = b.n ?? ''; let q
  if ((q = /Hangars? 16-13/.exec(N))) return 16 - i
  if ((q = /Hangars? 12-9/.exec(N))) return 12 - i
  if ((q = /Hangar (\d+)/.exec(N)) && (i === 0 || n === 1)) return +q[1]
  return 0
}
function glyph(m, num, a, b, y, size, col = [0.05, 0.05, 0.055]) { // on a +b face, read from outside
  const s = String(num), w = size * 0.42, tot = s.length * w * 1.25; let x = a + tot / 2
  for (const ch of s) { m.quad([x, b, y], [x - w, b, y], [x - w, b, y + size], [x, b, y + size], M.GLYPH, col, { seed: +ch, uv: [[0, 0], [1, 0], [1, 1], [0, 1]] }); x -= w * 1.25 }
}
function barrelHangar(m, c, w, d, h, dw, dh, col, usable) {
  // arch spans the door width: profile across a, axis along b
  const seg = 16, D = d / 2, pr = i => { const t = PI * i / seg; return [c + w / 2 * Math.cos(t), Math.max(0, h * Math.sin(t) ** 0.8)] }; let u = 0
  for (let i = 0; i < seg; i++) {
    let [x0, y0] = pr(i), [x1, y1] = pr(i + 1); if (!i) y0 = -1; if (i === seg - 1) y1 = -1
    const l = Math.hypot(x1 - x0, y1 - y0)
    m.quad([x0, -D, y0], [x0, D, y0], [x1, D, y1], [x1, -D, y1], M.CORR, WHITE, { uv: [[0, u], [d, u], [d, u + l], [0, u + l]] }); u += l
    m.quad([x1, -D, -1], [x0, -D, -1], [x0, -D, Math.max(-0.9, y0)], [x1, -D, Math.max(-0.9, y1)], M.RIB, col)
    m.quad([x0, D, -1], [x1, D, -1], [x1, D, Math.max(-0.9, y1)], [x0, D, Math.max(-0.9, y0)], M.RIB, col)
  }
  if (!usable) return
  dw = Math.min(dw, w * 0.72)
  m.wall(c + dw / 2, D + 0.12, c - dw / 2, D + 0.12, 0, dh, M.DOOR, DOORCOL(col), { seed: dw / 6 }); m.box(c, D + 0.25, dh, dw + 2, 0.5, 0.5, M.PAINT, STEEL)
  for (const s of [-0.3, 0.3]) m.box(c + s * dw, D + 0.6, dh + 0.6, 0.5, 0.3, 0.2, M.EMIT, [5, 4.4, 3.2])
}
function scootHide(m, w, d, h, floods) {
  // drive-through shelter: open ends (+b, -b), arched roof on columns, half-height side walls
  const seg = 12, W = w / 2, D = d / 2, r = 2.4, pr = i => { const t = PI * i / seg; return [W * Math.cos(t), h - r + r * Math.sin(t)] }
  for (let i = 0; i < seg; i++) {
    const [x0, y0] = pr(i), [x1, y1] = pr(i + 1)
    m.quad([x0, -D, y0], [x0, D, y0], [x1, D, y1], [x1, -D, y1], M.SEAM, SAND); m.quad([x1, -D, y1 - 0.15], [x1, D, y1 - 0.15], [x0, D, y0 - 0.15], [x0, -D, y0 - 0.15], M.RIB, GREY)
    for (const s of [1, -1]) { const q = [[x0, s * D, h - r - 0.6], [x1, s * D, h - r - 0.6], [x1, s * D, y1], [x0, s * D, y0]]; s > 0 ? m.quad(...q, M.RIB, SAND) : m.quad(q[1], q[0], q[3], q[2], M.RIB, SAND) }
  }
  for (const s of [-1, 1]) { m.box(s * W, 0, -1, 0.3, d, 3.6, M.RIB, SAND); for (let j = 0; j <= 10; j++) m.box(s * W, -D + j * d / 10, -1, 0.45, 0.45, h - r + 1, M.PAINT, STEEL) }
  for (let j = 0; j < 5; j++) floods.push({ ...pt(m, 0, -D + (j + 0.5) * d / 5), h: h - 1, I: 420 })
}
// The open bay: lit steel interior you can taxi into. irr is baked lamp irradiance in scene units.
function interior(C, c, w, back, front, eave, top, dh, dl, dr) {
  const { m, rng } = C, L = c - w / 2 + 0.25, R = c + w / 2 - 0.25, B = back + 0.25, F = front - 0.75, WC = [0.60, 0.60, 0.57], k = (top - eave) / (w / 2), I = v => { m.irr = v }
  I(0.62)
  m.wall(R, B, L, B, 0, 2.4, M.PAINT, [0.23, 0.30, 0.30]); m.wall(R, B, L, B, 2.4, eave, M.INTERIOR, WC); m.tri([R, B, eave], [L, B, eave], [c, B, top - 0.1], M.INTERIOR, WC)
  m.wall(L, B, L, F, 0, 2.4, M.PAINT, [0.23, 0.30, 0.30]); m.wall(L, B, L, F, 2.4, eave, M.INTERIOR, WC); m.wall(R, F, R, B, 0, 2.4, M.PAINT, [0.23, 0.30, 0.30]); m.wall(R, F, R, B, 2.4, eave, M.INTERIOR, WC)
  I(0.45); m.wall(L, F, dl, F, 0, eave, M.INTERIOR, WC); m.wall(dr, F, R, F, 0, eave, M.INTERIOR, WC); m.wall(dl, F, dr, F, dh, eave, M.INTERIOR, WC); m.tri([L, F, eave], [R, F, eave], [c, F, top - 0.1], M.INTERIOR, WC)
  I(0.34)
  m.quad([L, F, eave - 0.1], [c, F, top - 0.12], [c, B, top - 0.12], [L, B, eave - 0.1], M.INTERIOR, WC); m.quad([R, B, eave - 0.1], [c, B, top - 0.12], [c, F, top - 0.12], [R, F, eave - 0.1], M.INTERIOR, WC)
  // trusses
  const nT = Math.round((F - B) / 6), S = [0.50, 0.51, 0.52]
  for (let j = 0; j <= nT; j++) {
    const z = B + 0.4 + j * (F - B - 0.8) / nT, yb = eave - 1.5
    I(0.42); m.beam([L, z, yb], [R, z, yb], 0.10, M.METAL, S); m.beam([L, z, eave - 0.25], [c, z, top - 0.3], 0.11, M.METAL, S); m.beam([R, z, eave - 0.25], [c, z, top - 0.3], 0.11, M.METAL, S)
    const N = 10; for (let i = 0; i < N; i++) { const x0 = L + (R - L) * i / N, x1 = L + (R - L) * (i + 0.5) / N, x2 = L + (R - L) * (i + 1) / N, y = top - 0.3 - Math.abs(x1 - c) * k; m.beam([x0, z, yb], [x1, z, y], 0.045, M.METAL, S); m.beam([x1, z, y], [x2, z, yb], 0.045, M.METAL, S) }
    I(0.55); for (const x of [L + 0.15, R - 0.15]) { m.box(x, z, 0, 0.30, 0.34, eave - 0.3, M.PAINT, [0.45, 0.46, 0.46]); m.box(x, z, 0, 0.36, 0.40, 1.3, M.PAINT, YEL) }
  }
  I(0.38); for (let i = 1; i < 6; i++) for (const s of [-1, 1]) { const x = c + s * i * w / 12, y = top - 0.28 - Math.abs(x - c) * k; m.beam([x, B, y], [x, F, y], 0.07, M.METAL, S) }
  // high-bay lights
  for (let i = 0; i < 4; i++) for (let j = 0; j < 5; j++) {
    const x = L + (i + 0.5) * (R - L) / 4, z = B + (j + 0.5) * (F - B) / 5, y = eave - 1.75
    I(0.3); m.lathe(x, z, [[0.36, y], [0.2, y + 0.32], [0.05, y + 0.42]], 10, M.METAL, GALV); m.beam([x, z, y + 0.4], [x, z, eave - 0.2], 0.015, M.PAINT, DARK)
    I(0); m.quad([x - 0.27, z + 0.27, y + 0.02], [x + 0.27, z + 0.27, y + 0.02], [x + 0.27, z - 0.27, y + 0.02], [x - 0.27, z - 0.27, y + 0.02], M.EMIT, [9, 8.4, 7.4], { seed: 1 })
  }
  // ducts, benches, cabinets, drums, stands
  I(0.5); for (const s of [-1, 1]) { const x = s < 0 ? L + 1.0 : R - 1.0; m.hcyl([x, B + 0.3, eave - 2.2], [x, F - 1, eave - 2.2], 0.32, 10, M.METAL, GALV) }
  for (let i = 0; i < 6; i++) { const x = L + 2 + i * 3.6; m.box(x, B + 0.45, 0, 2.9, 0.8, 0.92, M.PAINT, i % 2 ? [0.30, 0.09, 0.05] : [0.20, 0.23, 0.24]); m.box(x, B + 0.45, 0.92, 3.0, 0.86, 0.05, M.PAINT, [0.32, 0.24, 0.15]); if (i % 2) m.box(x, B + 0.2, 1.5, 2.6, 0.35, 0.9, M.PAINT, [0.32, 0.33, 0.33]); else m.box(x - 0.7, B + 0.4, 0.97, 0.5, 0.4, 0.3, M.PAINT, [0.05, 0.12, 0.25]) }
  for (let j = 0; j < 4; j++) { const z = B + 4 + j * 6; m.box(L + 0.75, z, 0, 0.8, 2.2, 1.1, M.PAINT, RED); for (let i = 1; i < 5; i++) m.box(L + 1.17, z, i * 0.21, 0.03, 2.1, 0.02, M.PAINT, DARK); m.box(R - 0.7, z + 1, 0, 0.9, 1.8, 2.0, M.PAINT, [0.27, 0.29, 0.30]) }
  for (let i = 0; i < 5; i++) m.cyl(R - 1.0 - (i % 3) * 0.7, B + 1.6 + Math.floor(i / 3) * 0.7, 0, 0.29, 0.88, 12, M.PAINT, i % 2 ? [0.04, 0.10, 0.25] : [0.35, 0.05, 0.03])
  for (const s of [-1, 1]) { const x = c + s * (w / 2 - 4.2), z = -3 + s * 2; platform(m, x, z) }
  m.wall(c + 0.9, B + 0.06, c - 0.9, B + 0.06, 0, 2.2, M.PAINT, [0.35, 0.36, 0.36]); I(0); m.box(c, B + 0.12, 2.5, 0.8, 0.1, 0.22, M.EMIT, [0.1, 1.6, 0.4], { seed: 1 })
  // flag on the back wall: stripes only read at distance, so keep it simple
  I(0.62); const fw = 6.2, fh = 3.3, fy = 4.2; for (let i = 0; i < 13; i++) m.wall(c + fw / 2, B + 0.05, c - fw / 2, B + 0.05, fy + i * fh / 13, fy + (i + 1) * fh / 13, M.PAINT, i % 2 ? WHITE : [0.40, 0.02, 0.035]); m.wall(c + fw / 2, B + 0.07, c + fw / 2 - fw * 0.4, B + 0.07, fy + fh * 6 / 13, fy + fh, M.PAINT, [0.02, 0.03, 0.12])
  I(0); void rng
}
function platform(m, a, b) {
  const h = 1.8, c = YEL; m.box(a, b, h, 1.2, 2.4, 0.06, M.PAINT, [0.3, 0.3, 0.3], { bottom: true })
  for (const x of [-0.55, 0.55]) for (const z of [-1.1, 1.1]) { m.beam([a + x, b + z, 0.15], [a + x, b + z, h + 1], 0.025, M.PAINT, c); m.hcyl([a + x - 0.04, b + z, 0.1], [a + x + 0.04, b + z, 0.1], 0.1, 8, M.PAINT, DARK) }
  for (const x of [-0.55, 0.55]) { m.beam([a + x, b - 1.1, h + 1], [a + x, b + 1.1, h + 1], 0.025, M.PAINT, c); m.beam([a + x, b - 1.1, h + 0.5], [a + x, b + 1.1, h + 0.5], 0.02, M.PAINT, c); m.beam([a + x, b - 1.1, h], [a + x, b - 2.8, 0.1], 0.035, M.PAINT, c); m.beam([a + x, b - 1.1, h + 0.95], [a + x, b - 2.8, 1.0], 0.02, M.PAINT, c) }
  for (let i = 0; i < 6; i++) m.box(a, b - 1.25 - i * 0.27, h - 0.25 - i * 0.29, 1.1, 0.22, 0.03, M.PAINT, [0.3, 0.3, 0.3])
}

// ------------------------------------------------------------------------------------------------------- other structures
function igloo(C, b) {
  const { m } = C, r = Math.max(b.w, b.d) / 2 + 7, rm = Math.min(b.w, b.d) / 2
  m.lathe(0, 0, [[r, -1], [r * 0.86, 1.2], [rm * 0.9, b.h - 0.6], [rm * 0.4, b.h], [0.01, b.h + 0.05]], 22, M.EARTH, TAN)
  m.box(0, -r * 0.86, -0.5, 7, 0.8, 4.6, M.CONCRETE, GREY); m.wall(-1.8, -r * 0.86 - 0.44, 1.8, -r * 0.86 - 0.44, 0, 3.2, M.PAINT, GREEN)
}
function tank(C, a, b, r, h, berm) {
  const { m, obstruction } = C
  m.lathe(a, b, [[r, -0.5], [r, h], [0.01, h + r * 0.14]], 28, M.PAINT, WHITE); m.lathe(a, b, [[r + 0.05, h - 0.5], [r + 0.05, h - 0.25]], 28, M.PAINT, GREY)
  for (let i = 0; i <= 12; i++) { const t = 0.4 + i * 0.13, y = i * (h - 0.4) / 12; m.box(a + (r + 0.4) * Math.cos(t), b + (r + 0.4) * Math.sin(t), y, 0.75, 0.75, 0.06, M.METAL, GALV, { rot: t }) }
  m.hcyl([a + r, b - 1, 0.5], [a + r + 4, b - 1, 0.5], 0.14, 8, M.PAINT, WHITE)
  if (berm) { m.lathe(a, b, [[r + 11, -0.4], [r + 8, 1.5], [r + 7, 1.5], [r + 4.4, 0.02]], 32, M.EARTH, TAN); obstruction.push({ ...pt(m, a, b), y: h + r * 0.14 + 0.5 }) }
}
function dish(C, a, b, r, h, az) {
  const { m } = C, c = Math.cos(az), s = Math.sin(az), el = 0.6, ce = Math.cos(el), se = Math.sin(el), y = h
  m.box(a, b, -0.5, 3, 3, 1.1, M.CONCRETE, GREY); m.lathe(a, b, [[1.1, 0.5], [0.7, y * 0.7], [0.9, y]], 12, M.PAINT, WHITE)
  const O = [a + c * 0.6 * ce, b + s * 0.6 * ce, y + 0.6], P = (rr, t) => { const x = Math.cos(t) * rr, z = Math.sin(t) * rr, q = rr * rr / (r * 1.5); return [O[0] - s * x + c * (q * ce - z * se), O[1] + c * x + s * (q * ce - z * se), O[2] + q * se + z * ce] }
  const N = 20, R = [0.02, r * 0.35, r * 0.7, r]
  for (let j = 0; j < 3; j++) for (let i = 0; i < N; i++) { const t0 = i / N * 2 * PI, t1 = (i + 1) / N * 2 * PI, q = [P(R[j], t0), P(R[j], t1), P(R[j + 1], t1), P(R[j + 1], t0)]; m.quad(...q, M.PAINT, WHITE); m.quad(q[3], q[2], q[1], q[0], M.PAINT, PALE) }
  const f = [O[0] + c * ce * r * 0.6, O[1] + s * ce * r * 0.6, O[2] + se * r * 0.6]; for (let i = 0; i < 3; i++) m.beam(P(r * 0.9, i * 2.09), f, 0.05, M.PAINT, WHITE); m.box(f[0], f[1], f[2] - 0.2, 0.4, 0.4, 0.4, M.PAINT, GREY)
}
function radome(C, a, b, r, h) {
  const { m } = C, prof = []; m.lathe(a, b, [[r * 0.62, -0.5], [r * 0.62, h]], 16, M.STUCCO, SAND)
  for (let i = 0; i <= 12; i++) { const t = -0.9 + i / 12 * (PI / 2 + 0.9); prof.push([Math.max(0.01, r * Math.cos(t)), h + r * 0.78 + r * Math.sin(t)]) }
  m.lathe(a, b, prof, 24, M.PAINT, [0.74, 0.74, 0.72])
}
function controlTower(C, e, n) {
  const { m, obstruction } = C; m.at(e, n, 0.05); const H = 30
  m.box(0, -9, -1, 22, 14, 9, M.WINDOWS, SAND, { top: M.MEMBRANE, tcol: PALE, seed: 5 }); hvac(m, -5, -10, 8, 2, C.rng)
  m.box(0, 0, -1, 8.4, 8.4, H - 2, M.STUCCO, SAND)
  for (const s of [-1, 1]) { m.box(s * 4.25, 0, 2, 0.2, 2.0, H - 7, M.WINDOWS, GREY, { seed: 9 }); m.box(0, s * 4.25, 2, 1.2, 0.2, H - 7, M.STUCCO, TAN) }
  const oct = (r, y) => Array.from({ length: 8 }, (_, i) => { const t = PI / 8 + i * PI / 4; return [r * Math.cos(t), r * Math.sin(t), y] })
  const ring = (r0, y0, r1, y1, k, c, o) => { const A = oct(r0, y0), B = oct(r1, y1); for (let i = 0; i < 8; i++) { const j = (i + 1) % 8; m.quad(A[i], A[j], B[j], B[i], k, c, o) } }
  const disc = (r, y, up, k, c) => { const A = oct(r, y); for (let i = 1; i < 7; i++) up ? m.tri(A[0], A[i], A[i + 1], k, c) : m.tri(A[0], A[i + 1], A[i], k, c) }
  const y = H - 3
  ring(5.2, y - 2, 7.4, y, M.STUCCO, SAND); ring(7.4, y, 7.4, y + 0.4, M.PAINT, WHITE); disc(7.4, y + 0.4, true, M.CONCRETE, GREY)     // catwalk
  ring(5.5, y + 0.4, 5.5, y + 1.3, M.PAINT, SAND); ring(5.5, y + 1.3, 6.35, y + 4.2, M.GLASS, DARK, { seed: 2.35 })                       // canted cab glass
  ring(6.9, y + 4.2, 6.9, y + 5.0, M.PAINT, WHITE); disc(6.9, y + 4.2, false, M.PAINT, GREY); disc(6.9, y + 5.0, true, M.MEMBRANE, PALE)
  const rail = oct(7.25, y + 0.4); for (let i = 0; i < 8; i++) { const p = rail[i], q = rail[(i + 1) % 8]; for (const h of [0.55, 1.1]) m.beam([p[0], p[1], p[2] + h], [q[0], q[1], q[2] + h], 0.025, M.PAINT, YEL); for (let j = 0; j < 3; j++) { const a = p[0] + (q[0] - p[0]) * j / 3, b = p[1] + (q[1] - p[1]) * j / 3; m.beam([a, b, p[2]], [a, b, p[2] + 1.1], 0.025, M.PAINT, YEL) } }
  // consoles and controllers' heads behind the glass
  m.lathe(0, 0, [[4.4, y + 0.5], [4.6, y + 1.45], [3.9, y + 1.5]], 8, M.PAINT, DARK)
  hvac(m, -1.5, 1, y + 5, 1.5, C.rng); for (const [a, b, h] of [[3, 2, 5], [-3, -2.5, 6.5], [2.5, -3, 4], [-3.5, 2.5, 3.5]]) { m.beam([a, b, y + 5], [a, b, y + 5 + h], 0.035, M.PAINT, WHITE); m.cyl(a, b, y + 5 + h * 0.6, 0.12, h * 0.35, 6, M.PAINT, WHITE) }
  m.cyl(0, -1, y + 5, 0.4, 2.2, 8, M.PAINT, GREY); m.box(0, -1, y + 7.2, 1.3, 0.7, 0.8, M.PAINT, DARK)
  for (const a of [-3.4, 3.4]) obstruction.push({ ...pt(m, a, 3.4), y: y + 5.4 })
  return { ...pt(m, 0, -1), y: y + 7.7 }
}
// Nearest place for a mast that no wing will reach: 18 m off every taxi line, off the pavement if possible, clear of walls.
function siting(data) {
  const seg = [], poly = [...data.asp, ...data.con].map(p => { const r = p.r; let a = 1e9, b = -1e9, c = 1e9, d = -1e9; for (let i = 0; i < r[0].length; i += 2) { a = Math.min(a, r[0][i]); b = Math.max(b, r[0][i]); c = Math.min(c, r[0][i + 1]); d = Math.max(d, r[0][i + 1]) } return { r, a, b, c, d } })
  const line = (l, w) => { for (let i = 0; i + 3 < l.length; i += 2) seg.push([l[i], l[i + 1], l[i + 2], l[i + 3], w]) }
  for (const l of data.cl) line(l, 18); for (const r of data.runways) line([...r.a, ...r.b], r.width / 2 + 45); for (const r of data.road) line(r.slice(2), r[1] / 2 + 1.5)
  const off = (x, y) => seg.every(([a, b, c, d, w]) => { const ux = c - a, uy = d - b, t = Math.min(1, Math.max(0, ((x - a) * ux + (y - b) * uy) / (ux * ux + uy * uy || 1))); return Math.hypot(a + ux * t - x, b + uy * t - y) > w })
  const paved = (x, y) => poly.some(p => { if (x < p.a || x > p.b || y < p.c || y > p.d) return false; let k = false; for (const r of p.r) for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y) !== (r[j + 1] > y) && x < (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) k = !k; return k })
  const walls = (x, y) => data.bld.every(b => { const c = Math.cos(b.a), s = Math.sin(b.a), u = (x - b.x) * c + (y - b.y) * s, v = -(x - b.x) * s + (y - b.y) * c; return Math.abs(u) > b.w / 2 + 2.5 || Math.abs(v) > b.d / 2 + 2.5 })
  return (e, n) => {
    for (const soft of [false, true]) for (let r = 0; r <= 66; r += 3) for (let i = 0; i < (r ? 20 : 1); i++) { const x = e + r * Math.cos(i * 0.314), y = n + r * Math.sin(i * 0.314); if (walls(x, y) && off(x, y) && (soft || !paved(x, y))) return [x, y] }
    return null
  }
}
function mast(C, e, n, h, ang, I) {
  const at = (C.site ??= siting(C.data))(e, n); if (!at) return
  [e, n] = at; (C.masts ??= []).push(at)
  const { m, floods } = C; m.at(e, n, ang)
  m.box(0, 0, -0.6, 1.2, 1.2, 1.1, M.CONCRETE, GREY); m.lathe(0, 0, [[0.28, 0.5], [0.13, h], [0.01, h]], 8, M.METAL, GALV)
  m.box(0, 0, h - 0.3, 3.6, 0.14, 0.14, M.METAL, GALV); m.box(0, 0, h + 0.7, 3.6, 0.14, 0.14, M.METAL, GALV); m.beam([0, 0, h - 0.5], [0, 0, h + 1], 0.09, M.METAL, GALV)
  for (let i = 0; i < 4; i++) for (const y of [h - 0.6, h + 0.4]) { const a = -1.5 + i; m.box(a, 0.35, y, 0.62, 0.42, 0.5, M.PAINT, DARK); m.quad([a + 0.27, 0.58, y + 0.02], [a - 0.27, 0.58, y + 0.02], [a - 0.27, 0.57, y + 0.46], [a + 0.27, 0.57, y + 0.46], M.EMIT, [14, 13, 11]) }
  floods.push({ ...pt(m, 0, 13), h, I, mast: 1, le: e, ln: n, ly: h })
}
function masts(C, groom) {
  if (groom) {
    // [e, n, facing] apron edges of the real ramps; facing = direction the heads look
    const E = -PI / 2, W = PI / 2
    for (const y of [210, 265, 320, 375, 430]) mast(C, -672, y, 24, E, 15000)
    for (const y of [560, 625]) mast(C, -664, y, 22, E, 11000)
    for (const [x, y, a] of [[-1062, 1030, E], [-1062, 1100, E], [-985, 1163, PI], [-868, 1168, PI], [-985, 1000, 0], [-868, 1005, 0], [-700, 1040, W], [-690, 1262, PI], [-606, 1180, W], [-606, 1300, W]]) mast(C, x, y, 24, a, 15000)
    for (const [x, y, a] of [[-1022, -384, PI], [-794, -371, PI], [-730, 60, E], [-655, 40, W], [-655, -10, W], [-832, 130, E]]) mast(C, x, y, 20, a, 9000)
    for (const [x, y, a] of [[-596, -640, -0.9], [-502, -742, 0.7], [-470, -700, 0.7], [640, -1790, 1.96], [500, -1910, 0.4]]) mast(C, x, y, 26, a, 16000)
  } else {
    // outer corners of the bigger hangars
    let k = 0
    for (const b of C.data.bld) if (b.t === 'hangar' && b.w * b.d > 900 && k < 26) { const c = Math.cos(b.a), s = Math.sin(b.a), t = [0, PI, -PI / 2, PI / 2][b.k], a = b.w / 2 + 5, d = b.k < 2 ? b.d / 2 + 4 : b.d / 2 + 5; const S = b.k === 1 ? -1 : 1; mast(C, b.x + a * c - S * d * s, b.y + a * s + S * d * c, 22, b.a + t, 12000); k++ }
  }
}
function streetLamps(C) {
  const { m, data, streets } = C; let k = 0
  for (const r of data.road) {
    if (r[0] || r[1] < 5) continue
    let carry = 22
    for (let i = 2; i + 3 < r.length; i += 2) {
      const [x0, y0, x1, y1] = r.slice(i, i + 4), L = Math.hypot(x1 - x0, y1 - y0); if (L < 0.5) continue
      for (; carry < L; carry += 46) {
        const x = x0 + (x1 - x0) * carry / L, y = y0 + (y1 - y0) * carry / L; if (x > -560 || y < -760 || x < -1500 || k > 330) continue
        const a = Math.atan2(y1 - y0, x1 - x0), sd = k++ % 2 ? 1 : -1; m.at(x, y, a)
        const b = sd * (r[1] / 2 + 1.3); m.lathe(0, b, [[0.11, -0.3], [0.07, 7.6]], 6, M.METAL, GALV); m.beam([0, b, 7.6], [0, b - sd * 1.8, 7.95], 0.045, M.METAL, GALV)
        m.box(0, b - sd * 2.0, 7.86, 0.28, 0.7, 0.13, M.PAINT, GREY); m.quad([-0.11, b - sd * 2.0 + 0.28, 7.85], [0.11, b - sd * 2.0 + 0.28, 7.85], [0.11, b - sd * 2.0 - 0.28, 7.85], [-0.11, b - sd * 2.0 - 0.28, 7.85], M.EMIT, [10, 6.0, 2.4])
        streets.push({ ...pt(m, 0, b - sd * 2), h: 7.85 })
      }
      carry -= L
    }
  }
}
function poles(C) {
  const { m, data, frame } = C
  for (const [e, n, z, big] of data.pole) {
    m.at(e, n, 0.4 + (e * 0.01) % 1, z || null)
    if (big) { for (const s of [-1.6, 1.6]) m.lathe(s, 0, [[0.2, -1], [0.14, 17]], 6, M.PAINT, BROWN); m.box(0, 0, 14.6, 8, 0.25, 0.3, M.PAINT, BROWN) }
    else { m.lathe(0, 0, [[0.16, -1], [0.1, 11.5]], 6, M.PAINT, BROWN); m.box(0, 0, 10.4, 2.4, 0.12, 0.14, M.PAINT, BROWN) }
    for (const s of big ? [-3.8, 0, 3.8] : [-1.1, 0.4, 1.1]) m.cyl(s, 0, big ? 14.9 : 10.54, 0.06, 0.25, 5, M.PAINT, GREY)
  }
  if (!data.wire.length) return null
  const p = [], P = data.pole, near = (x, y) => { let b = null, d = 25; for (const q of P) { const l = Math.hypot(q[0] - x, q[1] - y); if (l < d) { d = l; b = q } } return b }
  for (const w of data.wire) {
    const A = near(w[0], w[1]), B = near(w[2], w[3]); if (!A || !B || A === B) continue
    const y = q => (q[2] ? frame.yAbs(q[2], q[0], q[1]) - 0.4 : frame.y(q[0], q[1])) + (q[3] ? 15.1 : 10.8), ya = y(A), yb = y(B), L = Math.hypot(A[0] - B[0], A[1] - B[1]), nx = -(B[1] - A[1]) / L, ny = (B[0] - A[0]) / L
    for (const o of A[3] ? [-3.8, 0, 3.8] : [-1.1, 0.4, 1.1]) for (let i = 0; i < 6; i++) for (const t of [i / 6, (i + 1) / 6]) p.push(A[0] + (B[0] - A[0]) * t + nx * o, ya + (yb - ya) * t - 4 * t * (1 - t) * L * 0.018, -(A[1] + (B[1] - A[1]) * t + ny * o))
  }
  const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3))
  const mat = new LineBasicMaterial({ color: new Color(0.02, 0.02, 0.02), transparent: true, opacity: 0.55, depthWrite: false })
  mat.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vDs;').replace('#include <project_vertex>', '#include <project_vertex>\nvDs = length(mvPosition.xyz);')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vDs;').replace('#include <color_fragment>', 'diffuseColor.a *= clamp(26. / vDs, 0., 1.); if (diffuseColor.a < .008) discard;')
  }
  const l = new LineSegments(g, mat); l.userData.skyLayer = 'opaque'; l.name = 'wires'; return l
}
function misc(C, [t, e, n, z]) {
  const { m, obstruction } = C; m.at(e, n, 0, z || null)
  if (t === 'water_tower') {
    const h = 24, r = 5.2; for (let i = 0; i < 6; i++) { const a = i / 6 * 2 * PI; m.beam([r * 1.15 * Math.cos(a), r * 1.15 * Math.sin(a), -0.5], [r * 0.95 * Math.cos(a), r * 0.95 * Math.sin(a), h], 0.2, M.PAINT, WHITE); const b = a + PI / 3; for (const y of [0, 0.5]) m.beam([r * 1.13 * Math.cos(a), r * 1.13 * Math.sin(a), h * y + 1], [r * 1.03 * Math.cos(b), r * 1.03 * Math.sin(b), h * (y + 0.5)], 0.05, M.PAINT, WHITE) }
    m.lathe(0, 0, [[0.6, 0], [0.6, h - 1], [r * 0.5, h - 1.2], [r, h + 1.2], [r, h + 6], [r * 0.55, h + 8], [0.01, h + 8.6]], 24, M.PAINT, [0.66, 0.70, 0.72]); obstruction.push({ e, n, y: h + 9 })
  } else if (t === 'radar') radome(C, 0, 0, 7, 9)
  else if (t === 'storage_tank') tank(C, 0, 0, 6, 8, false)
  else if (t === 'tower' && z > 1500) { const h = 32; for (let i = 0; i < 3; i++) { const a = i * 2.094, b = a + 2.094; m.beam([1.2 * Math.cos(a), 1.2 * Math.sin(a), -0.5], [0.4 * Math.cos(a), 0.4 * Math.sin(a), h], 0.07, M.PAINT, i % 2 ? ORANGE : WHITE); for (let j = 0; j < 10; j++) { const r0 = 1.2 - j * 0.08, r1 = r0 - 0.08; m.beam([r0 * Math.cos(a), r0 * Math.sin(a), j * h / 10], [r1 * Math.cos(b), r1 * Math.sin(b), (j + 1) * h / 10], 0.03, M.PAINT, j % 2 ? ORANGE : WHITE) } } obstruction.push({ e, n, y: h + 0.5 - 0.4, z }) }
  else if (t === 'tower' && Math.abs(e - 1119) < 5) { m.lathe(0, 0, [[4.4, -0.5], [4.4, 3.4], [0.01, 4]], 20, M.PAINT, WHITE); m.lathe(0, 0, [[1.1, 3.8], [0.01, 9]], 12, M.PAINT, WHITE) } // VOR
  else { m.lathe(0, 0, [[0.15, -0.5], [0.09, 9]], 6, M.METAL, GALV); m.box(0, 0, 8.4, 0.9, 0.3, 0.3, M.PAINT, DARK) }
}
function runwayFurniture(C) {
  const { m, data } = C
  for (const r of data.runways) {
    if (r.closed || r.surface === 'salt') continue
    const L = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]), dx = (r.b[0] - r.a[0]) / L, dy = (r.b[1] - r.a[1]) / L, hw = r.width / 2
    for (const [p, s] of [[r.a, 1], [r.b, -1]]) {
      const ang = Math.atan2(dy * s, dx * s), X = (u, v) => [p[0] + dx * s * u - dy * s * v, p[1] + dy * s * u + dx * s * v] // v left of the landing direction
      m.at(...X(0, 0), ang)
      for (let i = 0; i < 4; i++) { const b = hw + 15 + i * 9; m.box(330, b, 0, 0.9, 1.5, 0.55, M.PAINT, ORANGE); m.wall(329.54, b + 0.5, 329.54, b - 0.5, 0.14, 0.42, M.PAINT, DARK) }
      if (L > 2200) { // localizer array beyond the far end, glideslope mast by the touchdown zone
        for (let i = -6; i <= 6; i++) { m.box(L + 420, i * 2.2, 0, 2.2, 0.3, 1.9, M.PAINT, i % 2 ? WHITE : ORANGE); }
        m.box(L + 420, 24, 0, 3, 5, 2.6, M.STUCCO, WHITE)
        for (let j = 0; j < 7; j++) m.box(300, -hw - 75, j * 1.8, 0.5, 0.5, 1.8, M.PAINT, j % 2 ? WHITE : ORANGE); m.box(303, -hw - 80, 0, 4, 3, 2.6, M.STUCCO, WHITE); for (const h of [4, 8, 12]) m.box(300, -hw - 75, h, 0.3, 3.2, 0.5, M.PAINT, WHITE)
      }
      // distance remaining, every 1000 ft, facing the aircraft
      const nft = Math.floor(L / 304.8)
      for (let i = 1; i < nft; i++) {
        const u = L - i * 304.8, v = -hw - 12; if (u < 60 || i > 15) continue
        m.at(...X(u, v), ang + PI / 2)
        m.box(0, 0, 0.35, 1.5, 0.2, 1.35, M.PAINT, [0.012, 0.012, 0.012]); for (const q of [-0.5, 0.5]) m.beam([q, 0, -0.2], [q, 0, 0.4], 0.04, M.METAL, GALV)
        const t = String(i), w = 0.42; let x = t.length * w * 0.6
        for (const ch of t) { m.quad([x, 0.115, 0.5], [x - w, 0.115, 0.5], [x - w, 0.115, 1.55], [x, 0.115, 1.55], M.GLYPH, [0.7, 0.7, 0.66], { seed: +ch, uv: [[0, 0], [1, 0], [1, 1], [0, 1]] }); x -= w * 1.2 }
      }
    }
  }
}
function lampPosts(C) { // the little frangible fittings under the runway and taxiway lights
  const { m, data } = C, put = (e, n, c, h) => { m.at(e, n); m.lathe(0, 0, [[0.05, -0.05], [0.05, h - 0.12], [0.09, h - 0.1], [0.075, h], [0.01, h + 0.03]], 6, M.PAINT, YEL, { colFn: j => j > 1 ? c : YEL }) }
  for (let i = 0; i < data.tl.length; i += 2) put(data.tl[i], data.tl[i + 1], [0.02, 0.05, 0.4], 0.42)
  for (const r of data.runways) if (r.lights && !r.closed) { const L = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]), dx = (r.b[0] - r.a[0]) / L, dy = (r.b[1] - r.a[1]) / L, n = Math.round(L / 60); for (let i = 1; i < n; i++) for (const s of [-1, 1]) put(r.a[0] + dx * i * L / n - dy * s * (r.width / 2 + 1.5), r.a[1] + dy * i * L / n + dx * s * (r.width / 2 + 1.5), [0.55, 0.55, 0.5], 0.4) }
}
function parkCars(C) {
  const { m, data, rng } = C; let n = 0
  const COL = [[0.55, 0.55, 0.53], [0.55, 0.55, 0.53], [0.04, 0.06, 0.12], [0.22, 0.20, 0.17], [0.03, 0.03, 0.032], [0.24, 0.03, 0.025], [0.28, 0.29, 0.30], [0.12, 0.15, 0.11]]
  for (const l of data.lot) {
    const r = l.r[0], o = l.o * PI / 180, c = Math.cos(o), s = Math.sin(o), q = []; for (let i = 0; i < r.length; i += 2) q.push([r[i] * c + r[i + 1] * s, -r[i] * s + r[i + 1] * c])
    const [x0, x1, y0, y1] = [Math.min(...q.map(p => p[0])), Math.max(...q.map(p => p[0])), Math.min(...q.map(p => p[1])), Math.max(...q.map(p => p[1]))]
    const inside = (a, b) => { let k = false; q.forEach((p, i) => { const t = q[(i + 1) % q.length]; if ((p[1] > b) !== (t[1] > b) && a < (t[0] - p[0]) * (b - p[1]) / (t[1] - p[1]) + p[0]) k = !k }); return k }
    for (let row = Math.floor(y0 / 17); row <= y1 / 17; row++) for (const off of [2.9, 14.1]) {
      const y = row * 17 + off; for (let i = Math.ceil(x0 / 2.75); i < x1 / 2.75; i++) {
        const x = (i + 0.5) * 2.75; if (n > 360 || rng() > 0.52 || !inside(x - 1.2, y - 2.4) || !inside(x + 1.2, y + 2.4) || !inside(x - 1.2, y + 2.4) || !inside(x + 1.2, y - 2.4)) continue
        m.at(x * c - y * s, x * s + y * c, o + PI / 2 + (rng() < 0.5 ? PI : 0) + (rng() - 0.5) * 0.05); (rng() < 0.55 ? pickup : sedan)(m, pick(rng(), COL)); n++
      }
    }
  }
}
function dressGroom(C) {
  const { m, data, rng } = C, H = data.bld.find(b => b.open), c = Math.cos(H.a), s = Math.sin(H.a), bay = H.w / 4
  // ground equipment around the SR-71 spot in front of the open bay: x along the row, z metres out from the doors
  const P = (x, z, a = 0) => { const X = -H.w / 2 + bay * 1.5 + x, Z = H.d / 2 + z; m.at(H.x + X * c - Z * s, H.y + X * s + Z * c, H.a + a) }
  P(-13, 7.5, 0.1); startCart(m); P(-19, 7, 0); startCart(m); P(13, 6, 0.1); gpu(m); P(18, 6.5, 0); tug(m); P(-26, 6, 0); crewVan(m); P(28, 7, 0); fuelTruck(m, [0.10, 0.13, 0.08]); P(40, 7, 0); fuelTruck(m, [0.10, 0.13, 0.08])
  P(-33, 6, 0); stairs(m)
  for (const [x, z] of [[-10.5, 1.5], [10.5, 1.5], [-7, 11], [-7, 31]]) { P(x, z); m.lathe(0, 0, [[0.19, 0], [0.17, 0.04], [0.03, 0.7]], 8, M.PAINT, ORANGE) }
  for (let i = 0; i < 3; i++) { P(-10 - i * 1.0, 3.5); m.cyl(0, 0, 0, 0.16, 1.2, 8, M.PAINT, RED) }
  // the contractor airliners on the west ramp
  const J = [[-633, 234], [-633, 284], [-633, 368], [-636, 410]]
  for (const [e, n] of J) { m.at(e - 2, n, PI + 0.055); airliner(m); m.at(e + 9, n + 9, PI + 0.3); if (rng() < 0.6) stairs(m); m.at(e + 4, n - 13, 0.2); if (rng() < 0.6) tug(m) }
  m.at(-672, 340, PI / 2); bus(m); m.at(-672, 300, PI / 2); bus(m)
  // vehicles by the fire stations, fuel truck park, motor pool and roads
  for (const [e, n, a, k] of [[-965, 882, 0, 0], [-958, 882, 0, 0], [-895, 20, 1.6, 0], [-880, 1010, 1.6, 1], [-1000, 1015, 0.1, 1], [-742, -384, 1.6, 1], [-600, -640, 0.7, 1], [-760, 170, 1.6, 2], [-640, 1210, 1.6, 2], [-560, 1190, 0.1, 1], [-340, 600, 0, 2], [-350, 588, 0, 3], [-344, 588, 0, 3]]) { m.at(e, n, a); [mm => fuelTruck(mm, [0.36, 0.03, 0.02]), mm => pickup(mm, [0.55, 0.55, 0.53]), crewVan, mm => sedan(mm, [0.5, 0.5, 0.5])][k](m) }
  for (let i = 0; i < 6; i++) { m.at(-845 + (i % 3) * 5, -1185 - Math.floor(i / 3) * 13, PI / 2); fuelTruck(m, i % 2 ? [0.52, 0.52, 0.5] : [0.10, 0.13, 0.08]) }
  // fuel farm: horizontal drums and pump house
  for (let i = 0; i < 5; i++) { m.at(-700, 1290 + i * 0, 0) }
  // SAM-era radars and radomes on the north shore
  m.at(-1150, 1330, 0); radome(C, 0, 0, 5, 6); m.at(-1192, 1392, 0); radome(C, 0, 0, 3.6, 4)
}
function fence(data, frame) {
  const p = [], uv = [], ix = [], posts = []
  const add = (r, z) => {
    let u = 0
    for (let i = 0; i + 3 < r.length; i += 2) {
      const [x0, y0, x1, y1] = r.slice(i, i + 4), L = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.ceil(L / 40))
      for (let j = 0; j < n; j++) {
        const a = [x0 + (x1 - x0) * j / n, y0 + (y1 - y0) * j / n], b = [x0 + (x1 - x0) * (j + 1) / n, y0 + (y1 - y0) * (j + 1) / n], o = p.length / 3, l = L / n
        for (const [q, h, uu] of [[a, 0, u], [b, 0, u + l], [b, 2.75, u + l], [a, 2.75, u]]) { p.push(q[0], (z ? frame.yAbs(z, q[0], q[1]) : frame.y(q[0], q[1])) + h, -q[1]); uv.push(uu, h) }
        ix.push(o, o + 1, o + 2, o, o + 2, o + 3); u += l
      }
    }
  }
  for (const f of data.fence) add(f.slice(1), f[0])
  if (!ix.length) return null
  const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3)); g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2)); g.setIndex(ix); g.computeVertexNormals()
  const mat = new MeshStandardMaterial({ color: new Color(0.36, 0.37, 0.38), roughness: 0.5, metalness: 0.4, side: DoubleSide, transparent: true, depthWrite: false })
  mat.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vF;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvF = uv;')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vF;').replace('#include <map_fragment>', `
      vec2 fw = fwidth(vF); float w = max(max(fw.x, fw.y), 1e-4);
      vec2 d = vec2(vF.x + vF.y, vF.x - vF.y) / .10; vec2 e = abs(fract(d) - .5); float l = .5 - max(e.x, e.y);
      float mesh = mix(1. - smoothstep(.035, .035 + w / .10, l), .15, smoothstep(.15, .6, w / .10)) * step(vF.y, 2.3);
      float px = abs(fract(vF.x / 3. + .5) - .5) * 3., post = clamp((.04 + .5 * fw.x - px) / fw.x, 0., min(1., .08 / fw.x));
      float rail = clamp((.03 + .5 * fw.y - abs(vF.y - 2.3)) / fw.y, 0., min(1., .06 / fw.y));
      float wire = 0.; for (int i = 0; i < 3; i++) wire = max(wire, clamp((.008 + .5 * fw.y - abs(vF.y - 2.42 - float(i) * .13)) / fw.y, 0., min(1., .016 / fw.y)));
      diffuseColor.a = max(max(mesh, post), max(rail, wire)); if (diffuseColor.a < .01) discard;`)
  }
  mat.customProgramCacheKey = () => 'airfield-fence'
  const o = new Mesh(g, patchMaterial(mat)); o.userData.skyLayer = 'opaque'; o.name = 'fence'; void posts; return o
}
