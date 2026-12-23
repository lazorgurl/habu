// Builds every rigid part of the aircraft into three batches (paint / parts / glass) that share one bone rig.
import { Bone, Object3D, Vector3 } from 'three'
import * as S from './shape.js'
import { islands } from './atlas.js'
import { Batch, STRIDE, box, compact, cut, densify, frame, grid, heightSurf, join, lathe, mirror, paramSurf, piece, reuv, shell, tube, wall, xform } from './mesh.js'

const CG = S.CG_S, B = (x, y, s) => [x, y, s - CG]
export const PETALS = 24
export const GEAR = {                                  // wheel centres at full extension; compression moves them up
  staticCompression: [.15, .20, .20],
  noseR: .3175, mainR: .3493,
  nose: { s: 10.67, x: 0, pivot: [0, -.24, 10.52] }, main: { s: 22.2, x: 2.54, pivot: [2.56, .02, 22.2] }
}
GEAR.nose.y = S.GROUND_Y - GEAR.staticCompression[0] + GEAR.noseR
GEAR.main.y = S.GROUND_Y - GEAR.staticCompression[1] + GEAR.mainR
export const contactPoints = () => [
  new Vector3(0, GEAR.nose.y - GEAR.noseR, GEAR.nose.s - CG),
  new Vector3(-GEAR.main.x, GEAR.main.y - GEAR.mainR, GEAR.main.s - CG), new Vector3(GEAR.main.x, GEAR.main.y - GEAR.mainR, GEAR.main.s - CG)]

const C = {
  dark: { c: 0x08080a, r: .8, m: 0, ao: .5 }, black: { c: 0x030303, r: .95, m: 0, ao: .12 }, tub: { c: 0x17191a, r: .75, m: 0, ao: .35 },
  well: { c: 0x8b8d86, r: .58, m: .25, ao: .42 }, steel: { c: 0xa9abad, r: .34, m: .9 }, chrome: { c: 0xd8dadc, r: .12, m: 1 }, alu: { c: 0xb4b6b8, r: .45, m: .75 },
  tyre: { c: 0x5c5e60, r: .62, m: .35 }, tread: { c: 0x55575a, r: .78, m: .15 }, hub: { c: 0x9b9da0, r: .42, m: .8 }, hose: { c: 0x111111, r: .6, m: 0 },
  ti: { c: 0x5d5650, r: .44, m: .9 }, tiDark: { c: 0x3a3532, r: .52, m: .85 }, burnt: { c: 0x2b2725, r: .6, m: .75 }, seat: { c: 0x2a2c26, r: .85, m: 0, ao: .5 },
  suit: { c: 0xa8854a, r: .7, m: 0, ao: .8 }, helmet: { c: 0x8f8f8a, r: .5, m: 0, ao: .9 }, brass: { c: 0x9b7b3f, r: .35, m: .9 }
}

export function createRig() {
  const root = new Object3D(), bones = [], by = {}
  const add = (name, pivot = [0, 0, 0], parent = null) => {
    const b = new Bone(); b.name = name; b.userData.pivot = new Vector3(...pivot); b.userData.index = bones.length
    const p = parent ? by[parent] : null; b.position.copy(b.userData.pivot); if (p) b.position.sub(p.userData.pivot)
    b.userData.rest = b.position.clone(); (p ?? root).add(b); bones.push(b); by[name] = b; return b
  }
  add('body')
  return { root, bones, by, add, id: n => by[n].userData.index }
}

const range = (a, b, d) => { const n = Math.max(1, Math.round((b - a) / d)), o = []; for (let i = 0; i < n; i++) o.push(a + (b - a) * i / n); return o }
const segs = (...L) => { const o = []; for (let i = 0; i < L.length - 1; i += 2) o.push(...range(L[i], L[i + 2] ?? L[i], L[i + 1])); o.push(L[L.length - 1]); return o }
// vertical web joining upper and lower skins along a chart polyline; n = [nx,nz] facing
function web(pts, top, bot, n) {
  const m = piece(), D = []
  for (let i = 0; i < pts.length - 1; i++) { const a = pts[i], b = pts[i + 1], k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / .12)); for (let j = 0; j < k; j++) D.push([a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k]) } D.push(pts[pts.length - 1])
  D.forEach(([s, x]) => { for (const f of [top, bot]) m.v.push(x, f(x, s), s - CG, n[0], 0, n[1], 0, 0, s, x) })
  const dz = D[1][0] - D[0][0], dx = D[1][1] - D[0][1], f = (dz * n[0] - dx * n[1]) > 0           // normal of (along, down)
  for (let i = 0; i < D.length - 1; i++) { const a = i * 2, b = a + 1, c = a + 2, d = a + 3; f ? m.i.push(a, b, c, b, d, c) : m.i.push(a, c, b, b, c, d) }
  return m
}
// dark strip bridging a hinge gap at mid thickness, so no light leaks through
function gapStrip(a, b, top, bot, back = .05) {
  const m = piece(), n = 14
  for (let i = 0; i <= n; i++) { const s = a[0] + (b[0] - a[0]) * i / n, x = a[1] + (b[1] - a[1]) * i / n, y = (top(x, s) + bot(x, s)) / 2; for (const d of [-.01, back]) m.v.push(x, y, s + d - CG, 0, 1, 0, 0, 0, 0, 0); if (i) { const e = i * 2; m.i.push(e - 2, e - 1, e, e - 1, e + 1, e) } }
  return m
}
// the same for a chordwise edge: e = +1 if the fixed structure lies at larger x
function sideStrip(a, s1, e, top, bot) {
  const m = piece(), n = 14
  for (let i = 0; i <= n; i++) { const s = a[0] + (s1 - a[0]) * i / n, x = a[1], y = (top(x, s) + bot(x, s)) / 2; for (const d of [-.012, .04]) m.v.push(x + d * e, y, s - CG, 0, 1, 0, 0, 0, 0, 0); if (i) { const k = i * 2; m.i.push(k - 2, k - 1, k, k - 1, k + 1, k) } }
  return m
}
const shrink = (P, d) => { let cs = 0, cx = 0; for (const [s, x] of P) { cs += s / P.length; cx += x / P.length } return P.map(([s, x]) => [s + Math.sign(cs - s) * Math.min(d, Math.abs(cs - s)), x + Math.sign(cx - x) * Math.min(d, Math.abs(cx - x))]) }

export function buildAirframe(rig) {
  const I = islands(), paint = new Batch(), parts = new Batch(), glass = new Batch(), CUT = S.CUT
  const plain = (p, q) => I.plain.uv(.3 + (Math.abs(p * .37) % 4), .3 + (Math.abs(q * .61) % 7))
  const plainPiece = m => { for (let k = 0; k < m.v.length; k += STRIDE) { const t = I.plain.uv(.2 + Math.abs(m.v[k + 2] + 30) * .9 % 4.2, .2 + Math.abs(m.v[k] * .8 + m.v[k + 1] + 9) % 7); m.v[k + 6] = t[0]; m.v[k + 7] = t[1] } return m }
  const both = (fn) => { fn(1); fn(-1) }
  const side = s => s > 0 ? 'R' : 'L', mir = (m, s) => s > 0 ? m : mirror(m)
  const tb = [...rig.bones]

  // ================= centre body =================
  const rows = segs(1.0, .07, 2.0, .13, 4.6, .042, 9.6, .3, 16.2, .08, 17.0, .13, 19.5, .28, 28.4, .09, 31.48)
  rows.push(31.4801, 31.6, 31.75, 31.9, 32.05, 32.2, 32.33, 32.45, 32.55, 32.63, 32.69, 32.74)
  const cols = (n1, n2, pw) => { const cache = []; return s => {
    const w = S.bodyW(s), xa = Math.min(S.bodyR(s) * 1.32, .74 * w), h = []
    for (let i = 0; i <= n1; i++) h.push(xa * Math.pow(i / n1, pw)); for (let i = 1; i <= n2; i++) h.push(xa + (w - xa) * (1 - Math.pow(1 - i / n2, 1.45)))
    return [...h.slice(1).reverse().map(v => -v), ...h]
  } }
  const surfT = heightSurf(S.bodyTop, CG, 1, S.bodyW), surfB = heightSurf(S.bodyBot, CG, -1, S.bodyW)
  let top = grid(surfT, rows, cols(26, 20, 1.25), I.bodyT.uv), bot = grid(surfB, rows, cols(12, 18, 1), I.bodyB.uv, true)
  const take = (m, poly) => { const r = cut(m, poly); return [r.inside, r.outside] }
  // inboard elevons
  both(k => {
    const P = k > 0 ? CUT.elevonIn : S.mirrorPoly(CUT.elevonIn), G = shrink(P, .006), n = 'elevonIn' + side(k)
    const a = CUT.elevonIn[0], b = CUT.elevonIn[1]; rig.add(n, B(k * (a[1] + b[1]) / 2, S.edgeY(29.6) + .03, (a[0] + b[0]) / 2))
    rig.by[n].userData.axis = new Vector3(b[1] - a[1], 0, k * (b[0] - a[0])).normalize()
    let t, u; [t, top] = [cut(top, G).inside, cut(top, P).outside];[u, bot] = [cut(bot, G).inside, cut(bot, P).outside]
    const id = rig.id(n); paint.add(t, id); paint.add(u, id)
    const L = Math.hypot(b[1] - a[1], b[0] - a[0]), hn = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]           // towards the hinge line from aft
    const g = shrink(CUT.elevonIn, .006), teIn = 31.45, teOut = 30.02
    const W = [web([g[0], g[1]], S.bodyTop, S.bodyBot, [-hn[0], -hn[1]]), web([[g[0][0], g[0][1]], [teIn, g[0][1]]], S.bodyTop, S.bodyBot, [-1, 0]), web([[g[1][0], g[1][1]], [teOut, g[1][1]]], S.bodyTop, S.bodyBot, [1, 0])]
    paint.add(plainPiece(mir(join(W), k)), id)
    parts.add(mir(web([a, b], S.bodyTop, S.bodyBot, hn), k), 0, C.dark); parts.add(mir(join(gapStrip(a, b, S.bodyTop, S.bodyBot), sideStrip(a, 31.46, -1, S.bodyTop, S.bodyBot), sideStrip(b, 29.96, 1, S.bodyTop, S.bodyBot)), k), 0, C.black)
    parts.add(mir(web([[b[0], b[1]], [30.02, b[1]]], S.bodyTop, S.bodyBot, [-1, 0]), k), 0, C.dark)
  })
  // canopies: cut from the very same skin
  const lin = { nY: [0, -1, 0] }
  rig.add('shield', B(0, .7, 5)); rig.add('canopyF', B(0, 1.05, 6.77)); rig.add('canopyR', B(0, 1.08, 7.76))
  const inner = shell
  const canopy = (poly, winds, bone, uvs) => {
    let sk = cut(top, shrink(poly, .004)).inside; top = cut(top, poly).outside
    const id = rig.id(bone)
    for (const w of winds) {
      const g = cut(sk, w); sk = g.outside
      glass.add(shell(g.inside, -.012), id); parts.add(wall(surfT, w, 0, .03), id, C.burnt)
    }
    paint.add(sk, id); parts.add(shell(sk, -.045, true), id, C.tub); parts.add(wall(surfT, shrink(poly, .004), 0, .045, { facing: 'out' }), id, C.tiDark)
    parts.add(wall(surfT, poly, 0, .06), 0, C.tiDark)
  }
  canopy(CUT.canopyF, [CUT.windF, S.mirrorPoly(CUT.windF)], 'canopyF'); canopy(CUT.canopyR, [CUT.windR, S.mirrorPoly(CUT.windR)], 'canopyR')
  for (const w of [CUT.shield, S.mirrorPoly(CUT.shield)]) { const g = cut(top, w); top = g.outside; glass.add(shell(g.inside, -.010), rig.id('shield')); parts.add(wall(surfT, w, 0, .03), rig.id('shield'), C.burnt) }
  // astro-inertial navigation window aft of the RSO, with a flat glass
  { const P = []; for (let i = 0; i < 20; i++) P.push([8.62 + .15 * Math.cos(i * Math.PI / 10), .15 * Math.sin(i * Math.PI / 10)]); const g = cut(top, P); top = g.outside; glass.add(shell(g.inside, -.015), 0); parts.add(wall(surfT, P, 0, .05), 0, C.steel); parts.add(shell(g.inside, -.05), 0, C.black); parts.add(xform(lathe([[.0, .05], [.05, .04], [.07, 0]], 16), frame(B(0, S.bodyTop(0, 8.62) - .055, 8.62), [0, 1, 0])), 0, C.steel) }
  // cockpit tub
  rig.add('tub')
  { const id = rig.id('tub'), tub = (P, y) => { const n = P.map(([s, x]) => [s, x]); parts.add(wall(surfT, n, .05, .95, { dir: [0, -1, 0] }), id, C.tub); let cs = 0; for (const p of n) cs += p[0] / n.length; const f = piece(); f.v.push(0, y, cs - CG, 0, 1, 0, 0, 0, 0, 0); for (const [s, x] of n) f.v.push(x, y, s - CG, 0, 1, 0, 0, 0, 0, 0); for (let i = 0; i < n.length; i++) f.i.push(0, 1 + (i + 1) % n.length, 1 + i, 0, 1 + i, 1 + (i + 1) % n.length); parts.add(f, id, C.black) }
    tub(CUT.canopyF, -.05); tub(CUT.canopyR, 0)
    const crew = (s, y) => {
      parts.add(box(0, y - .22, s + .24 - CG, .42, .95, .10), id, C.seat); parts.add(box(0, y - .55, s - CG, .42, .12, .42), id, C.seat); parts.add(box(0, y + .24, s + .17 - CG, .26, .16, .07), id, C.seat)
      parts.add(xform(lathe([[0, -.02], [.17, 0], [.19, .2], [.12, .38], [.07, .42]], 14), frame(B(0, y - .48, s + .05), [0, 1, .08])), id, C.suit)
      const h = []; for (let i = 0; i <= 10; i++) { const a = -Math.PI / 2 + Math.PI * i / 10; h.push([Math.cos(a) * .135 + 1e-4, Math.sin(a) * .145]) }
      parts.add(xform(lathe(h, 18), frame(B(0, y + .06, s + .02), [0, 1, 0])), id, C.helmet)
      const v = []; for (let i = 2; i <= 8; i++) { const a = -Math.PI / 2 + Math.PI * i / 10; v.push([Math.cos(a) * .143, Math.sin(a) * .152]) }
      parts.add(xform(lathe(v, 14, { a0: Math.PI * 1.13, a1: Math.PI * 1.87 }), frame(B(0, y + .06, s + .015), [0, 1, 0])), id, { c: 0x120d06, r: .06, m: .6 })
    }
    crew(6.12, .72); crew(7.38, .74)
    parts.add(box(0, .60, 5.50 - CG, .62, .22, .12), id, C.dark)
  }
  // drag-chute bay on the dorsal line: two doors
  { let d; [d, top] = take(top, CUT.chuteBay); both(k => { const n = 'chute' + side(k); rig.add(n, B(k * .29, S.bodyTop(.29, 25.1), 25.1)); const h = cut(d, [[24, 0], [24, k * .6], [26, k * .6], [26, 0]]).inside; paint.add(h, rig.id(n)); parts.add(shell(h, -.02, true), rig.id(n), C.ti) })
    parts.add(wall(surfT, CUT.chuteBay, 0, .45, { dir: [0, -1, 0] }), 0, C.dark); parts.add(box(0, .60, 25.16 - CG, .56, .02, 1.1), 0, C.black) }
  // wheel wells: skins become doors
  const well = (poly, depth, boxY) => { parts.add(wall(surfB, poly, .0, depth, { dir: [0, 1, 0] }), 0, C.well) }
  { let d; [d, bot] = take(bot, CUT.noseWell); const q = CUT.noseWell
    both(k => { const n = 'noseDoor' + side(k); rig.add(n, B(k * .30, S.bodyBot(.30, 10), 10.05)); const h = cut(d, [[9, 0.004 * k], [9, k * .6], [11.2, k * .6], [11.2, 0.004 * k]]).inside; paint.add(h, rig.id(n)); parts.add(shell(h, -.022, true), rig.id(n), C.well); parts.add(wall(surfB, k > 0 ? [[9.14, .006], [10.98, .006], [10.98, .29], [9.14, .29]] : [[9.14, -.29], [10.98, -.29], [10.98, -.006], [9.14, -.006]], 0, .022, { facing: 'out' }), rig.id(n), C.ti) })
    parts.add(wall(surfB, q, 0, .82, { dir: [0, 1, 0] }), 0, C.well); parts.add(box(0, .23, 10.06 - CG, .62, .02, 1.9), 0, C.well)
    for (let i = 0; i < 6; i++) parts.add(box(0, .19, 9.3 + i * .3 - CG, .6, .06, .03), 0, C.alu)
    parts.add(tube(B(-.24, .1, 9.2), B(-.24, .1, 10.9), .018), 0, C.steel); parts.add(tube(B(.25, .0, 9.2), B(.25, .0, 10.9), .012), 0, C.brass)
  }
  both(k => {
    const P = k > 0 ? CUT.mainWell : S.mirrorPoly(CUT.mainWell); let d;[d, bot] = take(bot, P)
    const n1 = 'mainDoor' + side(k), n2 = 'legDoor' + side(k), split = 1.56
    rig.add(n1, B(k * .46, S.bodyBot(.46, 22.2), 22.2)); rig.add(n2, [k * GEAR.main.pivot[0], GEAR.main.pivot[1], GEAR.main.pivot[2] - CG])
    const q = (a, b) => [[21, k * a], [21, k * b], [23.4, k * b], [23.4, k * a]], a = cut(d, q(0, split - .004)).inside, b = cut(d, q(split + .004, 3.2)).inside
    paint.add(a, rig.id(n1)); parts.add(shell(a, -.03, true), rig.id(n1), C.well); paint.add(b, rig.id(n2)); parts.add(shell(b, -.02, true), rig.id(n2), C.well)
    const rim = (x0, x1, id, t) => parts.add(wall(surfB, k > 0 ? [[21.78, x0], [22.64, x0], [22.64, x1], [21.78, x1]] : [[21.78, -x1], [22.64, -x1], [22.64, -x0], [21.78, -x0]], 0, t, { facing: 'out' }), id, C.ti)
    rim(.48, split - .01, rig.id(n1), .03); rim(split + .01, 2.72, rig.id(n2), .02)
    // well box: tall inside the fuselage, shallow under the wing
    parts.add(wall(surfB, P, 0, .24, { dir: [0, 1, 0] }), 0, C.well)
    parts.add(box(k * 1.1, .10, 22.21 - CG, .02, .02, .02), 0, C.well)
    const roof = piece(), xs = [.46, .6, .7, .8, .88, .95, 1.02, 1.1, 1.2, 1.35, 1.6, 1.9, 2.3, 2.74], rt = x => Math.min(.72, S.bodyTop(Math.min(x + .05, 2.74), 22.2) - .045); xs.forEach(x => { for (const s of [21.76, 22.66]) roof.v.push(k * x, rt(x), s - CG, 0, -1, 0, 0, 0, 0, 0) })
    for (let i = 0; i < xs.length - 1; i++) { const e = i * 2; k > 0 ? roof.i.push(e, e + 2, e + 1, e + 1, e + 2, e + 3) : roof.i.push(e, e + 1, e + 2, e + 1, e + 3, e + 2) }
    parts.add(roof, 0, C.well)
    for (const s of [21.76, 22.66]) { const m = piece(); xs.forEach(x => { m.v.push(k * x, rt(x), s - CG, 0, 0, s < 22 ? 1 : -1, 0, 0, 0, 0); m.v.push(k * x, S.bodyBot(x, s), s - CG, 0, 0, s < 22 ? 1 : -1, 0, 0, 0, 0) }); for (let i = 0; i < xs.length - 1; i++) { const e = i * 2, f = (s < 22) === (k > 0); f ? m.i.push(e, e + 1, e + 2, e + 1, e + 3, e + 2) : m.i.push(e, e + 2, e + 1, e + 1, e + 2, e + 3) } parts.add(m, 0, C.well) }
    { const m = piece(); m.v.push(...B(k * .46, .74, 21.76), k, 0, 0, 0, 0, 0, 0, ...B(k * .46, .74, 22.66), k, 0, 0, 0, 0, 0, 0, ...B(k * .46, -.5, 22.66), k, 0, 0, 0, 0, 0, 0, ...B(k * .46, -.5, 21.76), k, 0, 0, 0, 0, 0, 0); k > 0 ? m.i.push(0, 1, 2, 0, 2, 3) : m.i.push(0, 2, 1, 0, 3, 2); parts.add(m, 0, C.well) }
    for (let i = 0; i < 4; i++) parts.add(tube(B(k * .5, .25 + i * .12, 21.8), B(k * .5, .25 + i * .12, 22.62), .014), 0, i % 2 ? C.brass : C.steel)
  })
  paint.add(top, 0); paint.add(bot, 0)
  // tail tip, fuel dump, pitot
  { const m = piece(), s = 32.74, w = S.bodyW(s), n = 20, yc = S.edgeY(s); m.v.push(0, yc, s - CG, 0, 0, 1, 0, 0, 0, 0)
    for (let i = 0; i <= n; i++) { const a = i / n * Math.PI * 2, x = w * Math.cos(a), y = Math.sin(a) >= 0 ? S.bodyTop(x, s) : S.bodyBot(x, s); m.v.push(x, y, s - CG, 0, 0, 1, 0, 0, 0, 0); if (i) m.i.push(0, i, i + 1) } parts.add(m, 0, C.tiDark)
    parts.add(xform(lathe([[.045, -.05], [.045, .06], [.035, .06], [.033, -.04]], 16), frame(B(0, yc, 32.72), [0, 0, 1])), 0, C.steel) }
  { const a = B(0, -.233, 0), d = [0, .004, 1]
    paint.add(plainPiece(xform(lathe([[.028, .62], [.034, .7], [.062, 1.0], [.08, 1.06]], 20), frame(a, d))), 0)
    parts.add(xform(lathe([[.004, 0], [.011, .0], [.0125, .28], [.02, .34], [.021, .5], [.029, .6], [.029, .64]], 16), frame(a, d)), 0, C.steel)
    parts.add(tube(B(0, -.225, .42), B(.20, -.215, .46), .009, .006, 8), 0, C.steel); parts.add(box(.155, -.217, .50 - CG, .09, .004, .07), 0, C.steel) }
  // blade antennas, beacons, receptacle, dorsal drains
  const blade = (s, x, up, h, c, lean = .35) => { const f = up ? S.bodyTop : S.bodyBot, y = f(x, s) - (up ? .01 : -.01), g = up ? 1 : -1, m = grid(paramSurf((p, q, o) => { const u = p, ch = c * (1 - .4 * q); o[0] = x + .012 * Math.sin(u * Math.PI * 2) * (1 - .5 * q); o[1] = y + g * h * q; o[2] = s - CG + lean * h * q + ch * (.5 - .5 * Math.cos(u * Math.PI * 2)) }, 1), range(0, 1, 1 / 14).concat(1), () => [0, .5, .92, 1], null)
    paint.add(plainPiece(join(m, shell(m, 0, true))), 0) }
  blade(12.6, 0, 0, .17, .26); blade(19.6, 0, 0, .15, .24); blade(28.0, 0, 1, .14, .26); blade(8.1, 0, 0, .10, .16)
  for (const [s, up] of [[13.2, 1], [14.6, 0]]) { const y = up ? S.bodyTop(0, s) : S.bodyBot(0, s), d = [0, up ? 1 : -1, 0]; parts.add(xform(lathe([[.075, -.01], [.075, .02], [.06, .03]], 20), frame(B(0, y, s), d)), 0, C.steel); parts.add(xform(lathe([[.058, .025], [.056, .06], [.035, .09], [.0, .10]], 18), frame(B(0, y, s), d)), 0, { c: 0x4a0805, r: .1, m: 0, g: 4 }) }

  // ================= outer wings, nacelles, fins =================
  const wrows = [...new Set([...S.WING_ROWS, ...range(18.68, 24.2, .16), ...range(24.3, 28.4, .16), 28.65, 28.7, 28.84, 28.99, 29.16, 29.33, 29.5, 29.6, 29.63, 29.85, 29.95, 30.05, 30.15, 30.24])].sort((a, b) => a - b).filter((v, i, a) => !i || v - a[i - 1] > .012)
  const wcols = s => { const a = S.wingInnerX(s), b = S.wingOuterX(s), o = []; for (let i = 0; i <= 30; i++) { const t = i / 30; o.push(a + (b - a) * (.5 - .5 * Math.cos(Math.PI * Math.pow(t, .9)))) } return o }
  const wT = heightSurf(S.wingTop, CG, 1, S.wingOuterX), wB = heightSurf(S.wingBot, CG, -1, S.wingOuterX)
  const WT = grid(wT, wrows, wcols, null), WB = grid(wB, wrows, wcols, null, true)
  const EO = CUT.elevonOut, Es = shrink(EO, .006), wtC = cut(WT, EO).outside, wbC = cut(WB, EO).outside, ET = cut(WT, Es).inside, EB = cut(WB, Es).inside

  const nrows = [18.45, 18.5, 18.56, 18.65, 18.78, 18.95, 19.2, ...range(19.5, 27.0, .3), ...range(27, 28.9, .17), 28.9]
  const th = []; for (let i = 0; i <= 72; i++) th.push(-Math.PI + i / 72 * Math.PI * 2)
  const nSurf = paramSurf((s, t, o) => S.nacellePoint(s, t, o), -1)
  let NAC = grid(nSurf, nrows, () => th, null, true)
  // suck-in doors around the aft nacelle: real recesses
  const holes = []; for (const d of [27, 50, 73, 118, 141, -32, -56, -80, -104, -128, -150]) { const a = d * Math.PI / 180; holes.push([[27.2, a - .15], [27.72, a - .15], [27.72, a + .15], [27.2, a + .15]]) }
  const nacParts = []
  for (const h of holes) { const r = cut(NAC, h); NAC = r.outside; nacParts.push([shell(r.inside, -.075), { ...C.burnt, ao: .12 }], [wall(nSurf, h, 0, .075), { ...C.tiDark, ao: .3 }]); const m = shell(cut(r.inside, [[h[0][0] + .06, h[0][1] + .02], [h[1][0] - .22, h[0][1] + .02], [h[1][0] - .22, h[2][1] - .02], [h[0][0] + .06, h[2][1] - .02]]).inside, -.03); nacParts.push([m, { ...C.tiDark, ao: .35 }]) }
  // fillets between nacelle and wing skins
  const fil = [], fr = [18.66, 18.72, 18.8, ...range(19.0, 28.7, .2), 28.75, 28.88]
  for (const [out, up, skin, r0] of [[1, 1, S.wingTop, .13], [1, -1, S.wingBot, .42], [-1, 1, S.bodyTop, .16], [-1, -1, S.bodyBot, .34]]) {
    const n = up > 0 ? 8 : 12, m = piece()
    fr.forEach(s0 => {
      const room = out > 0 ? S.wingOuterX(s0) - S.nacX(s0) - S.nacR(s0) : s0 < 19.4 ? Math.max(.02, (s0 - 18.9) * .6) : 9
      const rho = Math.max(.012, Math.min(r0 * S.sstep(18.5, 20.6, s0) * (1 - .8 * S.sstep(27.4, 28.88, s0)), room * .55)), P = S.fillet(s0, out, up, skin, rho, n); let arc = 0
      P.forEach((q, i) => { if (i) arc += Math.hypot(q[0] - P[i - 1][0], q[1] - P[i - 1][1]); const t0 = Math.atan2(P[0][1] - S.nacY(s0), P[0][0] - S.nacX(s0)), t = t0 - Math.sign(out * up) * arc / .955; m.v.push(q[0] + q[2] * .0015, q[1] + q[3] * .0015, s0 - CG, q[2], q[3], 0, 0, 0, s0, S.clamp(t, -3.12, 3.12)) })
    })
    for (let r = 0; r < fr.length - 1; r++) for (let c = 0; c < n; c++) { const a = r * (n + 1) + c, b = a + 1, d = a + n + 1, e = d + 1; out * up > 0 ? m.i.push(a, d, b, b, d, e) : m.i.push(a, b, d, b, e, d) }
    // true normals including the streamwise slope
    const V = m.v, w = n + 1; for (let r = 0; r < fr.length; r++) for (let c = 0; c <= n; c++) { const k = (r * w + c) * STRIDE, a = (Math.max(r - 1, 0) * w + c) * STRIDE, b = (Math.min(r + 1, fr.length - 1) * w + c) * STRIDE, t = [V[b] - V[a], V[b + 1] - V[a + 1], V[b + 2] - V[a + 2]], q = -(t[0] * V[k + 3] + t[1] * V[k + 4]) / t[2]; V[k + 5] = q; const l = Math.hypot(V[k + 3], V[k + 4], q); V[k + 3] /= l; V[k + 4] /= l; V[k + 5] /= l }
    fil.push(m)
  }
  // map a lathe built around Y=s onto the nacelle axis. inner surfaces use flip
  const onAxis = (m, cant = false) => { const o = { v: m.v.slice(), i: m.i.slice() }; for (let k = 0; k < o.v.length; k += STRIDE) { const [x, y, z, a, b, c] = m.v.slice(k, k + 6), r = Math.hypot(x, z) || 1, q = cant ? Math.max(0, 1 - (y - 18.45) / 1.6) : 0; o.v[k] = S.nacX(y) + x; o.v[k + 1] = S.nacY(y) + z; o.v[k + 2] = y - .095 * z / r * q * q - CG; o.v[k + 3] = a; o.v[k + 4] = c; o.v[k + 5] = b } for (let k = 0; k < o.i.length; k += 3) [o.i[k + 1], o.i[k + 2]] = [o.i[k + 2], o.i[k + 1]]; return o }
  const NL = (prof, mat, o = {}) => nacParts.push([onAxis(lathe(prof, o.seg ?? 56, { flip: !o.out }), o.cant), mat])
  NL([[.772, 18.45], [.764, 18.452], [.752, 18.6]], { c: 0x2a2a2c, r: .45, m: .6, ao: .55 }, { cant: true })
  NL([[.752, 18.6], [.74, 18.9], [.722, 19.5]], { c: 0x1c1c20, r: .55, m: .3, ao: .2 }, { cant: true })
  NL([[.722, 19.5], [.705, 20.3], [.71, 21], [.76, 22.4], [.78, 23.4]], { c: 0x1a1a1c, r: .65, m: .3, ao: .05 })
  NL([[.78, 23.4], [.001, 23.41]], C.black)
  // nozzle interior: ejector shroud, primary nozzle, burner liner, flame holders, turbine cone
  NL([[.62, 27.75], [.80, 27.72], [.80, 28.2], [.86, 28.6], [.893, 28.9]], { ...C.burnt, ao: .5, g: 1 })
  for (let i = 0; i < 24; i++) { const a = (i + .5) / 24 * Math.PI * 2, s = 28.25; nacParts.push([xform(box(0, 0, 0, .02, .035, 1.0), [Math.cos(a), -Math.sin(a), 0, S.nacX(s) + .835 * Math.cos(a), Math.sin(a), Math.cos(a), 0, S.nacY(s) + .835 * Math.sin(a), 0, 0, 1, s + .1 - CG]), { ...C.tiDark, g: 1, ao: .6 }]) }
  NL([[.70, 27.3], [.665, 27.75], [.60, 28.22]], { c: 0x4b4541, r: .45, m: .9, ao: .6, g: 1 }, { out: true })
  NL([[.655, 25.6], [.655, 27.5], [.65, 27.8], [.585, 28.22], [.60, 28.22]], { c: 0x4f4640, r: .55, m: .7, ao: .35, g: 2 })
  for (const r of [.16, .29, .42, .55]) NL([[r - .018, 26.6], [r - .003, 26.45], [r + .003, 26.45], [r + .018, 26.6]], { ...C.burnt, ao: .3, g: 3 }, { seg: 36, out: true })
  for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, s = 26.5; nacParts.push([xform(box(.33, 0, 0, .64, .022, .06), [Math.cos(a), -Math.sin(a), 0, S.nacX(s), Math.sin(a), Math.cos(a), 0, S.nacY(s), 0, 0, 1, s - CG]), { ...C.burnt, ao: .3, g: 3 }]) }
  NL([[.655, 25.6], [.24, 25.61], [.16, 25.95], [.02, 26.2]], { c: 0x2c2522, r: .6, m: .6, ao: .2, g: 3 }, { seg: 36 })
  // ring behind the nacelle skin
  NL([[.912, 28.9], [.893, 28.9]], C.tiDark, { out: true })

  // spike in its own frame: +Y runs aft along the canted axis
  const tip = [4.03, -.005, 17.0], ctr = [4.155, .125, 18.5], ax = [ctr[0] - tip[0], ctr[1] - tip[1], ctr[2] - tip[2]]
  const sp = [[.004, 0], [.022, .075], [.25, 1.0], [.335, 1.33], [.41, 1.6], [.485, 1.86], [.55, 2.12], [.598, 2.4], [.618, 2.65], [.612, 2.95], [.575, 3.3], [.5, 3.75], [.42, 4.3], [.36, 5.2]]
  const spike = xform(lathe(sp.filter(p => p[1] < 3.9), 56, { uv: (y, t) => I.spike.uv(Math.min(y, 3.7), t), crease: -1 }), frame([tip[0], tip[1], tip[2] - CG], ax))
  const spikeTail = xform(lathe(sp.filter(p => p[1] > 3.7), 24, { crease: -1 }), frame([tip[0], tip[1], tip[2] - CG], ax))

  // fins
  const fp = (sd) => paramSurf((s, h, o) => S.finPoint(s, h, sd, o), sd > 0 ? -1 : 1)
  const finGrid = (sd, hs, clip) => { const m = piece(), nU = 26, o = [0, 0, 0, 0, 0, 0], f = fp(sd)
    for (let j = 0; j < hs.length; j++) for (let i = 0; i <= nU; i++) { const u = .5 - .5 * Math.cos(Math.PI * i / nU), t = hs[j]; let h = t, s = 0
      for (let k = 0; k < 4; k++) { s = S.lerp(S.finLE(h), S.finTE(h), u); h = clip(t, s) }
      const uu = S.clamp(s, S.finLE(h) + .012, S.finTE(h) - .012); f(uu, h, o); const e = [0, 0, 0]; S.finPoint(s, h, sd, e); m.v.push(e[0], e[1], e[2], o[3], o[4], o[5], 0, 0, s, h) }
    for (let j = 0; j < hs.length - 1; j++) for (let i = 0; i < nU; i++) { const a = j * (nU + 1) + i, b = a + 1, c = a + nU + 1, d = c + 1; sd > 0 ? m.i.push(a, c, b, b, c, d) : m.i.push(a, b, c, b, d, c) }
    return m }
  // aft of the hinge ring the stub overhangs the moving ejector flaps: keep it clear of them
  const stubMin = s => { if (s < 26.8) return -.3; const r = S.lerp(.7, s < 28.75 ? .912 : S.lerp(.912, .935, S.clamp((s - 28.75) / .15, 0, 1)), S.sstep(26.8, 27.3, s)), o = [0, 0, 0]; let h = -.3
    const R = sd => { S.finPoint(s, h, sd, o); return Math.hypot(o[0] - S.nacX(s), o[1] - S.nacY(s)) }
    for (; h < .5; h += .01) if (Math.min(R(1), R(-1)) > r) break; return h }
  const stubH = [-.22, -.06, -.02, .03, .1, .2, .32, 1], rudH = [0, .05, .15, .3, .45, .6, .75, .88, .95, .98, .993, 1]
  const stub = sd => finGrid(sd, stubH, (t, s) => t === 1 ? S.finSplit(s) - .002 : Math.min(Math.max(t, stubMin(s)), S.finSplit(s) - .006)), rud = sd => finGrid(sd, rudH, (t, s) => S.lerp(S.finSplit(s) + .002, S.finTopH(s), t))
  const capAt = (d) => { const m = piece(), n = 26; for (let i = 0; i <= n; i++) { const u = .5 - .5 * Math.cos(Math.PI * i / n), s = S.lerp(S.finLE(.45), S.finTE(.45), u); for (const sd of [1, -1]) { const e = [0, 0, 0]; S.finPoint(s, S.finSplit(s) + d, sd, e); m.v.push(...e, 0, Math.sign(d) * -1, 0, 0, 0, 0, 0) } } for (let i = 0; i < n; i++) { const a = i * 2; d > 0 ? m.i.push(a, a + 2, a + 1, a + 1, a + 2, a + 3) : m.i.push(a, a + 1, a + 2, a + 1, a + 3, a + 2) } return m }
  const stubs = [stub(1), stub(-1)], ruds = [rud(1), rud(-1)], caps = [capAt(-.002), capAt(.002)]

  const finPlug = (() => { const m = piece(); for (let i = 0; i <= 12; i++) { const s = 27.2 + i * .2, h = S.finSplit(s); for (const d of [-.03, .03]) { const e = [0, 0, 0]; S.finPoint(s, h + d, 0, e); m.v.push(...e, 1, 0, 0, 0, 0, 0, 0) } if (i) { const e = i * 2; m.i.push(e - 2, e - 1, e, e - 1, e + 1, e) } } return m })()
  const stubFloor = (() => { const m = piece(); for (let i = 0; i <= 14; i++) { const s = S.lerp(28.86, S.finTE(.3), i / 14), h = stubMin(s) + .004; for (const sd of [1, -1]) { const e = [0, 0, 0]; S.finPoint(Math.min(s, S.finTE(h) - .004), h, sd, e); m.v.push(...e, 0, -1, 0, 0, 0, 0, 0) } if (i) { const k = i * 2; m.i.push(k - 2, k - 1, k, k - 1, k + 1, k) } } return m })()
  const petal = (() => {                                // one ejector flap in the frame of angle 0 (outboard), hinge at s=28.9
    const w = Math.PI * 2 / PETALS, f = (s, t, o, dr) => { const u = (s - 28.9) / 1.02, r = .905 + dr - .02 * u * u, a = t * (1 - .13 * u); o[0] = r * Math.cos(a); o[1] = r * Math.sin(a); o[2] = s }
    const R = [28.9, 28.95, 29.2, 29.5, 29.75, 29.92], h = w * .475, Q = [-h, -h * .5, 0, h * .5, h]
    const a = grid(paramSurf((s, t, o) => f(s, t, o, 0), -1), R, () => Q, null, true), b = grid(paramSurf((s, t, o) => f(s, t, o, -.03), 1), R, () => Q, null, false)
    const surf = paramSurf((s, t, o) => f(s, t, o, 0), -1), e = wall(surf, [[28.9, -h], [29.92, -h], [29.92, h], [28.9, h]], 0, .03, { facing: 'out' })
    const h2 = w * .3, c = grid(paramSurf((s, t, o) => f(s, t + w / 2, o, -.034), -1), R, () => [-h2, 0, h2], null, true), d = grid(paramSurf((s, t, o) => f(s, t + w / 2, o, -.045), 1), R, () => [-h2, 0, h2], null, false)
    return { out: join(a, e), seal: d, back: c, inn: b }
  })()

  both(k => {
    const q = side(k), uvT = I['wing' + q + 'T'].uv, uvB = I['wing' + q + 'B'].uv
    paint.add(mir(reuv(wtC, uvT), k)); paint.add(mir(reuv(wbC, uvB), k))
    const n = 'elevonOut' + q; rig.add(n, B(k * 6.58, S.wingTop(6.58, 28.58) - .09, 28.6)); rig.by[n].userData.axis = new Vector3(1, 0, 0)
    paint.add(mir(reuv(ET, uvT), k), rig.id(n)); paint.add(mir(reuv(EB, uvB), k), rig.id(n))
    const Wg = join(web([Es[0], Es[1]], S.wingTop, S.wingBot, [0, -1]), web([Es[1], [29.72, Es[1][1]]], S.wingTop, S.wingBot, [1, 0]), web([Es[0], [29.55, Es[0][1]]], S.wingTop, S.wingBot, [-1, 0]))
    paint.add(plainPiece(mir(Wg, k)), rig.id(n))
    parts.add(mir(join(gapStrip(EO[0], EO[1], S.wingTop, S.wingBot), sideStrip(EO[0], 29.48, -1, S.wingTop, S.wingBot), sideStrip(EO[1], 29.64, 1, S.wingTop, S.wingBot)), k), 0, C.black); parts.add(mir(join(web([EO[0], EO[1]], S.wingTop, S.wingBot, [0, 1]), web([EO[1], [29.72, EO[1][1]]], S.wingTop, S.wingBot, [-1, 0])), k), 0, C.dark)
    paint.add(mir(reuv(NAC, I['nac' + q].uv), k)); for (const f of fil) paint.add(mir(reuv(f, I['nac' + q].uv), k))
    for (const [m, mat] of nacParts) parts.add(mir(m, k), 0, mat.g ? { ...mat, g: k > 0 ? mat.g : -mat.g } : mat)
    const sn = 'spike' + q; rig.add(sn); const l = Math.hypot(...ax); rig.by[sn].userData.dir = new Vector3(k * ax[0] / l, ax[1] / l, ax[2] / l)
    paint.add(mir(spike, k), rig.id(sn)); parts.add(mir(spikeTail, k), rig.id(sn), C.dark)
    // fin
    const rn = 'rudder' + q, hb = [0, 0, 0]; S.finPoint(S.FIN.hingeS, .45, 0, hb); rig.add(rn, [k * hb[0], hb[1], hb[2]]); rig.by[rn].userData.axis = new Vector3(-k * Math.sin(S.FIN.cant), Math.cos(S.FIN.cant), 0)
    paint.add(mir(reuv(stubs[0], I['fin' + q + 'O'].uv), k)); paint.add(mir(reuv(stubs[1], I['fin' + q + 'I'].uv), k))
    paint.add(mir(reuv(ruds[0], I['fin' + q + 'O'].uv), k), rig.id(rn)); paint.add(mir(reuv(ruds[1], I['fin' + q + 'I'].uv), k), rig.id(rn))
    parts.add(mir(caps[0], k), 0, C.black); parts.add(mir(stubFloor, k), 0, C.dark); parts.add(mir(finPlug, k), 0, C.black); parts.add(mir(caps[1], k), rig.id(rn), C.black); parts.add(mir(tube([hb[0] + .1 * Math.sin(S.FIN.cant), hb[1] - .1, hb[2]], [hb[0] - .1 * Math.sin(S.FIN.cant), hb[1] + .1, hb[2]], .045), k), 0, C.steel)
    // petals
    const s0 = 28.9, X = S.nacX(s0), Y = S.nacY(s0)
    for (let i = 0; i < PETALS; i++) {
      const a = (i + .5) / PETALS * Math.PI * 2, c = Math.cos(a), d = Math.sin(a), pn = `petal${q}${i}`
      rig.add(pn, B(k * (X + .905 * c), Y + .905 * d, s0)); rig.by[pn].userData.axis = new Vector3(d * k, -c, 0)
      const M = [c, -d, 0, X, d, c, 0, Y, 0, 0, 1, -CG], id = rig.id(pn), tone = .82 + .3 * ((i * 7919 % 13) / 13)
      const col = v => [.036 * v, .032 * v, .030 * v]
      parts.add(mir(xform(petal.out, M), k), id, { c: col(tone), r: .42 + .12 * ((i * 31 % 7) / 7), m: .8 }); parts.add(mir(xform(petal.seal, M), k), id, { c: col(.4), r: .6, m: .7, ao: .25, g: k * 1 }); parts.add(mir(xform(petal.back, M), k), id, { c: col(.35), r: .6, m: .7, ao: .3 }); parts.add(mir(xform(petal.inn, M), k), id, { c: [.05, .043, .038], r: .55, m: .7, ao: .4, g: k * 1 })
    }
    // navigation lights recessed in the tips
    parts.add(mir(xform(lathe([[0, .07], [.028, .045], [.034, 0], [.02, -.06]], 12), frame(B(8.445, S.wingTop(8.40, 28.92) - .012, 28.90), [1, 0, -.15])), k), 0, { c: k > 0 ? 0x0a5a2a : 0x6a0a06, r: .12, m: 0, g: k > 0 ? 5 : 6 })
  })
  parts.add(xform(lathe([[.03, 0], [.03, .02], [.0, .05]], 12), frame(B(0, S.edgeY(32.6) + .16, 32.70), [0, .3, 1])), 0, { c: 0xcfd2d4, r: .1, m: 0, g: 7 })
  buildGear(rig, parts)
  return { paint, parts, glass }
}

function wheel(R, W) {
  const h = W / 2, t = [[R * .56, -h * .86], [R * .62, -h * .97], [R * .75, -h], [R * .88, -h * .93], [R * .965, -h * .72], [R * .993, -h * .45]]
  const groove = []; for (const g of [-.3, 0, .3]) groove.push([R, (g - .06) * W], [R - .009, (g - .05) * W], [R - .009, (g + .05) * W], [R, (g + .06) * W])
  const tyre = lathe([...t, ...groove, ...t.map(([r, y]) => [r, -y]).reverse()], 44)
  const hub = join(lathe([[R * .10, -h * .5], [R * .16, -h * .82], [R * .22, -h * .82], [R * .27, -h * .42], [R * .46, -h * .36], [R * .53, -h * .78], [R * .57, -h * .86]], 30, { flip: true }), lathe([[R * .10, h * .5], [R * .16, h * .82], [R * .22, h * .82], [R * .27, h * .42], [R * .46, h * .36], [R * .53, h * .78], [R * .57, h * .86]], 30))
  const holes = []; for (let i = 0; i < 9; i++) { const a = i / 9 * Math.PI * 2; for (const s of [1, -1]) holes.push(xform(lathe([[0, 0], [R * .045, 0]], 10, { flip: s > 0 }), [1, 0, 0, Math.cos(a) * R * .37, 0, 1, 0, s * (h * .385 + .003), 0, 0, 1, Math.sin(a) * R * .37])) }
  return { tyre, hub, holes: join(holes) }
}
function buildGear(rig, parts) {
  const put = (m, x, y, s) => xform(m, [0, 1, 0, x, 1, 0, 0, y, 0, 0, 1, s - CG]), fix = m => { const o = { v: m.v, i: m.i.slice() }; for (let k = 0; k < o.i.length; k += 3) [o.i[k + 1], o.i[k + 2]] = [o.i[k + 2], o.i[k + 1]]; return o }
  const wheels = (R, W, xs, y, s, bone) => { const w = wheel(R, W); for (const x of xs) { parts.add(fix(put(w.tyre, x, y, s)), bone, C.tyre); parts.add(fix(put(w.hub, x, y, s)), bone, C.hub); parts.add(fix(put(w.holes, x, y, s)), bone, C.black) } }
  // nose
  { const g = GEAR.nose, P = [g.pivot[0], g.pivot[1], g.pivot[2] - CG], A = B(0, g.y, g.s), d = [A[0] - P[0], A[1] - P[1], A[2] - P[2]], at = t => [P[0] + d[0] * t, P[1] + d[1] * t, P[2] + d[2] * t]
    rig.add('noseLeg', P); rig.add('noseSlide', at(.55), 'noseLeg'); rig.add('noseSpin', A, 'noseSlide'); rig.add('noseBrace', B(0, -.12, 10.93))
    const L = rig.id('noseLeg'), Sl = rig.id('noseSlide')
    parts.add(tube(at(-.06), at(.60), .072, .068, 22), L, C.alu); parts.add(tube(at(.58), at(.63), .082, .082, 22), L, C.steel); parts.add(tube([-.2, P[1], P[2]], [.2, P[1], P[2]], .045), L, C.steel)
    parts.add(tube(at(.3), at(.94), .047, .047, 20), Sl, C.chrome); parts.add(tube(at(.88), at(1.03), .062, .058, 18), Sl, C.alu); parts.add(tube([-.21, A[1], A[2]], [.21, A[1], A[2]], .032), Sl, C.steel)
    const J = at(.72); parts.add(tube([.0, at(.5)[1], at(.5)[2] + .07], [0, J[1], J[2] + .22], .017), L, C.steel); parts.add(tube([0, J[1], J[2] + .22], [0, at(.92)[1], at(.92)[2] + .05], .017), Sl, C.steel)
    parts.add(tube([-.05, at(.42)[1], at(.42)[2] - .05], [.05, at(.42)[1], at(.42)[2] - .05], .035), L, C.steel)
    for (const k of [-1, 1]) { const q = at(.34), c = [k * .115, q[1], q[2] - .06]; parts.add(xform(lathe([[.02, .11], [.06, .09], [.078, 0], [.078, -.01]], 22), frame(c, [0, 0, 1])), L, C.alu); parts.add(xform(lathe([[.0, .012], [.05, .008], [.074, 0]], 22), frame(c, [0, 0, -1])), L, { c: 0xe6ebee, r: .08, m: .2, g: 8 }) }
    parts.add(tube(at(.1), [.03, at(.9)[1], at(.9)[2] + .05], .008, .008, 6), L, C.hose)
    parts.add(tube(B(0, -.12, 10.93), B(0, -.12 - 1, 10.93), .028, .028, 12), rig.id('noseBrace'), C.steel)
    rig.nose = { P, d }; wheels(GEAR.noseR, .165, [-.135, .135], g.y, g.s, rig.id('noseSpin')) }
  for (const k of [1, -1]) {
    const q = k > 0 ? 'R' : 'L', g = GEAR.main, P = [k * g.pivot[0], g.pivot[1], g.pivot[2] - CG], A = B(k * g.x, g.y, g.s), at = t => [P[0] + (A[0] - P[0]) * t, P[1] + (A[1] - P[1]) * t, P[2] + (A[2] - P[2]) * t]
    rig.add('mainLeg' + q, P); rig.add('mainSlide' + q, at(.5), 'mainLeg' + q); rig.add('mainSpin' + q, A, 'mainSlide' + q); rig.add('mainBrace' + q, B(k * 1.62, -.02, 22.2)); rig.add('mainDrag' + q, B(k * 2.5, -.02, 22.62))
    const L = rig.id('mainLeg' + q), Sl = rig.id('mainSlide' + q)
    parts.add(tube([P[0], P[1], P[2] - .36], [P[0], P[1], P[2] + .36], .06), L, C.steel); parts.add(tube(at(-.04), at(.58), .098, .092, 26), L, C.alu); parts.add(tube(at(.56), at(.62), .11, .11, 26), L, C.steel)
    parts.add(tube(at(.3), at(.9), .066, .066, 22), Sl, C.chrome); parts.add(tube(at(.86), at(1.06), .088, .08, 20), Sl, C.alu); parts.add(tube([A[0] - .47, A[1], A[2]], [A[0] + .47, A[1], A[2]], .042), Sl, C.steel)
    parts.add(tube([P[0], at(.2)[1], P[2] - .3], at(.45), .03), L, C.steel); parts.add(tube([P[0], at(.2)[1], P[2] + .3], at(.45), .03), L, C.steel)
    const J = at(.74); parts.add(tube([J[0], at(.52)[1], J[2] - .09], [J[0], J[1], J[2] - .27], .022), L, C.steel); parts.add(tube([J[0], J[1], J[2] - .27], [J[0], at(.95)[1], J[2] - .06], .022), Sl, C.steel)
    for (const h of [-.05, .05]) parts.add(tube([at(.05)[0] + h, at(.05)[1], P[2] + .1], [at(.95)[0] + h, at(.95)[1], P[2] + .09], .009, .009, 6), L, C.hose)
    // unit-length braces, aimed every frame
    parts.add(tube(B(k * 1.62, -.02, 22.2), B(k * 1.62, -1.02, 22.2), .034, .034, 12), rig.id('mainBrace' + q), C.steel); parts.add(tube(B(k * 2.5, -.02, 22.62), B(k * 2.5, -1.02, 22.62), .026, .026, 12), rig.id('mainDrag' + q), C.steel)
    wheels(GEAR.mainR, .20, [A[0] - .33, A[0], A[0] + .33], g.y, g.s, rig.id('mainSpin' + q))
  }
}
