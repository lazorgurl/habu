// World chart. Coastline, lakes and borders from Natural Earth (public domain), simplified and packed into public/ui/world.bin (int16, 1/180 deg).
import { clamp, NM } from './util.js'
import { F_ENGRAVED, F_TEXT } from './fonts.js'
import { PLAN_GLYPH } from './drawing.js'
import { DEG } from '../core/geo.js'

let layers = null
export const worldReady = fetch(`${import.meta.env?.BASE_URL ?? './'}ui/world.bin`).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer() }).then(buf => {
  const a = new Int16Array(buf)
  let p = 0
  const out = [], n = a[p++]
  for (let i = 0; i < n; i++) {
    const lines = a[p++], lens = a.subarray(p, p += lines)
    out.push(Array.from(lens, len => {
      const pts = new Float32Array(len * 2)
      let x0 = 999, x1 = -999, y0 = 999, y1 = -999
      for (let k = 0; k < len; k++) {
        const x = pts[k * 2] = a[p++] / 180, y = pts[k * 2 + 1] = a[p++] / 180
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y
      }
      return { pts, x0, x1, y0, y1 }
    }))
  }
  layers = { land: out[0], lakes: out[1], borders: out[2], states: out[3] }
}).catch(e => console.warn('world chart data unavailable', e))

export const THEMES = {
  vellum: { sea: '#c2bda9', land: '#ded6c0', coast: '#2c2822', border: 'rgba(44,40,34,.45)', state: 'rgba(44,40,34,.22)', grid: 'rgba(44,40,34,.2)', text: '#2c2822', track: '#b02a20', rwy: '#2c2822', me: '#b02a20', halo: '#ded6c0' },
  lamp: { sea: '#7d5a33', land: '#a87f4c', coast: '#1c1108', border: 'rgba(28,17,8,.5)', state: 'rgba(28,17,8,.25)', grid: 'rgba(28,17,8,.25)', text: '#1c1108', track: '#5e0f08', rwy: '#1c1108', me: '#5e0f08', halo: '#a87f4c' },
  panel: { sea: '#0d0f10', land: '#2b2d2c', coast: '#9b988b', border: 'rgba(236,230,214,.25)', state: 'rgba(236,230,214,.14)', grid: 'rgba(236,230,214,.1)', text: '#ece6d6', track: '#ffb24a', rwy: '#ece6d6', me: '#ffffff', halo: '#0d0f10' }
}

export function createTrack(max = 2400) {
  const pts = []          // [lat, lon] pairs, decimated as they accumulate
  let step = 1500
  return {
    pts,
    clear() { pts.length = 0; step = 1500 },
    push(lat, lon) {
      const l = pts.at(-1)
      if (l) {
        const d = Math.hypot(lat - l[0], (lon - l[1]) * Math.cos(lat * DEG)) * 111320
        if (d < step) return
        if (d > 80000 && Math.abs(lon - l[1]) < 300) pts.length = 0 // teleport: a new line
      }
      pts.push([lat, lon])
      if (pts.length > max) { for (let i = 1; i < pts.length; i++) pts.splice(i, 1); step *= 2 }
    }
  }
}

// v: { lat, lon, ppd (px per degree of latitude) }
export function drawMap(c, W, H, v, o) {
  const T = o.theme, s = o.u ?? 1
  const cs = v.ppd < 6 ? 0.82 : v.ppd > 24 ? Math.max(0.12, Math.cos(v.lat * DEG)) : 0.82 + (Math.max(0.12, Math.cos(v.lat * DEG)) - 0.82) * (v.ppd - 6) / 18
  const kx = v.ppd * cs, ky = v.ppd
  const X = lon => W / 2 + (lon - v.lon) * kx, Y = lat => H / 2 - (lat - v.lat) * ky
  const wLon = W / 2 / kx, wLat = H / 2 / ky
  c.fillStyle = T.sea; c.fillRect(0, 0, W, H)
  const each = (list, fn) => {
    for (const off of [-360, 0, 360]) for (const l of list) {
      if (l.x1 + off < v.lon - wLon || l.x0 + off > v.lon + wLon || l.y1 < v.lat - wLat || l.y0 > v.lat + wLat) continue
      fn(l, off)
    }
  }
  const trace = (l, off) => {
    const p = l.pts
    let lx = NaN, ly = NaN
    for (let i = 0; i < p.length; i += 2) {
      const x = X(p[i] + off), y = Y(p[i + 1])
      if (i && i < p.length - 2 && Math.abs(x - lx) + Math.abs(y - ly) < 0.7) continue
      i ? c.lineTo(x, y) : c.moveTo(x, y); lx = x; ly = y
    }
  }
  if (layers) {
    const fillLayer = (list, fill, stroke, lw) => { c.beginPath(); each(list, trace); c.fillStyle = fill; c.fill('evenodd'); if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw; c.stroke() } }
    const lineLayer = (list, stroke, lw) => { c.beginPath(); each(list, trace); c.strokeStyle = stroke; c.lineWidth = lw; c.stroke() }
    c.lineJoin = 'round'
    fillLayer(layers.land, T.land, T.coast, (v.ppd > 20 ? 1.3 : 0.8) * s)
    fillLayer(layers.lakes, T.sea, v.ppd > 14 ? T.coast : null, 0.7 * s)
    if (v.ppd > 7) { c.setLineDash([5 * s, 3 * s]); lineLayer(layers.borders, T.border, s); c.setLineDash([]) }
    if (v.ppd > 12) lineLayer(layers.states, T.state, s)
  }
  // graticule
  const stepD = [30, 15, 10, 5, 2, 1, 0.5].find(d => d * ky < 210 * s && d * ky > 60 * s) ?? (v.ppd > 100 ? 0.5 : 30)
  c.strokeStyle = T.grid; c.lineWidth = s; c.beginPath()
  const gx0 = Math.ceil((v.lon - wLon) / stepD) * stepD, gy0 = Math.ceil((v.lat - wLat) / stepD) * stepD
  for (let g = gx0; g <= v.lon + wLon; g += stepD) { c.moveTo(X(g), 0); c.lineTo(X(g), H) }
  for (let g = gy0; g <= v.lat + wLat; g += stepD) if (g >= -90 && g <= 90) { c.moveTo(0, Y(g)); c.lineTo(W, Y(g)) }
  c.stroke()
  if (o.labels) {
    c.fillStyle = T.text; c.globalAlpha = 0.7; c.font = `${11 * s}px ${F_ENGRAVED}`; c.textBaseline = 'alphabetic'
    const f = (d, p, n) => `${+Math.abs(d).toFixed(1)}°${d === 0 ? '' : d > 0 ? p : n}`
    c.textAlign = 'left'
    for (let g = gx0; g <= v.lon + wLon; g += stepD) { const l = ((g + 540) % 360) - 180; c.fillText(f(l, 'E', 'W'), X(g) + 4 * s, H - 7 * s) }
    for (let g = gy0; g <= v.lat + wLat; g += stepD) if (g > -90 && g < 90 && Y(g) < H - 30 * s) c.fillText(f(g, 'N', 'S'), 7 * s, Y(g) - 4 * s)
    c.globalAlpha = 1
  }
  // flown track
  if (o.track?.length > 1 || (o.track?.length && o.me)) {
    c.strokeStyle = T.track; c.lineWidth = 2 * s; c.beginPath()
    let pl = null
    const pts = o.me ? [...o.track, [o.me.lat, o.me.lon]] : o.track
    for (const [la, lo] of pts) {
      const w = lo + Math.round((v.lon - lo) / 360) * 360
      pl != null && Math.abs(w - pl) < 180 ? c.lineTo(X(w), Y(la)) : c.moveTo(X(w), Y(la)); pl = w
    }
    c.stroke()
  }
  // runways: true-heading strips once they are long enough to see
  for (const r of o.runways ?? []) {
    const lo = r.lon + Math.round((v.lon - r.lon) / 360) * 360, x = X(lo), y = Y(r.lat)
    if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue
    const len = Math.max(9 * s, (r.length ?? 3000) / 111320 * ky), a = (r.heading ?? 0) * DEG
    c.strokeStyle = T.rwy; c.lineWidth = 3 * s; c.lineCap = 'butt'; c.beginPath()
    c.moveTo(x - Math.sin(a) * len / 2, y + Math.cos(a) * len / 2); c.lineTo(x + Math.sin(a) * len / 2, y - Math.cos(a) * len / 2); c.stroke()
    if (o.approach === r) {
      c.setLineDash([4 * s, 4 * s]); c.lineWidth = s; c.beginPath(); const L = 10 * NM / 111320 * ky
      c.moveTo(x - Math.sin(a) * len / 2, y + Math.cos(a) * len / 2); c.lineTo(x - Math.sin(a) * L, y + Math.cos(a) * L); c.stroke(); c.setLineDash([])
    }
  }
  // stations (selectable)
  const placed = []
  o.stations?.forEach((st, i) => {
    const sel = i === o.selected
    const lo = st.lon + Math.round((v.lon - st.lon) / 360) * 360, x = X(lo), y = Y(st.lat)
    if (x < 0 || y < 0 || x > W || y > H) return
    c.strokeStyle = c.fillStyle = sel ? T.track : T.text; c.lineWidth = (sel ? 2.4 : 1.4) * s
    if (sel) {
      const r = 15 * s; c.beginPath(); c.arc(x, y, r, 0, 7)
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { c.moveTo(x + dx * r, y + dy * r); c.lineTo(x + dx * r * 1.8, y + dy * r * 1.8) }
      c.stroke()
    }
    c.beginPath(); c.moveTo(x, y - 5 * s); c.lineTo(x + 4.5 * s, y + 3.5 * s); c.lineTo(x - 4.5 * s, y + 3.5 * s); c.closePath(); sel ? c.fill() : c.stroke()
    placed.push({ st, x, y, sel })
  })
  if (placed.length) {
    placed.sort((a, b) => b.sel - a.sel)
    const boxes = []
    c.textBaseline = 'middle'; c.lineJoin = 'round'
    for (const { st, x, y, sel } of placed) {
      c.font = `${sel ? 700 : 600} ${(sel ? 18 : 14) * s}px ${F_TEXT}`
      const w = c.measureText(st.short ?? st.name).width, bx = x + (sel ? 30 : 9) * s, h = 16 * s
      if (!sel && boxes.some(b => bx < b[2] && bx + w > b[0] && y - h / 2 < b[3] && y + h / 2 > b[1])) continue
      boxes.push([bx, y - h / 2, bx + w, y + h / 2])
      c.textAlign = 'left'; c.strokeStyle = T.halo; c.lineWidth = 4 * s; c.strokeText(st.short ?? st.name, bx, y); c.fillStyle = sel ? T.track : T.text; c.fillText(st.short ?? st.name, bx, y)
    }
  }
  if (o.me) {
    const lo = o.me.lon + Math.round((v.lon - o.me.lon) / 360) * 360, x = X(lo), y = Y(o.me.lat)
    if (x > -20 && y > -20 && x < W + 20 && y < H + 20) {
      c.save(); c.translate(x, y); c.rotate(o.me.heading * DEG)
      const k = 11 * s; c.beginPath(); PLAN_GLYPH.forEach(([px, py], i) => i ? c.lineTo(px * k, py * k) : c.moveTo(px * k, py * k)); c.closePath()
      c.strokeStyle = T.halo; c.lineWidth = 3 * s; c.stroke(); c.fillStyle = T.me; c.fill(); c.restore()
    }
  }
}

// scale bar in nautical miles: returns { nm, px }
export function scaleBar(ppd, target) {
  const nmPx = ppd / 60
  const nm = [5, 10, 20, 50, 100, 200, 500, 1000, 2000].find(n => n * nmPx > target * 0.5) ?? 5000
  return { nm, px: nm * nmPx }
}

const hi = { altitude: 24400, speed: 945 }, lo = { altitude: 5500, speed: 250 }
export const PLACES = [
  { name: 'Grand Canyon', note: 'South Rim to Marble Canyon', lat: 36.02, lon: -112.35, heading: 65, ...lo },
  { name: 'San Francisco Bay', note: 'Inbound over the Golden Gate', lat: 37.72, lon: -122.85, heading: 75, ...lo },
  { name: 'Mount Rainier', note: 'Cascade volcanoes', lat: 46.62, lon: -121.95, heading: 25, ...lo, altitude: 6500 },
  { name: 'Mojave, at speed', short: 'Mojave', note: 'Mach 3.2 at 80,000 ft', lat: 34.9, lon: -116.4, heading: 285, ...hi },
  { name: 'Manhattan', note: 'Up the Hudson', lat: 40.52, lon: -74.08, heading: 15, ...lo, altitude: 3500 },
  { name: 'Florida, at speed', short: 'Florida', note: 'Mach 3.2 at 80,000 ft', lat: 29.6, lon: -82.6, heading: 135, ...hi },
  { name: 'Okinawa', note: 'East China Sea track, Mach 3.2', lat: 26.1, lon: 126.4, heading: 60, ...hi },
  { name: 'Mount Fuji', note: 'Low sun suits it', lat: 35.12, lon: 138.62, heading: 20, ...lo, altitude: 5000 },
  { name: 'Everest', note: 'Along the Himalaya', lat: 27.72, lon: 86.55, heading: 48, altitude: 10500, speed: 270 },
  { name: 'Matterhorn', note: 'Western Alps', lat: 45.8, lon: 7.4, heading: 45, ...lo, altitude: 6000 },
  { name: 'North Cape', note: 'Barents Sea track, Mach 3.2', lat: 70.6, lon: 22.5, heading: 70, ...hi },
  { name: 'East Anglia', note: 'Over the Mildenhall detachment', lat: 52.2, lon: 0.1, heading: 60, ...lo }
]
export const zoomSteps = [3.6, 8, 20, 55, 140]
export const zoomAt = z => { const i = Math.floor(clamp(z, 0, zoomSteps.length - 1)), f = z - i; return zoomSteps[i] * Math.pow((zoomSteps[i + 1] ?? zoomSteps[i]) / zoomSteps[i], f) }
