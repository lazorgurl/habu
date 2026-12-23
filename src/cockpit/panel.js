// Instrument panel artwork: one static 4096x2048 sheet (paint, placards, dial faces) and one small live sheet (drums, lamps).
// Needles, attitude ball and compass card are real geometry, so motion is smooth at frame rate and nothing big is re-uploaded.
// Arrangement follows photographs of the real forward panel; wording and dial art are our own.
import { CanvasTexture, SRGBColorSpace, LinearFilter, LinearMipmapLinearFilter } from 'three'
import { F_ENGRAVED, F_TEXT } from '../ui/fonts.js'

export const PW = 0.98, PH = 0.49, PX = 4096 / PW    // panel sheet in metres, pixels per metre
const D = Math.PI / 180
const INK = '#e9e6da', INK2 = '#b8b5aa', BLK = '#0b0b0c', AMB = '#e39a34', RED = '#c8382b', GRN = '#6fa05c'

// a0/a1: dial angles in degrees clockwise from 12 o'clock at min/max. x right of centre, y down from the panel top, r radius (m).
const eng = (x) => [
  { id: 'rpm', x, y: 0.054, r: 0.0295, min: 0, max: 110, a0: -135, a1: 162, major: 20, minor: 10, lab: 50, cap: ['RPM', '%'], arcs: [[101, 110, RED]] },
  { id: 'egt', x, y: 0.123, r: 0.0295, min: 0, max: 1000, a0: -135, a1: 135, major: 200, minor: 100, div: 100, ends: false, cap: ['EGT', '°C ×100'], arcs: [[845, 1000, RED]], drum: { dy: 0.0125, w: 0.027, h: 0.0095 } },
  { id: 'noz', x, y: 0.192, r: 0.0295, min: 0, max: 100, a0: -135, a1: 135, major: 50, minor: 10, cap: ['NOZ', '% OPEN'] },
  { id: 'ff', x, y: 0.261, r: 0.0295, min: 0, max: 60, a0: -135, a1: 135, major: 30, minor: 10, ends: false, cap: ['FLOW', '×1000 LB/H'], drum: { dy: 0.0125, w: 0.031, h: 0.0095 } }
]
export const GAUGES = [
  { id: 'ias', x: -0.214, y: 0.078, r: 0.049, min: 0, max: 500, a0: 0, a1: 330, major: 100, minor: 20, div: 100, cap: ['KEAS', '×100'], arcs: [[450, 500, RED]] },
  { id: 'aoa', x: -0.122, y: 0.058, r: 0.033, min: -5, max: 20, a0: 230, a1: 390, major: 5, minor: 1, cap: ['ALPHA', 'DEG'], capAt: [0.008, 0.012], arcs: [[14, 20, RED], [10, 14, AMB]], lblR: 0.6 },
  { id: 'cit', x: -0.305, y: 0.062, r: 0.0325, min: 0, max: 500, a0: -140, a1: 140, major: 100, minor: 50, div: 100, cap: ['CIT', '×100 °C'], arcs: [[427, 500, RED]] },
  { id: 'spike', x: -0.318, y: 0.138, r: 0.0315, min: 0, max: 26, a0: -135, a1: 135, major: 10, minor: 2, cap: ['SPIKE', 'IN. AFT'], two: true },
  { id: 'byp', x: -0.318, y: 0.212, r: 0.0315, min: 0, max: 100, a0: -135, a1: 135, major: 50, minor: 10, cap: ['BYPASS', '% OPEN'], two: true },
  { id: 'g', x: -0.244, y: 0.176, r: 0.0325, min: -2, max: 4, a0: 180, a1: 450, major: 1, minor: 0.5, cap: ['ACCEL', 'G'], arcs: [[3, 4, RED]], zero: true },
  { id: 'cip', x: -0.244, y: 0.254, r: 0.0325, min: 0, max: 30, a0: -135, a1: 135, major: 10, minor: 2, cap: ['CIP', 'PSI'] },
  { id: 'alt', x: 0.1375, y: 0.078, r: 0.05, min: 0, max: 10, a0: 0, a1: 360, major: 1, minor: 0.2, wrap: true, cap: ['ALT FT', ''], drum: { dy: 0.0165, w: 0.047, h: 0.0145 } },
  { id: 'vsi', x: 0.1375, y: 0.204, r: 0.05, vsi: true, cap: ['CLIMB', '×1000 FT/MIN'] },
  ...eng(0.232).map(g => ({ ...g, id: g.id + '0' })), ...eng(0.298).map(g => ({ ...g, id: g.id + '1' })),
  { id: 'fuel', x: 0.401, y: 0.082, r: 0.052, min: 0, max: 80, a0: -140, a1: 140, lab: 20, major: 10, minor: 5, cap: ['FUEL', 'LB ×1000'], arcs: [[0, 6, RED]], drum: { dy: 0.02, w: 0.043, h: 0.0125 } },
  { id: 'cg', x: 0.371, y: 0.182, r: 0.0325, min: 14, max: 28, a0: -120, a1: 120, major: 4, minor: 1, cap: ['CG', '% MAC'], arcs: [[25, 28, RED]] },
  { id: 'hyd', x: 0.371, y: 0.258, r: 0.0325, min: 0, max: 5, a0: -135, a1: 135, major: 1, minor: 0.5, cap: ['HYD', '×1000 PSI'], arcs: [[2.9, 3.6, GRN]], two: true },
  { id: 'clock', x: 0.444, y: 0.182, r: 0.0325, clock: true },
  { id: 'oil', x: 0.444, y: 0.258, r: 0.0325, min: 0, max: 100, a0: -135, a1: 135, major: 20, minor: 10, lab: 40, cap: ['OIL', 'PSI'], arcs: [[35, 60, GRN]], two: true }
]
export const ADI = { x: 0, y: 0.092, r: 0.066 }, HSI = { x: 0, y: 0.2385, r: 0.058 }
export const TDI = { x: -0.143, y: 0.198, w: 0.112, h: 0.124, win: [-0.036, 0.003, 0.042], ww: 0.083, wh: 0.0235 }
export const ANN = { x: -0.416, y: 0.081, w: 0.116, h: 0.108, cols: 3, rows: 5 }
export const LAMPS = [
  ['UNSTART L', 'r'], ['MASTER', 'r'], ['UNSTART R', 'r'],
  ['ALPHA', 'r'], ['TERRAIN', 'r'], ['OVERSPEED', 'r'],
  ['CIT HIGH', 'a'], ['FUEL LOW', 'a'], ['SKIN TEMP', 'a'],
  ['A/B LEFT', 'g'], ['AUTOPILOT', 'g'], ['A/B RIGHT', 'g'],
  ['BRAKE', 'a'], ['CHUTE', 'a'], ['LDG LT', 'g']
]
export const GEARLT = { x: -0.44, y: 0.176, pitch: 0.021 }

export const angleOf = (g, v) => {
  if (g.wrap) return (g.a0 + (v / g.max) * 360) * D
  if (g.vsi) { const k = Math.min(1, Math.abs(v) / 6); return (270 + Math.sign(v) * 172 * (k < 0.1667 ? k * 2.4 : 0.4 + (k - 0.1667) * 0.72)) * D }
  return (g.a0 + (Math.max(g.min, Math.min(g.max, v)) - g.min) / (g.max - g.min) * (g.a1 - g.a0)) * D
}

function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 } }
const R = rng(71)

// pantograph-engraved lettering: a hair of stroke gives the routed face its paint-filled weight
export function engrave(c, s, x, y, size, { col = INK, align = 'center', weight = 0.085, font = F_ENGRAVED } = {}) {
  c.font = `${size}px ${font}`; c.textAlign = align; c.textBaseline = 'middle'; c.fillStyle = c.strokeStyle = col; c.lineWidth = size * weight; c.lineJoin = 'round'
  s.split('\n').forEach((l, i, a) => { const yy = y + (i - (a.length - 1) / 2) * size * 1.12; c.fillText(l, x, yy); c.strokeText(l, x, yy) })
}
export function screw(c, x, y, r) {
  c.fillStyle = 'rgba(0,0,0,.6)'; c.beginPath(); c.arc(x, y + r * 0.15, r * 1.25, 0, 7); c.fill()
  const g = c.createLinearGradient(x, y - r, x, y + r); g.addColorStop(0, '#4b4b4a'); g.addColorStop(1, '#1b1b1c')
  c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill()
  const a = R() * 3.14; c.strokeStyle = '#070707'; c.lineWidth = r * 0.34; c.lineCap = 'butt'
  for (const k of [0, 1.5708]) { c.beginPath(); c.moveTo(x - Math.cos(a + k) * r * 0.62, y - Math.sin(a + k) * r * 0.62); c.lineTo(x + Math.cos(a + k) * r * 0.62, y + Math.sin(a + k) * r * 0.62); c.stroke() }
  if (R() > 0.6) { c.strokeStyle = 'rgba(190,184,168,.35)'; c.lineWidth = r * 0.12; c.beginPath(); c.arc(x, y, r * 0.9, R() * 6, R() * 6 + 1); c.stroke() }
}
// matte black crackle paint with grime, scuffs and chips down to primer/metal
export function paintMetal(c, w, h, base, k = 1) {
  c.fillStyle = base; c.fillRect(0, 0, w, h)
  for (let i = 0; i < 260 * k; i++) { const x = R() * w, y = R() * h, r = (40 + R() * 260); const g = c.createRadialGradient(x, y, 0, x, y, r), l = R() > 0.5; g.addColorStop(0, l ? 'rgba(255,250,235,.022)' : 'rgba(0,0,0,.12)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(x - r, y - r, 2 * r, 2 * r) }
  for (let i = 0; i < 26000 * k; i++) { c.fillStyle = R() > 0.5 ? 'rgba(255,252,240,.05)' : 'rgba(0,0,0,.2)'; c.fillRect(R() * w, R() * h, 1 + R() * 2.4, 1 + R() * 2.4) }
  c.lineCap = 'round'
  for (let i = 0; i < 230 * k; i++) { const x = R() * w, y = R() * h, a = R() * 6.28, l = 8 + R() * R() * 150; c.strokeStyle = `rgba(205,198,180,${0.03 + R() * 0.1})`; c.lineWidth = 0.6 + R(); c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + R() * 6, y + Math.sin(a) * l * 0.5, x + Math.cos(a + 0.1) * l, y + Math.sin(a + 0.1) * l); c.stroke() }
}
function chips(c, x0, y0, x1, y1, n) {
  for (let i = 0; i < n; i++) {
    const t = R(), x = x0 + (x1 - x0) * t + (R() - 0.5) * 5, y = y0 + (y1 - y0) * t + (R() - 0.5) * 5, r = 1 + R() * R() * 7
    c.fillStyle = R() > 0.4 ? 'rgba(168,164,150,.55)' : 'rgba(120,128,96,.5)'; c.beginPath(); c.ellipse(x, y, r * (1 + R()), r * 0.5, R() * 3, 0, 7); c.fill()
  }
}

function plate(c, x, y, w, h, r, fill = '#111112') {
  c.fillStyle = 'rgba(0,0,0,.55)'; c.beginPath(); c.roundRect(x - 5, y - 2, w + 10, h + 12, r + 4); c.fill()
  c.fillStyle = fill; c.beginPath(); c.roundRect(x, y, w, h, r); c.fill()
  c.strokeStyle = 'rgba(255,250,235,.13)'; c.lineWidth = 3; c.beginPath(); c.roundRect(x + 1.5, y + 1.5, w - 3, h - 3, r); c.stroke()
}

function dial(c, g) {
  const X = (g.x + PW / 2) * PX, Y = g.y * PX, r = g.r * PX, big = g.r > 0.04
  // square flange with four fasteners, then the black face
  const f = r * (big ? 1.06 : 1.05)
  plate(c, X - f, Y - f, 2 * f, 2 * f, r * 0.3)
  for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) screw(c, X + sx * f * 0.855, Y + sy * f * 0.855, r * (big ? 0.075 : 0.1))
  c.fillStyle = BLK; c.beginPath(); c.arc(X, Y, r * 0.97, 0, 7); c.fill()
  const T = r * 0.86
  const tick = (a, len, w, col = INK) => { c.strokeStyle = col; c.lineWidth = w; c.lineCap = 'butt'; c.beginPath(); c.moveTo(X + Math.sin(a) * T, Y - Math.cos(a) * T); c.lineTo(X + Math.sin(a) * (T - len), Y - Math.cos(a) * (T - len)); c.stroke() }
  const num = (s, a, size, rr) => engrave(c, s, X + Math.sin(a) * rr, Y - Math.cos(a) * rr, size, { weight: 0.1 })
  const ns = big ? r * 0.25 : r * 0.265
  if (g.vsi) {
    for (const v of [0, 0.5, 1, 1.5, 2, 3, 4, 5, 6]) for (const s of v ? [1, -1] : [1]) { const lab = [0, 1, 2, 4, 6].includes(v); tick(angleOf(g, v * s), r * (lab ? 0.16 : 0.09), r * (lab ? 0.035 : 0.022)); if (lab && !(v === 6 && s < 0)) num(String(v), v === 6 ? Math.PI / 2 : angleOf(g, v * s), ns, T - r * 0.31) }
    engrave(c, 'UP', X - r * 0.52, Y - r * 0.27, r * 0.12); engrave(c, 'DN', X - r * 0.52, Y + r * 0.27, r * 0.12)
  } else if (g.clock) {
    for (let i = 0; i < 60; i++) tick(i * 6 * D, r * (i % 5 ? 0.06 : 0.13), r * (i % 5 ? 0.02 : 0.04))
    for (let i = 1; i <= 12; i++) if (i % 3 === 0) num(String(i), i * 30 * D, ns, T - r * 0.3)
  } else {
    for (const [v0, v1, col] of g.arcs ?? []) { c.strokeStyle = col; c.lineWidth = r * 0.07; c.lineCap = 'butt'; c.beginPath(); c.arc(X, Y, T + r * 0.045, angleOf(g, v0) - Math.PI / 2, angleOf(g, v1) - Math.PI / 2); c.stroke() }
    const n = Math.round((g.max - g.min) / g.minor)
    for (let i = 0; i <= n; i++) {
      if (g.wrap && i === n) break
      const v = g.min + i * g.minor, a = angleOf(g, v), M = Math.abs(v / g.major - Math.round(v / g.major)) < 1e-6
      tick(a, r * (M ? 0.15 : 0.085), r * (M ? 0.038 : 0.022))
      if (M && (g.ends !== false || (i && i < n)) && (!g.lab || Math.abs(v / g.lab - Math.round(v / g.lab)) < 1e-6)) num(String(Math.abs(Math.round(v / (g.div ?? 1)))), a, ns, (g.lblR ?? 0) ? g.lblR * r : T - r * (big ? 0.29 : 0.265))
    }
  }
  if (g.cap) {
    const sz = big ? r * 0.15 : r * 0.205
    if (g.capAt) { const cx = X + g.capAt[0] * PX, cy = Y + g.capAt[1] * PX; engrave(c, g.cap[0], cx, cy, sz, { weight: 0.1 }); engrave(c, g.cap[1], cx, cy + sz * 1.1, sz * 0.8, { col: INK2 }) }
    else { const cx = X + (g.vsi ? r * 0.1 : 0); engrave(c, g.cap[0], cx, Y - r * 0.27, sz, { weight: 0.1 }); if (g.cap[1]) engrave(c, g.cap[1], cx, Y + r * (g.vsi || g.id === 'ias' ? 0.29 : g.drum ? (big ? 0.6 : 0.71) : 0.66), sz * (g.cap[1].length > 9 ? 0.66 : 0.78), { col: INK2 }) }
  }
  if (g.drum) { const { dy, w, h } = g.drum; c.fillStyle = '#000'; c.fillRect(X - w * PX / 2 - 6, Y + dy * PX - h * PX / 2 - 6, w * PX + 12, h * PX + 12); c.strokeStyle = '#3a3a38'; c.lineWidth = 4; c.strokeRect(X - w * PX / 2 - 6, Y + dy * PX - h * PX / 2 - 6, w * PX + 12, h * PX + 12) }
}

export function staticSheet() {
  const cv = document.createElement('canvas'); cv.width = 4096; cv.height = 2048
  const c = cv.getContext('2d'), X = x => (x + PW / 2) * PX, S = m => m * PX
  paintMetal(c, 4096, 2048, '#1a1b1c', 1.4)
  // sub-panel seams
  const seam = (x0, y0, x1, y1) => { c.strokeStyle = 'rgba(0,0,0,.85)'; c.lineWidth = 7; c.beginPath(); c.moveTo(X(x0), S(y0)); c.lineTo(X(x1), S(y1)); c.stroke(); c.strokeStyle = 'rgba(255,248,230,.1)'; c.lineWidth = 2; c.beginPath(); c.moveTo(X(x0) + 4, S(y0) + 4); c.lineTo(X(x1) + 4, S(y1) + 4); c.stroke(); chips(c, X(x0), S(y0), X(x1), S(y1), 26) }
  seam(-0.354, 0, -0.354, PH); seam(0.336, 0, 0.336, PH); seam(-0.354, 0.294, 0.336, 0.294); seam(-0.08, 0.294, -0.08, PH); seam(0.08, 0.294, 0.08, PH)
  for (const x of [-0.345, -0.27, -0.09, -0.07, 0.07, 0.09, 0.2, 0.327]) screw(c, X(x), S(0.303), 15)
  for (const x of [-0.362, 0.344]) for (const y of [0.02, 0.15, 0.285, 0.4]) screw(c, X(x), S(y), 15)

  for (const g of GAUGES) dial(c, g)
  for (const [x, l] of [[0.232, 'L'], [0.298, 'R']]) engrave(c, l, X(x), S(0.0185), 34)

  // triple display: three drum windows in one case
  {
    const { x, y, w, h, win, ww, wh } = TDI
    plate(c, X(x - w / 2), S(y - h / 2), S(w), S(h), 36)
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) screw(c, X(x + sx * (w / 2 - 0.007)), S(y + sy * (h / 2 - 0.0065)), 14)
    win.forEach((dy, i) => {
      c.fillStyle = '#000'; c.fillRect(X(x - ww / 2) - 8, S(y + dy - wh / 2) - 8, S(ww) + 16, S(wh) + 16)
      c.strokeStyle = '#44433f'; c.lineWidth = 5; c.strokeRect(X(x - ww / 2) - 8, S(y + dy - wh / 2) - 8, S(ww) + 16, S(wh) + 16)
      engrave(c, ['KEAS, KNOTS', 'ALTITUDE, FEET', 'MACH'][i], X(x), S(y + dy - wh / 2 - 0.0062), 32, { weight: 0.1 })
    })
  }
  // attitude indicator: case, aperture (cut through to the ball), bank scale
  {
    const cx = X(ADI.x), cy = S(ADI.y), r = S(ADI.r), f = r * 1.1
    plate(c, cx - f, cy - f, 2 * f, 2 * f, 46)
    for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) screw(c, cx + a * f * 0.88, cy + b * f * 0.88, 19)
    c.fillStyle = BLK; c.beginPath(); c.arc(cx, cy, r, 0, 7); c.fill()
    for (const d of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) for (const o of [0, 180]) {
      if (o && d % 30) continue
      const a = (d + o) * D, L = d % 30 ? 0.05 : 0.09; c.strokeStyle = INK; c.lineWidth = d % 30 ? 5 : 9
      c.beginPath(); c.moveTo(cx + Math.sin(a) * r * 0.97, cy - Math.cos(a) * r * 0.97); c.lineTo(cx + Math.sin(a) * r * (0.97 - L), cy - Math.cos(a) * r * (0.97 - L)); c.stroke()
    }
    c.save(); c.globalCompositeOperation = 'destination-out'; c.beginPath(); c.arc(cx, cy, r * 0.86, 0, 7); c.fill(); c.restore()
  }
  // horizontal situation indicator: case; the card is a turning disc
  {
    const cx = X(HSI.x), cy = S(HSI.y), r = S(HSI.r), f = S(0.0695)
    plate(c, cx - f, cy - f, 2 * f, 2 * f - 30, 46)
    c.fillStyle = BLK; c.beginPath(); c.arc(cx, cy, r, 0, 7); c.fill()
    engrave(c, 'NM', cx - f + 70, cy - f + 27, 27); engrave(c, 'BRG °T', cx + f - 72, cy - f + 27, 27)
    for (const [x, s] of [[-1, 'HDG'], [1, 'CRS']]) engrave(c, s, cx + x * f * 0.86, cy + f * 0.68, 26)
  }
  // annunciator case
  plate(c, X(ANN.x - ANN.w / 2) - 14, S(ANN.y - ANN.h / 2) - 14, S(ANN.w) + 28, S(ANN.h) + 28, 14, '#060606')
  // gear, chute, lower-left
  c.lineCap = 'round'
  plate(c, X(-0.47), S(0.147), S(0.108), S(0.142), 20, '#141516')
  engrave(c, 'LANDING GEAR', X(-0.416), S(0.156), 30); engrave(c, 'UP', X(-0.386), S(0.1745), 30); engrave(c, 'DOWN', X(-0.387), S(0.277), 30)
  c.fillStyle = '#050505'; c.beginPath(); c.roundRect(X(-0.3905), S(0.184), S(0.009), S(0.083), 18); c.fill()
  engrave(c, 'DRAG CHUTE', X(-0.44), S(0.232), 28); engrave(c, 'PULL', X(-0.44), S(0.279), 27, { col: INK2 })
  // lower row: knobs and switches (geometry sits on these)
  const knobScale = (x, y, r, labs, title) => {
    engrave(c, title, X(x), S(y + r + 0.0155), 32)
    labs.forEach((l, i) => { const a = (-130 + 260 * i / (labs.length - 1)) * D; engrave(c, l, X(x) + Math.sin(a) * S(r + 0.0065), S(y) - Math.cos(a) * S(r + 0.0065), 27); c.strokeStyle = INK; c.lineWidth = 5; c.beginPath(); c.moveTo(X(x) + Math.sin(a) * S(r - 0.0005), S(y) - Math.cos(a) * S(r - 0.0005)); c.lineTo(X(x) + Math.sin(a) * S(r + 0.002), S(y) - Math.cos(a) * S(r + 0.002)); c.stroke() })
  }
  KNOBS.forEach(k => knobScale(k.x, k.y, k.r + 0.004, k.labs, k.title))
  SWITCHES.forEach(s => { engrave(c, s.up, X(s.x), S(s.y - 0.0165), 28); engrave(c, s.dn, X(s.x), S(s.y + 0.0165), 28, { col: INK2 }) })
  // chart projector screen between the knees
  plate(c, X(-0.068), S(0.312), S(0.136), S(0.17), 30, '#0f1010')
  c.fillStyle = '#2b2f2c'; c.fillRect(X(-0.056), S(0.324), S(0.112), S(0.146)); c.strokeStyle = 'rgba(190,200,185,.13)'; c.lineWidth = 3
  for (let i = 1; i < 6; i++) { c.beginPath(); c.moveTo(X(-0.056), S(0.324 + i * 0.0243)); c.lineTo(X(0.056), S(0.324 + i * 0.0243)); c.stroke(); c.beginPath(); c.moveTo(X(-0.056 + i * 0.0187), S(0.324)); c.lineTo(X(-0.056 + i * 0.0187), S(0.47)); c.stroke() }
  // red low-vis stencil, black-and-white data plate, dymo strip
  engrave(c, 'EJECTION SEAT ARMED IN FLIGHT', X(0.41), S(0.318), 34, { col: RED, font: F_TEXT, weight: 0.02 })
  c.fillStyle = '#c9c4b2'; c.fillRect(X(0.348), S(0.334), S(0.122), S(0.028)); engrave(c, 'LIMIT  M 3.3   450 KEAS\nCIT 427 °C   2.5 G', X(0.409), S(0.3482), 36, { col: '#17140f', weight: 0.05 })
  chips(c, X(-0.07), S(0.31), X(0.07), S(0.31), 30); chips(c, X(-0.47), S(0.147), X(-0.36), S(0.147), 14)
  // contact shadow under the coaming and in the footwell
  let g = c.createLinearGradient(0, 0, 0, S(0.05)); g.addColorStop(0, 'rgba(0,0,0,.75)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.globalCompositeOperation = 'source-atop'; c.fillStyle = g; c.fillRect(0, 0, 4096, S(0.05))
  g = c.createLinearGradient(0, S(0.36), 0, S(PH)); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.6)'); c.fillStyle = g; c.fillRect(0, S(0.36), 4096, S(0.13)); c.globalCompositeOperation = 'source-over'
  return texture(cv, 8)
}
export const KNOBS = [
  { x: -0.318, y: 0.334, r: 0.014, labs: ['AUTO', '1.4', '2.4', '3.2'], title: 'SPIKE L', a: -130 }, { x: -0.252, y: 0.334, r: 0.014, labs: ['AUTO', '1.4', '2.4', '3.2'], title: 'SPIKE R', a: -130 },
  { x: -0.186, y: 0.334, r: 0.014, labs: ['AUTO', '0', '50', '100'], title: 'BYPASS L', a: -130 }, { x: -0.12, y: 0.334, r: 0.014, labs: ['AUTO', '0', '50', '100'], title: 'BYPASS R', a: -130 },
  { x: 0.122, y: 0.334, r: 0.016, labs: ['NAV', 'ILS', 'TCN', 'ANS'], title: 'DISPLAY', a: -43 }, { x: -0.418, y: 0.33, r: 0.016, labs: ['OFF', 'DIM', 'BRT'], title: 'FLOODS', a: 60 }
]
export const SWITCHES = [
  { x: -0.318, y: 0.405, up: 'RESTART L', dn: 'OFF', on: 0 }, { x: -0.252, y: 0.405, up: 'RESTART R', dn: 'OFF', on: 0 }, { x: -0.186, y: 0.405, up: 'DERICH', dn: 'REARM', on: 1 }, { x: -0.12, y: 0.405, up: 'PUSHER', dn: 'SHAKER', on: 1 },
  { x: 0.18, y: 0.334, up: 'NORMAL', dn: 'TACAN', on: 1 }, { x: 0.232, y: 0.334, up: 'IGV L', dn: 'LOCK', on: 1 }, { x: 0.298, y: 0.334, up: 'IGV R', dn: 'LOCK', on: 1 },
  { x: 0.122, y: 0.405, up: 'PRIMARY', dn: 'ALTN', on: 1 }, { x: 0.18, y: 0.405, up: 'PURGE', dn: 'OFF', on: 0 }, { x: 0.232, y: 0.405, up: 'FWD XFER', dn: 'OFF', on: 0 }, { x: 0.298, y: 0.405, up: 'AFT XFER', dn: 'OFF', on: 0 },
  { x: -0.455, y: 0.39, up: 'ANTISKID', dn: 'OFF', on: 1 }, { x: -0.39, y: 0.39, up: 'TAXI LT', dn: 'OFF', on: 0 }, { x: 0.375, y: 0.405, up: 'DUMP', dn: 'NORM', on: 0 }, { x: 0.44, y: 0.405, up: 'EMER', dn: 'NORM', on: 0 }
]
function texture(cv, aniso = 8) {
  const t = new CanvasTexture(cv); t.colorSpace = SRGBColorSpace; t.anisotropy = aniso; t.generateMipmaps = true; t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter
  return t
}

// attitude ball, equirectangular. u=0.5 faces the pilot; v up = nose up.
export function ballSheet() {
  const cv = document.createElement('canvas'); cv.width = 2048; cv.height = 1024
  const c = cv.getContext('2d'), W = 2048, H = 1024, y = p => H / 2 - p / 180 * H, x = l => W / 2 + l / 360 * W
  c.fillStyle = '#8f918c'; c.fillRect(0, 0, W, H / 2); c.fillStyle = '#0c0c0d'; c.fillRect(0, H / 2, W, H / 2)
  c.strokeStyle = 'rgba(233,230,218,.5)'; c.lineWidth = 3
  for (let l = -180; l < 180; l += 15) { c.beginPath(); c.moveTo(x(l), y(0)); c.lineTo(x(l), y(-88)); c.stroke() }
  c.fillStyle = INK; c.fillRect(0, H / 2 - 5, W, 10)
  for (let l = -180; l < 180; l += 90) for (let p = -80; p <= 80; p += 5) {
    if (!p) continue
    const k = 1 / Math.max(0.2, Math.cos(p * D)), w = (p % 30 === 0 ? 17 : p % 10 === 0 ? 10 : 5) * k, col = p > 0 ? '#0c0c0d' : INK
    c.fillStyle = col; c.fillRect(x(l - w), y(p) - 2.5, x(l + w) - x(l - w), 5)
    if (p % 10 === 0) for (const s of [-1, 1]) { c.save(); c.translate(x(l + s * (w + 6 * k)), y(p)); c.scale(k, 1); engrave(c, String(Math.abs(p)), 0, 0, 36, { col, weight: 0.1 }); c.restore() }
  }
  return texture(cv, 4)
}
export function cardSheet() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 1024
  const c = cv.getContext('2d'), r = 512
  c.clearRect(0, 0, 1024, 1024); c.translate(r, r); c.fillStyle = '#0d0d0e'; c.beginPath(); c.arc(0, 0, r, 0, 7); c.fill()
  for (let d = 0; d < 360; d += 5) {
    c.save(); c.rotate(d * D); c.fillStyle = INK; const L = d % 10 ? 26 : 46; c.fillRect(-(d % 10 ? 2.5 : 4), -r * 0.965, d % 10 ? 5 : 8, L)
    if (d % 30 === 0) { c.translate(0, -r * 0.8); engrave(c, { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[d] ?? String(d / 10), 0, 0, d % 90 ? 78 : 92, { weight: 0.1 }) }
    c.restore()
  }
  c.strokeStyle = 'rgba(233,230,218,.35)'; c.lineWidth = 4; c.beginPath(); c.arc(0, 0, r * 0.62, 0, 7); c.stroke()
  return texture(cv, 8)
}

// ---- live sheet
export class LiveSheet {
  constructor() {
    this.cv = document.createElement('canvas'); this.cv.width = 1024; this.cv.height = 1024
    this.c = this.cv.getContext('2d'); this.c.fillStyle = '#000'; this.c.fillRect(0, 0, 1024, 1024)
    this.slots = {}; this.x = 0; this.y = 0; this.row = 0; this.last = {}
    this.tex = new CanvasTexture(this.cv); this.tex.colorSpace = SRGBColorSpace; this.tex.anisotropy = 4
    this.dirty = true
  }
  slot(id, w, h) { // px
    if (this.x + w > 1024) { this.x = 0; this.y += this.row + 6; this.row = 0 }
    const s = { x: this.x, y: this.y, w, h }; this.x += w + 6; this.row = Math.max(this.row, h); this.slots[id] = s
    return [s.x / 1024, 1 - (s.y + h) / 1024, (s.x + w) / 1024, 1 - s.y / 1024]
  }
  // drum counter: digits on separate wheels, the last wheel in grey like the real ones
  drum(id, str, { size = 0.8, dim = 0, col = INK } = {}) {
    if (this.last[id] === str) return
    this.last[id] = str; this.dirty = true
    const s = this.slots[id], c = this.c, n = str.length, dot = str.includes('.') ? 0.55 : 0, dw = s.w / (n - dot)
    let px = s.x
    c.fillStyle = '#030303'; c.fillRect(s.x, s.y, s.w, s.h)
    for (let i = 0; i < n; i++) {
      const ch = str[i], x = px; px += ch === '.' ? dw * (1 - dot) : dw
      if (ch === '.' || ch === ' ') { if (ch === '.') { c.fillStyle = col; c.beginPath(); c.arc(x + dw * (1 - dot) / 2, s.y + s.h * 0.78, s.h * 0.055, 0, 7); c.fill() } continue }
      const g = c.createLinearGradient(0, s.y, 0, s.y + s.h); g.addColorStop(0, '#000'); g.addColorStop(0.3, '#151515'); g.addColorStop(0.7, '#151515'); g.addColorStop(1, '#000')
      c.fillStyle = g; c.fillRect(x + 1.5, s.y, dw - 3, s.h)
      c.font = `600 ${s.h * size * 1.18}px ${F_TEXT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = i >= n - dim ? '#9b988d' : col; c.fillText(ch, x + dw / 2, s.y + s.h * 0.54)
    }
  }
  lamp(i, on, cols, rows) {
    const id = 'l' + i
    if (this.last[id] === on) return
    this.last[id] = on; this.dirty = true
    const s = this.slots.ann, c = this.c, w = s.w / cols, h = s.h / rows, x = s.x + (i % cols) * w, y = s.y + Math.floor(i / cols) * h, [t, k] = LAMPS[i]
    c.fillStyle = '#000'; c.fillRect(x, y, w, h)
    c.fillStyle = on ? { r: '#c22417', a: '#d98a1e', g: '#4f8f45' }[k] : '#141312'; c.beginPath(); c.roundRect(x + 4, y + 4, w - 8, h - 8, 5); c.fill()
    const ws = t.split(' '), two = ws.length > 1, sz = two ? h * 0.36 : h * (t.length > 7 ? 0.3 : 0.36)
    engrave(c, two ? ws.join('\n') : t, x + w / 2, y + h / 2, sz, { col: on ? (k === 'r' ? '#fff2e6' : '#120a02') : '#4f4c45', weight: 0.11 })
  }
  flush() { if (this.dirty) { this.dirty = false; this.tex.needsUpdate = true } }
}

// console controls: shared by the artwork and the switch geometry. z in the eye frame, metres.
const CT = ['PITCH', 'ROLL', 'YAW', 'UHF', 'GUARD', 'SQUELCH', 'IFF', 'MODE 3', 'IDENT', 'SAS A', 'SAS B', 'SAS M', 'FACE HEAT', 'SUIT', 'VENT', 'PANEL', 'FLOOD', 'NAV LT', 'GEN L', 'GEN R', 'BATT', 'BAY AIR', 'CKPT', 'DEFOG', 'OXY 1', 'OXY 2', 'EMER', 'PITOT', 'WSHLD', 'INLET', 'CABIN', 'DUMP', 'RAM AIR']
export const CON = { y: -0.41, z0: -0.47, z1: 0.4, x0: 0.27, w: 0.22 }
export const CONSOLE = (() => {
  const out = []; let k = 0
  for (const [s, z0, rows] of [[-1, -0.03, 4], [1, -0.4, 7]]) for (let r = 0; r < rows; r++) for (let i = 0; i < 3; i++) out.push({ s, x: 0.32 + i * 0.06, z: z0 + r * 0.112, knob: (r * 3 + i) % 5 === 1, on: (r + i * 2) % 3 !== 0, label: CT[k++ % CT.length] })
  return out
})()
export function consoleSheet() {
  // 1024x2048: left half = left console, right half = right console. v down = aft.
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 2048
  const c = cv.getContext('2d'), Y = z => (z - CON.z0) / (CON.z1 - CON.z0) * 2048, X = (s, x) => s < 0 ? (1 - (x - CON.x0) / CON.w) * 512 : 512 + (x - CON.x0) / CON.w * 512
  paintMetal(c, 1024, 2048, '#1b1c1d', 0.8)
  const pnl = (x, y, w, h) => { plate(c, x, y, w, h, 10, '#161718'); for (const [a, b] of [[16, 16], [w - 16, 16], [16, h - 16], [w - 16, h - 16]]) screw(c, x + a, y + b, 8) }
  const T = Y(-0.03) - 134
  pnl(14, 12, 484, T - 18)
  for (let r = 0; r < 4; r++) pnl(14, T + r * 263.6, 484, 256)
  for (let r = 0; r < 7; r++) pnl(526, Y(-0.4) - 134 + r * 263.6, 484, 256)
  for (const o of CONSOLE) {
    const x = X(o.s, o.x), y = Y(o.z); engrave(c, o.label, x, y - 74, 19)
    if (o.knob) for (let i = 0; i < 5; i++) { const a = (-120 + i * 60) * D; c.strokeStyle = INK; c.lineWidth = 3; c.beginPath(); c.moveTo(x + Math.sin(a) * 38, y - Math.cos(a) * 38); c.lineTo(x + Math.sin(a) * 48, y - Math.cos(a) * 48); c.stroke() }
    else engrave(c, 'OFF', x, y + 62, 17, { col: INK2 })
  }
  // throttle quadrant: slots under the levers, stops engraved between
  const sl = [X(-1, 0.4085), X(-1, 0.3525)], y0 = Y(-0.46), y1 = Y(-0.26)
  c.fillStyle = '#040404'; for (const x of sl) c.fillRect(x - 9, y0, 18, y1 - y0)
  const mid = (sl[0] + sl[1]) / 2; [['MAX', 0.03], ['MIL', 0.24], ['IDLE', 0.92]].forEach(([t, k]) => engrave(c, t, mid, y0 + (y1 - y0) * k, 21))
  engrave(c, 'L', sl[0], y1 + 26, 21); engrave(c, 'R', sl[1], y1 + 26, 21); engrave(c, 'THROTTLES', mid, y1 + 62, 21)
  return texture(cv, 4)
}
