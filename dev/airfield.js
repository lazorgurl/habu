// Airfield harness on the real globe and sky.
// ?e&n (metres from the field anchor) &agl &hdg &pitch &fov &field=groom &utc=ISO &wx=clear &flat=1 (plain ground instead of the globe) &hud=0 &top=halfwidth (vertical)
import * as THREE from 'three'
import { World } from '../src/core/world.js'
import { attitudeQuaternion, enuBasis } from '../src/core/geo.js'
import { createSky } from '../src/sky/index.js'
import { createAirfields } from '../src/airfield/index.js'

const q = new URLSearchParams(location.search), num = (k, d) => q.has(k) ? +q.get(k) : d
const canvas = document.getElementById('view'), hud = document.getElementById('hud')
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, logarithmicDepthBuffer: true, powerPreference: 'high-performance' })
renderer.setSize(innerWidth, innerHeight, false); renderer.toneMapping = THREE.NoToneMapping; renderer.info.autoReset = false
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(num('fov', 50), innerWidth / innerHeight, 0.3, 5e7), world = new World()
scene.add(camera)
let globe
if (q.has('flat')) {
  const flats = []
  globe = { group: new THREE.Group(), supportsFlattenPlane: true, addFlatten: f => flats.push(f), heightAt: () => 1360, update() {}, preload: async () => {} }
} else {
  const { createGlobe } = await import('../src/globe/index.js')
  globe = createGlobe({ renderer, world, scene }); if (!globe.group.parent) scene.add(globe.group)
}
const airfields = createAirfields({ world, globe, renderer }); scene.add(airfields.group)
const F = airfields.fields[q.get('field') ?? 'groom'], fr = F.frame
const e = num('e', 0), n = num('n', 0), ll = fr.toLatLon(e, n), ground = fr.planeHeight(ll.lat, ll.lon)
const pos = fr.toLocal(ll.lat, ll.lon, ground + num('agl', 4)).applyQuaternion(fr.quaternion).add(fr.anchor)
world.update(pos); world.toWorld(pos, camera.position)
attitudeQuaternion(ll.lat, ll.lon, num('hdg', 0), num('pitch', -5), 0, camera.quaternion)
if (q.has('top')) { attitudeQuaternion(ll.lat, ll.lon, 0, -90, 0, camera.quaternion); camera.fov = 2 * Math.atan(num('top') / (camera.aspect * num('agl', 4))) * 180 / Math.PI; camera.updateProjectionMatrix() }
if (q.has('flat')) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(16000, 16000, 60, 60).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: new THREE.Color(0.40, 0.325, 0.235), roughness: 1 }))
  const p = m.geometry.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, fr.y(p.getX(i), -p.getZ(i))); m.geometry.computeVertexNormals(); F.group.add(m)
}
camera.updateMatrixWorld()
const sky = await createSky({ renderer, scene, camera, world })
sky.setTime(new Date(q.get('utc') ?? '2026-05-14T17:30:00Z')); sky.setWeather(q.get('wx') ?? 'clear', { immediate: true })
const ctx = { dt: 0.016, time: 0, world, camera, renderer, scene, globe, sky, view: 'chase' }
let last = performance.now(), frames = 0, acc = 0
let loaded = false, after = 0
Promise.race([globe.preload(ll.lat, ll.lon, num('load', 6000)), new Promise(r => setTimeout(r, 25000))]).then(() => { loaded = true })
function loop(t) {
  ctx.dt = Math.min(0.05, (t - last) / 1000); last = t; ctx.time += ctx.dt
  world.update(pos); world.toWorld(pos, camera.position); camera.updateMatrixWorld()
  globe.update(ctx); airfields.update(ctx); sky.update(ctx)
  renderer.info.reset(); sky.render(ctx.dt)
  frames++; acc += ctx.dt
  if (loaded && F.ready && ++after === 45) window.__ready = true
  if (q.get('hud') !== '0' && frames % 20 === 0) { hud.textContent = `${(1000 * acc / 20).toFixed(1)} ms  calls ${renderer.info.render.calls} tris ${(renderer.info.render.triangles / 1e6).toFixed(2)}M  sun ${(sky.sunElevation * 57.3).toFixed(1)}  field objs ${F.group.children.length}`; acc = 0 }
  requestAnimationFrame(loop)
}
requestAnimationFrame(loop)
window.__af = { airfields, F, globe, sky, renderer, scene, camera }
