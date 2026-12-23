// Texture atlas layout. One 4096-unit square, 124 units per metre everywhere: no island is repeated or stretched.
import { arcChart, bodyBot, bodyTop, wingBot, wingOuterX, wingTop } from './shape.js'
export const UNITS = 4096, PPM = 124
const wt = (x, s) => wingTop(x, s), wb = (x, s) => wingBot(x, s); wt.limit = wb.limit = wingOuterX
let I = null
export function islands() {
  if (I) return I
  const aT = arcChart(bodyTop, .9, 32.8, 0, 3.6), aB = arcChart(bodyBot, .9, 32.8, 0, 3.6), wT = arcChart(wt, 18.3, 30.4, 4.85, 8.6), wB = arcChart(wb, 18.3, 30.4, 4.85, 8.6)
  const wing = (f, top) => (s, x) => { const a = f(Math.abs(x), s); return top ? a : a }
  I = {
    bodyT: { x: 8, y: 8, s0: .9, w: 3960, h: 1054, conv: (s, x) => aT(x, s) + 4.25 },
    bodyB: { x: 8, y: 1070, s0: .9, w: 3960, h: 1017, conv: (s, x) => aB(x, s) + 4.1 },
    wingRT: { x: 8, y: 2095, s0: 18.35, w: 1488, h: 496, conv: wing(wT, 1) },
    wingLT: { x: 1504, y: 2095, s0: 18.35, w: 1488, h: 496, conv: wing(wT, 1) },
    wingRB: { x: 8, y: 2599, s0: 18.35, w: 1488, h: 496, conv: wing(wB, 0) },
    wingLB: { x: 1504, y: 2599, s0: 18.35, w: 1488, h: 496, conv: wing(wB, 0) },
    nacR: { x: 8, y: 3103, s0: 18.3, w: 1327, h: 746, conv: (s, t) => (t + Math.PI) * .955 },
    nacL: { x: 1343, y: 3103, s0: 18.3, w: 1327, h: 746, conv: (s, t) => (t + Math.PI) * .955 },
    finRO: { x: 2678, y: 3103, s0: 25.2, w: 670, h: 341, conv: (s, h) => 2.68 - h },
    finRI: { x: 3356, y: 3103, s0: 25.2, w: 670, h: 341, conv: (s, h) => 2.68 - h },
    finLO: { x: 2678, y: 3452, s0: 25.2, w: 670, h: 341, conv: (s, h) => 2.68 - h },
    finLI: { x: 3356, y: 3452, s0: 25.2, w: 670, h: 341, conv: (s, h) => 2.68 - h },
    spike: { x: 3000, y: 2095, s0: 0, w: 480, h: 500, conv: (s, t) => t * .64 },
    plain: { x: 3500, y: 2095, s0: 0, w: 580, h: 990, conv: (s, t) => t }
  }
  for (const k in I) { const o = I[k]; o.name = k; o.px = (s, q) => [o.x + (s - o.s0) * PPM, o.y + o.conv(s, q) * PPM]; o.uv = (s, q) => { const [a, b] = o.px(s, q); return [a / UNITS, 1 - b / UNITS] } }
  return I
}
