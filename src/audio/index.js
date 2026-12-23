// All sound is synthesised here with WebAudio: no samples. Continuous beds run for ever and only their (smoothed)
// parameters move, so nothing clicks; events are short enveloped one-shots.
import { makeBuffers } from './buffers.js'

const clamp = (x, a, b) => x < a ? a : x > b ? b : x
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }
const SOUND = 343

// Warning voices, most urgent first. level in linear gain; period in seconds.
const TONES = [
  [/PULL UP|TERRAIN/, 'whoop', 0.75, 0.34], [/^STALL/, 'shaker', 0.42, 0.34], [/OVERSPEED/, 'pair', 0.95, 0.2], [/UNSTART/, 'ding', 1.4, 0.2],
  [/GEAR UP/, 'horn', 1.15, 0.2], [/CIT/, 'ding', 2.6, 0.16], [/ENGINE OUT|NO FUEL/, 'ding', 3.2, 0.18], [/ALPHA/, 'tick', 0.38, 0.13], [/GEAR SPEED|LOW FUEL/, 'ding', 6, 0.13]
]

// options (all optional, for tests): { context, destination }
export function createAudio(options = {}) {
  let ac = options.context ?? null, g = null, muted = false, wanted = false, buffers = null
  const last = new Map(), mem = { burner: [0, 0], unstart: [0, 0], gear: null, gearMoving: false, chute: 0, ground: null, vs: 0, crashed: false, view: '', dist: 0, vr: 0, inside: null, tone: '', toneAt: 0, toneSince: 0, cueAt: {} }

  // ---- graph helpers
  const gain = (v, to) => { const n = ac.createGain(); n.gain.value = v; if (to) n.connect(to); return n }
  const filter = (type, f, q, to, db = 0) => { const n = ac.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; n.gain.value = db; if (to) n.connect(to); return n }
  const loop = (buffer, to, rate = 1, offset = 0) => { const n = ac.createBufferSource(); n.buffer = buffer; n.loop = true; n.playbackRate.value = rate; n.connect(to); n.start(0, offset); return n }
  // Smoothed parameter write; skipped when nothing audible changed.
  function set(p, v, tau = 0.06) {
    if (!Number.isFinite(v)) return
    const was = last.get(p)
    if (was !== undefined && Math.abs(v - was) <= 1e-5 + Math.abs(was) * 0.002) return
    last.set(p, v); p.setTargetAtTime(v, ac.currentTime, tau)
  }

  function build() {
    buffers = makeBuffers(ac)
    const B = buffers
    g = {}
    // master: glue compressor, then a soft ceiling that can never exceed full scale
    const ceiling = ac.createWaveShaper(), curve = new Float32Array(2049)
    for (let i = 0; i < 2049; i++) { const x = i / 1024 - 1, a = Math.abs(x); curve[i] = Math.sign(x) * (a < 0.6 ? a : 0.6 + 0.32 * Math.tanh((a - 0.6) / 0.32)) }
    ceiling.curve = curve; ceiling.connect(options.destination ?? ac.destination)
    const comp = ac.createDynamicsCompressor()
    comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 3.5; comp.attack.value = 0.006; comp.release.value = 0.25; comp.connect(ceiling)
    g.master = gain(muted ? 0 : 0.72, comp)
    g.world = gain(0, g.master)                              // everything that fades when paused
    g.alerts = filter('lowpass', 2600, 0.5, gain(1, g.world))
    // events, with a shared outdoor tail
    g.fx = gain(1, g.world); g.fxLP = filter('lowpass', 16000, 0.4, g.fx)
    const verb = ac.createConvolver(); verb.normalize = true; verb.buffer = B.tail; verb.connect(gain(0.9, g.fxLP)); g.verb = verb

    // engines: beds -> air absorption / cockpit wall -> pan
    g.pan = ac.createStereoPanner(); g.pan.connect(g.world)
    g.engine = gain(0, g.pan)
    g.wall = filter('lowpass', 12000, 0.3, g.engine); g.wall2 = filter('lowpass', 14000, 0.3, g.wall)
    g.rumble = gain(0, g.wall2); g.rumbleF = filter('lowpass', 220, 0.6, g.rumble)
    g.roar = gain(0, g.wall2); g.roarF = filter('bandpass', 420, 0.45, g.roar)
    g.jet = gain(0, g.wall2); g.jetF = filter('bandpass', 1600, 0.5, g.jet)
    g.burn = gain(0, g.wall2); g.burnF = filter('lowpass', 150, 0.7, filter('peaking', 62, 0.9, g.burn, 5))
    g.crack = gain(0, g.wall2); g.crackF = filter('lowpass', 2600, 0.4, filter('highpass', 140, 0.5, g.crack))
    g.beds = [loop(B.brown, g.rumbleF, 1), loop(B.pink, g.roarF, 1, 1.7), loop(B.pink, g.jetF, 1.13, 4.1), loop(B.brown, g.burnF, 1.31, 3), loop(B.crackle, g.crackF, 0.92)]
    // compressor whine: two spools-worth of soft partials per engine, spread left and right
    const wave = ac.createPeriodicWave(new Float32Array([0, 0, 0, 0, 0, 0]), new Float32Array([0, 1, 0.34, 0.16, 0.05, 0.03]), { disableNormalization: false })
    g.whineBus = gain(0, null); g.whineF = filter('lowpass', 5200, 0.4, g.pan); g.whineBus.connect(g.whineF)
    g.whine = [0, 1].map(i => {
      const p = ac.createStereoPanner(); p.pan.value = i ? 0.35 : -0.35; p.connect(g.whineBus)
      const vol = gain(0, p)
      return { vol, osc: [1, 1.472, 0.249].map((k, j) => { const o = ac.createOscillator(); o.setPeriodicWave(wave); o.frequency.value = 900 * k; o.connect(gain([0.5, 0.26, 0.4][j], vol)); o.start(); return { o, k } }) }
    })

    // airflow, cabin, rain, wheels, hydraulics, chute
    g.wind = gain(0, g.world); g.windF = filter('bandpass', 500, 0.5, g.wind); loop(B.pink, g.windF, 0.94, 2.9)
    g.hiss = gain(0, g.world); g.hissF = filter('highpass', 2400, 0.4, g.hiss); loop(B.white, g.hissF, 0.9)
    g.cabin = gain(0, g.world); loop(B.pink, filter('bandpass', 760, 0.6, g.cabin), 0.8, 5)
    g.buffet = gain(0, g.world); loop(B.brown, filter('bandpass', 34, 0.8, g.buffet), 0.7, 6)
    g.rain = gain(0, g.world); g.rainF = filter('lowpass', 7000, 0.4, g.rain); loop(B.white, filter('bandpass', 2600, 0.3, g.rainF), 0.8, 1); g.drops = gain(0, g.rainF); loop(B.drops, g.drops)
    g.roll = gain(0, g.world); g.rollF = filter('bandpass', 90, 0.7, g.roll); loop(B.brown, g.rollF, 1.6, 2)
    g.hyd = gain(0, g.world); const hf = filter('lowpass', 620, 0.7, g.hyd)
    g.hydOsc = [[92, 0.4], [184.6, 0.24], [371, 0.09]].map(([f, a]) => { const o = ac.createOscillator(); o.type = 'triangle'; o.frequency.value = f; o.connect(gain(a, hf)); o.start(); return o })
    g.chute = gain(0, g.world); const flap = gain(0.6, g.chute); loop(B.pink, filter('bandpass', 260, 0.6, flap), 0.7, 3)
    const lfo = ac.createOscillator(); lfo.frequency.value = 8.7; lfo.connect(gain(0.4, flap.gain)); lfo.start()
  }

  // ---- one-shots
  const env = (p, t, peak, attack, hold, decay) => { p.setValueAtTime(0, t); p.linearRampToValueAtTime(peak, t + attack); p.setValueAtTime(peak, t + attack + hold); p.setTargetAtTime(0, t + attack + hold, decay / 4) }
  function burst({ buffer = 'pink', at = 0, peak = 0.3, attack = 0.004, hold = 0, decay = 0.3, type = 'lowpass', f0 = 1000, f1 = f0, q = 0.6, rate = 1, wet = 0, pan = 0, to = g.fxLP }) {
    const t = ac.currentTime + 0.01 + at, end = t + attack + hold + decay * 2.2
    const s = ac.createBufferSource(), v = gain(0), f = filter(type, f0, q, v), p = ac.createStereoPanner()
    s.buffer = buffers[buffer]; s.loop = true; s.playbackRate.value = rate; s.connect(f); p.pan.value = pan; v.connect(p); p.connect(to)
    if (wet) p.connect(gain(wet, g.verb))
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + attack + hold + decay)
    env(v.gain, t, peak, attack, hold, decay)
    s.start(t, (t * 1.618) % (s.buffer.duration - 0.1)); s.stop(end)
  }
  function thump({ at = 0, peak = 0.5, f0 = 90, f1 = 38, attack = 0.005, decay = 0.35, wet = 0, to = g.fxLP }) {
    const t = ac.currentTime + 0.01 + at, o = ac.createOscillator(), v = gain(0, to)
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + decay * 0.7)
    if (wet) v.connect(gain(wet, g.verb))
    env(v.gain, t, peak, attack, 0, decay); o.connect(v); o.start(t); o.stop(t + attack + decay * 2.2)
  }
  function note({ at = 0, f0 = 600, f1 = f0, peak = 0.2, attack = 0.012, hold = 0.1, decay = 0.12, type = 'triangle', am = 0 }) {
    const t = ac.currentTime + 0.01 + at, o = ac.createOscillator(), v = gain(0, g.alerts), end = t + attack + hold + decay * 2.2
    o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + attack + hold)
    env(v.gain, t, peak, attack, hold, decay)
    if (am) { const m = gain(0.5, v), l = ac.createOscillator(); l.frequency.value = am; l.connect(gain(0.5, m.gain)); l.start(t); l.stop(end); o.connect(m) } else o.connect(v)
    o.start(t); o.stop(end)
  }
  const once = (name, gap) => { const t = ac.currentTime; if (t - (mem.cueAt[name] ?? -99) < gap) return false; mem.cueAt[name] = t; return true }

  const cues = {
    unstart(side = mem.state && mem.state.engines[1].unstart > mem.state.engines[0].unstart ? 1 : 0) {
      if (!once('unstart', 0.35)) return
      const pan = side ? 0.3 : -0.3
      burst({ buffer: 'brown', peak: 1.0, attack: 0.003, decay: 0.32, f0: 1500, f1: 90, pan })
      thump({ peak: 0.55, f0: 105, f1: 34, decay: 0.42 })
      for (let i = 1; i < 6; i++) burst({ buffer: 'brown', at: i * 0.105 + (i % 2) * 0.018, peak: 0.5 / (1 + i * 0.5), attack: 0.006, decay: 0.12, f0: 700, f1: 110, pan })
    },
    touchdown(v) {
      if (!once('touchdown', 0.6)) return
      const hard = clamp((typeof v === 'number' ? v : Math.abs(mem.vs)) / 3, 0.25, 1)
      const near = mem.cockpit ? 0.5 : 1
      for (const at of [0, 0.055]) burst({ buffer: 'white', at, peak: 0.2 * near, attack: 0.006, hold: 0.03, decay: 0.2, type: 'bandpass', f0: 1650, f1: 820, q: 3.2, pan: at ? 0.2 : -0.2 })
      burst({ buffer: 'pink', peak: 0.16 * near, attack: 0.02, decay: 0.45, type: 'bandpass', f0: 700, f1: 300, q: 0.8 })
      thump({ peak: 0.5 * hard, f0: 78, f1: 36, decay: 0.3 })
    },
    crash() {
      if (!once('crash', 3)) return
      thump({ peak: 0.9, f0: 70, f1: 24, decay: 1.2, wet: 0.4 })
      burst({ buffer: 'brown', peak: 1.1, attack: 0.004, hold: 0.08, decay: 1.7, f0: 2600, f1: 70, wet: 0.5 })
      burst({ buffer: 'crackle', at: 0.05, peak: 0.5, attack: 0.01, decay: 1.4, f0: 1500, f1: 350, wet: 0.3 })
      for (let i = 0; i < 6; i++) burst({ buffer: 'white', at: 0.35 + i * i * 0.07, peak: 0.12, decay: 0.12, type: 'bandpass', f0: 900 + (i * 577) % 1500, q: 7, pan: (i % 3 - 1) * 0.5, wet: 0.2 })
    },
    // distance in metres. The caller fires this when the sound arrives (sky.onThunder already waits for it).
    thunder(d = 3000) {
      const near = Math.exp(-d / 5200), wall = mem.cockpit ? 0.5 : 1, r = 1 - near
      if (d < 2600) for (let i = 0; i < 4; i++) burst({ buffer: 'crackle', at: i * 0.07 * (1 + i * 0.4), peak: 0.5 * near * wall / (1 + i * 0.5), attack: 0.002, decay: 0.22, f0: 5200, f1: 700, wet: 0.35 })
      const rolls = 4 + Math.round(r * 4)
      for (let i = 0; i < rolls; i++) burst({ buffer: 'brown', at: i * (0.32 + r * 0.38) + ((i * 7919) % 13) * 0.02, peak: (0.85 * near + 0.16) * wall * (0.55 + ((i * 31) % 7) / 12) / (1 + i * 0.22), attack: 0.03 + r * 0.22, hold: 0.1, decay: 0.8 + r * 0.9, f0: 160 + near * 900, f1: 60, wet: 0.5, pan: ((i * 5) % 7 - 3) * 0.13 })
    },
    // N-wave: two sharp cracks a fuselage length apart, then the desert answers.
    boom(d = 600) {
      if (!once('boom', 1.5)) return
      const a = clamp(Math.pow(500 / Math.max(120, d), 0.75), 0.12, 1)
      for (const at of [0, 0.115]) { thump({ at, peak: 0.85 * a, f0: 95, f1: 26, attack: 0.002, decay: 0.24, wet: 0.7 }); burst({ buffer: 'white', at, peak: 0.55 * a, attack: 0.0015, decay: 0.05, f0: 6500, f1: 400, wet: 0.6 }) }
      burst({ buffer: 'brown', at: 0.2, peak: 0.5 * a, attack: 0.12, decay: 1.8, f0: 420, f1: 60, wet: 0.7 })
    },
    light(side = 0) {                                       // burner light: a soft whump
      const w = mem.cockpit ? 0.55 : 1, near = mem.near ?? 1
      thump({ peak: 0.42 * w * near, f0: 82, f1: 40, attack: 0.012, decay: 0.32 }); burst({ buffer: 'brown', peak: 0.5 * w * near, attack: 0.02, decay: 0.4, f0: 900, f1: 120, pan: side ? 0.25 : -0.25 })
    },
    gearStart() { thump({ peak: 0.2, f0: 120, f1: 60, decay: 0.14 }); burst({ buffer: 'pink', peak: 0.12, attack: 0.01, decay: 0.16, type: 'bandpass', f0: 500, q: 1 }) },
    gearLock() { for (const at of [0, 0.13, 0.31]) { thump({ at, peak: 0.26, f0: 140, f1: 55, decay: 0.13 }); burst({ buffer: 'white', at, peak: 0.07, decay: 0.05, type: 'bandpass', f0: 1300, q: 2.5 }) } },
    chute() { burst({ buffer: 'white', peak: 0.16, attack: 0.03, decay: 0.3, type: 'bandpass', f0: 2200, f1: 500, q: 0.8 }); thump({ at: 0.75, peak: 0.42, f0: 85, f1: 38, decay: 0.32 }); burst({ buffer: 'brown', at: 0.75, peak: 0.5, attack: 0.015, decay: 0.35, f0: 900, f1: 140 }) },
    chuteRelease() { thump({ peak: 0.18, f0: 150, f1: 70, decay: 0.1 }); burst({ buffer: 'pink', peak: 0.1, attack: 0.02, decay: 0.3, type: 'bandpass', f0: 900, f1: 300 }) }
  }
  const tones = {
    whoop: a => note({ f0: 420, f1: 980, peak: a, hold: 0.32, decay: 0.08 }),
    shaker: a => { note({ f0: 74, peak: a * 1.3, attack: 0.02, hold: 0.27, decay: 0.05, am: 23 }); note({ f0: 390, peak: a * 0.32, hold: 0.27, decay: 0.05, am: 23 }) },
    pair: a => { note({ f0: 880, peak: a, hold: 0.09, decay: 0.09 }); note({ at: 0.17, f0: 698, peak: a, hold: 0.12, decay: 0.14 }) },
    horn: a => { for (const f of [311, 392]) note({ f0: f, peak: a * 0.7, attack: 0.025, hold: 0.5, decay: 0.1 }) },
    ding: a => { note({ f0: 784, peak: a, hold: 0.02, decay: 0.7, type: 'sine' }); note({ f0: 1568, peak: a * 0.25, hold: 0.01, decay: 0.35, type: 'sine' }) },
    tick: a => note({ f0: 98, peak: a * 1.4, hold: 0.05, decay: 0.05, am: 27 })
  }

  // ---- per frame
  function update(ctx) {
    if (!g || !ctx?.state) return
    if (!options.context && ac.state !== 'running') return
    const s = ctx.state, now = ac.currentTime, e0 = s.engines[0], e1 = s.engines[1], cockpit = ctx.view === 'cockpit', fixed = ctx.view === 'flyby'
    const viewCut = mem.view !== ctx.view
    mem.state = s; mem.view = ctx.view; mem.cockpit = cockpit; mem.vs = s.onGround ? mem.vs : s.verticalSpeed
    set(g.world.gain, ctx.inMenu ? 0.3 : ctx.paused ? 0 : 1, ctx.paused && !ctx.inMenu ? 0.05 : 0.25)
    if (ctx.paused && !ctx.inMenu) return

    // --- where the listener is: distance, angle off the tail, closing speed, Mach cone
    let d = 43, aft = 0.75, right = 0, vr = 0, audible = 1
    const cam = ctx.camera?.position, o = ctx.world?.origin
    if (cam && o && s.position) {
      const x = cam.x + o.x - s.position.x, y = cam.y + o.y - s.position.y, z = cam.z + o.z - s.position.z, q = s.quaternion
      d = Math.max(1, Math.sqrt(x * x + y * y + z * z))
      // body +Z axis (aft) and the camera's right axis
      const ax = 2 * (q.x * q.z + q.w * q.y), ay = 2 * (q.y * q.z - q.w * q.x), az = 1 - 2 * (q.x * q.x + q.y * q.y)
      aft = (x * ax + y * ay + z * az) / d * 0.5 + 0.5
      const c = ctx.camera.quaternion
      if (c) { const rx = 1 - 2 * (c.y * c.y + c.z * c.z), ry = 2 * (c.x * c.y + c.w * c.z), rz = 2 * (c.x * c.z - c.w * c.y); right = -(x * rx + y * ry + z * rz) / d }
      if (fixed) {
        const v = s.velocity, V = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z)
        vr = V > 1 ? -(x * v.x + y * v.y + z * v.z) / d : 0                    // + = receding
        const jumped = viewCut || Math.abs(d - mem.dist) > 120 + V * 0.12
        if (V > SOUND * 0.97 && s.mach > 1) {
          const behind = -(x * v.x + y * v.y + z * v.z) / V, off = Math.sqrt(Math.max(0, d * d - behind * behind))
          const inside = behind > off * Math.sqrt(s.mach * s.mach - 1)
          audible = inside ? 1 : 0                                              // nothing at all until the shock arrives
          if (inside && mem.inside === false && !jumped) cues.boom(off)
          mem.inside = inside
        } else mem.inside = null
        if (jumped) mem.vr = vr
      } else mem.inside = null
    }
    mem.dist = d
    mem.vr += (vr - mem.vr) * 0.25
    const doppler = fixed ? clamp(SOUND / Math.max(120, SOUND + clamp(mem.vr, -230, 600)), 0.38, 2.4) : 1
    const near = mem.near = cockpit ? 1 : Math.pow(43 / Math.max(28, d), fixed ? 0.8 : 0.55) * audible
    const thin = 0.5 + 0.5 * Math.min(1, Math.sqrt(s.dynamicPressure > 50 && s.mach > 0.05 ? s.dynamicPressure / (70922 * s.mach * s.mach) : 1)) // ambient pressure ratio, from q and M

    // --- engines
    const n = (e0.n1 + e1.n1) / 2, spool = clamp((n - 0.5) / 0.5, 0, 1), run = clamp(n * 2, 0, 1), ab = Math.max(e0.burner, e1.burner) * 0.5 + (e0.burner + e1.burner) * 0.25
    const stutter = 1 - 0.55 * Math.max(e0.unstart, e1.unstart) * (0.5 + 0.5 * Math.sin(now * 61))
    const tauE = viewCut ? 0.03 : 0.07
    set(g.engine.gain, near * thin * (cockpit ? 0.62 : 1) * stutter, tauE)
    set(g.wall.frequency, cockpit ? 330 + 170 * spool : clamp(15000 / (1 + d / 420), 500, 13000), tauE)
    set(g.wall2.frequency, cockpit ? 900 : clamp(17000 / (1 + d / 900), 900, 15000), tauE)
    set(g.pan.pan, cockpit ? 0 : clamp(right * smooth(30, 140, d) * 0.75, -0.75, 0.75), 0.09)
    const rear = 0.55 + 0.75 * smooth(0.35, 0.95, aft)
    set(g.rumble.gain, run * (0.10 + 0.34 * spool * spool), 0.1)
    set(g.roar.gain, run * (0.05 + 0.62 * Math.pow(spool, 1.7)) * rear, 0.1)
    set(g.jet.gain, run * (0.028 + 0.17 * spool * spool) * (1.1 - 0.4 * aft), 0.1)
    set(g.burn.gain, ab * 0.72 * (cockpit ? 1.1 : rear), 0.09)
    set(g.crack.gain, ab * (cockpit ? 0.12 : 0.42 * rear * (0.35 + 0.65 * smooth(0.45, 0.85, aft))), 0.09)
    set(g.roarF.frequency, (300 + 260 * spool) * doppler, 0.1); set(g.jetF.frequency, (1150 + 900 * spool) * doppler, 0.1)
    set(g.crackF.frequency, clamp(3400 / (1 + d / 700), 500, 3400), 0.1)
    if (fixed || mem.rated) { const base = [1, 1, 1.13, 1.31, 0.92]; g.beds.forEach((b, i) => set(b.playbackRate, base[i] * Math.pow(doppler, 0.8), 0.05)); mem.rated = fixed }
    set(g.whineBus.gain, near * thin * (cockpit ? 0.11 : 0.34) * (1 - 0.45 * ab), tauE)
    set(g.whineF.frequency, cockpit ? 1500 : clamp(6000 / (1 + d / 500), 700, 6000), tauE)
    for (let i = 0; i < 2; i++) {
      const e = s.engines[i], w = g.whine[i], f = (260 + 1750 * e.n1 * e.n1) * (i ? 1.0046 : 1) * doppler
      for (const { o: osc, k } of w.osc) set(osc.frequency, f * k, 0.07)
      set(w.vol.gain, clamp(e.n1 * 2.2, 0, 1) * (0.16 + 0.10 * (1 - spool)) * (1 - 0.5 * smooth(0.85, 1, e.n1)) * (1 - 0.8 * e.unstart) * (1.25 - 0.7 * aft), 0.1)
      if (e.burner > 0.05 && mem.burner[i] <= 0.05 && now > 0.3) cues.light(i)
      mem.burner[i] = e.burner
      if (e.unstart > 0.3 && mem.unstart[i] <= 0.3) cues.unstart(i)
      mem.unstart[i] = e.unstart
    }

    // --- air
    const q = Math.sqrt(clamp(s.dynamicPressure, 0, 60000) / 34000), fast = clamp(s.tas / 320, 0, 1)
    const dirty = 1 + s.gear * 0.7 * smooth(60, 130, s.tas) + (s.buffet ?? 0) * 0.8
    set(g.wind.gain, q * (cockpit ? 0.34 : fixed ? 0.10 * near : 0.24) * dirty, 0.12)
    set(g.windF.frequency, (cockpit ? 240 : 330) + (cockpit ? 420 : 760) * Math.min(1.2, q) + 120 * fast, 0.15)
    set(g.hiss.gain, q * (cockpit ? 0.022 : fixed ? 0 : 0.035), 0.12)
    set(g.cabin.gain, cockpit ? 0.055 : 0, tauE)
    set(g.buffet.gain, clamp(s.buffet ?? 0, 0, 1) * (cockpit ? 0.9 : 0.45), 0.08)

    // --- rain. Reads the sky's live rain amount if it has one, else the preset name.
    const wx = ctx.sky?.wx?.cur, name = typeof ctx.sky?.weather === 'string' ? ctx.sky.weather : ctx.sky?.weather?.name ?? ''
    const cold = (wx?.temp ?? 10) < 1, rain = (wx?.rain ?? (/storm|rain/i.test(name) ? 1 : 0)) * (cold ? 0.15 : 1) * (1 - smooth(1800, 5200, s.altitude)) * (ctx.inMenu ? 0.6 : 1)
    set(g.rain.gain, rain * (cockpit ? 0.30 : 0.17) * (1 + 0.5 * fast), 0.4); set(g.drops.gain, rain * (cockpit ? 0.8 : 0.15), 0.4); set(g.rainF.frequency, cockpit ? 3600 : 7500, tauE)

    // --- wheels, gear, chute
    const spin = s.onGround ? s.wheelSpeed : 0
    set(g.roll.gain, Math.min(1, spin / 85) * (cockpit ? 0.85 : 0.42 * near) + (s.onGround ? s.brakes * Math.min(1, spin / 30) * 0.12 : 0), 0.08)
    set(g.rollF.frequency, 55 + spin * 1.3, 0.15)
    const moving = Math.abs(s.gear - s.gearTarget) > 0.004
    if (mem.gear !== null && moving !== mem.gearMoving) moving ? cues.gearStart() : cues.gearLock()
    mem.gearMoving = moving; mem.gear = s.gear
    set(g.hyd.gain, moving ? (cockpit ? 0.10 : 0.045 * near) : 0, 0.12)
    if (s.chute > 0 && mem.chute <= 0) cues.chute(); else if (s.chute <= 0 && mem.chute > 0.2) cues.chuteRelease()
    mem.chute = s.chute
    set(g.chute.gain, s.chute * Math.min(1, s.tas / 75) * (cockpit ? 0.16 : 0.3 * near), 0.12)
    if (mem.ground === false && s.onGround && !s.crashed) cues.touchdown()
    mem.ground = s.onGround
    if (s.crashed && !mem.crashed) cues.crash()
    mem.crashed = s.crashed

    // --- warnings: one voice at a time, easing off once you have clearly heard it
    let pick = null
    if (!ctx.inMenu && !s.crashed && s.warnings.length) for (const t of TONES) if (s.warnings.some(w => t[0].test(String(w?.text ?? w)))) { pick = t; break }
    if (!pick) mem.tone = ''
    else {
      if (mem.tone !== pick[1]) { mem.tone = pick[1]; mem.toneSince = now; mem.toneAt = Math.max(mem.toneAt, now) }
      if (now >= mem.toneAt) { mem.toneAt = now + pick[2]; tones[pick[1]](pick[3] * (now - mem.toneSince > 7 ? 0.45 : 1)) }
    }
  }

  // ---- life cycle: contexts only run after a gesture, and can be interrupted by the system at any time
  function resume() { if (wanted && ac && ac.state !== 'running' && ac.state !== 'closed') ac.resume?.().catch(() => {}) }
  function start() {
    wanted = true
    if (!ac) {
      const C = globalThis.AudioContext ?? globalThis.webkitAudioContext
      if (!C) return
      ac = new C({ latencyHint: 'interactive' })
      for (const t of ['pointerdown', 'keydown', 'touchend']) globalThis.addEventListener?.(t, resume, { capture: true, passive: true })
      globalThis.document?.addEventListener('visibilitychange', () => { if (!document.hidden) resume() })
    }
    if (!g) build()
    resume()
  }
  if (options.context) start()

  return {
    start, update,
    setMuted(v) { muted = !!v; if (g) { g.master.gain.cancelScheduledValues(ac.currentTime); g.master.gain.setTargetAtTime(muted ? 0 : 0.72, ac.currentTime, 0.04) } },
    get muted() { return muted },
    get context() { return ac },
    cue(name, value) { if (g && (options.context || ac.state === 'running') && Object.hasOwn(cues, name)) cues[name](value) }
  }
}
