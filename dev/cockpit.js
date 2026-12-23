// Cockpit harness. ?phase=runway|climb|cruise|approach &elev=35 (sun elevation, deg) &saz=140 (sun azimuth relative to nose) &yaw=0 &pitch=-4 &fov=65 &ac=1 (real airframe) &sky=1 (real sky) &ui=1 &anim=0
import { AgXToneMapping, BackSide, DirectionalLight, Mesh, PerspectiveCamera, PMREMGenerator, Scene, ShaderMaterial, SphereGeometry, Vector3, WebGLRenderer, Quaternion, NoToneMapping } from 'three'
import { createAircraftState } from '../src/core/state.js'
import { World } from '../src/core/world.js'
import { attitudeQuaternion, enuBasis, geodeticToECEF, DEG } from '../src/core/geo.js'
import { clipAirframe, createCockpit } from '../src/cockpit/index.js'
import { fontsReady } from '../src/ui/fonts.js'
const q = new URLSearchParams(location.search), num = (k, d) => q.has(k) ? +q.get(k) : d
const phase = q.get('phase') ?? 'cruise', elev = num('elev', 35), real = q.has('sky')
const renderer = new WebGLRenderer({ antialias: !real, logarithmicDepthBuffer: true, powerPreference: 'high-performance' })
renderer.setPixelRatio(1); renderer.setSize(innerWidth, innerHeight); document.body.append(renderer.domElement)
renderer.toneMapping = real ? NoToneMapping : AgXToneMapping; renderer.toneMappingExposure = 10
const scene = new Scene(), camera = new PerspectiveCamera(num('fov', 65), innerWidth / innerHeight, 0.3, 5e7), world = new World(), state = createAircraftState()
const P = {
  runway: { lat: 37.235, lon: -115.811, altitude: 1360, heading: 145, pitch: 0.4, bank: 0, alpha: 0.4, keas: 0, mach: 0, dynamicPressure: 0, verticalSpeed: 0, throttle: 0.05, gear: 1, gearTarget: 1, brakes: 1, tit: 290, fuel: 25000, n1: .62, b: 0, egt: 420, ff: 1.2, sp: 0, by: 1 },
  climb: { lat: 36.9, lon: -115.6, altitude: 3100, heading: 152, pitch: 13, bank: -18, alpha: 5.2, keas: 288, mach: 0.55, dynamicPressure: 14000, verticalSpeed: 22, throttle: 1, gear: 0.5, gearTarget: 0, brakes: 0, tit: 300, fuel: 24000, n1: 1, b: 1, egt: 805, ff: 7.4, sp: 0, by: .9, onGround: false },
  cruise: { lat: 38.62, lon: -112.3, altitude: 24680, heading: 84, pitch: 6.2, bank: 12, alpha: 6, keas: 372, mach: 3.21, dynamicPressure: 19500, verticalSpeed: 1.6, throttle: 0.93, gear: 0, gearTarget: 0, brakes: 0, tit: 691, fuel: 16400, n1: 1, b: .7, egt: 790, ff: 3.3, sp: .95, by: .12, onGround: false },
  approach: { lat: 34.66, lon: -117.9, altitude: 1120, heading: 263, pitch: 8.8, bank: 2, alpha: 9.7, keas: 178, mach: 0.29, dynamicPressure: 5100, verticalSpeed: -4.6, throttle: 0.42, gear: 1, gearTarget: 1, brakes: 0, tit: 292, fuel: 5200, n1: .78, b: 0, egt: 560, ff: 1.9, sp: 0, by: 1, onGround: false }
}[phase]
Object.assign(state, P); state.engines.forEach(e => { e.n1 = P.n1; e.burner = P.b; e.egt = P.egt; e.fuelFlow = P.ff; e.spike = P.sp; e.bypass = P.by }); state.skinTemp = P.tit - 60
if (phase === 'cruise') { state.autopilot.enabled = true; state.warnings = q.has('warn') ? ['UNSTART L'] : []; if (q.has('warn')) state.engines[0].unstart = 1 }
state.elevon.left = .1; state.elevon.right = -.05
geodeticToECEF(state.lat, state.lon, state.altitude, state.position); world.update(state.position)
const att = () => attitudeQuaternion(state.lat, state.lon, state.heading, state.pitch, state.bank, state.quaternion); att()
const { e, n, u } = enuBasis(state.lat, state.lon), az = (state.heading + num('saz', 140)) * DEG
const sunDir = new Vector3().addScaledVector(n, Math.cos(az) * Math.cos(elev * DEG)).addScaledVector(e, Math.sin(az) * Math.cos(elev * DEG)).addScaledVector(u, Math.sin(elev * DEG))
let sky = { sunDirection: sunDir, exposure: 10 }
const airfields = { runways: [{ id: 'a', airport: 'Palmdale', lat: 34.629, lon: -118.084, heading: 265 }, { id: 'b', airport: 'Groom Lake', lat: 37.235, lon: -115.811, heading: 145 }] }
const flight = { nav: phase === 'approach' ? { ils: true, localizer: -.3, glideslope: .25, distance: 9200, bearing: 262 } : undefined }
const day = Math.max(0, Math.min(1, (elev + 6) / 14))
if (real) {
  const { createSky } = await import('../src/sky/index.js')
  sky = await createSky({ renderer, scene, camera, world }); sky.setQuality(q.get('quality') ?? 'high'); sky.setSize(innerWidth, innerHeight)
  const { utcFor } = await import('../src/ui/index.js'); sky.setTime(utcFor({ elev, rising: q.has('rising') }, state.lat, state.lon, new Date('2026-06-21T12:00:00Z'))); sky.setWeather(q.get('wx') ?? 'scattered')
} else {
  const dome = new Mesh(new SphereGeometry(4e5, 48, 32), new ShaderMaterial({ side: BackSide, depthWrite: false, uniforms: { uU: { value: u }, uS: { value: sunDir }, uD: { value: day } },
    vertexShader: '#include <common>\n#include <logdepthbuf_pars_vertex>\nvarying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);\n#include <logdepthbuf_vertex>\n}',
    fragmentShader: '#include <common>\n#include <logdepthbuf_pars_fragment>\nuniform vec3 uU,uS; uniform float uD; varying vec3 vP; void main(){\n#include <logdepthbuf_fragment>\n vec3 d=normalize(vP); float h=dot(d,uU); vec3 s=mix(vec3(.03,.045,.06),vec3(.006,.016,.045),smoothstep(0.,.5,h)); vec3 g=mix(vec3(.022,.02,.015),vec3(.03,.035,.04),exp(h*14.)); vec3 c=mix(g,s,smoothstep(-.004,.004,h)); c*=uD+.002; c+=vec3(1.,.9,.75)*uD*(5.*smoothstep(.99995,.99997,dot(d,uS))+.05*pow(max(dot(d,uS),0.),200.)); gl_FragColor=vec4(c,1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}' }))
  const es = new Scene(); es.add(dome); const pm = new PMREMGenerator(renderer); renderer.toneMapping = NoToneMapping; scene.environment = pm.fromScene(es, 0, 1, 1e6).texture; renderer.toneMapping = AgXToneMapping; scene.add(dome)
  const sun = new DirectionalLight(0xfff1dc, 0.16 * Math.max(0, Math.min(1, elev / 6))); sun.position.copy(sunDir).multiplyScalar(1000); scene.add(sun, sun.target)
}
let eye = new Vector3(0, 1.35, -9.5), aircraft = null
if (q.has('ac')) { const { createAircraft } = await import('../src/aircraft/index.js'); aircraft = createAircraft({ renderer }); scene.add(aircraft.group); aircraft.setCockpitView(true); eye = aircraft.cockpitEye; if (!q.has('noclip')) clipAirframe(aircraft.materials, eye).value = 1 }
const t0 = performance.now(), cockpit = createCockpit({ renderer, eye }); window.buildMs = performance.now() - t0
const holder = aircraft?.group ?? cockpit.group; if (aircraft) aircraft.group.add(cockpit.group); else scene.add(cockpit.group)
await fontsReady
let ui = null
if (q.has('ui')) { const { createUI } = await import('../src/ui/index.js'); const d = document.createElement('div'); d.style.cssText = 'position:fixed;inset:0'; document.body.append(d); ui = createUI({ root: d, state, flight, sky, airfields }); ui.showMenu(); ui.hideMenu() }
const ctx = { dt: 1 / 60, realDt: 1 / 60, time: 0, state, world, camera, renderer, scene, sky, view: 'cockpit', flight, airfields }, q1 = new Quaternion(), q2 = new Quaternion(), v = new Vector3()
let worst = 0, sum = 0, cnt = 0
window.look = { yaw: num('yaw', 0), pitch: num('pitch', -4) }
function frame(t) {
  requestAnimationFrame(frame); ctx.time = t / 1000
  if (q.get('anim') !== '0') { const s = ctx.time; state.bank = P.bank + Math.sin(s * .5) * 3; state.pitch = P.pitch + Math.sin(s * .8) * .8; state.elevon.left = Math.sin(s) * .5; state.elevon.right = Math.sin(s * 1.3) * .5; att() }
  holder.position.copy(state.position).sub(world.origin); holder.quaternion.copy(state.quaternion); holder.updateMatrixWorld(true)
  camera.position.copy(eye).applyQuaternion(state.quaternion).add(holder.position)
  camera.quaternion.copy(state.quaternion).multiply(q1.setFromAxisAngle(v.set(0, 1, 0), -window.look.yaw * DEG)).multiply(q2.setFromAxisAngle(v.set(1, 0, 0), window.look.pitch * DEG)); camera.updateMatrixWorld()
  aircraft?.update(ctx)
  const a = performance.now(); cockpit.update(ctx); const d = performance.now() - a; if (cnt++ > 40) { sum += d; worst = Math.max(worst, d) } window.cost = { avg: sum / Math.max(1, cnt - 41), worst }
  ui?.update(ctx)
  if (real) { sky.update(ctx); renderer.info.reset(); sky.render(1 / 60) } else renderer.render(scene, camera)
  window.info = { calls: renderer.info.render.calls, tris: renderer.info.render.triangles }
}
requestAnimationFrame(frame); setTimeout(() => { window.__ready = true }, 600)
