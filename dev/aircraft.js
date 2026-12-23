// Aircraft harness. URL params: az el dist tx ty tz fov | gear burner spike mach alt aoa skin comp canopy chute elev rud nav land unstart
//   sunaz sunel env=sky|dusk|night|high  ground=1|0  anim=1 (time runs)  view=cockpit  t=seconds to pre-simulate  size=atlas size
import * as T from 'three'
import { createAircraftState } from '../src/core/state.js'
import { World } from '../src/core/world.js'
import { attitudeQuaternion, geodeticToECEF, mapFrameQuaternion } from '../src/core/geo.js'
import { createAircraft } from '../src/aircraft/index.js'
import { lightingUniforms } from '../src/sky/lighting.js'

const P = new URLSearchParams(location.search), n = (k, d) => P.has(k) ? +P.get(k) : d, DEG = Math.PI / 180
const renderer = new T.WebGLRenderer({ antialias: P.get('aa') !== '0', logarithmicDepthBuffer: true, powerPreference: 'high-performance' })
renderer.setSize(innerWidth, innerHeight); renderer.toneMapping = T.AgXToneMapping; renderer.toneMappingExposure = n('exp', { night: 60, dusk: 15 }[P.get('env')] ?? 8.6)
renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFShadowMap; document.body.appendChild(renderer.domElement)
const scene = new T.Scene(), camera = new T.PerspectiveCamera(n('fov', 32), innerWidth / innerHeight, .3, 5e7), world = new World(), state = createAircraftState()

const lat = 39.13, lon = -121.43, ground = P.get('ground') !== '0', alt = n('alt', ground ? 1.73 : 6000), Q = mapFrameQuaternion(lat, lon)
const gear = n('gear', ground ? 1 : 0), comp = n('comp', ground ? 1 : 0)
geodeticToECEF(lat, lon, alt, state.position); attitudeQuaternion(lat, lon, 0, n('pitch', 0), n('bank', 0), state.quaternion)
world.origin.copy(state.position)
Object.assign(state, { lat, lon, altitude: alt, agl: ground ? 0 : alt, mach: n('mach', 0), alpha: n('aoa', 0), skinTemp: n('skin', 290), gear, canopy: n('canopy', 0), chute: n('chute', 0), rudder: n('rud', 0), onGround: ground, wheelSpeed: n('wheel', 0), oat: Math.max(216.65, 288.15 - .0065 * alt) })
state.tas = state.mach * 20.05 * Math.sqrt(state.oat); state.groundSpeed = state.tas
state.velocity.set(0, 0, -state.tas).applyQuaternion(state.quaternion)
state.gearCompression = [.15 * comp, .2 * comp, .2 * comp]; state.elevon.left = n('elev', 0) + n('ail', 0); state.elevon.right = n('elev', 0) - n('ail', 0)
state.lights.landing = n('land', 0) > 0; state.lights.nav = n('nav', 1) > 0; state.lights.strobe = n('strobe', 1) > 0
for (const e of state.engines) Object.assign(e, { burner: n('burner', 0), spike: n('spike', 0), n1: n('n1', .6), egt: n('egt', 600), unstart: 0 })
if (P.has('unstart')) state.engines[1].unstart = 1
for (let h = 0, d; h < 1; h++) { const p = 101325 * Math.pow(Math.max(1 - 2.2557e-5 * Math.min(alt, 11000), .01), 5.2559) * (alt > 11000 ? Math.exp(-(alt - 11000) / 6341.6) : 1); state.dynamicPressure = .7 * p * state.mach ** 2 }

// ---- sky: gradient + soft clouds, sun kept out of the environment (it is the directional light) ----
const envs = {                                          // radiance in the sky module's real scene units (sun ~1.3 at sea level)
  sky: { z: [.022, .046, .105], h: [.105, .13, .165], g: [.062, .058, .050], sun: [1, .95, .86], si: 1.30, cl: .22 },
  high: { z: [.0035, .009, .036], h: [.10, .18, .32], g: [.11, .15, .22], sun: [1, .98, .94], si: 1.65, cl: 0 },
  dusk: { z: [.007, .013, .036], h: [.17, .085, .048], g: [.011, .010, .011], sun: [1, .52, .24], si: .36, cl: .07 },
  night: { z: [.0003, .0005, .0011], h: [.001, .0012, .0017], g: [.0002, .0002, .0002], sun: [.6, .75, 1], si: .005, cl: 0 }
}
const E = envs[P.get('env') ?? 'sky'], sunDir = new T.Vector3().setFromSphericalCoords(1, (90 - n('sunel', 38)) * DEG, (180 - n('sunaz', 140)) * DEG).applyQuaternion(Q)
lightingUniforms.uSunDirWorld?.value?.copy(sunDir)
const up = new T.Vector3(0, 1, 0).applyQuaternion(Q)
const skyMat = new T.ShaderMaterial({ side: T.BackSide, depthWrite: false, depthTest: false, uniforms: { Z: { value: E.z }, H: { value: E.h }, G: { value: E.g }, U: { value: up }, S: { value: sunDir }, SC: { value: E.sun }, C: { value: E.cl }, disc: { value: 1 }, iq: { value: new T.Matrix3().setFromMatrix4(new T.Matrix4().makeRotationFromQuaternion(Q.clone().invert())) } },
  vertexShader: 'varying vec3 d; void main(){ d = mat3(modelMatrix) * position; gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * d, 1.); }',
  fragmentShader: `varying vec3 d; uniform vec3 Z,H,G,U,S,SC; uniform float C, disc; uniform mat3 iq;
  float h3(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float n3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.-2.*f); return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z); }
  void main(){ vec3 v = normalize(d); float e = dot(v, U); vec3 c = mix(H, Z, pow(clamp(e, 0., 1.), .42)); c = mix(c, G, smoothstep(.004, -.03, e));
  vec3 q = iq * v; if (e > .02) { vec2 p = q.xz / (q.y + .12) * 1.4; float f = 0., a = .5; for (int i = 0; i < 5; i++) { f += a * n3(vec3(p, 3.)); p *= 2.1; a *= .5; } c = mix(c, vec3(C) * mix(vec3(1.), SC, .4), C > 0. ? smoothstep(.46, .78, f) * smoothstep(.02, .2, e) * .85 : 0.); }
  float m = max(dot(v, S), 0.); c += SC * (pow(m, 350.) * .4 + pow(m, 12.) * .09) * H.b * 4.; if (disc > .5) c += SC * smoothstep(.99995, .99998, m) * 40.;
  gl_FragColor = vec4(c, 1.); #include <tonemapping_fragment>
  #include <colorspace_fragment>
  }`.replace('; #include', ';\n#include') })
const sky = new T.Mesh(new T.SphereGeometry(100, 48, 24), skyMat); sky.frustumCulled = false; sky.renderOrder = -10
const es = new T.Scene(); es.add(sky); skyMat.uniforms.disc.value = 0; skyMat.toneMapped = false
const pm = new T.PMREMGenerator(renderer); scene.environment = pm.fromScene(es, 0, .1, 1000).texture; skyMat.toneMapped = true; skyMat.needsUpdate = true; skyMat.uniforms.disc.value = 1; scene.add(sky)
const sun = new T.DirectionalLight(new T.Color(...E.sun), E.si); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -.0004; sun.shadow.normalBias = .02
Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20, near: 1, far: 120 }); sun.position.copy(sunDir).multiplyScalar(60); scene.add(sun, sun.target)
if (ground) {
  const c = document.createElement('canvas'); c.width = c.height = 1024; const g = c.getContext('2d'); g.fillStyle = '#8d8b86'; g.fillRect(0, 0, 1024, 1024)
  for (let i = 0; i < 26000; i++) { const v = 110 + Math.random() * 60; g.fillStyle = `rgba(${v},${v},${v - 4},.25)`; g.fillRect(Math.random() * 1024, Math.random() * 1024, 1 + Math.random() * 3, 1 + Math.random() * 3) }
  g.strokeStyle = '#55534f'; g.lineWidth = 3; for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(i * 256, 0); g.lineTo(i * 256, 1024); g.moveTo(0, i * 256); g.lineTo(1024, i * 256); g.stroke() }
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(30, 30); t.anisotropy = 16
  const m = new T.Mesh(new T.PlaneGeometry(720, 720), new T.MeshStandardMaterial({ map: t, roughness: .92 })); m.quaternion.copy(Q).multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), -Math.PI / 2)); m.position.copy(up).multiplyScalar(-1.73); m.receiveShadow = true; scene.add(m)
}
const air = createAircraft({ renderer, atlasSize: n('size', 4096) }); scene.add(air.group, air.effects)
if (P.get('view') === 'cockpit') air.setCockpitView(true)
let real = null
if (P.get('sky') === 'real') {                          // the actual sky module and its full post chain
  const { createSky } = await import('../src/sky/index.js'); renderer.toneMapping = T.NoToneMapping; scene.remove(sky, sun, sun.target); scene.environment = null
  real = await createSky({ renderer, scene, camera, world }); real.setSize(innerWidth, innerHeight); real.setTime(new Date(P.get('date') ?? '2026-06-21T17:30:00Z')); if (P.has('weather')) real.setWeather(P.get('weather')); if (P.has('q')) real.setQuality(P.get('q'))
}
const az = n('az', 140) * DEG, el = n('el', 10) * DEG, dist = n('dist', 34), tgt = new T.Vector3(n('tx', 0), n('ty', .4), n('tz', -4.5))
const placeCam = () => {                                 // body-relative: az 0 = ahead of the nose, 90 = right side, 180 = behind
  if (P.get('view') === 'cockpit') { camera.position.copy(air.cockpitEye).applyQuaternion(state.quaternion).add(air.group.position); camera.quaternion.copy(state.quaternion); return }
  const o = new T.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(dist).add(tgt), t = tgt.clone()
  camera.up.set(0, 1, 0).applyQuaternion(state.quaternion); if (Math.abs(el) > 1.5) camera.up.set(0, 0, -1).applyQuaternion(state.quaternion)
  camera.position.copy(o.applyQuaternion(state.quaternion)).add(air.group.position); camera.lookAt(t.applyQuaternion(state.quaternion).add(air.group.position))
}
const ctx = { sky: { sunDirection: sunDir, windAt: () => ({ east: 3, north: 1 }) }, dt: 0, time: 0, state, world, camera, renderer, scene, view: P.get('view') ?? 'chase' }, info = document.getElementById('i')
const step = dt => { ctx.dt = dt; ctx.time += dt; if (P.has('touch')) state.gearCompression = ctx.time < .3 ? [0, 0, 0] : [.15, .2, .2]; if (state.tas > 0 && dt) { state.position.addScaledVector(state.velocity, dt); if (P.has('drift')) state.position.addScaledVector(up, Math.sin(ctx.time * .7) * dt * 6) } world.update(state.position); air.update(ctx); placeCam() }
window.__h = { air, state, step, ctx, renderer, scene, camera, world, T }
const pre = n('t', .6); step(0); for (let t = 0; t < pre; t += 1 / 30) step(1 / 30)
sun.position.add(air.group.position); sun.target.position.copy(air.group.position)
const draw = () => { if (real) { ctx.sky = real; ctx.dt = 1 / 60; real.update(ctx); ctx.dt = 0; air.update(ctx); renderer.info.reset(); real.render(1 / 60); return } sky.position.copy(camera.position); sun.position.copy(air.group.position).addScaledVector(sunDir, 60); sun.target.position.copy(air.group.position); renderer.info.reset(); renderer.render(scene, camera) }
renderer.info.autoReset = false; for (let i = 0; i < (real ? 40 : 2); i++) draw()
const calls = renderer.info.render.calls, tris = renderer.info.render.triangles
console.log(`calls(with shadow,sky,ground)=${calls} tris=${tris} build=${JSON.stringify(air.stats)}`); if (P.get('hud') !== '0') info.textContent = `${calls} calls  ${(tris / 1000) | 0}k tris  build ${air.stats.totalMs | 0} ms`
let last = performance.now()
const loop = now => { const dt = Math.min((now - last) / 1000, .05); last = now; if (P.get('anim') === '1') step(dt); draw(); window.__frames = (window.__frames ?? 0) + 1; requestAnimationFrame(loop) }; requestAnimationFrame(loop)
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix() })
window.__ready = true
