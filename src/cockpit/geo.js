// Small mesh builder: everything authored in the eye frame, merged per material, vertex-coloured, openness baked.
import { BufferAttribute, BufferGeometry, Matrix4, Vector3 } from 'three'
import { openness } from './shade.js'

const a = new Vector3(), b = new Vector3(), c = new Vector3(), n = new Vector3(), t = new Vector3(), s = new Vector3(), up = new Vector3()

export class Builder {
  constructor() { this.p = []; this.n = []; this.c = []; this.u = []; this.i = []; this.g = []; this.m = null; this.color = [0.03, 0.03, 0.03]; this.glow = 0 }
  get count() { return this.p.length / 3 }
  col(r, g = r, bl = r) { this.color = [r, g, bl]; return this }
  at(m) { this.m = m; return this }
  v(x, y, z, nx, ny, nz, u = 0, w = 0) {
    if (this.m) { a.set(x, y, z).applyMatrix4(this.m); n.set(nx, ny, nz).transformDirection(this.m); x = a.x; y = a.y; z = a.z; nx = n.x; ny = n.y; nz = n.z }
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.c.push(...this.color); this.u.push(u, w); this.g.push(this.glow)
    return this.count - 1
  }
  // quad p0..p3 counter-clockwise seen from the front, subdivided so baked light varies across it
  quad(p0, p1, p2, p3, nu = 1, nv = 1, uv = [0, 0, 1, 1]) {
    a.set(...p1).sub(b.set(...p0)); c.set(...p3).sub(b); const N = new Vector3().crossVectors(a, c).normalize()
    const base = this.count
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const x = i / nu, y = j / nv, q = [0, 1, 2].map(k => (p0[k] * (1 - x) + p1[k] * x) * (1 - y) + (p3[k] * (1 - x) + p2[k] * x) * y)
      this.v(...q, N.x, N.y, N.z, uv[0] + (uv[2] - uv[0]) * x, uv[1] + (uv[3] - uv[1]) * y)
    }
    this.gridIdx(base, nu, nv)
    return this
  }
  gridIdx(base, nu, nv, flip = false) {
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const k = base + j * (nu + 1) + i, l = k + nu + 1
      flip ? this.i.push(k, l, k + 1, k + 1, l, l + 1) : this.i.push(k, k + 1, l, k + 1, l + 1, l)
    }
  }
  // parametric surface f(u,v)->[x,y,z]; smooth normals by finite difference
  // toward: optional [x,y,z] the visible side must face (null coordinate = ignore that axis)
  surf(f, nu, nv, toward = null) {
    const base = this.count, e = 1e-3, w = new Vector3()
    let flip = false
    if (toward) {
      const p = f(0.5, 0.5), u = f(0.502, 0.5), v = f(0.5, 0.502)
      a.set(u[0] - p[0], u[1] - p[1], u[2] - p[2]); c.set(v[0] - p[0], v[1] - p[1], v[2] - p[2]); a.cross(c)
      w.set(...toward.map((t, i) => t == null ? 0 : t - p[i])); flip = a.dot(w) < 0
    }
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const u = i / nu, v = j / nv, p = f(u, v), u1 = f(Math.min(1, u + e), v), u0 = f(Math.max(0, u - e), v), v1 = f(u, Math.min(1, v + e)), v0 = f(u, Math.max(0, v - e))
      a.set(u1[0] - u0[0], u1[1] - u0[1], u1[2] - u0[2]); c.set(v1[0] - v0[0], v1[1] - v0[1], v1[2] - v0[2]); const N = new Vector3().crossVectors(a, c)
      N.lengthSq() < 1e-18 ? N.set(0, 0, 1) : N.normalize(); if (flip) N.negate()
      this.v(...p, N.x, N.y, N.z, u, v)
    }
    this.gridIdx(base, nu, nv)
    return this
  }
  box(cx, cy, cz, w, h, d, m = null) {
    const x = w / 2, y = h / 2, z = d / 2, keep = this.m
    const M = new Matrix4().makeTranslation(cx, cy, cz); if (m) M.multiply(m); this.m = keep ? keep.clone().multiply(M) : M
    this.quad([-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]); this.quad([x, -y, -z], [-x, -y, -z], [-x, y, -z], [x, y, -z])
    this.quad([x, -y, z], [x, -y, -z], [x, y, -z], [x, y, z]); this.quad([-x, -y, -z], [-x, -y, z], [-x, y, z], [-x, y, -z])
    this.quad([-x, y, z], [x, y, z], [x, y, -z], [-x, y, -z]); this.quad([-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z])
    this.m = keep
    return this
  }
  // rectangular bar swept along a polyline; w across (perpendicular to `nrm`), h along nrm
  sweep(pts, w, h, nrm = [0, 1, 0], closed = false) {
    const N = pts.length, rings = []
    for (let i = 0; i < N; i++) {
      const p = pts[i], q0 = pts[Math.max(0, i - 1)], q1 = pts[Math.min(N - 1, i + 1)]
      t.set(q1[0] - q0[0], q1[1] - q0[1], q1[2] - q0[2]).normalize()
      const nn = typeof nrm === 'function' ? nrm(i / (N - 1), p) : nrm
      up.set(...nn); s.crossVectors(t, up).normalize(); up.crossVectors(s, t).normalize()
      rings.push({ p, s: s.clone(), u: up.clone() })
    }
    const sides = [[1, 0], [0, 1], [-1, 0], [0, -1]]
    for (const [sx, sy] of sides) {
      const base = this.count
      for (const r of rings) for (const k of [-1, 1]) {
        const ox = sx ? sx * w / 2 : -sy * k * w / 2, oy = sy ? sy * h / 2 : sx * k * h / 2
        const nx = r.s.x * sx + r.u.x * sy, ny = r.s.y * sx + r.u.y * sy, nz = r.s.z * sx + r.u.z * sy
        this.v(r.p[0] + r.s.x * ox + r.u.x * oy, r.p[1] + r.s.y * ox + r.u.y * oy, r.p[2] + r.s.z * ox + r.u.z * oy, nx, ny, nz)
      }
      for (let i = 0; i < N - 1; i++) { const k = base + i * 2; this.i.push(k, k + 2, k + 1, k + 1, k + 2, k + 3) }
    }
    return this
  }
  // round tube along a polyline
  tube(pts, r, seg = 8) {
    const N = pts.length, base = this.count
    for (let i = 0; i < N; i++) {
      const p = pts[i], q0 = pts[Math.max(0, i - 1)], q1 = pts[Math.min(N - 1, i + 1)], R = typeof r === 'function' ? r(i / (N - 1)) : r
      t.set(q1[0] - q0[0], q1[1] - q0[1], q1[2] - q0[2]).normalize(); up.set(Math.abs(t.y) > 0.9 ? 1 : 0, Math.abs(t.y) > 0.9 ? 0 : 1, 0)
      s.crossVectors(t, up).normalize(); up.crossVectors(s, t)
      for (let k = 0; k <= seg; k++) { const an = k / seg * 6.28318, x = Math.cos(an), y = Math.sin(an); const nx = s.x * x + up.x * y, ny = s.y * x + up.y * y, nz = s.z * x + up.z * y; this.v(p[0] + nx * R, p[1] + ny * R, p[2] + nz * R, nx, ny, nz) }
    }
    for (let i = 0; i < N - 1; i++) for (let k = 0; k < seg; k++) { const q = base + i * (seg + 1) + k, l = q + seg + 1; this.i.push(q, q + 1, l, q + 1, l + 1, l) }
    return this
  }
  // surface of revolution about local +Z; prof = [[r, z], ...] going outward/up; hard edges between segments
  lathe(prof, seg = 32) {
    for (let j = 0; j < prof.length - 1; j++) {
      const [r0, z0] = prof[j], [r1, z1] = prof[j + 1], dr = r1 - r0, dz = z1 - z0, L = Math.hypot(dr, dz) || 1, nr = dz / L, nz = -dr / L, base = this.count
      for (let k = 0; k <= seg; k++) { const an = k / seg * 6.283185, x = Math.cos(an), y = Math.sin(an); this.v(x * r0, y * r0, z0, x * nr, y * nr, nz); this.v(x * r1, y * r1, z1, x * nr, y * nr, nz) }
      for (let k = 0; k < seg; k++) { const q = base + k * 2; this.i.push(q, q + 2, q + 1, q + 1, q + 2, q + 3) }
    }
    return this
  }
  build({ bake = true, local = null } = {}) {
    const g = new BufferGeometry(), N = this.count, ao = new Float32Array(N), P = this.p, Q = this.n, I = this.i
    for (let k = 0; k < I.length; k += 3) { // wind every triangle to agree with its normals
      const [x, y, z] = [I[k] * 3, I[k + 1] * 3, I[k + 2] * 3]
      a.set(P[y] - P[x], P[y + 1] - P[x + 1], P[y + 2] - P[x + 2]); c.set(P[z] - P[x], P[z + 1] - P[x + 1], P[z + 2] - P[x + 2]); a.cross(c)
      if (a.x * (Q[x] + Q[y] + Q[z]) + a.y * (Q[x + 1] + Q[y + 1] + Q[z + 1]) + a.z * (Q[x + 2] + Q[y + 2] + Q[z + 2]) < 0) { const w = I[k + 1]; I[k + 1] = I[k + 2]; I[k + 2] = w }
    }
    if (bake) for (let i = 0; i < N; i++) {
      a.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); n.set(Q[i * 3], Q[i * 3 + 1], Q[i * 3 + 2])
      if (local) { a.applyMatrix4(local); n.transformDirection(local) }
      ao[i] = openness(a.x, a.y, a.z, n.x, n.y, n.z)
    } else ao.fill(0.35)
    g.setAttribute('position', new BufferAttribute(new Float32Array(P), 3)); g.setAttribute('normal', new BufferAttribute(new Float32Array(Q), 3))
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.c), 3)); g.setAttribute('uv', new BufferAttribute(new Float32Array(this.u), 2))
    g.setAttribute('aAO', new BufferAttribute(ao, 1)); g.setAttribute('aGlow', new BufferAttribute(new Float32Array(this.g), 1))
    g.setIndex(this.i)
    return g
  }
}
