// Globe harness. Real sky pipeline by default (?lst=local solar hour | utc=ISO, date=, weather=); ?sky=0 for a plain gradient backdrop lit from sunel/sunaz.
// ?lat&lon&agl|alt&heading&pitch&fov&sunel&sunaz (deg, local) &debug=1..5 &sim=1 &night=1 &hud=0 &flat=1
import * as THREE from 'three'
import { World } from '../src/core/world.js'
import { createAircraftState } from '../src/core/state.js'
import { geodeticToECEF, ecefToGeodetic, enuBasis, attitudeQuaternion, DEG } from '../src/core/geo.js'
import { lightingUniforms } from '../src/sky/lighting.js'
import { createSky } from '../src/sky/index.js'
import { createGlobe } from '../src/globe/index.js'

const q = new URLSearchParams(location.search), num = (k, d) => q.has(k) ? +q.get(k) : d
const renderer = new THREE.WebGLRenderer({ antialias: q.get('sky') === '0', logarithmicDepthBuffer: true, powerPreference: 'high-performance' })
renderer.setSize(innerWidth, innerHeight); const useSky = q.get('sky') !== '0'; renderer.toneMapping = useSky ? THREE.NoToneMapping : THREE.AgXToneMapping; renderer.toneMappingExposure = num('exposure', 4)
document.body.prepend(renderer.domElement)
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(num('fov', 50), innerWidth / innerHeight, 0.3, 5e7)
const world = new World(), state = createAircraftState()
const globe = createGlobe({ renderer, world, scene, quality: q.has('sse') ? { sse: num('sse') } : {} })
globe.material.uniforms.uDebug.value = num('debug', 0)
let lat = num('lat', 37.235), lon = num('lon', -115.811), heading = num('heading', 0), pitch = num('pitch', -8)
const sunEl = num('sunel', 40), sunAz = num('sunaz', 140)
function setSun(la, lo) { const { e, n, u } = enuBasis(la, lo), c = Math.cos(sunEl * DEG); lightingUniforms.uSunDirWorld.value.copy(e).multiplyScalar(c * Math.sin(sunAz * DEG)).addScaledVector(n, c * Math.cos(sunAz * DEG)).addScaledVector(u, Math.sin(sunEl * DEG)).normalize() }
if (!useSky) setSun(lat, lon)

// plain gradient backdrop
const sky = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
  depthTest: false, depthWrite: false, uniforms: { uInv: { value: new THREE.Matrix4() }, uUp: { value: new THREE.Vector3() }, uAlt: { value: 0 }, uDay: { value: 1 }, uMagenta: { value: 0 } },
  vertexShader: 'varying vec2 v; void main(){ v = position.xy; gl_Position = vec4(position.xy, 1., 1.); }',
  fragmentShader: `varying vec2 v; uniform mat4 uInv; uniform vec3 uUp; uniform float uAlt, uDay, uMagenta;
  void main(){ if (uMagenta > .5) { gl_FragColor = vec4(1., 0., 1., 1.); return; }
    vec4 a = uInv * vec4(v, 0.9, 1.); vec3 d = normalize(a.xyz / a.w - cameraPosition); float e = dot(d, uUp) + sqrt(max(0., 1. - pow(6371. / (6371. + uAlt), 2.)));
    vec3 c = mix(vec3(.055, .068, .082), vec3(.008, .020, .055), smoothstep(0., .5, e)) * exp(-uAlt / 28.) * uDay; gl_FragColor = vec4(c, 1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`
}))
sky.frustumCulled = false; sky.renderOrder = -10
scene.add(sky)

const pos = new THREE.Vector3(), g = {}
const ctx = { dt: 0, time: 0, state, world, camera, renderer, scene, globe }
function placeCam(alt) {
  geodeticToECEF(lat, lon, alt, pos)
  world.update(pos)
  world.toWorld(pos, camera.position)
  attitudeQuaternion(lat, lon, heading, pitch, 0, camera.quaternion)
  camera.updateMatrixWorld()
}
const altitude = () => q.has('alt') ? num('alt') : Math.max(0, globe.heightAt(lat, lon)) + num('agl', 300)
function render() {
  sky.material.uniforms.uInv.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse)
  sky.material.uniforms.uUp.value.copy(pos).normalize(); sky.material.uniforms.uAlt.value = Math.max(0, ecefToGeodetic(pos, g).h / 1000)
  sky.material.uniforms.uDay.value = Math.max(0.004, Math.min(1, (sunEl + 6) / 12))
  renderer.render(scene, camera)
}
if (q.has('flat')) globe.addFlatten({ polygon: [[37.215, -115.82], [37.255, -115.80], [37.255, -115.79], [37.215, -115.81]], height: 1360, blend: 150, plane: { lat: 37.215, lon: -115.82, east: 0.001, north: 0.004 } })

scene.add(camera)
let skyMod = null
if (useSky) {
  skyMod = await createSky({ renderer, scene, camera, world })
  const lst = num('lst', 10), d = q.get('date') ?? '2026-06-21'
  skyMod.setTime(new Date(q.get('utc') ?? Date.parse(d + 'T00:00:00Z') + (lst - lon / 15) * 3600e3))
  skyMod.setWeather(q.get('weather') ?? 'clear', { immediate: true }); skyMod.setQuality(q.get('q') ?? 'high'); skyMod.dynamicResolution = false
  ctx.sky = skyMod; sky.visible = false
}
const hud = document.getElementById('hud')
let last = performance.now(), still = 0, t0 = last, mode = 'still'
const sim = { t: 0, frames: [], cpu: [], gaps: [], lag: [], behind: [], holes: 0, checks: 0, pop: 0, dur: num('dur', 60), speed: num('speed', 1000) }
const holeRT = new THREE.WebGLRenderTarget(160, 90), buf = new Uint8Array(160 * 90 * 4)
function holes() {        // any backdrop pixel whose view ray hits the ellipsoid
  sky.material.uniforms.uMagenta.value = 1; const sv = sky.visible; sky.visible = true
  renderer.setRenderTarget(holeRT); render(); renderer.readRenderTargetPixels(holeRT, 0, 0, 160, 90, buf); renderer.setRenderTarget(null)
  sky.material.uniforms.uMagenta.value = 0; sky.visible = sv
  let n = 0; const d = new THREE.Vector3(), k = 6378137 / 6356752.3
  for (let y = 0; y < 90; y++) for (let x = 0; x < 160; x++) { const o = (y * 160 + x) * 4
    if (buf[o] > 200 && buf[o + 1] < 40 && buf[o + 2] > 200) {
      d.set((x + .5) / 80 - 1, (y + .5) / 45 - 1, 0.5).unproject(camera).sub(camera.position).normalize()
      const oz = pos.z * k, dz = d.z * k, a = d.x * d.x + d.y * d.y + dz * dz, b = pos.x * d.x + pos.y * d.y + oz * dz, c = pos.x ** 2 + pos.y ** 2 + oz * oz - 6378137 ** 2
      if (b < 0 && b * b - a * c > 1e9 * a) n++
    } }
  return n
}
function step(now) {
  const dt = Math.min(0.1, (now - last) / 1000), raw = now - last; last = now
  ctx.dt = dt; ctx.time += dt
  if (mode === 'sim') {
    const { e, n } = enuBasis(lat, lon), h = heading * DEG
    state.velocity.copy(e).multiplyScalar(Math.sin(h) * sim.speed).addScaledVector(n, Math.cos(h) * sim.speed)
    lat += Math.cos(h) * sim.speed * dt / 111100; lon += Math.sin(h) * sim.speed * dt / (111300 * Math.cos(lat * DEG))
    if (!useSky) setSun(lat, lon)
    sim.t += dt; sim.frames.push(raw); sim.cpu.push(globe.stats.cpuMs); sim.lag.push(globe.stats.lag); sim.behind.push(globe.stats.behind)
    if (sim.frames.length % 30 === 0) { sim.checks++; const c = holes(); if (c) sim.holes++ }
    if (sim.t > sim.dur) { mode = 'done'; window.__sim = report(); window.__ready = true }
  } else if (q.has('drift')) heading += dt * num('drift', 0)
  placeCam(mode === 'still' || mode === 'done' && !q.has('sim') ? altitude() : num('alt', 24000))
  state.position.copy(pos); state.lat = lat; state.lon = lon; state.altitude = ecefToGeodetic(pos, g).h; state.agl = state.altitude - globe.heightAt(lat, lon); state.onGround = state.agl < 5
  if (useSky) { ctx.realDt = dt; skyMod.update(ctx); globe.update(ctx); skyMod.render(dt) }
  else { lightingUniforms.uSkyOriginKm.value.copy(world.origin).multiplyScalar(0.001); globe.update(ctx); render() }
  if (q.get('hud') !== '0') { const s = globe.stats; hud.textContent = `${lat.toFixed(4)} ${lon.toFixed(4)}  ${(1000 / Math.max(1, raw)).toFixed(0)} fps  cpu ${s.cpuMs.toFixed(1)} ms  drawn ${s.drawn}  loaded ${s.loaded}  pending ${s.pending}  inflight ${s.inflight}  behind ${s.behind}  lag ${s.lag.toFixed(1)}  prog ${globe.progress.toFixed(2)} fail ${s.failures}` }
  if (mode === 'still') {
    still = globe.progress >= 0.999 && globe.stats.behind === 0 && globe.stats.fading === 0 && globe.stats.inflight === 0 ? still + 1 : 0
    if (still > 30 || now - t0 > num('max', 40000)) {
      window.__loadMs = now - t0
      if (q.has('sim')) { mode = 'sim'; sim.t = 0 } else { mode = 'done'; window.__ready = true }
    }
  }
  requestAnimationFrame(step)
}
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(2) }
function report() {
  const f = sim.frames.slice(5)
  return { n: f.length, frame: { p50: pct(f, .5), p95: pct(f, .95), p99: pct(f, .99), max: pct(f, 1) }, cpu: { p50: pct(sim.cpu, .5), p95: pct(sim.cpu, .95), p99: pct(sim.cpu, .99), max: pct(sim.cpu, 1) }, over20ms: f.filter(v => v > 20).length,
    lagP95: pct(sim.lag, .95), lagMax: pct(sim.lag, 1), behindP50: pct(sim.behind, .5), behindP95: pct(sim.behind, .95), framesBehind: sim.behind.filter(v => v > 0).length / sim.behind.length, holeChecks: sim.checks, holeFrames: sim.holes, stats: { ...globe.stats } }
}
// Rendered depth -> geodetic height, compared with heightAt over a grid of screen points.
const dRT = new THREE.WebGLRenderTarget(400, 225, { depthTexture: new THREE.DepthTexture(400, 225, THREE.FloatType) })
const fRT = new THREE.WebGLRenderTarget(400, 225, { type: THREE.FloatType })
const fq = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: { t: { value: dRT.depthTexture } }, depthTest: false, vertexShader: 'varying vec2 v; void main(){ v=uv; gl_Position=vec4(position.xy,0.,1.); }', fragmentShader: 'precision highp sampler2D; varying vec2 v; uniform sampler2D t; void main(){ gl_FragColor=vec4(texture2D(t,v).r,0.,0.,1.); }' }))
fq.frustumCulled = false
const fs = new THREE.Scene(); fs.add(fq)
window.depthTest = () => {
  renderer.setRenderTarget(dRT); render(); renderer.setRenderTarget(fRT); renderer.render(fs, camera)
  const d = new Float32Array(400 * 225 * 4); renderer.readRenderTargetPixels(fRT, 0, 0, 400, 225, d); renderer.setRenderTarget(null)
  const err = [], v = new THREE.Vector3(), f = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion), L = Math.log2(camera.far + 1)
  for (let y = 4; y < 225; y += 11) for (let x = 5; x < 400; x += 13) {
    const z = d[(y * 400 + x) * 4]; if (z >= 0.9999) continue
    const w = 2 ** (z * L) - 1
    v.set((x + .5) / 200 - 1, (y + .5) / 112.5 - 1, 0.5).unproject(camera).sub(camera.position).normalize()
    v.multiplyScalar(w / v.dot(f)).add(camera.position).add(world.origin)
    ecefToGeodetic(v, g); err.push([Math.abs(g.h - globe.heightAt(g.lat, g.lon)), w])
  }
  const near = err.filter(e => e[1] < 2000).map(e => e[0])
  return { samples: err.length, near: near.length, nearP50: near.length ? pct(near, .5) : null, nearP95: near.length ? pct(near, .95) : null, nearMax: near.length ? pct(near, 1) : null, allP95: err.length ? pct(err.map(e => e[0]), .95) : null }
}
window.__globe = globe; window.__h = { renderer, camera, world, scene, holes, state, THREE }
requestAnimationFrame(step)
