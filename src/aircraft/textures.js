// Procedural PBR atlas. Line art is drawn on canvases in chart space (metres), then one GPU pass turns it into
//   t0 = sqrt(albedo).rgb, roughness     t1 = normal.xy, AO, heat mask
import { CanvasTexture, GLSL3, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Mesh, NoColorSpace, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, UnsignedByteType, WebGLRenderTarget, Vector4 } from 'three'
import { islands, PPM, UNITS } from './atlas.js'
import * as S from './shape.js'

function rng(seed) { let a = seed; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 } }

export function bakeAtlas(renderer, size = 4096) {
  const I = islands(), R = rng(71), k = size / UNITS
  const mk = (n, bg) => { const c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d', { alpha: false }); g.fillStyle = bg; g.fillRect(0, 0, n, n); g.scale(n / UNITS, n / UNITS); g.globalCompositeOperation = 'lighter'; g.lineJoin = 'round'; return g }
  const L = mk(size, '#000'), D = mk(size, '#000'), W = mk(1024, '#000')   // L: seams / fasteners / bead mask   D: red / white / tone   W: heat / streak / wear

  const clipTo = (g, o, fn) => { g.save(); g.beginPath(); g.rect(o.x - 3, o.y - 3, o.w + 6, o.h + 6); g.clip(); fn(); g.restore() }
  const path = (g, o, pts, step = .25) => {
    g.beginPath(); let first = true
    for (let i = 0; i < pts.length - 1; i++) { const a = pts[i], b = pts[i + 1], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)); for (let j = i ? 1 : 0; j <= n; j++) { const p = o.px(a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n); first ? g.moveTo(p[0], p[1]) : g.lineTo(p[0], p[1]); first = false } }
  }
  const seam = (o, pts, w = 1.5, a = .8) => { path(L, o, pts); L.strokeStyle = `rgba(255,0,0,${a})`; L.lineWidth = w; L.stroke() }
  const close = p => [...p, p[0]]
  // fastener row following a polyline at pitch metres
  const rivets = (o, pts, pitch = .055, off = 0, a = .55, r = .85) => {
    L.fillStyle = `rgba(0,255,0,${a})`; L.beginPath(); let d = 0
    for (let i = 0; i < pts.length - 1; i++) {
      const A = pts[i], B = pts[i + 1], l = Math.hypot(B[0] - A[0], B[1] - A[1]), nx = -(B[1] - A[1]) / l * off, ny = (B[0] - A[0]) / l * off
      for (; d < l; d += pitch) { const p = o.px(A[0] + (B[0] - A[0]) * d / l + nx, A[1] + (B[1] - A[1]) * d / l + ny); L.moveTo(p[0] + r, p[1]); L.arc(p[0], p[1], r, 0, 7) } d -= l
    } L.fill()
  }
  const joint = (o, pts, w, a, pitch) => { seam(o, pts, w, a); rivets(o, pts, pitch, .022); rivets(o, pts, pitch, -.022) }
  const panel = (o, s0, s1, a, b, { w = 1.3, d = .75, piv = true } = {}) => { const P = [[s0, a], [s1, a], [s1, b], [s0, b], [s0, a]]; seam(o, P, w, d); if (piv) rivets(o, [[s0 + .02, a + .02 * Math.sign(b - a)], [s1 - .02, a + .02 * Math.sign(b - a)], [s1 - .02, b - .02 * Math.sign(b - a)], [s0 + .02, b - .02 * Math.sign(b - a)], [s0 + .02, a]], .06, 0, .45, .75) }
  const tone = (o, poly, v) => { path(D, o, close(poly)); D.fillStyle = `rgba(0,0,255,${v})`; D.fill() }
  // each skin panel leaves the paint shop a slightly different shade: this is what still reads from chase distance
  const mosaic = (o, ss, qs, amp = .5) => { for (let i = 0; i < ss.length - 1; i++) for (let j = 0; j < qs.length - 1; j++) { const at = (q, s) => typeof q === 'function' ? q(s) : q, a = R(), v = amp * .42 * a * a, P = []; if (v < .015) continue
    for (let k = 0; k <= 4; k++) { const s = ss[i] + (ss[i + 1] - ss[i]) * k / 4; P.push([s, at(qs[j], s)]) } for (let k = 4; k >= 0; k--) { const s = ss[i] + (ss[i + 1] - ss[i]) * k / 4; P.push([s, at(qs[j + 1], s)]) } tone(o, P, v) } }
  const red = (o, pts, w = 2.2, a = .8, dash = null) => { path(D, o, pts); D.strokeStyle = `rgba(255,0,0,${a})`; D.lineWidth = w; if (dash) D.setLineDash(dash); D.stroke(); D.setLineDash([]) }
  const text = (o, t, s, q, h, { rot = 0, ch = 'r', a = .85, flip = false, weight = 700, stretch = .85 } = {}) => { const p = o.px(s, q); D.save(); D.translate(p[0], p[1]); D.rotate(rot); D.scale(stretch * (flip ? -1 : 1), 1); D.font = `${weight} ${h * PPM}px "Helvetica Neue", Arial, sans-serif`; D.textAlign = 'center'; D.textBaseline = 'middle'; D.fillStyle = ch === 'r' ? `rgba(255,0,0,${a})` : `rgba(0,255,0,${a})`; D.fillText(t, 0, 0); D.restore() }
  const soft = (o, s, q, rs, rq, ch, a) => { const p = o.px(s, q); W.save(); W.translate(p[0], p[1]); W.scale(rs * PPM, rq * PPM); const g = W.createRadialGradient(0, 0, 0, 0, 0, 1); const c = ch === 'r' ? '255,0,0' : ch === 'g' ? '0,255,0' : '0,0,255'; g.addColorStop(0, `rgba(${c},${a})`); g.addColorStop(.5, `rgba(${c},${a * .45})`); g.addColorStop(1, `rgba(${c},0)`); W.fillStyle = g; W.fillRect(-1, -1, 2, 2); W.restore() }
  const streak = (o, s, q, len, wd, a) => { const p = o.px(s, q), g = W.createLinearGradient(p[0], 0, p[0] + len * PPM, 0); g.addColorStop(0, `rgba(0,255,0,${a})`); g.addColorStop(.3, `rgba(0,255,0,${a * .6})`); g.addColorStop(1, 'rgba(0,255,0,0)'); W.fillStyle = g; W.beginPath(); W.moveTo(p[0], p[1] - wd * PPM * .35); W.lineTo(p[0] + len * PPM, p[1] - wd * PPM); W.lineTo(p[0] + len * PPM, p[1] + wd * PPM); W.lineTo(p[0], p[1] + wd * PPM * .35); W.fill() }
  // sawtooth radar-absorbing wedges behind a leading / trailing edge: E = edge polyline points, depth inward vector
  const wedges = (o, A, B, inA, inB, n) => {
    const P = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
    seam(o, [inA, inB], 1.3, .7); rivets(o, [inA, inB], .05, .02)
    for (let i = 0; i < n; i++) { const a = P(A, B, i / n), b = P(inA, inB, (i + .5) / n), c = P(A, B, (i + 1) / n); seam(o, [a, b, c], 1.1, .55); tone(o, [a, b, c], .16); }
  }

  for (const top of [true, false]) {
    const o = top ? I.bodyT : I.bodyB
    clipTo(L, o, () => clipTo(D, o, () => clipTo(W, o, () => {
      // transverse frames of the forebody and fuselage
      const w = s => S.bodyW(s), fr = (s, a = .8, pitch = .05) => joint(o, [[s, -w(s)], [s, w(s)]], 1.5, a, pitch)
      for (const q of [-1, 1]) { const J = s => q * S.bodyR(s) * (top ? 1.22 : .9)
        mosaic(o, [2.2, 4.18, 6.62, 7.97, 10.19, 12.25, 14.15, 16.52], [J, s => q * (w(s) - .12)])
        mosaic(o, [16.52, 20.1, 21.3, 22.5, 23.7, 24.9, 26.1, 27.3, 28.5, 29.18], [q * 1.0, q * 1.62, q * 2.3, q * 2.95, q * 3.5], .55) }
      mosaic(o, top ? [2.2, 4.18, 8.05, 9.4, 10.9, 12.5, 14.1, 15.4, 16.52, 17.6, 18.78, 19.96, 21.14, 22.32, 23.5, 24.68, 25.86, 27.04, 28.22, 29.4] : [2.2, 4.18, 5.6, 7.2, 8.9, 11.2, 12.9, 14.9, 16.52, 17.6, 18.78, 19.96, 21.14, 22.32, 23.5, 24.68, 25.86, 27.04, 28.22, 29.4], top ? [-.98, -.42, .42, .98] : [-.9, 0, .9], .42)
      for (const s of [1.62, 4.18, 4.58]) fr(s, .95)
      for (const s of [2.17]) fr(s, .5, .07)
      for (const s of [6.62, 7.97, 10.19, 12.25, 14.15]) for (const q of [-1, 1]) joint(o, [[s, q * S.bodyR(s) * 1.12], [s, q * w(s)]], 1.4, .75, .05)
      if (!top) for (const s of [5.6, 7.2, 8.9, 11.2, 12.9, 14.9]) fr(s, .7)
      else for (const s of [8.05, 9.4, 10.9, 12.5, 14.1, 15.4]) joint(o, [[s, -S.bodyR(s) * 1.1], [s, S.bodyR(s) * 1.1]], 1.3, .6, .055)
      joint(o, [[16.52, -1.87], [16.52, 1.87]], 2.2, 1, .045)
      for (let s = 17.6; s < 29.2; s += 1.18) joint(o, [[s, -.98], [s, .98]], 1.2, .5, .055)
      for (const q of [-1, 1]) {
        // longitudinal lines: fuselage/chine junction, chine edge strip
        const J = [], E = []; for (let s = 2.2; s <= 16.52; s += .3) { J.push([s, q * S.bodyR(s) * (top ? 1.22 : .9)]); if (s > 4.6) E.push([s, q * (w(s) - .12)]) }
        joint(o, J, 1.4, .75, .05); seam(o, E, 1.2, .7); rivets(o, E, .04, .02 * q)
        joint(o, [[16.52, q * 1.02], [30.3, q * (top ? .98 : .92)]], 1.3, .65, .05)
        if (top) seam(o, [[9.4, q * .42], [24.5, q * .42]], 1, .4)
        // chine wedge teeth, forward of the wing
        for (let s = 5; s < 16.2; s += .42) { const a = [s, q * (w(s) - .01)], b = [s + .21, q * (w(s + .21) - .12)], c = [s + .42, q * (w(s + .42) - .01)]; seam(o, [a, b, c], .9, .35); tone(o, [a, b, c], .1) }
        // chine sensor bays
        if (!top) { panel(o, 5.75, 7.05, q * .62, q * 1.32); panel(o, 7.4, 8.7, q * .72, q * 1.45); panel(o, 11.4, 12.8, q * .85, q * 1.6); panel(o, 13.05, 14.75, q * .85, q * 1.6); tone(o, [[13.05, q * .85], [14.75, q * .85], [14.75, q * 1.6], [13.05, q * 1.6]], .14); panel(o, 14.95, 16.2, q * .7, q * 1.55) }
        else { panel(o, 6.75, 7.85, q * 1.05, q * 1.48); panel(o, 10.35, 11.7, q * 1.15, q * 1.62); panel(o, 12.5, 13.9, q * 1.15, q * 1.62) }
        // wing: wedge leading edge, spars, chordwise panels
        wedges(o, [16.62, q * 1.93], [18.95, q * 3.25], [16.9, q * 1.10], [19.6, q * 2.98], 7)
        const teA = [31.44, q * .72], teB = [30.95, q * 2.68]; wedges(o, teA, teB, [30.88, q * .72], [30.42, q * 2.72], 8)
        for (const s of [20.1, 21.3, 22.5, 23.7, 24.9, 26.1, 27.3, 28.5]) joint(o, [[s, q * 1.0], [s, q * 3.5]], 1.3, .6, .05)
        for (const x of [1.62, 2.3, 2.95]) joint(o, [[Math.max(17.2, 16.9 + (x - 1.1) * 1.44 + .1), q * x], [29.55, q * x]], 1.1, .45, .055)
        joint(o, [[29.18, q * 3.2], [29.85, q * .66]], 1.4, .8, .045)
        rivets(o, [[29.45, q * 3.1], [30.1, q * .72]], .045); rivets(o, [[30.35, q * 2.72], [30.84, q * .72]], .045)
        joint(o, [[29.75, q * 1.7], [31.1, q * 1.95]], 1, .45, .055)
        // chordwise beads
        L.fillStyle = 'rgba(0,0,255,.95)'; for (let i = 0; i < 6; i++) { const a = 20.16 + i * 1.2; const p = o.px(a, q * 1.1), e = o.px(a + 1.08, q * (3.02)); L.fillRect(p[0], Math.min(p[1], e[1]), e[0] - p[0], Math.abs(e[1] - p[1])) }
        if (top) {
          // no-step outline and stencils
          red(o, [[18.05, q * 1.28], [28.75, q * 1.28], [28.75, q * 3.02], [20.05, q * 3.02], [18.05, q * 1.28]], 1.9, .62)
          text(o, 'NO STEP', 28.2, q * 2.2, .10, { rot: -Math.PI / 2, a: .7, flip: true }); text(o, 'NO STEP', 20.35, q * 2.35, .10, { rot: -Math.PI / 2, a: .7, flip: true }); text(o, 'NO STEP', 30.1, q * 2.3, .08, { a: .6, flip: true })
          // rescue arrow and canopy stencils
          text(o, 'RESCUE', 6.35, q * .86, .075, { rot: q > 0 ? 0 : Math.PI, a: .8, flip: true }); red(o, [[6.0, q * .68], [6.1, q * .62], [6.2, q * .68]], 1.6, .8); red(o, [[5.28, q * .47], [6.8, q * .52]], 1.1, .55)
        } else { text(o, 'NO STEP', 27.8, q * 2.2, .09, { a: .4 }); panel(o, 24.2, 26.6, q * .2, q * .8) }
        for (let i = 0; i < 26; i++) { const s = 18 + R() * 11, x = q * (.9 + R() * 2.4); streak(o, s, x, .5 + R() * 2.2, .015 + R() * .05, .12 + R() * .3) }
        soft(o, 29.4, q * 3.3, 2.4, .8, 'r', .55); soft(o, 18.6, q * 3.1, 1.2, .5, 'r', .35)
      }
      for (let i = 0; i < 70; i++) { const s = 2 + R() * 27, x = (R() * 2 - 1) * Math.min(3.2, w(s)); soft(o, s, x, .15 + R() * .9, .08 + R() * .35, 'b', .08 + R() * .28) }
      if (top) {
        // refuelling receptacle, access hatches
        panel(o, 11.55, 12.55, -.26, .26, { w: 1.8, d: 1 }); seam(o, [[12.05, -.26], [12.05, .26]], 1.6, .9); red(o, close([[11.45, -.34], [12.65, -.34], [12.65, .34], [11.45, .34]]), 1.8, .7); seam(o, [[11.6, -.12], [12.5, -.05]], 1, .7); seam(o, [[11.6, .12], [12.5, .05]], 1, .7)
        soft(o, 12.4, 0, 1.6, .5, 'b', .75); streak(o, 12.55, .05, 3.2, .1, .5); streak(o, 12.5, -.12, 2.2, .06, .35)
        panel(o, 10.0, 10.8, -.22, .22); panel(o, 14.5, 15.2, -.2, .2); panel(o, 17.9, 18.5, -.24, .24); panel(o, 21.4, 22.2, -.2, .2); red(o, close(S.CUT.chuteBay.map(([s, x]) => [s + (s - 25.16) * .06, x * 1.12])), 1.4, .5); text(o, 'DRAG CHUTE', 24.42, 0, .06, { rot: -Math.PI / 2, a: .55, flip: true })
        // low-visibility national insignia on the left wing, as an outline in red
        const c = o.px(24.3, -2.28), r = .36 * PPM; D.save(); D.translate(c[0], c[1]); D.rotate(-Math.PI / 2); D.strokeStyle = 'rgba(255,0,0,.62)'; D.fillStyle = 'rgba(255,0,0,.62)'; D.lineWidth = 2; D.beginPath(); D.arc(0, 0, r, 0, 7); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? r * .37 : r * .97; i ? D.lineTo(Math.cos(a) * q, Math.sin(a) * q) : D.moveTo(Math.cos(a) * q, Math.sin(a) * q) } D.closePath(); D.fill('evenodd'); for (const q of [-1, 1]) { D.strokeRect(q > 0 ? r : -r * 2.05, -r * .33, r * 1.05, r * .56); D.beginPath(); D.moveTo(q * r * 1.05, -r * .05); D.lineTo(q * r * 2.05, -r * .05); D.stroke() } D.restore()
      } else {
        for (const s of [17.5, 19.2, 24.4, 27]) panel(o, s, s + .9, -.32, .32)
        soft(o, 25, 0, 6, .6, 'g', .35); for (let i = 0; i < 24; i++) streak(o, 16 + R() * 12, (R() * 2 - 1) * .9, 1 + R() * 3, .02 + R() * .07, .15 + R() * .35)
        soft(o, 22.2, 1.6, 1.4, 1.2, 'b', .4); soft(o, 22.2, -1.6, 1.4, 1.2, 'b', .4); soft(o, 11.6, 0, 1.6, .3, 'b', .4)
      }
      soft(o, .9, 0, 2.6, .9, 'r', .4); soft(o, 31.9, 0, 2.4, .8, 'r', .4)
    })))
  }

  for (const n of ['RT', 'LT', 'RB', 'LB']) {
    const o = I['wing' + n], top = n[1] === 'T'
    clipTo(L, o, () => clipTo(D, o, () => clipTo(W, o, () => {
      mosaic(o, [21.4, 24.4, 26, 27, 28.1, 28.7], [5.1, 5.75, 6.4, 7.05, 7.7], .5); wedges(o, [24.5, 6.2], [28.35, 8.3], [25.0, 5.62], [28.15, 7.42], 10); wedges(o, [30.24, 5.68], [29.85, 7.55], [29.72, 5.5], [29.32, 7.5], 8)
      joint(o, [[28.1, 5.1], [28.1, 8.2]], 1.4, .75, .045); joint(o, [[24.4, 5.1], [24.4, 6.1]], 1.3, .7, .045); joint(o, [[21.0, 5], [21.0, 5.8]], 1.2, .7, .045); joint(o, [[21.4, 5], [21.4, 5.88]], 1.2, .55, .05); joint(o, [[26.0, 5.1], [26.0, 6.4]], 1.2, .6, .05); joint(o, [[27.0, 5.1], [27.0, 7.0]], 1.2, .6, .05)
      for (const x of [5.75, 6.4, 7.05]) joint(o, [[24.6 + (x - 5.2) * 1.62, x], [29.5, x]], 1.1, .45, .055)
      rivets(o, [[28.7, 5.3], [28.7, 7.9]], .045); rivets(o, [[29.6, 5.4], [29.3, 7.6]], .05)
      const T = []; for (let s = 18.8; s < 24.2; s += .3) T.push([s, S.wingOuterX(s) - .1]); seam(o, T, 1.1, .6); rivets(o, T, .045, -.02)
      L.fillStyle = 'rgba(0,0,255,.8)'; for (const [a, b, x0, x1] of [[26.1, 26.95, 5.35, 6.3], [27.05, 28.05, 5.35, 7.0]]) { const p = o.px(a, x0), e = o.px(b, x1); L.fillRect(p[0], Math.min(p[1], e[1]), e[0] - p[0], Math.abs(e[1] - p[1])) }
      if (top) { red(o, close([[24.75, 5.4], [28.0, 5.4], [28.0, 7.2]]), 1.8, .55); text(o, 'NO STEP', 27.55, 5.95, .09, { rot: n[0] === 'R' ? -Math.PI / 2 : Math.PI / 2, a: .65, flip: n[0] === 'R' }) }
      for (let i = 0; i < 22; i++) streak(o, 24 + R() * 4.5, 5.2 + R() * 2.4, .4 + R() * 1.6, .015 + R() * .04, .1 + R() * .3)
      for (let i = 0; i < 16; i++) soft(o, 20 + R() * 10, 5.2 + R() * 2.8, .2 + R() * .7, .1 + R() * .3, 'b', .1 + R() * .3)
      soft(o, 29.4, 5.2, 2, .8, 'r', .7); soft(o, 28.9, 8.4, .8, .5, 'r', .3)
    })))
  }

  for (const n of ['nacR', 'nacL']) {
    const o = I[n], P = Math.PI, ring = (s, w = 1.4, a = .8, p = .045) => joint(o, [[s, -P], [s, P]], w, a, p)
    clipTo(L, o, () => clipTo(D, o, () => clipTo(W, o, () => {
      mosaic(o, [18.62, 19.73, 20.62, 21.55, 22.4, 23.32, 24.3, 25.2, 26.1, 26.94, 27.95], [-P, -145 * P / 180, -P / 2, -35 * P / 180, 32 * P / 180, 62 * P / 180, 118 * P / 180, 150 * P / 180, P], .5); ring(18.62, 1.6, .9); ring(19.73, 1.5, .9); ring(23.32, 1.8, 1); ring(26.94, 1.5, .85); ring(27.95, 1.4, .8); ring(28.25, 1.2, .6); ring(28.45, 1.2, .6)
      for (const s of [20.62, 21.55, 22.4, 24.3, 25.2, 26.1]) ring(s, 1.1, .45, .055)
      for (const d of [32, 62, 118, 150, -35, -90, -145]) { const t = d * P / 180; joint(o, [[19.73, t], [26.94, t]], 1.2, .55, .05) }
      // bypass exits and centrebody-bleed louvres
      const louvre = (s0, s1, d, h, slats) => { const t0 = (d - h) * P / 180, t1 = (d + h) * P / 180; panel(o, s0 - .04, s1 + .04, t0 - .03, t1 + .03, { w: 1.6, d: .9 }); for (let i = 0; i < slats; i++) { const s = s0 + (s1 - s0) * (i + .5) / slats; path(L, o, [[s, t0], [s, t1]]); L.strokeStyle = 'rgba(255,0,0,1)'; L.lineWidth = (s1 - s0) / slats * PPM * .5; L.stroke() } }
      for (const d of [62, 118, -50, -130]) louvre(20.08, 20.42, d, 13, 5); for (const d of [47, 90, 133, -90]) louvre(20.98, 21.92, d, 7.5, 11)
      panel(o, 23.6, 24.9, -2.0, -1.2); panel(o, 25.1, 26.6, -2.05, -1.1); panel(o, 24.4, 25.5, .7, 1.2)
      red(o, [[18.72, -P], [18.72, P]], 1.4, .5); text(o, 'DANGER', 19.17, .49, .085, { a: .75, rot: Math.PI, flip: n === 'nacL' }); text(o, 'INTAKE', 19.17, .40, .085, { a: .75, rot: Math.PI, flip: n === 'nacL' }); red(o, close([[18.95, .33], [19.4, .33], [19.4, .57], [18.95, .57]]), 1.2, .6)
      tone(o, [[27.95, -P], [28.9, -P], [28.9, P], [27.95, P]], .22)
      { const a = o.px(26.6, -P), b = o.px(28.9, P), g = W.createLinearGradient(a[0], 0, b[0], 0); g.addColorStop(0, 'rgba(255,0,0,0)'); g.addColorStop(.6, 'rgba(255,0,0,.45)'); g.addColorStop(1, 'rgba(255,0,0,1)'); W.fillStyle = g; W.fillRect(a[0], Math.min(a[1], b[1]), b[0] - a[0], Math.abs(b[1] - a[1])) }
      { const a = o.px(18.4, -P), b = o.px(19.6, P), g = W.createLinearGradient(a[0], 0, b[0], 0); g.addColorStop(0, 'rgba(255,0,0,.32)'); g.addColorStop(1, 'rgba(255,0,0,0)'); W.fillStyle = g; W.fillRect(a[0], Math.min(a[1], b[1]), b[0] - a[0], Math.abs(b[1] - a[1])) }
      for (let i = 0; i < 40; i++) streak(o, 20 + R() * 7.5, (R() * 2 - 1) * P, .4 + R() * 1.8, .015 + R() * .05, .12 + R() * .4)
      for (let i = 0; i < 26; i++) soft(o, 19 + R() * 9, (R() * 2 - 1) * P, .2 + R() * .8, .1 + R() * .3, 'b', .1 + R() * .3)
    })))
  }

  for (const n of ['RO', 'RI', 'LO', 'LI']) {
    const o = I['fin' + n], outb = n[1] === 'O', noseLeft = n === 'LO' || n === 'RI'       // which way +s reads when viewed from outside
    clipTo(L, o, () => clipTo(D, o, () => clipTo(W, o, () => {
      const le = S.finLE, te = S.finTE, strip = [], ts = []; for (let h = .5; h <= 2.5; h += .25) { strip.push([le(h) + .28, h]); ts.push([te(h) - .32, h]) }
      for (const [a, b] of [[.45, .95], [.95, 1.45], [1.45, 1.95], [1.95, 2.4]]) for (const t of [0, 1]) { const x = h => S.FIN.hingeS + .05 * h, v = .22 * R() ** 2; tone(o, t ? [[x(a), a], [te(a) - .32, a], [te(b) - .32, b], [x(b), b]] : [[le(a) + .28, a], [x(a), a], [x(b), b], [le(b) + .28, b]], v) } joint(o, strip, 1.2, .6, .045); joint(o, ts, 1.2, .55, .045)
      for (const h of [.95, 1.45, 1.95, 2.4]) joint(o, [[le(h) + .28, h], [te(h) - .32, h]], 1.1, .5, .05)
      joint(o, [[S.FIN.hingeS, .5], [S.FIN.hingeS + .1, 2.4]], 1.2, .6, .05); joint(o, [[25.9, .1], [30, .12]], 1.1, .5, .05); joint(o, [[27.4, 0], [27.4, .43]], 1, .5, .05); joint(o, [[29.0, 0], [29.0, .43]], 1, .5, .05)
      const f = !noseLeft                                                       // mirrored islands need mirrored glyphs
      text(o, '17972', 28.85, 1.72, .30, { a: .92, flip: f, stretch: .92 }); text(o, 'USAF', 28.8, 2.15, .15, { a: .85, flip: f, stretch: .95 }); text(o, 'NO STEP', 28.6, .26, .06, { a: .5, flip: f })
      for (let i = 0; i < 9; i++) soft(o, 26.5 + R() * 3.6, .4 + R() * 2, .2 + R() * .6, .1 + R() * .4, 'b', .1 + R() * .3)
      for (let i = 0; i < 8; i++) streak(o, 27.5 + R() * 2, .5 + R() * 1.8, .4 + R() * 1.2, .015 + R() * .04, .12 + R() * .25)
      soft(o, 29.6, 0, 1.6, .6, 'r', .6)
    })))
  }
  { const o = I.spike; clipTo(L, o, () => clipTo(W, o, () => { for (const s of [.32, 1.0, 1.72]) joint(o, [[s, 0], [s, 6.28]], 1.3, .7, .05); for (const s of [2.42, 2.47, 2.52, 2.57, 2.62, 2.67]) { path(L, o, [[s, 0], [s, 6.28]]); L.strokeStyle = 'rgba(255,0,0,1)'; L.lineWidth = 2.6; L.setLineDash([26, 6]); L.stroke(); L.setLineDash([]) } joint(o, [[2.95, 0], [2.95, 6.28]], 1.2, .7, .05); for (let i = 0; i < 6; i++) seam(o, [[1.0, i * 1.047], [2.4, i * 1.047]], 1, .4); soft(o, 0, 3.14, .9, 5, 'r', .9); soft(o, 1.8, 3, 1.2, 3, 'b', .3) })) }

  // ---------- GPU bake ----------
  const tex = (g, mip) => { const t = new CanvasTexture(g.canvas); t.colorSpace = NoColorSpace; t.generateMipmaps = !!mip; t.minFilter = mip ? LinearMipmapLinearFilter : LinearFilter; t.magFilter = LinearFilter; return t }
  const tl = tex(L, true), td = tex(D), tw = tex(W)
  const rt = new WebGLRenderTarget(size, size, { count: 2, type: UnsignedByteType, depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, anisotropy: 12 })
  const isl = Object.values(I).map(o => new Vector4(o.x, o.y, o.x + o.w, o.y + o.h))
  const mat = new ShaderMaterial({
    glslVersion: GLSL3, depthTest: false, depthWrite: false, uniforms: { tl: { value: tl }, td: { value: td }, tw: { value: tw }, isl: { value: isl } },
    vertexShader: 'out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: /* glsl */`
precision highp float; layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
in vec2 vUv; uniform sampler2D tl, td, tw; uniform vec4 isl[${isl.length}];
float h21(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*f*(f*(f*6.-15.)+10.); return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 6; i++) { s += a * vn(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.3; a *= .5; } return s; }
float hgt(vec2 uv, vec2 m){
  vec3 l = texture(tl, uv).rgb;
  float bead = l.b * pow(.5 + .5 * cos(6.28318 * m.y / .098), 2.0);          // chordwise corrugation, ~100 mm pitch
  float oil = (vn(m * vec2(1.3, 1.9) + 40.) - .5) * 1.1;                     // slight oil-canning between frames
  return -1.15 * l.r + .30 * l.g + bead * 2.2 + oil;                          // millimetres
}
void main(){
  vec2 px = vec2(vUv.x, 1. - vUv.y) * ${UNITS.toFixed(1)}, m = px / ${PPM.toFixed(1)}; float id = 0.;
  for (int i = 0; i < ${isl.length}; i++) if (all(greaterThan(px, isl[i].xy - 4.)) && all(lessThan(px, isl[i].zw + 4.))) id = float(i) + 1.;
  vec2 n = m + id * 13.7;
  vec3 l = texture(tl, vUv).rgb, d = texture(td, vUv).rgb, w = texture(tw, vUv).rgb;
  float e = 1. / ${size.toFixed(1)}, mm = 2. * e * ${UNITS.toFixed(1)} / ${PPM.toFixed(1)} * 1000.;
  vec2 g = vec2(hgt(vUv + vec2(e, 0.), m + vec2(e, 0.) * ${(UNITS / PPM).toFixed(4)}) - hgt(vUv - vec2(e, 0.), m - vec2(e, 0.) * ${(UNITS / PPM).toFixed(4)}),
                hgt(vUv + vec2(0., e), m - vec2(0., e) * ${(UNITS / PPM).toFixed(4)}) - hgt(vUv - vec2(0., e), m + vec2(0., e) * ${(UNITS / PPM).toFixed(4)})) / mm;
  vec3 N = normalize(vec3(-g, 1.));
  float broad = fbm(n * .55), mid = fbm(n * 2.3 + broad * 2.), fine = fbm(n * 19.), grain = vn(n * 160.);
  float flow = fbm(vec2(n.x * .9, n.y * 9.) + mid * .6);                      // airflow-aligned grime
  float heat = clamp(w.r * (.75 + .5 * mid), 0., 1.), strk = clamp(w.g * (.5 + 1.1 * flow), 0., 1.), wear = clamp(w.b * smoothstep(.32, .68, mid + .35 * (fine - .5)), 0., 1.);
  vec3 lh = textureLod(tl, vUv, 3.4).rgb; float halo = clamp(lh.r * 1.5 + lh.g * .9, 0., 1.) * (.55 + .9 * mid), bead = l.b * pow(.5 + .5 * cos(6.28318 * m.y / .098), 2.);
  vec3 c = vec3(.0112, .0136, .0212);                                         // indigo-black iron-ball paint, linear
  c *= .88 + .26 * broad; c *= .92 + .16 * mid; c *= (.90 + 1.15 * d.b) * (1. + .30 * (bead - .4 * l.b));
  c = mix(c, vec3(.030, .031, .035), halo * .62);                             // sealant and scuffed paint along the fastener rows
  c = mix(c, vec3(.027, .0285, .033), wear * .62);                            // chalked, matte patches
  c = mix(c, c * vec3(1.65, 1.32, .95) + vec3(.014, .0092, .0045), heat * .85);  // heat-browned towards bare titanium
  c = mix(c, vec3(.0075, .0076, .0085), strk * .7);                           // fuel seeps: darker, glossier
  c = mix(c, vec3(.17, .013, .010) * (.75 + .5 * mid), d.r * (.86 - .35 * wear));
  c = mix(c, vec3(.30), d.g * .8);
  c *= 1. - .62 * l.r; c = mix(c, c * 1.35 + .003, l.g * .45);
  float r = .37 + .09 * (broad - .5) + .09 * (mid - .5) + .07 * (grain - .5) + .20 * wear - .13 * strk + .07 * heat + .12 * l.r + .06 * d.r - .11 * d.b + .13 * halo - .05 * (bead - .4 * l.b);
  float ao = 1. - .55 * l.r;
  o0 = vec4(sqrt(clamp(c, 0., 1.)), clamp(r, .16, .9)); o1 = vec4(N.xy * .5 + .5, ao, heat);
}` })
  const sc = new Scene(), q = new Mesh(new PlaneGeometry(2, 2), mat); q.frustumCulled = false; sc.add(q)
  const prev = renderer.getRenderTarget(), ac = renderer.autoClear; renderer.autoClear = false
  renderer.setRenderTarget(rt); renderer.render(sc, new OrthographicCamera(-1, 1, 1, -1, 0, 1)); renderer.setRenderTarget(prev); renderer.autoClear = ac
  for (const t of [tl, td, tw]) { t.dispose(); t.image.width = t.image.height = 1 } mat.dispose(); q.geometry.dispose()
  return rt.textures
}
