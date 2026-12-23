// Renders scenarios through OfflineAudioContext and checks levels, clipping and clicks. window.__results holds the numbers.
import { Quaternion, Vector3 } from 'three'
import { createAircraftState } from '../src/core/state.js'
import { createAudio } from '../src/audio/index.js'

const SR = 44100, FPS = 60, mix = (a, b, t) => a + (b - a) * Math.min(1, Math.max(0, t))
const eng = (s, n1, burner = 0) => s.engines.forEach(e => { e.n1 = n1; e.burner = burner })
const q = (s, keas) => { s.keas = keas; s.dynamicPressure = 0.6125 * (keas * 0.5144) ** 2 }
// air(s, mach, keas, tas): consistent flight condition
const air = (s, mach, keas, tas) => { s.onGround = false; s.mach = mach; s.tas = tas; q(s, keas); s.gear = s.gearTarget = 0; s.altitude = 5000; s.velocity.set(0, 0, -tas) }

const S = {
  'idle, chase': { t: 5, f: s => eng(s, 0.55) },
  'idle, cockpit': { t: 5, view: 'cockpit', f: s => eng(s, 0.55) },
  'take-off, chase': { t: 12, f: (s, t) => { eng(s, mix(0.55, 1, (t - 1) / 3), t > 4 ? mix(0.2, 1, (t - 4) / 1.2) : 0); s.wheelSpeed = s.tas = Math.max(0, t - 4) * 9; q(s, s.tas * 1.9) } },
  'take-off, cockpit': { t: 12, view: 'cockpit', f: (s, t) => { eng(s, mix(0.55, 1, (t - 1) / 3), t > 4 ? mix(0.2, 1, (t - 4) / 1.2) : 0); s.wheelSpeed = s.tas = Math.max(0, t - 4) * 9; q(s, s.tas * 1.9) } },
  'climb 450 KEAS burner, chase': { t: 6, f: s => { eng(s, 1, 1); air(s, 2, 450, 590) } },
  'Mach 3.2 cruise, chase': { t: 6, f: s => { eng(s, 0.99, 0.65); air(s, 3.2, 352, 950); s.altitude = 24384 } },
  'Mach 3.2 cruise, cockpit': { t: 6, view: 'cockpit', f: s => { eng(s, 0.99, 0.65); air(s, 3.2, 352, 950); s.altitude = 24384 } },
  'descent, throttles idle, cockpit': { t: 5, view: 'cockpit', f: s => { eng(s, 0.6); air(s, 0.8, 330, 260) } },
  'subsonic flyby, burner': { t: 9, view: 'flyby', cam: [70, -20, -900], f: (s, t) => { eng(s, 1, 1); air(s, 0.6, 390, 200); s.position.set(0, 0, -200 * t) } },
  'Mach 2 flyby with boom': { t: 7, view: 'flyby', cam: [110, -40, -1500], f: (s, t) => { eng(s, 1, 0.9); air(s, 2, 450, 590); s.position.set(0, 0, -590 * t) } },
  'approach, gear down at 2 s': { t: 14, f: (s, t) => { eng(s, 0.72); air(s, 0.3, 180, 95); s.gearTarget = t > 2 ? 1 : 0; s.gear = Math.min(1, Math.max(0, (t - 2) / 9)) } },
  'touchdown and chute': { t: 9, f: (s, t) => { eng(s, mix(0.65, 0.55, t)); const v = t < 1.5 ? 80 : Math.max(8, 80 - (t - 1.5) * 9); air(s, 0.24, v * 1.9, v); s.gear = s.gearTarget = 1; s.verticalSpeed = -1.4; s.onGround = t >= 1.5; s.wheelSpeed = s.onGround ? v : 0; s.chute = t > 2.2 && t < 7.5 ? Math.min(1, (t - 2.2) / 1.6) : 0; s.brakes = t > 4 ? 0.6 : 0 } },
  'unstart at Mach 3, cockpit': { t: 6, view: 'cockpit', f: (s, t) => { eng(s, 0.99, t > 1.5 && t < 4 ? 0 : 0.65); air(s, 3, 380, 890); const u = t < 1.5 ? 0 : t < 3 ? 1 : Math.max(0, 1 - (t - 3) / 1.3); s.engines[0].unstart = u; s.warnings = u > 0.15 ? ['UNSTART LEFT'] : [] } },
  'storm: rain and thunder, chase': { t: 12, sky: { wx: { cur: { rain: 1, temp: 12 } } }, cues: [[1, 'thunder', 900], [6, 'thunder', 6000]], f: s => { eng(s, 0.6); s.altitude = 1400 } },
  'storm, cockpit': { t: 6, view: 'cockpit', sky: { wx: { cur: { rain: 1, temp: 12 } } }, f: s => { eng(s, 0.7); air(s, 0.5, 280, 160); s.altitude = 1500 } },
  'stall warning and buffet': { t: 5, view: 'cockpit', f: s => { eng(s, 0.7); air(s, 0.3, 135, 80); s.buffet = 0.7; s.warnings = ['STALL'] } },
  'overspeed': { t: 5, view: 'cockpit', f: s => { eng(s, 1, 1); air(s, 0.8, 490, 270); s.warnings = ['OVERSPEED'] } },
  'gear horn, then pull up': { t: 8, view: 'cockpit', f: (s, t) => { eng(s, 0.6); air(s, 0.35, 200, 110); s.warnings = t < 4 ? ['GEAR UP'] : ['PULL UP', 'GEAR UP'] } },
  'crash': { t: 6, f: (s, t) => { air(s, 0.5, 300, 170); s.crashed = t > 1; eng(s, s.crashed ? 0 : 0.9); if (s.crashed) { s.tas = s.mach = 0; q(s, 0) } } },
  'view cuts, mute, pause': { t: 8, f: (s, t, c) => { eng(s, 1, 1); air(s, 0.9, 400, 280); c.view = t < 1.5 || t > 5 ? 'chase' : 'cockpit'; c.paused = t > 3 && t < 4 }, at: [[6, a => a.setMuted(true)], [7, a => a.setMuted(false)]] }
}

async function render(sc) {
  const ac = new OfflineAudioContext(2, Math.ceil(sc.t * SR), SR), audio = createAudio({ context: ac })
  const s = createAircraftState(), cam = new Vector3(...(sc.cam ?? [0, 8, 42])), c = { state: s, view: sc.view ?? 'chase', paused: false, inMenu: false, sky: sc.sky, world: { origin: new Vector3() }, camera: { position: new Vector3(), quaternion: new Quaternion() } }
  const todo = [...(sc.cues ?? []).map(([t, n, v]) => [t, a => a.cue(n, v)]), ...(sc.at ?? [])]
  const tick = t => {
    s.position.set(0, 0, 0); sc.f(s, t, c)
    c.camera.position.copy(cam); if (c.view !== 'flyby') c.camera.position.add(s.position)
    while (todo.length && todo[0][0] <= t) todo.shift()[1](audio)
    audio.update(c)
  }
  tick(0)
  for (let i = 1; i < sc.t * FPS - 1; i++) ac.suspend(i / FPS).then(() => { tick(i / FPS); ac.resume() })
  return ac.startRendering()
}

const db = x => 20 * Math.log10(Math.max(1e-6, x))
function measure(buf) {
  const L = buf.getChannelData(0), R = buf.getChannelData(1), n = L.length, w = Math.round(SR * 0.4)
  const at = []; let peak = 0, sum = 0, run = 0, loud = 0, step = 0, clicks = 0, dc = 0
  for (let i = 0; i < n; i++) {
    const a = L[i], b = R[i]; peak = Math.max(peak, Math.abs(a), Math.abs(b)); const e = (a * a + b * b) / 2; sum += e; run += e; dc += a
    if (i >= w) run -= (L[i - w] ** 2 + R[i - w] ** 2) / 2
    if (i >= w) loud = Math.max(loud, run / w)
  }
  // A click is one sample-to-sample step far outside its own 12 ms neighbourhood.
  const h = 256; let acc = 0; const D = new Float32Array(n); for (let i = 1; i < n; i++) D[i] = Math.abs(L[i] - L[i - 1])
  for (let i = 1; i < n; i++) { acc += D[i] - (i > 2 * h ? D[i - 2 * h] : 0); const j = i - h; if (j > h) { const local = (acc - D[j]) / (2 * h); step = Math.max(step, D[j]); if (D[j] > 0.03 && D[j] > 14 * local) { clicks++; if (at.length < 12) at.push(+(j / SR).toFixed(4)) } } }
  // spectral centroid from a few averaged DFT windows
  let num = 0, den = 0; const N = 2048
  for (let k0 = 1; k0 < 160; k0++) { const f = 30 * Math.pow(400, k0 / 160), wq = 2 * Math.PI * f / SR; let p = 0; for (let b = 0; b < 10; b++) { const o = Math.floor((n - N) * (b + 0.5) / 10); let re = 0, im = 0; for (let i = 0; i < N; i += 1) { const v = L[o + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); re += v * Math.cos(wq * i); im += v * Math.sin(wq * i) } p += re * re + im * im } num += p * f * f; den += p * f }
  return { peak: db(peak), rms: db(Math.sqrt(sum / n)), loud: db(Math.sqrt(loud)), centroid: num / Math.max(1e-12, den), step, clicks, at, dc: dc / n, nan: !Number.isFinite(sum) }
}
function draw(buf) {
  const c = document.createElement('canvas'); c.width = 330; c.height = 34; const g = c.getContext('2d'), d = buf.getChannelData(0), k = d.length / c.width
  g.fillStyle = '#e0a050'; for (let x = 0; x < c.width; x++) { let a = 0, b = 0; for (let i = Math.floor(x * k); i < (x + 1) * k; i++) { a = Math.min(a, d[i]); b = Math.max(b, d[i]) } g.fillRect(x, 17 - b * 17, 1, Math.max(1, (b - a) * 17)) }
  return c
}

const results = window.__results = {}; let bad = 0, live = null
const only = new URLSearchParams(location.search).get('only')
for (const [name, sc] of Object.entries(S)) {
  if (only && !name.includes(only)) continue
  const buf = await render(sc), m = results[name] = measure(buf), fail = m.peak > -0.3 || m.clicks > 0 || m.nan || m.rms < -60; if (fail) bad++
  const tr = document.createElement('tr'); if (fail) tr.className = 'bad'
  for (const v of [name, m.peak.toFixed(1), m.rms.toFixed(1), m.loud.toFixed(1), m.centroid.toFixed(0), m.step.toFixed(3), m.clicks]) { const td = document.createElement('td'); td.textContent = v; tr.append(td) }
  const td = document.createElement('td'), b = document.createElement('button'); b.textContent = 'Play'
  b.onclick = () => { live ??= new AudioContext(); live.resume(); const n = live.createBufferSource(); n.buffer = buf; n.connect(live.destination); n.start() }
  td.append(b, draw(buf)); tr.append(td); document.getElementById('rows').append(tr)
}
document.getElementById('note').textContent = bad ? `${bad} scenario(s) out of bounds` : 'No clipping, no clicks, every scenario audible.'
window.__ready = true
