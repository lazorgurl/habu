// Accumulates every static structure of a field into a few merged chunks sharing one procedural material.
// Local building axes: a (along the long side), b (perpendicular, to the left of a), y up. Units metres.
import { BufferAttribute, BufferGeometry, Mesh, MeshStandardMaterial, Vector3 } from 'three'
import { patchMaterial } from '../sky/lighting.js'

export const M = { PAINT: 0, RIB: 1, SEAM: 2, STUCCO: 3, WINDOWS: 4, DOOR: 5, MEMBRANE: 6, CONCRETE: 7, GLASS: 8, EARTH: 9, EMIT: 10, CORR: 11, METAL: 12, GLYPH: 13, INTERIOR: 14, ROLLUP: 15, SMALLWIN: 16 }

export class Mesher {
  constructor(frame, cell = 1700) { this.f = frame; this.cell = cell; this.chunks = new Map(); this.irr = 0; this.at(0, 0, 0) }
  // absolute z: metres MSL for structures off the flattened plane, otherwise the plane is followed vertex by vertex
  at(e, n, ang = 0, z = null) {
    this.e = e; this.n = n; this.c = Math.cos(ang); this.s = Math.sin(ang); this.ang = ang
    this.yc = z ? this.f.yAbs(z, e, n) - 0.4 : null
    const k = `${Math.floor(e / this.cell)},${Math.floor(n / this.cell)}`
    this.ch = this.chunks.get(k) ?? this.chunks.set(k, { p: [], nn: [], t: [], c: [], i: [] }).get(k)
    return this
  }
  world(a, b) { return [this.e + a * this.c - b * this.s, this.n + a * this.s + b * this.c] }
  v(p, nx, ny, nz, u, v, kind, seed, col) {
    const { ch } = this, e = this.e + p[0] * this.c - p[1] * this.s, n = this.n + p[0] * this.s + p[1] * this.c
    ch.p.push(e, p[2] + (this.yc ?? this.f.y(e, n)), -n)
    ch.nn.push(nx * this.c - ny * this.s, nz, -(nx * this.s + ny * this.c))
    ch.t.push(u, v, kind, seed); ch.c.push(col[0], col[1], col[2], this.irr)
    return ch.p.length / 3 - 1
  }
  // p0..p3 anticlockwise seen from outside, each [a, b, y]
  quad(p0, p1, p2, p3, kind, col, { seed = 0, u0 = 0, v0 = 0, uv = null } = {}) {
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2], vx = p3[0] - p0[0], vy = p3[1] - p0[1], vz = p3[2] - p0[2]
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l
    const U = Math.hypot(ux, uy, uz) || 1, V = Math.hypot(vx, vy, vz) || 1
    const pr = p => [((p[0] - p0[0]) * ux + (p[1] - p0[1]) * uy + (p[2] - p0[2]) * uz) / U + u0, ((p[0] - p0[0]) * vx + (p[1] - p0[1]) * vy + (p[2] - p0[2]) * vz) / V + v0]
    const T = uv ?? [p0, p1, p2, p3].map(pr)
    const i = [p0, p1, p2, p3].map((p, k) => this.v(p, nx, ny, nz, T[k][0], T[k][1], kind, seed, col))
    this.ch.i.push(i[0], i[1], i[2], i[0], i[2], i[3])
  }
  tri(p0, p1, p2, kind, col, o = {}) { this.quad(p0, p1, p2, [p2[0] * 0.999 + p0[0] * 0.001, p2[1] * 0.999 + p0[1] * 0.001, p2[2] * 0.999 + p0[2] * 0.001], kind, col, o) }
  // vertical wall from (a0,b0) to (a1,b1), outside on the right-hand side of travel
  wall(a0, b0, a1, b1, y0, y1, kind, col, o = {}) { this.quad([a0, b0, y0], [a1, b1, y0], [a1, b1, y1], [a0, b0, y1], kind, col, { v0: y0, ...o }) }
  box(a, b, y, w, d, h, kind, col, { top = kind, tcol = col, rot = 0, bottom = false, seed = 0 } = {}) {
    const c = Math.cos(rot), s = Math.sin(rot), P = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => [a + x * w / 2 * c - z * d / 2 * s, b + x * w / 2 * s + z * d / 2 * c])
    for (let i = 0; i < 4; i++) this.wall(...P[i], ...P[(i + 1) % 4], y, y + h, kind, col, { seed })
    this.quad([...P[0], y + h], [...P[1], y + h], [...P[2], y + h], [...P[3], y + h], top, tcol, { seed })
    if (bottom) this.quad([...P[3], y], [...P[2], y], [...P[1], y], [...P[0], y], kind, col, { seed })
  }
  // beam between two points with square section
  beam(p, q, r, kind, col) {
    const d = new Vector3(q[0] - p[0], q[1] - p[1], q[2] - p[2]).normalize(), up = Math.abs(d.z) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1)
    const s = new Vector3().crossVectors(d, up).normalize().multiplyScalar(r), t = new Vector3().crossVectors(s, d).normalize().multiplyScalar(r)
    const c = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([x, y]) => [s.x * x + t.x * y, s.y * x + t.y * y, s.z * x + t.z * y])
    const A = c.map(o => [p[0] + o[0], p[1] + o[1], p[2] + o[2]]), B = c.map(o => [q[0] + o[0], q[1] + o[1], q[2] + o[2]])
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; this.quad(A[j], A[i], B[i], B[j], kind, col) }
  }
  // surface of revolution about a vertical axis: profile [[r, y], ...] bottom to top
  lathe(a, b, prof, seg, kind, col, { seed = 0, smooth = true, a0 = 0, a1 = Math.PI * 2, uScale = 0, colFn = null } = {}) {
    const rmax = uScale || Math.max(...prof.map(p => p[0]))
    for (let j = 0; j + 1 < prof.length; j++) {
      const [r0, y0] = prof[j], [r1, y1] = prof[j + 1], l = Math.hypot(r1 - r0, y1 - y0) || 1, nr = (y1 - y0) / l, ny = (r0 - r1) / l, base = []
      const k = colFn ? colFn(j) : col
      for (let i = 0; i <= seg; i++) {
        const t = a0 + (a1 - a0) * i / seg, c = Math.cos(t), s = Math.sin(t)
        base.push(this.v([a + r0 * c, b + r0 * s, y0], nr * c, nr * s, ny, t * rmax, y0, kind, seed, k), this.v([a + r1 * c, b + r1 * s, y1], nr * c, nr * s, ny, t * rmax, y1, kind, seed, k))
      }
      for (let i = 0; i < seg; i++) { const o = i * 2; this.ch.i.push(base[o], base[o + 2], base[o + 1], base[o + 2], base[o + 3], base[o + 1]) }
    }
    void smooth
  }
  cyl(a, b, y, r, h, seg, kind, col, o = {}) { this.lathe(a, b, [[r, y], [o.r1 ?? r, y + h], [0.001, y + h]], seg, kind, col, o) }
  // horizontal cylinder along direction (da,db)
  hcyl(p, q, r, seg, kind, col, r1 = r) {
    const d = new Vector3(q[0] - p[0], q[1] - p[1], q[2] - p[2]); const L = d.length(); d.normalize()
    const s = new Vector3().crossVectors(d, new Vector3(0, 0, 1)).normalize(), t = new Vector3().crossVectors(s, d), ids = []
    for (let i = 0; i <= seg; i++) {
      const g = i / seg * Math.PI * 2, x = Math.cos(g), y = Math.sin(g), nx = s.x * x + t.x * y, ny = s.y * x + t.y * y, nz = s.z * x + t.z * y
      ids.push(this.v([p[0] + nx * r, p[1] + ny * r, p[2] + nz * r], nx, ny, nz, 0, g * r, kind, 0, col), this.v([q[0] + nx * r1, q[1] + ny * r1, q[2] + nz * r1], nx, ny, nz, L, g * r, kind, 0, col))
    }
    for (let i = 0; i < seg; i++) { const o = i * 2; this.ch.i.push(ids[o], ids[o + 1], ids[o + 2], ids[o + 2], ids[o + 1], ids[o + 3]) }
    for (const [c0, rr, sg, k] of [[p, r, -1, 0], [q, r1, 1, 1]]) {
      if (rr < 0.02) continue
      const m = this.v(c0, d.x * sg, d.y * sg, d.z * sg, 0, 0, kind, 0, col), R = []
      for (let i = 0; i <= seg; i++) { const g = i / seg * Math.PI * 2, x = Math.cos(g) * rr, y = Math.sin(g) * rr; R.push(this.v([c0[0] + s.x * x + t.x * y, c0[1] + s.y * x + t.y * y, c0[2] + s.z * x + t.z * y], d.x * sg, d.y * sg, d.z * sg, x, y, kind, 0, col)) }
      for (let i = 0; i < seg; i++) k ? this.ch.i.push(m, R[i + 1], R[i]) : this.ch.i.push(m, R[i], R[i + 1])
    }
  }
  // loft of closed cross-sections [[a,b,y]...] running toward -a, smooth radial normals, colour per facet
  loft(rings, kind, colFn) {
    const N = rings[0].length, cen = rings.map(r => r.reduce((q, p) => [q[0] + p[1] / N, q[1] + p[2] / N], [0, 0]))
    const nrm = (j, i) => { const p = rings[j][i], y = p[1] - cen[j][0], z = p[2] - cen[j][1], l = Math.hypot(y, z) || 1, a = rings[Math.max(0, j - 1)], b = rings[Math.min(rings.length - 1, j + 1)], R = (r, c) => Math.hypot(r[i][1] - c[0], r[i][2] - c[1]), dr = R(b, cen[Math.min(rings.length - 1, j + 1)]) - R(a, cen[Math.max(0, j - 1)]), dx = a[i][0] - b[i][0] || 1, q = Math.hypot(1, dr / dx); return [dr / dx / q, y / l / q, z / l / q] }
    for (let j = 0; j + 1 < rings.length; j++) for (let i = 0; i < N; i++) {
      const k = (i + 1) % N, c = colFn(j, i), v = [[j, i], [j + 1, i], [j + 1, k], [j, k]].map(([a, b]) => this.v(rings[a][b], ...nrm(a, b), 0, 0, kind, 0, c))
      this.ch.i.push(v[0], v[1], v[2], v[0], v[2], v[3])
    }
  }
  meshes(material) {
    const out = []
    for (const [k, c] of this.chunks) {
      if (!c.i.length) continue
      const g = new BufferGeometry()
      g.setAttribute('position', new BufferAttribute(new Float32Array(c.p), 3)); g.setAttribute('normal', new BufferAttribute(new Float32Array(c.nn), 3))
      g.setAttribute('aT', new BufferAttribute(new Float32Array(c.t), 4)); g.setAttribute('aC', new BufferAttribute(new Float32Array(c.c), 4))
      g.setIndex(new BufferAttribute(new Uint32Array(c.i), 1)); g.computeBoundingSphere()
      const m = new Mesh(g, material); m.castShadow = m.receiveShadow = true; m.name = `structures ${k}`
      out.push(m)
    }
    return out
  }
}

const PARS = /* glsl */`
varying vec4 vT; varying vec4 vC; varying vec3 vL; varying vec3 vLN;
uniform sampler2D uN, uB, uC, uLM; uniform vec4 uLMBox; uniform float uNight, uLamp; uniform vec3 uSoil;
float bh(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float bbx(float x, float a, float b, float w){ return clamp((min(x + .5 * w, b) - max(x - .5 * w, a)) / w, 0., 1.); }
vec3 bCol, bEm; vec2 bN; float bR, bM, bAO, bIrr;
void structure(){
  int k = int(vT.z + .5); vec2 p = vT.xy; float seed = vT.w;
  vec2 w = max(vec2(length(vec2(dFdx(p.x), dFdy(p.x))), length(vec2(dFdx(p.y), dFdy(p.y)))), 1e-4);
  bCol = vC.rgb; bEm = vec3(0.); bN = vec2(0.); bR = .75; bM = 0.; bAO = 1.; bIrr = vC.a;
  vec2 q = abs(vLN.y) > .6 ? vL.xz : vec2(vL.x + vL.z, vL.y);
  vec4 n1 = texture(uN, q / 11. + seed * .37), n2 = texture(uN, q / 2.9);
  bool weather = true;
  if (k == 1 || k == 11 || k == 2 || k == 14) {               // profiled sheet: ribs along v
    float per = k == 2 ? .45 : k == 11 ? .20 : .30, x = fract(p.x / per), f = 1. - smoothstep(.12, .45, w.x / per);
    if (k == 2) { float r = bbx(x, .0, .10, w.x / per); bN.x = (bbx(x, .0, .05, w.x / per) - bbx(x, .05, .10, w.x / per)) * .8 * f; bCol *= 1. - .10 * r * f; }
    else if (k == 11) { bN.x = cos(x * 6.2832) * .75 * f; bCol *= 1. - .16 * f * smoothstep(.3, .9, abs(x - .5) * 2.); }
    else { bN.x = (smoothstep(.0, .08, x) * smoothstep(.20, .12, x) - smoothstep(.55, .63, x) * smoothstep(.75, .67, x)) * .85 * f; bCol *= 1. - .14 * f * step(.68, x); }
    float lap = bbx(fract(p.y / 6.1) * 6.1, 0., .03, w.y); bCol *= 1. - .3 * lap;
    bCol *= .96 + .07 * bh(vec2(floor(p.x / .9), floor(p.y / 6.1) + seed));
    bR = k == 2 ? .52 : .60; bM = k == 14 ? .0 : .12;
  } else if (k == 3) {
    float j = max(bbx(fract(p.x / 4.8) * 4.8, 0., .03, w.x), bbx(fract(p.y / 3.3) * 3.3, 0., .03, w.y)); bCol *= 1. - .25 * j; bR = .92; bCol *= .94 + .1 * n2.g;
  } else if (k == 4 || k == 16) {                             // wall with a window grid; windows light up at night
    vec2 cell = k == 4 ? vec2(2.6, 3.3) : vec2(3.4, 3.2), sz = k == 4 ? vec2(1.7, 1.45) : vec2(1.0, .95), lo = k == 4 ? vec2(.45, .95) : vec2(1.2, 1.15);
    vec2 id = floor(p / cell), f = p - id * cell;
    float r = bh(id + seed * 17.), on = step(.0, id.y) * step(k == 4 ? .06 : .12, bh(id + seed * 3. + 9.));
    float win = bbx(f.x, lo.x, lo.x + sz.x, w.x) * bbx(f.y, lo.y, lo.y + sz.y, w.y) * on;
    float fr = bbx(f.x, lo.x - .07, lo.x + sz.x + .07, w.x) * bbx(f.y, lo.y - .09, lo.y + sz.y + .07, w.y) * on - win;
    float mul = bbx(f.x, lo.x + sz.x * .5 - .025, lo.x + sz.x * .5 + .025, w.x) * win;
    bCol *= .95 + .08 * n2.g; bCol = mix(bCol, vec3(.25, .245, .235), clamp(fr + mul, 0., 1.));
    float g = win * (1. - mul), blind = step(.45, r) * step(lo.y + sz.y * fract(r * 7.), f.y);
    bCol = mix(bCol, mix(vec3(.018, .022, .026), vec3(.16, .155, .14), blind), g); bR = mix(.88, .07, g * (1. - .6 * blind));
    float lit = step(.60, fract(r * 13.7)); vec3 lc = mix(vec3(1., .74, .44), vec3(.82, .95, 1.), step(.55, fract(r * 31.)));
    bEm = lc * g * lit * uNight * (.9 + 1.3 * fract(r * 57.)) * (1. - .45 * blind); weather = g < .5;
  } else if (k == 5) {                                        // sliding hangar door leaves; seed = leaf width
    float lw = max(seed, 2.), x = fract(p.x / lw) * lw, id = floor(p.x / lw);
    float gap = bbx(x, 0., .07, w.x) + bbx(x, lw - .05, lw, w.x), fr = bbx(x, .07, .32, w.x) + bbx(x, lw - .3, lw - .05, w.x);
    float per = .42, yy = fract(p.y / per), f = 1. - smoothstep(.12, .45, w.y / per);
    bN.y = (smoothstep(0., .1, yy) * smoothstep(.22, .12, yy) - smoothstep(.55, .65, yy) * smoothstep(.77, .67, yy)) * .7 * f * (1. - fr);
    bCol *= (.93 + .1 * bh(vec2(id, 3.))) * (1. - .10 * fr) * (1. - .12 * f * step(.68, yy));
    float mid = bbx(fract(p.y / 4.2) * 4.2, 0., .10, w.y); bCol *= 1. - .18 * mid;
    bCol = mix(bCol, vec3(.02), clamp(gap, 0., 1.)); bR = .62;
    float pd = bbx(x, lw * .5 - .5, lw * .5 + .5, w.x) * bbx(p.y, .15, 2.25, w.y) * step(.66, bh(vec2(id, 8.)));
    bCol = mix(bCol, bCol * .72, pd);
  } else if (k == 6) { bCol *= .82 + .22 * n1.r + .14 * n2.g; bR = .95; }
  else if (k == 7) { bCol *= .84 + .20 * n1.r + .12 * n2.g; bR = .93; bN = (texture(uB, q / 2.1).xy - .5) * .35; }
  else if (k == 8) { bCol = vec3(.010, .018, .018); bR = .045; bEm = vec3(.30, .42, .36) * .22 * uNight; weather = false; float m = bbx(fract(p.x / max(seed, .5)) * max(seed, .5), 0., .07, w.x); bCol = mix(bCol, vec3(.12), m); bR = mix(bR, .6, m); }
  else if (k == 9) { bCol = uSoil * (.62 + .4 * n1.r + .25 * texture(uB, q / 1.7).a); bR = .98; bN = (texture(uB, q / 1.7).zz - .5) * .9; weather = false; }
  else if (k == 10) { bEm = vC.rgb * mix(uNight, 1., step(.5, seed)); bCol = vec3(.5); weather = false; }
  else if (k == 12) { bM = .85; bR = .42; }
  else if (k == 13) {                                         // stencilled numerals from the runway atlas
    vec2 c = vec2(mod(seed, 7.), floor(seed / 7. + .01)); float a = texture(uC, (c + vec2(p.x, 1. - p.y) * .98 + .01) * vec2(1. / 7., .5)).r;
    if (a < .5) discard; bR = .7;
  } else if (k == 15) {
    float yy = fract(p.y / .12), f = 1. - smoothstep(.15, .5, w.y / .12); bN.y = cos(yy * 6.2832) * .5 * f; bCol *= 1. - .12 * f * step(.8, yy); bR = .55; bM = .3;
  } else bR = .5;
  if (weather && bIrr <= 0.) {                                // sun-bleaching, streaks from the eaves, dust splash at the base
    float vert = 1. - smoothstep(.3, .7, abs(vLN.y));
    float st = texture(uN, vec2(q.x / 1.7, q.y / 14.)).r;
    bCol *= mix(1., .80 + .30 * st, vert * .7) * (.92 + .16 * n1.r);
    if (k != 0 && k != 12) bCol = mix(bCol, uSoil * .9, vert * smoothstep(1.5 + n1.a * 1.4, -.1, p.y) * step(-1.5, p.y) * .55);
    bCol = mix(bCol, uSoil, (1. - vert) * .16 * n1.a);
    bR = min(1., bR + .12 * n1.a);
  }
  if (bIrr > 0.) bAO = .16;
}`

export function createStructureMaterial(tex, soil, lm) {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 })
  m.name = 'AirfieldStructures'
  const U = { uN: { value: tex.noise }, uB: { value: tex.bump }, uC: { value: tex.chars }, uLM: lm.map, uLMBox: lm.box, uNight: lm.night, uLamp: lm.lamp, uSoil: { value: new Vector3(...soil) } }
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, U)
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aT, aC; varying vec4 vT, vC; varying vec3 vL, vLN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvT = aT; vC = aC; vL = position; vLN = normal;')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${PARS}`)
      .replace('#include <map_fragment>', 'structure(); diffuseColor.rgb = bCol;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(bR, .04, 1.);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = bM;')
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
if (abs(bN.x) + abs(bN.y) > .001) {
  vec3 d1 = dFdx(-vViewPosition), d2 = dFdy(-vViewPosition); vec2 t1 = dFdx(vT.xy), t2 = dFdy(vT.xy); float dt = t1.x * t2.y - t2.x * t1.y;
  if (abs(dt) > 1e-12) { vec3 T = (d1 * t2.y - d2 * t1.y) * sign(dt), B = (d2 * t1.x - d1 * t2.x) * sign(dt); normal = normalize(normal + normalize(T) * bN.x + normalize(B) * bN.y); }
}`)
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= bAO; reflectedLight.indirectSpecular *= bAO;')
      .replace('#include <emissivemap_fragment>', `totalEmissiveRadiance += (bEm + diffuseColor.rgb * bIrr * vec3(1., .95, .86)) * uLamp;
if (uNight > .001 && bIrr <= 0.) { vec2 lu = (vL.xz + vLN.xz * 5. - uLMBox.xy) * uLMBox.zw; totalEmissiveRadiance += diffuseColor.rgb * texture(uLM, lu).rgb * uNight * uLamp * (.6 + .2 * vLN.y); }`)
  }
  m.customProgramCacheKey = () => 'airfield-structures'
  return patchMaterial(m)
}
