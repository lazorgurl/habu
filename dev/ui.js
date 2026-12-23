// UI harness. ?screen=loading|title|menu|pause|help|map|credits|crash|report|hud  &view=chase|cockpit  &phase=runway|climb|cruise|approach  &night=1  &p=0.6  &zoom=n&sel=n  &anim=0
import { Vector3 } from 'three'
import { createAircraftState } from '../src/core/state.js'
import { enuBasis } from '../src/core/geo.js'
import { createUI } from '../src/ui/index.js'
const q = new URLSearchParams(location.search), night = q.has('night'), phase = q.get('phase') ?? 'cruise', scr = q.get('screen') ?? 'hud'
localStorage.removeItem('habu.learned'); if (!q.has('keep')) { localStorage.removeItem('habu.hud'); localStorage.removeItem('habu.ui') }
document.getElementById('sky').style.background = q.has('white') ? '#eef1f2' : night
  ? 'linear-gradient(#04060c 0%,#0b1220 45%,#1d2430 58%,#0b0c0d 59%,#060707 100%)'
  : 'linear-gradient(#2c5b93 0%,#7fa6c6 42%,#dfe3df 57%,#a59a7e 58%,#7d7259 75%,#5f5744 100%)'
const { KEYMAP } = await import('../src/flight/input.js')
const rwy = (id, airport, name, lat, lon, heading, length = 3600) => ({ id, airport, name, lat, lon, heading, length, width: 60, elevation: 30, threshold: { lat, lon } })
const airfields = {
  runways: [rwy('KXTA-14', 'Groom Lake', '14L', 37.235, -115.811, 145), rwy('KPMD-25', 'Palmdale', '25', 34.629, -118.084, 265), rwy('KBAB-15', 'Beale', '15', 39.136, -121.437, 165)],
  spawns: [
    { id: 'groom', name: 'Groom Lake departure', airport: 'Groom Lake', description: 'Dawn takeoff from the desert test site, 14L', lat: 37.235, lon: -115.811, heading: 145, onGround: true, utc: '2026-06-21T13:00:00Z', weather: 'clear' },
    { id: 'palmdale', name: 'Palmdale, runway 25', airport: 'Palmdale', description: 'Where the airframes were assembled', lat: 34.629, lon: -118.084, heading: 265, onGround: true },
    { id: 'beale', name: 'Beale, runway 15', airport: 'Beale', description: 'Home of the operational fleet', lat: 39.136, lon: -121.437, heading: 165, onGround: true },
    { id: 'cruise', name: 'Mach 3.2 at 80,000 ft', airport: 'Cruise', description: 'Start already on condition over Nevada', lat: 39.5, lon: -117, heading: 90, onGround: false, altitude: 24400 }]
}
const state = createAircraftState()
const P = {
  runway: { lat: 37.235, lon: -115.811, altitude: 1360, agl: 0, heading: 145, pitch: 0.4, bank: 0, alpha: 0.4, keas: 0, mach: 0, tas: 0, verticalSpeed: 0, throttle: 0.1, onGround: true, gear: 1, gearTarget: 1, brakes: 1, tit: 290, skinTemp: 295, fuel: 25000, n: .68, b: 0 },
  climb: { lat: 36.9, lon: -115.6, altitude: 3100, agl: 1700, heading: 152, pitch: 13, bank: -18, alpha: 5.2, keas: 288, mach: 0.55, tas: 178, verticalSpeed: 42, throttle: 1, onGround: false, gear: 1, gearTarget: 1, brakes: 0, tit: 300, skinTemp: 300, fuel: 24000, n: 1, b: 1 },
  cruise: { lat: 38.62, lon: -112.3, altitude: 24680, agl: 23000, heading: 84, pitch: 6.2, bank: 12, alpha: 6, keas: 372, mach: 3.21, tas: 948, verticalSpeed: 1.6, throttle: 0.93, onGround: false, gear: 0, gearTarget: 0, brakes: 0, tit: 691, skinTemp: 590, fuel: 16400, n: 1, b: .7 },
  approach: { lat: 34.66, lon: -117.9, altitude: 1120, agl: 330, heading: 263, pitch: 8.8, bank: 2, alpha: 9.7, keas: 178, mach: 0.29, tas: 97, verticalSpeed: -4.6, throttle: 0.42, onGround: false, gear: 1, gearTarget: 1, brakes: 0, tit: 292, skinTemp: 310, fuel: 5200, n: .78, b: 0 }
}[phase]
Object.assign(state, P); state.groundSpeed = state.tas; state.lights.landing = phase === 'approach'
state.engines.forEach(e => { e.n1 = P.n; e.burner = P.b })
if (phase === 'cruise') { state.autopilot = { enabled: true, mode: 'cruise', altitude: 24680, heading: 90, mach: 3.2 }; state.timeScale = 4 }
if (q.has('warn')) state.warnings = q.get('warn').split(',')
const { u, e } = enuBasis(state.lat, state.lon)
const sky = { presets: [{ name: 'clear', label: 'Clear' }, { name: 'cirrus', label: 'High cirrus' }, { name: 'storm', label: 'Thunderstorms' }], weather: 'clear', sunDirection: new Vector3().copy(u).multiplyScalar(night ? -0.5 : 0.5).add(e).normalize() }
const flight = {
  nav: phase === 'approach' ? { runway: airfields.runways[1], distance: 9200, bearing: 262, ils: true, loc: .8, gs: .2, localizer: -0.32, glideslope: -0.28, hint: 'Runway is to your left' } : undefined,
  objectives: q.has('noobj') ? null : { title: 'First sortie', index: { runway: 1, climb: 2, cruise: 4, approach: 5 }[phase], steps: [{ text: 'Engines running' }, { text: 'Take off', hint: 'Full burner, rotate at 180 KEAS, off by 210.' }, { text: 'Gear up and climb to 25,000 ft', hint: 'Hold 400 KEAS in the climb.' }, { text: 'Go supersonic' }, { text: 'Reach Mach 3.2 at 80,000 ft', hint: 'Let the inlets do the work.' }, { text: 'Bring it home', hint: 'Fly 175 KEAS down the glideslope.' }] },
  stats: { topMach: 3.23, topAltitude: 25100, distance: 2.41e6, time: 4210 }
}
const log = []
const ui = createUI({ root: document.getElementById('ui'), state, flight, sky, airfields, onAction: a => { log.push(a); if (a.type === 'start' || a.type === 'teleport') { ui.setLoading(.3, 'Streaming terrain'); setTimeout(() => { ui.setLoading(1); ui.hideMenu() }, 500) } if (a.type === 'menu') ui.showMenu() },
  credits: [{ title: 'Atmosphere and clouds', text: '@takram/three-atmosphere and three-clouds, © Shota Matsuda, MIT licence.' }, { title: 'Terrain and imagery', text: 'Placeholder for the globe module attribution text supplied by the integrator.' }] })
window.ui = ui; window.log = log; window.state = state; window.KEYMAP = KEYMAP
addEventListener('keydown', ev => { if (ui.handleKey(ev)) ev.preventDefault(); else if (ev.code === 'KeyM') ui.toggleMap(); else if (ev.code === 'KeyH') ui.toggleHelp(); else if (ev.code === 'KeyP') ui.showPause() }, true)
await document.fonts.ready
const fly = () => { ui.showMenu(); ui.hideMenu() }
const home = { ...state }
if (scr === 'loading') ui.setLoading(+(q.get('p') ?? .62), 'Streaming terrain')
else if (scr === 'title' || scr === 'menu') { ui.showMenu(); if (scr === 'menu') ui.handleKey(new KeyboardEvent('keydown', { code: 'Enter' })) }
else fly()
// fake flown track
if (scr !== 'title' && scr !== 'menu') for (let i = 0; i < 160; i++) { const k = i / 160; state.lat = 37.235 + (home.lat - 37.235) * k + Math.sin(k * 5) * .5 * (1 - k) * (phase === 'runway' ? 0 : 1); state.lon = -115.811 + (home.lon + 115.811) * k; ui.update({ dt: 1, state, sky, view: 'chase' }) }
Object.assign(state, { lat: home.lat, lon: home.lon })
if (scr === 'pause') ui.showPause(); if (scr === 'help') ui.toggleHelp(); if (scr === 'map') ui.toggleMap(); if (scr === 'credits') ui.showCredits()
if (scr === 'crash') { state.crashed = true; ui.showCrash('Struck the ground at 212 knots with the gear up.', flight.stats) }
if (scr === 'report') { ui.showPause(); for (const c of ['ArrowUp', 'Enter']) ui.handleKey(new KeyboardEvent('keydown', { code: c })) }
let t0 = performance.now(), cost = 0, n = 0, worst = 0
const anim = q.get('anim') !== '0'
function loop(t) {
  requestAnimationFrame(loop)
  const s = t / 1000
  if (anim && scr === 'hud') { state.bank = P.bank + Math.sin(s * .5) * 4; state.pitch = P.pitch + Math.sin(s * .7); state.heading = (P.heading + Math.sin(s * .3) * 3 + 360) % 360; if (!state.onGround) { state.altitude = P.altitude + Math.sin(s) * 12; state.keas = P.keas + Math.sin(s * .9) * 3 } }
  const a = performance.now(); ui.update({ dt: 1 / 60, time: s, state, sky, view: q.get('view') ?? 'chase' }); const d = performance.now() - a
  if (n > 30) { cost += d; worst = Math.max(worst, d) } n++; window.uiCost = { avg: cost / Math.max(1, n - 31), worst }
}
requestAnimationFrame(loop)
window.__ready = true
