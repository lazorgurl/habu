// Headless flight tests: node src/flight/test.mjs [filter]
// Stub globe, sky and airfield; every flight is flown through the same key codes a player presses.
import { createAircraftState } from '../core/state.js'
import { geodeticToECEF } from '../core/geo.js'
import { createFlight, KEYMAP } from './index.js'
import { createInput } from './input.js'
import { atmosphere } from './atmosphere.js'

const FT = 0.3048, NM = 1852, LB = 2.20462, D = Math.PI / 180
const RW = { id: '14L', airport: 'Test Field', name: '14L', lat: 37.0, lon: -115.8, heading: 145, length: 3658, width: 46 }
let failed = 0, passed = 0, section = ''
const filter = process.argv[2]
const T = (name, fn) => { if (filter && !name.toLowerCase().includes(filter)) return; section = name; console.log(`\n${name}`); fn() }
const ok = (label, cond, value, ref = '') => { cond ? passed++ : failed++; console.log(`  ${cond ? 'pass' : 'FAIL'}  ${label}: ${value}${ref ? `   [${ref}]` : ''}`) }
const within = (label, v, lo, hi, digits, unit, ref) => ok(label, v >= lo && v <= hi, `${v.toFixed(digits)} ${unit}`, `${lo}..${hi}${ref ? `; ${ref}` : ''}`)

function make({ elevation = 0, sky = null, height = null } = {}) {
  const rw = { ...RW, elevation }, state = createAircraftState()
  const t = offset(rw.lat, rw.lon, rw.heading + 180, rw.length / 2 - 60)
  const spawn = { id: 'runway', lat: t.lat, lon: t.lon, heading: rw.heading, onGround: true }
  const f = createFlight({ state, globe: { heightAt: height ?? (() => elevation) }, airfields: { runways: [rw], spawns: [spawn] }, sky, input: createInput(null) })
  const events = []
  f.on('*', (type, d) => events.push({ type, t: f.stats.time, ...d }))
  return { state, f, spawn, events }
}
const offset = (lat, lon, h, d) => ({ lat: lat + Math.cos(h * D) * d / 111000, lon: lon + Math.sin(h * D) * d / (111320 * Math.cos(lat * D)) })
const run = (f, seconds, each, fps = 60) => { const n = Math.round(seconds * fps); for (let i = 0; i < n; i++) { f.update(1 / fps); if (each?.(i / fps) === false) return i / fps } return seconds }
const key = (f, code) => { f.input.press(code); f.input.release(code) }
const hold = (f, code, s, fps) => { f.input.press(code); run(f, s, null, fps); f.input.release(code) }
const finite = s => [s.position.x, s.position.y, s.position.z, s.velocity.x, s.velocity.y, s.velocity.z, s.quaternion.x, s.quaternion.w, s.alpha, s.beta, s.gLoad, s.mach, s.keas, s.fuel, s.pitch, s.bank, s.heading, s.skinTemp, s.engines[0].egt, s.engines[1].n1].every(Number.isFinite)
const air = (o) => ({ lat: 37, lon: -110, heading: 90, onGround: false, ...o })

T('Atmosphere (1976 standard)', () => {
  const a = atmosphere(0, {}), p11 = atmosphere(11019, {}).p, b = atmosphere(24384, {})
  within('sea-level density', a.rho, 1.2249, 1.2251, 4, 'kg/m3', '1.2250')
  within('11 km pressure', p11, 22620, 22645, 0, 'Pa', '22632')
  within('80,000 ft temperature', b.T, 220.8, 221.2, 1, 'K', '221.0')
  within('80,000 ft density', b.rho, 0.0440, 0.0444, 4, 'kg/m3', '0.0442')
  within('80 km pressure', atmosphere(80000, {}).p, 1.03, 1.07, 3, 'Pa', '1.052')
})

T('Key map', () => {
  const need = 'view.next view.chase view.cockpit view.orbit view.flyby view.wing view.tail view.recenter weather.next time.forward time.back menu map help pause reset hud.toggle mute camX camY camZoom pitch roll yaw throttle gear brakes chute lights'.split(' ')
  const have = new Set(KEYMAP.map(k => k.action)), codes = KEYMAP.map(k => k.code)
  ok('every contract action is bound', need.every(a => have.has(a)), need.filter(a => !have.has(a)).join(' ') || 'all')
  ok('no key is bound twice', new Set(codes).size === codes.length, codes.length + ' keys')
  ok('no Ctrl, Alt or Meta binding', !codes.some(c => /Control|Alt|Meta/.test(c)), 'none')
})

T('Rest on the runway for 60 s', () => {
  const wind = { windAt: () => ({ east: 9, north: 6 }), turbulence: 0.5 }
  for (const [name, sky] of [['calm', null], ['21 kt gusty crosswind', wind]]) {
    const { state: s, f } = make({ sky })
    run(f, 1)
    const p = s.position.clone(), h = s.heading; let vmax = 0, pit0 = 99, pit1 = -99
    run(f, 60, () => { vmax = Math.max(vmax, s.velocity.length()); pit0 = Math.min(pit0, s.pitch); pit1 = Math.max(pit1, s.pitch) })
    within(`${name}: drift`, s.position.distanceTo(p) * 1000, 0, 20, 3, 'mm')
    within(`${name}: peak speed`, vmax * 1000, 0, 15, 3, 'mm/s')
    within(`${name}: pitch jitter`, pit1 - pit0, 0, 0.05, 5, 'deg')
    within(`${name}: heading change`, Math.abs(s.heading - h), 0, 0.05, 5, 'deg')
  }
})

function takeoff(fuel, elevation = 0) {
  const { state: s, f, spawn, events } = make({ elevation })
  f.reset({ ...spawn, fuel })
  const p0 = s.position.clone(); let rotate = null, roll = 0, t20 = 0
  key(f, 'Digit0')
  run(f, 400, () => {
    if (s.keas >= 180 && rotate === null && s.onGround) { rotate = s.keas; f.input.press('KeyS') }
    if (rotate && s.pitch > 9.5) f.input.release('KeyS')
    if (!roll && events.some(e => e.type === 'liftoff')) { roll = s.position.distanceTo(p0); key(f, 'KeyG'); return false }
  })
  f.input.releaseAll()
  const lift = events.find(e => e.type === 'liftoff')
  key(f, 'KeyY')
  run(f, 400, () => { if (s.altitude > 20000 * FT) { t20 = f.stats.time; return false } })
  return { s, f, events, lift, roll, t20 }
}
T('Take-off by hand: 0, then S at 180 kt', () => {
  const a = takeoff(40000 / LB)
  within('40,000 lb fuel: ground roll', a.roll / FT, 3300, 5400, 0, 'ft', 'published ~4,500 ft')
  within('  lift-off speed', a.lift?.keas ?? 0, 195, 222, 0, 'KEAS', 'published 210')
  within('  time to lift-off', a.lift?.t ?? 0, 15, 28, 1, 's', 'published ~20 s')
  within('  brake release to 20,000 ft', a.t20, 90, 170, 0, 's', 'published ~2 min')
  const b = takeoff(36400, 1360)
  within('full fuel, 4,460 ft field: ground roll', b.roll / FT, 5000, 9500, 0, 'ft')
  within('  lift-off speed', b.lift?.keas ?? 0, 205, 240, 0, 'KEAS')
})

T('Beginner take-off: S released and G pressed the moment the wheels leave', () => {
  for (const [name, fuel, elevation] of [['half fuel', 18000, 1360], ['full fuel', 36400, 1360]]) {
    const { state: s, f, spawn } = make({ elevation })
    f.reset({ ...spawn, fuel })
    key(f, 'Digit0'); let up = 0, low = 0, was = 0
    run(f, 90, t => {
      if (s.onGround && !up && s.keas > 180) f.input.press('KeyS')
      if (!s.onGround && !up) { up = t; f.input.release('KeyS'); key(f, 'KeyG') }
      if (up) { low = Math.max(low, was - s.agl); was = Math.max(was, s.agl) }
      return !s.crashed && s.agl < 300
    })
    ok(`${name}: climbs away`, !s.crashed && s.agl >= 300 && low < 0.5, `${s.crashReason || 'no crash'}, ${s.agl.toFixed(0)} m, largest sink ${low.toFixed(2)} m, gear ${s.gear.toFixed(1)}`)
  }
})

T('Climb: tanker drop-off (FL250, full tanks) to FL750 and Mach 3', () => {
  const { state: s, f, events } = make()
  f.reset(air({ altitude: 25000 * FT, keas: 330, fuel: 36400 }))
  const fuel = s.fuel, g = { lo: 9, hi: -9 }; let maxK = 0, tM1 = 0, d
  key(f, 'KeyY')
  run(f, 2400, () => {
    g.lo = Math.min(g.lo, s.gLoad); g.hi = Math.max(g.hi, s.gLoad); maxK = Math.max(maxK, s.keas)
    if (!tM1 && s.mach > 1) tM1 = f.stats.time
    if (s.mach >= 3 && s.altitude >= 74900 * FT) { d = { t: f.stats.time, x: f.stats.distance, m: fuel - s.fuel }; return false }
  })
  within('time', (d?.t ?? 9e9) / 60, 12, 20, 1, 'min', 'published ~17')
  within('distance', (d?.x ?? 0) / NM, 240, 400, 0, 'nm', 'published ~360')
  within('fuel used', (d?.m ?? 0) / fuel * 100, 22, 38, 0, '%', 'published ~1/3')
  within('peak speed', maxK, 440, 460, 0, 'KEAS', 'manual limit 450 climb')
  ok('g stays smooth', g.lo > 0.6 && g.hi < 1.35, `${g.lo.toFixed(2)} to ${g.hi.toFixed(2)} g`)
  run(f, 500)
  within('then level at', s.altitude / FT, 79900, 80100, 0, 'ft'); within('and', s.mach, 3.17, 3.23, 3, 'Mach')
  within('EGT', s.engines[0].egt, 775, 830, 0, 'C', 'manual 775-805')
})

T('Mach 3.2 cruise at 80,000 ft', () => {
  const { state: s, f } = make()
  for (const [fuel, lab] of [[22000, 'heavy'], [12000, 'mid'], [4000, 'light']]) {
    f.reset(air({ altitude: 80000 * FT, mach: 3.2, fuel })); key(f, 'KeyZ'); run(f, 90)
    const flow = (s.engines[0].fuelFlow + s.engines[1].fuelFlow) * 3600 * LB / 1000
    console.log(`        ${lab.padEnd(6)} ${(s.mass / 1000).toFixed(1)} t: alpha ${s.alpha.toFixed(2)}  throttle ${s.throttle.toFixed(3)}  burner ${s.engines[0].burner.toFixed(2)}  flow ${flow.toFixed(1)} klb/h  elevon ${s.elevon.left.toFixed(3)}  KEAS ${s.keas.toFixed(0)}  g ${s.gLoad.toFixed(3)}  range/kg ${(s.groundSpeed / NM / (flow / LB * 1000 / 3600)).toFixed(4)} nm`)
    if (lab !== 'mid') continue
    within('alpha', s.alpha, 3.5, 6.5, 2, 'deg', 'limit 8')
    within('fuel flow', flow, 26, 46, 1, 'klb/h')
    within('CIT', s.tit - 273.15, 390, 427, 0, 'C', 'limit 427')
    within('KEAS', s.keas, 345, 360, 0, 'kt', 'manual cruise 310-400')
    within('altitude error', Math.abs(s.altitude - 80000 * FT), 0, 15, 1, 'm')
  }
  let cruise = 0                                            // climb above leaves ~25.5 t; land with 4.5 t
  for (let m = 25000; m > 4500; m -= 2000) { f.reset(air({ altitude: 80000 * FT, mach: 3.2, fuel: m })); key(f, 'KeyZ'); run(f, 40); cruise += s.groundSpeed / NM * 2000 / (s.engines[0].fuelFlow + s.engines[1].fuelFlow) }
  within('range between tankers (300 climb + cruise + 220 descent)', 520 + cruise, 2500, 3300, 0, 'nm', 'published ~2,800')
  f.reset(air({ altitude: 80000 * FT, mach: 3.2, fuel: 12000 })); run(f, 900)
  within('skin after 15 min', s.skinTemp * 1.8 - 459.67, 540, 680, 0, 'F', 'published ~600 average')
  const vmax = (alt, fuel) => { f.reset(air({ altitude: alt * FT, mach: 3.2, fuel, throttle: 1 })); f.controls.engage('HOLD'); run(f, 240); return s }
  vmax(85000, 9000); within('ceiling check: holds 85,000 ft', s.altitude / FT, 84900, 85100, 0, 'ft', 'manual maximum 85,000')
})

T('Turn at Mach 3.2', () => {
  const { state: s, f } = make()
  f.reset(air({ altitude: 80000 * FT, mach: 3.2, fuel: 14000 })); key(f, 'KeyZ'); run(f, 3)
  f.input.press('KeyD'); run(f, 30, () => s.bank < 34.6); f.input.release('KeyD'); f.autopilot.disengage(f.control)
  f.controls.setThrottle(0.99)
  run(f, 10); const h0 = s.heading, t0 = f.stats.time, a0 = s.altitude, bank = s.bank; run(f, 60)
  const rate = (s.heading - h0) * D / (f.stats.time - t0), R = s.groundSpeed / rate
  within('bank held', s.bank, 32, 37, 1, 'deg'); within('radius', R / NM, 65, 95, 0, 'nm', `published 75+; ideal at ${bank.toFixed(0)} deg ${(s.groundSpeed ** 2 / (9.65 * Math.tan(bank * D)) / NM).toFixed(0)}`)
  within('altitude change over 60 s, hands off', Math.abs(s.altitude - a0) / FT, 0, 500, 0, 'ft')
})

T('Limits: full back stick', () => {
  const { state: s, f, events } = make()
  f.reset(air({ altitude: 3000, keas: 260, fuel: 8000, throttle: 0.1 }))
  let aMax = 0, gMax = 0, stall = false; f.input.press('KeyS')
  run(f, 60, () => { aMax = Math.max(aMax, s.alpha); gMax = Math.max(gMax, s.gLoad); stall ||= s.stalled })
  f.input.release('KeyS')
  within('peak alpha', aMax, 12, 14.4, 1, 'deg', 'manual 14 below FL250'); ok('stall warning sounded', stall, stall); ok('still flying', !s.crashed && finite(s), s.crashReason || `${s.keas.toFixed(0)} KEAS, bank ${s.bank.toFixed(1)}`)
  hold(f, 'KeyW', 2); key(f, 'Digit0'); run(f, 40)
  ok('recovers with nose down and power', s.keas > 220 && !s.stalled, `${s.keas.toFixed(0)} KEAS`)
  f.reset(air({ altitude: 6000, keas: 420, fuel: 8000, throttle: 0.9 })); gMax = 0
  f.input.press('KeyS'); run(f, 6, () => { gMax = Math.max(gMax, s.gLoad) }); f.input.releaseAll()
  within('peak g at 420 KEAS', gMax, 2.0, 2.75, 2, 'g', 'manual 2.5')
  f.reset(air({ altitude: 80000 * FT, mach: 3.2, fuel: 12000 })); gMax = aMax = 0
  f.input.press('KeyS'); run(f, 6, () => { gMax = Math.max(gMax, s.gLoad); aMax = Math.max(aMax, s.alpha) }); f.input.releaseAll()
  within('peak g at Mach 3.2', gMax, 1.2, 1.65, 2, 'g', 'manual 1.5'); within('peak alpha at Mach 3.2', aMax, 5, 8.4, 1, 'deg', 'manual 8')
  f.reset(air({ altitude: 1000, keas: 300, fuel: 8000, throttle: 1 })); run(f, 240)
  within('full burner at low level is contained', s.keas, 440, 515, 0, 'KEAS', 'assist')
})

T('Tap response', () => {
  for (const [name, o] of [['approach 180 KEAS', { altitude: 1000, keas: 180, fuel: 4500, gear: true }], ['M0.9 FL300', { altitude: 30000 * FT, mach: 0.9, fuel: 15000 }], ['M3.2 FL800', { altitude: 80000 * FT, mach: 3.2, fuel: 15000 }]]) {
    const { state: s, f } = make(); f.reset(air(o)); run(f, 4)
    const gam = () => Math.asin(s.verticalSpeed / s.velocity.length()) / D
    const tap = (code, read) => {
      const v0 = read(); f.input.press(code); run(f, 0.1); f.input.release(code)
      const track = []; run(f, 6, t => { track.push([t + 0.1, read() - v0]) })
      const end = track.at(-1)[1]
      return { end, tau: track.find(([, v]) => Math.abs(v) >= 0.63 * Math.abs(end))?.[0] ?? 0, over: Math.max(...track.map(([, v]) => v / end)) }
    }
    const p = tap('KeyS', gam), s1 = s.bank
    f.input.press('KeyD'); run(f, 0.55); f.input.release('KeyD'); run(f, 2)
    const r = tap('KeyD', () => s.bank)
    console.log(`        ${name.padEnd(18)} pitch tap ${p.end.toFixed(3)} deg path, 63% in ${p.tau.toFixed(2)} s, overshoot ${((p.over - 1) * 100).toFixed(0)}%;  bank tap ${r.end.toFixed(2)} deg, 63% in ${r.tau.toFixed(2)} s, overshoot ${((r.over - 1) * 100).toFixed(0)}%`)
    ok(`${name}: taps are small and settle`, p.end > 0.01 && p.end < 0.8 && r.end > 0.2 && r.end < 2.5 && p.tau < 2.5 && r.tau < 1 && p.over < 1.35 && r.over < 1.25 && Math.abs(s1) < 0.3, 'ok')
    f.reset(air(o)); run(f, 2); f.input.press('KeyD'); const t = run(f, 10, () => s.bank < 29.9); f.input.release('KeyD')
    within(`${name}: 0-30 deg bank, key held`, t, 0.8, 5, 2, 's')
    const b0 = s.bank; run(f, 5); const b1 = s.bank; run(f, 20)
    within(`${name}: bank hold drift over 20 s`, Math.abs(s.bank - b1), 0, 0.6, 2, 'deg'); within(`${name}: roll-on after letting go`, b1 - b0, -0.5, 4, 1, 'deg')
  }
})

T('Landing by hand from a 5 nm final, with the chute', () => {
  const land = (chute, sky) => {
    const { state: s, f, events } = make({ sky })
    const thr = f.runwayEnds[0], p = offset(thr.lat, thr.lon, 325, 5 * NM)
    f.reset({ lat: p.lat, lon: p.lon, heading: 145, onGround: false, altitude: Math.tan(3 * D) * (5 * NM + 330), keas: 180, gear: true, fuel: 10000 / LB, pathAngle: -3 })
    const want = {}, set = (code, on) => { if (!!want[code] === on) return; want[code] = on; on ? f.input.press(code) : f.input.release(code) }
    let next = 0, down = null; const until = {}
    const tapFor = (code, sec, t) => { set(code, true); until[code] = t + Math.max(0.05, Math.min(0.4, sec)) }
    // A deliberately crude player: looks at the needles twice a second and answers with taps of 50 to 400 ms.
    run(f, 260, t => {
      if (s.crashed) return false
      if (s.onGround && !down) { down = { x: f.nav.along, keas: s.keas, a: s.alpha, cross: f.nav.cross }; for (const c in want) set(c, false); if (chute) key(f, 'KeyP') }
      if (down) { f.controls.setThrottle(0); if (f.nav.along - down.x > 250) set('KeyB', true); if (chute && s.keas < 56 && s.chute > 0) key(f, 'KeyP'); return s.groundSpeed > 0.3 }
      for (const c in until) if (t >= until[c]) set(c, false)
      if (t < next) return
      next = t + 0.5
      const gs = s.groundSpeed, h = s.agl, path = Math.asin(s.verticalSpeed / gs) / D
      const wantPath = h > 16 ? -3 - Math.max(-1.5, Math.min(1.5, f.nav.gsDeg * 3)) : -0.55 - h * 0.1, dp = wantPath - path
      if (dp > 0.12) tapFor('KeyS', dp * 0.3, t); else if (dp < -0.2) tapFor('KeyW', -dp * 0.3, t)
      const trk = Math.atan2(f.body.vx * f.body.ex + f.body.vy * f.body.ey, f.body.vx * f.body.nx + f.body.vy * f.body.ny + f.body.vz * f.body.nz) / D
      const wantTrack = 145 - Math.max(-6, Math.min(6, f.nav.cross / 25)), db = Math.max(-12, Math.min(12, (wantTrack - trk) * 2.5)) - s.bank
      if (db > 1) tapFor('KeyD', db * 0.05, t); else if (db < -1) tapFor('KeyA', -db * 0.05, t)
      if (h < 9) f.controls.setThrottle(0); else f.controls.setThrottle(Math.max(0.02, Math.min(0.6, 0.27 + ((h > 25 ? 175 : 160) - s.keas) * 0.02)))
    })
    return { s, down, roll: f.nav.along - (down?.x ?? 0), sink: events.find(e => e.type === 'touchdown')?.verticalSpeed ?? 99, f }
  }
  const a = land(true)
  ok('lands in one piece', !a.s.crashed && !!a.down, a.s.crashReason || `${a.down?.x.toFixed(0)} m past the threshold, ${a.down?.cross.toFixed(1)} m off centre`)
  within('touchdown speed', a.down?.keas ?? 0, 145, 178, 0, 'KEAS', 'published 150-155'); within('touchdown alpha', a.down?.a ?? 0, 7, 11.5, 1, 'deg', 'manual ~9.5')
  within('touchdown sink', a.sink * 196.85, 0, 600, 0, 'ft/min', 'manual limit 600'); within('stop with chute and brakes', a.roll / FT, 2200, 5500, 0, 'ft', 'published ~5,000')
  const b = land(false); within('stop on brakes alone', b.roll / FT, 3800, 10500, 0, 'ft', 'published ~10,000')
  const c = land(true, { windAt: h => ({ east: 7 + h / 900, north: 3 }), turbulence: 0.4 })
  ok('and in a gusty 15 kt wind', !c.s.crashed && !!c.down, c.s.crashReason || `${c.down?.cross.toFixed(1)} m off centre, ${(c.sink * 196.85).toFixed(0)} ft/min`)
  within('stays on the runway', Math.abs(c.f.nav.cross), 0, 23, 1, 'm')
})

T('Hands-off sortie: Y, then U, keys only', () => {
  const { state: s, f, events } = make({ elevation: 1360, sky: { windAt: h => ({ east: 5 + h / 700, north: -3 }), turbulence: 0.25 } })
  let bad = false
  key(f, 'KeyY'); run(f, 1700, () => { if (!finite(s)) bad = true })
  ok('climb objectives', f.objectives.slice(0, 4).every(o => o.done), f.objectives.filter(o => o.done).map(o => o.id).join(' '))
  key(f, 'KeyU'); let warp = 1
  run(f, 3000, () => { if (!finite(s)) bad = true; if (s.timeScale < 8 && s.agl > 2000) key(f, 'KeyT'); warp = Math.max(warp, s.timeScale); return !(f.objectives[4].done && !s.autopilot.enabled) && !s.crashed })
  ok('lands and stops on the runway', f.objectives[4].done && !s.crashed && f.nav.onRunway, s.crashReason || `${f.nav.cross.toFixed(1)} m off centre, warp used x${warp}, sortie ${(f.stats.time / 60).toFixed(0)} min, ${(f.stats.distance / NM).toFixed(0)} nm, fuel left ${(s.fuel * LB).toFixed(0)} lb`)
  ok('no NaN anywhere', !bad, !bad)
})

T('Time warp x16 at Mach 3.2 (one simulated hour)', () => {
  const { state: s, f } = make(); f.reset(air({ altitude: 80000 * FT, mach: 3.2, fuel: 22000 })); key(f, 'KeyZ')
  for (let i = 0; i < 4; i++) key(f, 'KeyT')
  let a0 = 1e9, a1 = -1e9, b = 0, g0 = 9, g1 = 0; run(f, 10); const h = s.heading
  const t = process.hrtime.bigint()
  run(f, 3600 / 16, () => { a0 = Math.min(a0, s.altitude); a1 = Math.max(a1, s.altitude); b = Math.max(b, Math.abs(s.bank)); g0 = Math.min(g0, s.gLoad); g1 = Math.max(g1, s.gLoad) })
  const ms = Number(process.hrtime.bigint() - t) / 1e6
  ok('warp', s.timeScale === 16, `x${s.timeScale}`); within('altitude band', a1 - a0, 0, 30, 2, 'm'); within('largest bank', b, 0, 3, 2, 'deg'); within('heading wander', Math.abs(s.heading - h), 0, 1.2, 2, 'deg'); ok('g band', g1 - g0 < 0.05, `${g0.toFixed(3)}..${g1.toFixed(3)}`)
  within('CPU per rendered frame at x16', ms / (3600 / 16 * 60), 0, 3, 3, 'ms')
})

T('Same flight at 30, 60 and 144 fps', () => {
  const fly = fps => {
    const { state: s, f } = make({ sky: { windAt: () => ({ east: 4, north: 2 }), turbulence: 0.4 } })
    key(f, 'Digit0'); run(f, 33, null, fps); hold(f, 'KeyS', 4, fps); run(f, 4, null, fps); key(f, 'KeyG'); run(f, 20, null, fps); hold(f, 'KeyD', 2, fps); run(f, 15, null, fps); hold(f, 'KeyA', 1.5, fps); hold(f, 'KeyS', 1, fps); run(f, 20, null, fps)
    return s
  }
  const ref = fly(60)
  for (const fps of [30, 144]) {
    const s = fly(fps), d = s.position.distanceTo(ref.position)
    within(`${fps} vs 60 fps: position after 100 s`, d, 0, 5, 4, 'm'); within('  heading', Math.abs(s.heading - ref.heading), 0, 0.05, 5, 'deg')
  }
  const again = fly(60); ok('repeat run is identical', again.position.equals(ref.position), 'bit-exact')
})

T('Unstarts, relight, crash reasons', () => {
  const { state: s, f, events } = make()
  f.reset(air({ altitude: 80000 * FT, mach: 3.2, fuel: 14000 })); key(f, 'KeyZ'); run(f, 1200)
  ok('none in 20 min of steady cruise', !events.some(e => e.type === 'unstart'), 'none')
  for (let k = 0; k < 6; k++) { hold(f, 'KeyD', 3); run(f, 20); hold(f, 'KeyA', 3); run(f, 20) }
  ok('none in ordinary turns', !events.some(e => e.type === 'unstart'), 'none')
  let n = 0, tries = 12
  for (let k = 0; k < tries; k++) { f.reset(air({ altitude: 80000 * FT, mach: 3.2, fuel: 14000 })); for (let i = 0; i < k * 7; i++) f.body.rnd(); const c = events.length; f.input.press('KeyS'); f.input.press('KeyE'); f.input.press('KeyD'); run(f, 5); f.input.releaseAll(); run(f, 8); if (events.slice(c).some(e => e.type === 'unstart')) n++ }
  ok('abusing the stick and rudder provokes them', n >= 2, `${n} of ${tries} attempts`)
  f.unstarts = false; const c = events.length; f.input.press('KeyS'); f.input.press('KeyE'); f.input.press('KeyD'); run(f, 20); f.input.releaseAll(); ok('and the toggle stops them', !events.slice(c).some(e => e.type === 'unstart'), 'off'); f.unstarts = true
  f.reset(air({ altitude: 80000 * FT, mach: 3.2, fuel: 14000 })); key(f, 'KeyZ'); run(f, 5); f.triggerUnstart(0); let beta = 0, yaw = 0
  run(f, 12, () => { beta = Math.max(beta, Math.abs(s.beta)); yaw = Math.max(yaw, Math.abs(s.angularVelocity.y) / D) })
  within('unstart yaw kick', beta, 0.3, 4, 2, 'deg sideslip', `yaw rate ${yaw.toFixed(1)} deg/s`); ok('restarts by itself', s.engines[0].unstart === 0 && s.engines[0].running && Math.abs(s.beta) < 0.1, `${s.engines[0].teb} TEB shots left`)
  const crash = (label, want, o, act) => { const m = make({ elevation: 0 }); m.f.reset({ lat: 37.5, lon: -110, heading: 90, onGround: false, ...o }); act?.(m.f); run(m.f, 90, () => !m.state.crashed); ok(label, want.test(m.state.crashReason), m.state.crashReason || 'no crash') }
  crash('dive', /terrain/, { altitude: 1500, keas: 300, fuel: 8000, pathAngle: -15 })
  crash('hard landing', /collapsed/, { altitude: 120, keas: 170, gear: true, fuel: 5000, pathAngle: -7, throttle: 0.2 })
  crash('gear up', /gear up/, { altitude: 25, keas: 170, gear: false, fuel: 5000, pathAngle: -1, throttle: 0.1 })
  crash('overspeed (assists off)', /break-up/, { altitude: 5000, mach: 1.2, fuel: 8000, throttle: 1, pathAngle: -8 }, f => { f.assists = false })
})

T('Sloping runway and hills (Groom-like: 13 m rise, ridge under the holding circle)', () => {
  const L = 3658, at = d => offset(37, -115.8, 145, d), A0 = at(0), B0 = at(L), mid = at(L / 2)
  const A = { id: 'KXTA-14L', airport: 'KXTA', heading: 145, length: L, width: 46, elevation: 1355, lat: mid.lat, lon: mid.lon, threshold: A0 }
  const B = { ...A, id: 'KXTA-32R', heading: 325, elevation: 1368, threshold: B0 }
  const hill = (la, lo) => { const n = (la - 37) * 111200, e = (lo + 115.8) * 88800, ridge = Math.exp(-(((n + 24000) / 5000) ** 2) - (((e - 6000) / 9000) ** 2)); return 1360 + 1300 * ridge + (Math.hypot(n, e) > 9000 ? 60 : 0) }
  const s = createAircraftState(), f = createFlight({ state: s, globe: { heightAt: hill }, airfields: { runways: [A, B], spawns: [] }, input: createInput(null) })
  f.reset({ ...at(1829), heading: 145, onGround: true, altitude: 1361 })
  within('parked at mid-field: height', f.body.ground.height, 1361.2, 1361.8, 2, 'm', 'surface 1361.5')
  // Parked at each threshold of a runway whose ends differ by 13 m: must sit still, not spring off buried gear.
  for (const r of f.runwayEnds.map(e => ({ id: e.id, heading: e.heading, ...offset(e.lat, e.lon, e.heading, 30) }))) {
    f.reset({ lat: r.lat, lon: r.lon, heading: r.heading, onGround: true, gear: true, fuel: 9000 }); run(f, 3)
    ok(`sloping runway, parked at the ${r.id} threshold`, !s.crashed && s.onGround && s.agl < 0.2 && s.velocity.length() < 0.05, `${s.crashReason || 'upright'}, ${s.agl.toFixed(2)} m above ground`)
  }
  const q = offset(B0.lat, B0.lon, 145, 10000); let td = null
  f.on('touchdown', e => { td = { ...e, id: f.nav.id } })
  const fly = spawn => { td = null; f.reset(spawn); f.controls.engage('LAND'); let low = 1e9; const t = run(f, 1500, () => { if (!s.onGround && f.nav.distance > 5000) low = Math.min(low, s.agl); return !s.crashed && s.autopilot.enabled }); return { t, low } }
  const a = fly({ ...q, heading: 325, onGround: false, gear: true, speed: 108, altitude: 1368 + 10330 * Math.tan(3 * D), pathAngle: -3, fuel: 9000 })
  ok('U on a 10 km final carries straight on', !s.crashed && td?.id === 'KXTA-32R' && a.t < 260 && td.verticalSpeed < 1.6, `${s.crashReason || 'landed'} ${td?.id}, ${a.t.toFixed(0)} s, ${td?.verticalSpeed.toFixed(2)} m/s`)
  for (const h of [0, 90, 180, 270]) {
    const b = fly({ ...offset(37, -115.8, h, 45000), heading: (h + 220) % 360, onGround: false, gear: false, keas: 300, altitude: 4600, fuel: 9000 })
    ok(`U from ${h} deg, 45 km, behind the hills`, !s.crashed && td && b.low > 120 && td.verticalSpeed < 2, `${s.crashReason || 'landed'} ${td?.id}, lowest ${b.low.toFixed(0)} m above ground, ${td?.verticalSpeed.toFixed(2)} m/s`)
  }
})

T('Terrain: rough ground and late tiles', () => {
  let bump = 0
  const m = make({ height: (la, lo) => 1200 + 8 * Math.sin(la * 2000) + 6 * Math.cos(lo * 1500) + bump })
  m.f.reset({ lat: 38, lon: -112, heading: 40, onGround: true, fuel: 9000 }); run(m.f, 5)
  const p = m.state.position.clone(); run(m.f, 20); within('parked on a slope: creep', m.state.position.distanceTo(p) * 1000, 0, 60, 2, 'mm')
  bump = 3; run(m.f, 3); ok('a 3 m terrain refinement lifts the aircraft gently', !m.state.crashed && m.state.onGround && m.state.velocity.length() < 0.2, `${m.state.agl.toFixed(2)} m above ground`)
})

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
