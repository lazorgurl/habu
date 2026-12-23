// Runway geometry, ILS-style deviations, and the guided sortie.
import { A, DEG, E2, ecefToGeodetic, enuBasis, geodeticToECEF, greatCircle } from '../core/geo.js'
import { Vector3 } from 'three'

export const GLIDE = 3 * DEG
const AIM = 330                                             // glideslope origin past the threshold, m
const wrap180 = d => ((d + 540) % 360 + 360) % 360 - 180

export function createNav(runways = []) {
  const ends = []
  for (const r of runways) {
    const L = r.length ?? 3000, W = r.width ?? 46, elevation = r.elevation ?? 0
    const thr = r.threshold ?? offset(r.lat, r.lon, r.heading + 180, L / 2)
    const twin = runways.find(o => o !== r && o.airport === r.airport && Math.abs(Math.abs(wrap180(o.heading - r.heading)) - 180) < 4 && greatCircle(o.lat, o.lon, r.lat, r.lon).distance < 900 && Math.abs((o.length ?? L) - L) < 50 && centreGap(o, r) < W)
    // Real runways slope: the two ends' elevations define the surface between them.
    const slope = twin ? ((twin.elevation ?? elevation) - elevation) / L : 0
    const base = { runway: r, length: L, width: W, elevation, slope, airport: r.airport ?? r.name ?? r.id }
    ends.push(end(base, thr, r.heading, idFor(r.id, r.heading, false)))
    if (!twin) {
      const far = offset(thr.lat, thr.lon, r.heading, L)
      ends.push(end(base, far, (r.heading + 180) % 360, idFor(r.id, r.heading + 180, true)))
    }
  }
  const nav = {
    runway: null, id: '', airport: '', name: '', runwayHeading: 0, elevation: 0, length: 0, lat: 0, lon: 0,
    distance: Infinity, bearing: 0, relativeBearing: 0, along: 0, cross: 0, height: 0, onRunway: false,
    ils: false, loc: 0, gs: 0, locDeg: 0, gsDeg: 0,         // locDeg + = aircraft right of centreline, gsDeg + = above path
    localizer: 0, glideslope: 0,                            // fly-to needles, -1..1 full scale (2.5 deg / 0.7 deg)
    approachKeas: 175, course: 0, hint: ''
  }
  return { nav, ends, locked: null, current: null, countdown: 0, update(b, headingDeg) { update(this, b, headingDeg) }, runwayUnder: b => runwayUnder(ends, b) }
}

function idFor(id, heading, reciprocal) {
  if (!reciprocal) return String(id ?? '')
  const m = /(\d{1,2})([LRC]?)(?!.*\d)/.exec(String(id ?? ''))
  const n = String(Math.round(((heading % 360) + 360) % 360 / 10) || 36).padStart(2, '0')
  return m ? String(id).slice(0, m.index) + n + ({ L: 'R', R: 'L', C: 'C' }[m[2]] ?? '') : `${id} ${n}`
}
function offset(lat, lon, hdg, d) {
  const p = geodeticToECEF(lat, lon, 0), { e, n } = enuBasis(lat, lon)
  return ecefToGeodetic(p.addScaledVector(e, Math.sin(hdg * DEG) * d).addScaledVector(n, Math.cos(hdg * DEG) * d))
}
function end(base, thr, heading, id) {
  const p = geodeticToECEF(thr.lat, thr.lon, base.elevation), { e, n, u } = enuBasis(thr.lat, thr.lon), h = heading * DEG
  const f = new Vector3().addScaledVector(e, Math.sin(h)).addScaledVector(n, Math.cos(h)), r = new Vector3().crossVectors(f, u)
  return { ...base, id, heading, lat: thr.lat, lon: thr.lon, px: p.x, py: p.y, pz: p.z, fx: f.x, fy: f.y, fz: f.z, rx: r.x, ry: r.y, rz: r.z, distance: 0, bearing: 0 }
}
// Sideways distance between the centre points of two opposite runway entries: tells 09L/27R from 09R/27L.
function centreGap(a, b) { const g = greatCircle(a.lat, a.lon, b.lat, b.lon); return Math.abs(Math.sin((g.bearing - b.heading) * DEG)) * g.distance }
export const surfaceOf = (e, along) => e.elevation + e.slope * Math.max(-100, Math.min(e.length + 100, along))
export const alongOf = (e, b) => (b.x - e.px) * e.fx + (b.y - e.py) * e.fy + (b.z - e.pz) * e.fz
export const crossOf = (e, b) => (b.x - e.px) * e.rx + (b.y - e.py) * e.ry + (b.z - e.pz) * e.rz

function runwayUnder(ends, b) {
  for (const e of ends) {
    const dx = b.x - e.px, dy = b.y - e.py, dz = b.z - e.pz
    if (dx * dx + dy * dy + dz * dz > (e.length + 4000) ** 2) continue
    const a = alongOf(e, b)
    if (a > -80 && a < e.length + 80 && Math.abs(crossOf(e, b)) < e.width / 2 + 12) return e
  }
  return null
}

// Cheap spherical distance (km-scale accuracy is enough to rank), exact great circle for the winner.
function update(self, b, headingDeg) {
  const { ends, nav } = self
  if (!ends.length) return
  if (--self.countdown <= 0 || !self.current) {
    self.countdown = 10
    let best = self.locked, score = Infinity
    if (!best) for (const e of ends) {
      const d = Math.hypot(b.x - e.px, b.y - e.py, b.z - e.pz)
      if (d > score + 20000) continue
      const away = Math.abs(wrap180(greatCircle(b.lat, b.lon, e.lat, e.lon).bearing - e.heading))
      const facing = Math.abs(wrap180(headingDeg - e.heading))
      // Prefer the end we are lined up with; on the ground that is simply the way we point.
      // On an extended centreline and pointing at it: that is the one meant.
      const a = -alongOf(e, b), lined = b.agl > 60 && a > 1000 && a < 40000 && facing < 25 && Math.abs(crossOf(e, b)) < 150 + a * 0.03 ? 12000 - Math.abs(crossOf(e, b)) * 10 : 0
      const s = d - lined + (b.agl < 60 && d < e.length + 3000 ? facing * 400 : Math.min(d, 60000) * (away / 180) * 0.5 + facing * 12) - (e === self.current ? 2500 : 0)
      if (s < score) { score = s; best = e }
    }
    self.current = best
  }
  const e = self.current, g = greatCircle(b.lat, b.lon, e.lat, e.lon)
  const along = alongOf(e, b), cross = crossOf(e, b), height = b.h + (b.contacts[1].y) - surfaceOf(e, along)
  nav.runway = e.runway; nav.id = e.id; nav.airport = e.airport; nav.name = e.airport; nav.runwayHeading = e.heading
  nav.elevation = e.elevation; nav.length = e.length; nav.lat = e.lat; nav.lon = e.lon
  nav.distance = g.distance; nav.bearing = g.bearing; nav.relativeBearing = wrap180(g.bearing - headingDeg)
  nav.along = along; nav.cross = cross; nav.height = height
  nav.onRunway = along > -80 && along < e.length + 80 && Math.abs(cross) < e.width / 2 + 12 && b.agl < 15
  const s = -along
  nav.locDeg = Math.atan2(cross, Math.max(300, s + e.length + 300)) / DEG
  nav.gsDeg = (Math.atan2(height, Math.max(60, s + AIM)) - GLIDE) / DEG
  nav.ils = !b.wow && s > -200 && s < 46000 && Math.abs(nav.locDeg) < 30 && Math.abs(wrap180(headingDeg - e.heading)) < 100 && height < 6000
  nav.localizer = Math.max(-1, Math.min(1, -nav.locDeg / 2.5)); nav.glideslope = Math.max(-1, Math.min(1, -nav.gsDeg / 0.7))
  nav.loc = nav.localizer; nav.gs = nav.glideslope
  nav.course = e.heading
  nav.approachKeas = approachKeas(b.fuel)
  nav.hint = !nav.ils ? '' : Math.abs(nav.locDeg) > 1.2 ? (cross > 0 ? 'Runway is to your left' : 'Runway is to your right') : nav.gsDeg > 0.6 ? 'High: ease the nose down' : nav.gsDeg < -0.6 ? 'Low: hold level' : 'On the glidepath'
}

export const approachKeas = fuelKg => 175 + Math.max(0, Math.min(30, fuelKg * 2.20462 / 1000 - 10))    // manual figure 2-17

export function createObjectives(emit) {
  const O = (id, title, hint) => ({ id, title, hint, done: false })
  const all = [
    O('takeoff', 'Take off', 'Press 0 for full afterburner. At 180 knots hold S or ↓ until you fly, then press G to raise the gear.'),
    O('mach1', 'Pass Mach 1', 'Climb at 400 KEAS to about 33,000 ft, then lower the nose a few degrees to slip through Mach 1. Y flies the whole climb for you.'),
    O('mach3', 'Reach Mach 3', 'Stay in full burner and climb at 450 KEAS. Above Mach 2.6, let the speed ease back towards 350.'),
    O('fl800', 'Reach 80,000 ft', 'Hold a gentle climb of a degree or two. T speeds up time.'),
    O('land', 'Land and stop', 'Close the throttle about 250 miles out. Gear down below 300 KEAS, cross the threshold at 175, touch down at 155, then P for the chute. U flies the approach for you.')
  ]
  const list = [...all]   // the steps that apply to this start; same array for the UI's lifetime
  let flown = 0
  const finish = i => { if (!all[i].done) { all[i].done = true; if (list.includes(all[i])) emit('objective', { id: all[i].id, title: all[i].title }) } }
  return {
    list,
    // runway start: whole sortie; air start: no take-off step; started on approach (gear down): just the landing
    reset(airborne, approach) {
      for (const o of all) o.done = false
      flown = airborne ? 60 : 0; if (airborne) all[0].done = true
      list.length = 0; list.push(...(approach ? all.slice(4) : airborne ? all.slice(1) : all))
    },
    get current() { return list.find(o => !o.done) ?? null },
    update(b, dt) {
      if (!b.wow && b.agl > 12) { flown += dt; if (flown > 1) finish(0) }
      if (all[0].done) {
        if (b.mach >= 1) finish(1)
        if (b.mach >= 3) finish(2)
        if (b.h >= 24384 - 30) finish(3)
        if (flown > 30 && b.wow && b.gs < 3 && !b.crash) finish(4)
      }
    }
  }
}
