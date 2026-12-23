import { NoToneMapping, PerspectiveCamera, Scene, SRGBColorSpace, WebGLRenderer } from 'three'
import { World } from './core/world.js'
import { createAircraftState } from './core/state.js'
import { geodeticToECEF } from './core/geo.js'
import { CameraRig } from './camera.js'
import { createGlobe } from './globe/index.js'
import { createSky } from './sky/index.js'
import { createAircraft } from './aircraft/index.js'
import { createAirfields } from './airfield/index.js'
import { createFlight } from './flight/index.js'
import { createCockpit, clipAirframe } from './cockpit/index.js'
import { createUI } from './ui/index.js'
import { createAudio } from './audio/index.js'

const params = new URLSearchParams(location.search)
const canvas = document.getElementById('view')

function fatal(title, detail) {
  const el = document.getElementById('fatal')
  el.style.display = 'grid'
  el.textContent = `${title}\n\n${detail}`
}

const asList = v => (Array.isArray(v) ? v : v ? [v] : []).map(x => typeof x === 'string' ? x : x.text ?? String(x))
function creditList(globe, airfields) {
  return [
    ...asList(globe.attribution).map(text => ({ title: /^Elevation/.test(text) ? 'Elevation' : /^US /.test(text) ? 'United States imagery' : /Sentinel/.test(text) ? 'World imagery' : 'Oceans and night lights', text: text.replace(/^(Elevation|Imagery|US imagery): /, '') })),
    { title: 'Airfields', text: [...asList(airfields.attribution), 'Open Database License. Contains modified Copernicus Sentinel data.'].join('. ') },
    { title: 'Sky and clouds', text: '@takram/three-atmosphere and @takram/three-clouds, MIT License. Rendering: three.js, MIT License; postprocessing, zlib License. Precomputed atmospheric scattering © 2017 Eric Bruneton, © 2008 INRIA, BSD 3-Clause License.' },
    { title: 'Aircraft reference', text: 'Dimensions: NASA Dryden/Armstrong Flight Research Center graphics EG-0075-02 and EG-0075-05 (public domain).' },
    { title: 'Performance reference', text: 'SR-71A-1 Flight Manual (declassified, via archive.org); Col. Buz Carpenter, "SR-71 Fun Facts" (roadrunnersinternationale.com).' }
  ]
}

async function boot() {
  let renderer
  try {
    renderer = new WebGLRenderer({ canvas, antialias: false, logarithmicDepthBuffer: true, powerPreference: 'high-performance', stencil: false })
  } catch (err) {
    fatal('This simulator needs WebGL 2.', 'Enable hardware acceleration in your browser settings, then reload.')
    throw err
  }
  renderer.outputColorSpace = SRGBColorSpace
  renderer.toneMapping = NoToneMapping // the sky module tone maps in post
  renderer.shadowMap.enabled = false
  renderer.info.autoReset = false
  const maxDpr = () => Math.min(devicePixelRatio, quality === 'ultra' ? 2 : quality === 'high' ? 1.25 : 1)
  let quality = params.get('quality') ?? localStorage.getItem('habu.quality') ?? 'high'
  renderer.setPixelRatio(maxDpr())
  renderer.setSize(innerWidth, innerHeight, false)

  const scene = new Scene()
  const camera = new PerspectiveCamera(50, innerWidth / innerHeight, 0.3, 5e7)
  scene.add(camera)
  const world = new World()
  const state = createAircraftState()
  const start = geodeticToECEF(37.235, -115.811, 1400)
  world.update(start)
  state.position.copy(start)

  const globe = createGlobe({ renderer, world, scene })
  if (globe.group && !globe.group.parent) scene.add(globe.group)
  const airfields = createAirfields({ world, globe, renderer })
  scene.add(airfields.group)

  // The UI needs flight and sky, which load later: hand it live getters.
  const late = {}
  const audio = createAudio()
  const ui = createUI({
    root: document.getElementById('ui'), state, airfields,
    credits: creditList(globe, airfields),
    get flight() { return late.flight }, get sky() { return late.sky }, onAction
  })
  ui.setLoading(0.05, 'Atmosphere tables')
  const sky = late.sky = await createSky({ renderer, scene, camera, world })
  sky.setQuality(quality)
  ui.setLoading(0.35, 'Airframe')
  await new Promise(r => setTimeout(r))
  const aircraft = createAircraft({ renderer })
  scene.add(aircraft.group)
  if (aircraft.effects) scene.add(aircraft.effects)
  const cockpit = createCockpit({ renderer, eye: aircraft.cockpitEye })
  aircraft.group.add(cockpit.group)
  cockpit.group.visible = false
  const clip = clipAirframe(aircraft.materials, aircraft.cockpitEye) // hides forebody skin that crosses the windshield
  ui.setLoading(0.5, 'Flight controls')
  const flight = late.flight = createFlight({ state, globe, airfields, sky, contactPoints: aircraft.contactPoints })
  const rig = new CameraRig(camera, world, globe)
  rig.cockpitEye.copy(aircraft.cockpitEye)

  let simTime = new Date()
  let spawn = airfields.spawns[0]
  let paused = true, inMenu = true, crashShown = false, busy = false

  const setView = v => {
    v === 'next' ? rig.next() : rig.set(v)
    aircraft.setCockpitView(rig.isCockpit)
    cockpit.group.visible = rig.isCockpit
    clip.value = rig.isCockpit ? 1 : 0
    if (!inMenu) ui.toast(rig.name)
  }

  function place(s) {
    flight.reset(s)
    world.update(state.position)
    crashShown = false
    rig.cut = true
    rig.flybyValid = false
  }

  async function begin(s, { utc, weather } = {}) {
    if (busy) return
    busy = true
    spawn = s
    try {
      const when = utc ?? s.utc
      if (when) { simTime = new Date(when); sky.setTime(simTime) }
      const w = weather ?? s.weather
      if (w) sky.setWeather(w)
      ui.setLoading(0.1, 'Streaming terrain')
      place(s)
      const poll = setInterval(() => ui.setLoading(0.1 + 0.85 * (globe.progress ?? 0), 'Streaming terrain'), 150)
      await Promise.race([globe.preload(s.lat, s.lon, s.onGround ? 9000 : 40000), new Promise(r => setTimeout(r, 30000))])
      clearInterval(poll)
      place(s) // again, on the now-refined ground
      ui.setLoading(1, '')
      ui.hideMenu()
      inMenu = false; paused = false
      flight.input.enabled = true
      canvas.focus()
      setView('chase')
    } finally { busy = false }
  }

  function onAction(a) {
    switch (a.type) {
      case 'start': audio.start(); begin(a.spawn, a); break
      case 'resume': paused = false; break
      case 'restart': paused = false; begin(spawn); break
      case 'menu': inMenu = true; paused = true; ui.showMenu(); setView('orbit'); break
      case 'weather': sky.setWeather(a.name); break
      case 'time': simTime = new Date(a.utc); sky.setTime(simTime); break
      case 'quality':
        quality = a.value; localStorage.setItem('habu.quality', quality)
        sky.setQuality(quality); renderer.setPixelRatio(maxDpr()); resize(); break
      case 'assists': flight.assists = a.value; break
      case 'mute': audio.setMuted(a.value); break
      case 'teleport': begin({ id: 'teleport', name: 'Map position', onGround: false, gear: false, speed: 260, heading: 0, altitude: 6000, ...a }); break
    }
  }

  const input = flight.input
  for (const v of ['next', 'chase', 'cockpit', 'orbit', 'flyby', 'wing', 'tail']) input.on(`view.${v}`, () => setView(v))
  input.on('view.recenter', () => rig.recenter())
  input.on('weather.next', () => {
    const names = sky.presets.map(p => p.name ?? p)
    const cur = sky.weather?.name ?? sky.weather
    const next = names[(names.indexOf(cur) + 1) % names.length]
    sky.setWeather(next); ui.toast(`Weather: ${sky.presets.find(p => (p.name ?? p) === next)?.label ?? next}`)
  })
  const stepTime = min => {
    simTime = new Date(+simTime + min * 60000); sky.setTime(simTime)
    const solar = ((simTime.getUTCHours() + simTime.getUTCMinutes() / 60 + state.lon / 15) % 24 + 24) % 24
    ui.toast(`Local solar time ${String(Math.floor(solar)).padStart(2, '0')}:${String(Math.floor(solar % 1 * 60)).padStart(2, '0')}`)
  }
  input.on('time.forward', () => stepTime(30))
  input.on('time.back', () => stepTime(-30))
  input.on('menu', () => onAction({ type: 'menu' }))
  input.on('map', () => ui.toggleMap())
  input.on('help', () => ui.toggleHelp())
  input.on('pause', () => ui.showPause())
  input.on('reset', () => onAction({ type: 'restart' }))
  input.on('hud.toggle', () => ui.toggleHud())
  let muted = false
  input.on('mute', () => { muted = !muted; audio.setMuted(muted); ui.toast(muted ? 'Sound off' : 'Sound on') })

  addEventListener('keydown', e => {
    if (ui.handleKey(e)) { e.preventDefault(); e.stopImmediatePropagation() }
  }, { capture: true })
  const pauseIfFlying = () => { if (!inMenu && !paused && !params.has('auto')) ui.showPause() }
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseIfFlying() })

  flight.on?.('unstart', () => audio.cue('unstart'))
  flight.on?.('touchdown', () => audio.cue('touchdown'))
  flight.on?.('crash', () => audio.cue('crash'))
  flight.on?.('message', m => ui.toast(m.text))
  flight.on?.('warp', m => ui.toast(m.timeScale > 1 ? `Time warp ${m.timeScale}x` : 'Normal time'))
  sky.onThunder?.(d => audio.cue('thunder', d))

  function resize() {
    camera.aspect = innerWidth / innerHeight
    camera.updateProjectionMatrix()
    renderer.setSize(innerWidth, innerHeight, false)
    sky.setSize(innerWidth, innerHeight)
  }
  addEventListener('resize', resize)
  resize()
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); fatal('The graphics context was lost.', 'Reload the page to continue. If it happens again, choose a lower quality in the menu.') })

  const ctx = { dt: 0, time: 0, state, world, camera, renderer, scene, globe, sky, view: rig.view, flight, airfields, audio, paused: true }
  let last = performance.now(), menuSpin = 0
  const frameTimes = new Float32Array(240); let fi = 0

  function frame(now) {
    requestAnimationFrame(frame)
    const real = Math.min(0.1, (now - last) / 1000)
    frameTimes[fi++ % 240] = now - last
    last = now
    step(real)
  }

  function step(real) {
    const open = ui.isOpen
    input.enabled = !open && !inMenu
    const stop = paused || inMenu || busy || (open && ui.pausesSim)
    const dt = stop ? 0 : real * (state.timeScale || 1)
    if (!stop) flight.update(real) // applies state.timeScale internally
    world.update(state.position)

    aircraft.group.position.copy(state.position).sub(world.origin)
    aircraft.group.quaternion.copy(state.quaternion)
    aircraft.group.updateMatrixWorld(true)

    if (inMenu) { menuSpin += real * 5; rig.yawT = menuSpin }
    else if (!open) rig.orbit(input.axis('camX'), input.axis('camY'), input.axis('camZoom'), real)
    rig.update(state, dt, real)

    if (dt) sky.advanceTime(dt)
    ctx.dt = dt; ctx.realDt = real; ctx.time += dt; ctx.view = rig.view; ctx.paused = stop; ctx.inMenu = inMenu
    globe.update(ctx)
    airfields.update(ctx)
    aircraft.update(ctx)
    if (rig.isCockpit) cockpit.update(ctx)
    sky.update(ctx)
    audio.update(ctx)
    ui.update(ctx)
    renderer.info.reset()
    sky.render(real)

    if (state.crashed && !crashShown && !inMenu) {
      crashShown = true
      setTimeout(() => ui.showCrash(state.crashReason, flight.stats), 1800)
    }
  }

  ui.setLoading(0.6, 'Streaming terrain')
  place(spawn)
  if (spawn.utc) { simTime = new Date(spawn.utc); sky.setTime(simTime) }
  await Promise.race([globe.preload(spawn.lat, spawn.lon, 6000), new Promise(r => setTimeout(r, 12000))])
  place(spawn)
  ui.setLoading(1, '')
  setView('orbit')
  ui.showMenu()
  requestAnimationFrame(t => { last = t; frame(t) })

  window.__sim = { renderer, scene, camera, world, state, globe, sky, aircraft, airfields, flight, rig, ui, audio, onAction, setView, begin, step,
    frameStats() { const a = [...frameTimes].filter(Boolean).sort((x, y) => x - y); return { n: a.length, p50: a[a.length >> 1], p95: a[Math.floor(a.length * 0.95)], max: a.at(-1), calls: renderer.info.render.calls, tris: renderer.info.render.triangles } } }

  const auto = params.get('auto')
  if (auto) await begin(airfields.spawns.find(s => s.id === auto) ?? spawn, { weather: params.get('weather') ?? undefined, utc: params.get('utc') ?? undefined })
  if (params.get('view')) setView(params.get('view'))
  window.__ready = true
}

boot().catch(err => {
  console.error(err)
  const el = document.getElementById('fatal')
  if (el.style.display !== 'grid') fatal('The simulator could not start.', `${err.message}\n\nReload the page to try again.`)
})
