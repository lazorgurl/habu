// Sky harness. ?lat&lon&alt&heading&pitch&utc=ISO&weather&q=high&fov&jet=1&move=speed(m/s)&rebase=N&profile=1&weather2&dyn=0&ground=elev
import { BoxGeometry, BufferAttribute, BufferGeometry, ConeGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, PerspectiveCamera, Quaternion, Scene, ShaderMaterial, SphereGeometry, Vector3, WebGLRenderer, AdditiveBlending, MeshBasicMaterial } from 'three'
import { World } from '../src/core/world.js'
import { attitudeQuaternion, geodeticToECEF, mapFrameQuaternion, ecefToGeodetic, enuBasis } from '../src/core/geo.js'
import { LIGHTING_PARS_GLSL, lightingUniforms, patchMaterial } from '../src/sky/lighting.js'
import { createSky } from '../src/sky/index.js'

const q = new URLSearchParams(location.search), num = (k, d) => q.has(k) ? +q.get(k) : d
const lat = num('lat', 37), lon = num('lon', -115.8), alt = num('alt', 500), heading = num('heading', 90), pitch = num('pitch', 0), ground = num('ground', 0)
const renderer = new WebGLRenderer({ canvas: document.getElementById('c'), antialias: false, logarithmicDepthBuffer: true, powerPreference: 'high-performance' })
renderer.setPixelRatio(num('dpr', 1)); renderer.setSize(innerWidth, innerHeight, false)
renderer.debug.checkShaderErrors = true
const scene = new Scene(), camera = new PerspectiveCamera(num('fov', 50), innerWidth / innerHeight, 0.3, 5e7)
const world = new World(); if (q.has('threshold')) world.threshold = num('threshold')
scene.add(camera)

// Ellipsoid ground: concentric rings around the sub-camera point, rebuilt relative to an anchor, with procedural albedo.
const anchorGeo = { lat, lon }
const anchor = geodeticToECEF(lat, lon, ground)
function groundGeometry() {
  const R = [], rings = 220, seg = 256; for (let i = 0; i < rings; i++) R.push(i === 0 ? 0 : 4 * (Math.exp(i / rings * 12.6) - 1))
  const pos = new Float32Array(rings * seg * 3), nor = new Float32Array(rings * seg * 3), idx = [], { e, n, u } = enuBasis(lat, lon), p = new Vector3(), g = {}
  for (let i = 0; i < rings; i++) for (let j = 0; j < seg; j++) {
    const a = j / seg * Math.PI * 2, th = R[i] / 6371000
    p.copy(anchor).normalize(); const d = new Vector3().addScaledVector(e, Math.sin(a)).addScaledVector(n, Math.cos(a))
    p.copy(u).multiplyScalar(Math.cos(th)).addScaledVector(d, Math.sin(th)).multiplyScalar(6371000).add(anchor).addScaledVector(u, -6371000)
    ecefToGeodetic(p, g); geodeticToECEF(g.lat, g.lon, ground, p)
    const k = (i * seg + j) * 3, nn = enuBasis(g.lat, g.lon).u
    p.sub(anchor); pos.set([p.x, p.y, p.z], k); nor.set([nn.x, nn.y, nn.z], k)
  }
  for (let i = 0; i < rings - 1; i++) for (let j = 0; j < seg; j++) { const a = i * seg + j, b = i * seg + (j + 1) % seg, c = a + seg, d = b + seg; idx.push(a, c, b, b, c, d) }
  const geo = new BufferGeometry(); geo.setAttribute('position', new BufferAttribute(pos, 3)); geo.setAttribute('normal', new BufferAttribute(nor, 3)); geo.setIndex(idx); return geo
}
const { e: E0, n: N0 } = enuBasis(lat, lon)
const groundMat = new ShaderMaterial({
  uniforms: { ...lightingUniforms, uE: { value: E0 }, uN: { value: N0 } }, side: 2,
  vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vW, vL, vN; void main(){ vL = position; vN = normal; vec4 w = modelMatrix*vec4(position,1.); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w;
#include <logdepthbuf_vertex>
}`,
  fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
${LIGHTING_PARS_GLSL}
varying vec3 vW, vL, vN; uniform vec3 uE, uN;
float h2(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float ns(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y); }
float fb(vec2 p){ float s=0.,a=.5; for(int i=0;i<6;i++){ s+=a*ns(p); p=p*2.03+7.1; a*=.5; } return s; }
void main(){
  #include <logdepthbuf_fragment>
  vec2 p = vec2(dot(vL,uE), dot(vL,uN)); float px = length(fwidth(p));
  float big = fb(p/60000.), mid = fb(p/3500.+3.), fine = mix(fb(p/7.), .5, smoothstep(1.,8.,px));
  vec3 alb = mix(vec3(.05,.075,.028), vec3(.23,.18,.12), smoothstep(.38,.6,big*.6+mid*.4)); alb *= .75+.5*fine;
  float river = smoothstep(.012,.006,abs(big-.47)); alb = mix(alb, vec3(.015,.03,.045), river);
  vec2 r = p-vec2(0.,-30.); float run = step(abs(r.y),25.)*step(-600.,r.x)*step(r.x,2400.); alb = mix(alb, vec3(.06)*(.85+.3*fine), run);
  alb = mix(alb, vec3(.6), run*step(abs(r.y),.5)*step(.5,fract(r.x/60.)));
  float wet = skyWetness(); alb *= mix(1.,.55,wet);
  vec3 N = normalize(vN), sky; vec3 sun = skySunIrradiance(vW, N, sky); float vis = skySunVisibilityN(vW, N);
  gl_FragColor = vec4(alb*RECIPROCAL_PI*(sun*vis+sky), 1.);
}`
})
const groundMesh = new Mesh(groundGeometry(), groundMat); groundMesh.frustumCulled = false; scene.add(groundMesh)

// props: spheres and a boxy aircraft
const state = { position: new Vector3(), quaternion: new Quaternion(), altitude: alt, agl: alt - ground, onGround: alt - ground < 6, velocity: new Vector3() }
const jet = new Group(), black = patchMaterial(new MeshStandardMaterial({ color: 0x15161a, roughness: 0.42, metalness: 0.55 }))
const add = (g, m, x, y, z, rx = 0, ry = 0, rz = 0, s = [1, 1, 1]) => { const o = new Mesh(g, m); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); o.scale.set(...s); o.castShadow = true; jet.add(o); return o }
add(new CylinderGeometry(0.8, 0.8, 22, 32), black, 0, 0, 2, Math.PI / 2, 0, 0, [1.3, 1, 1])
add(new ConeGeometry(0.8, 8, 32), black, 0, 0, -13, -Math.PI / 2, 0, 0, [1.3, 1, 1])
add(new BoxGeometry(16, 0.14, 8), black, 0, 0, 8)
for (const s of [-1, 1]) { add(new CylinderGeometry(0.85, 0.85, 11, 32), black, s * 4.4, 0.05, 6, Math.PI / 2); add(new BoxGeometry(0.15, 3, 3.4), black, s * 4.4, 2, 10.5, 0, 0, s * 0.26) }
const plume = new Mesh(new ConeGeometry(0.6, 9, 24, 1, true), new MeshBasicMaterial({ color: [1, 1, 1], transparent: true, blending: AdditiveBlending, depthWrite: false, side: 2 }))
plume.material.color.setRGB(0.5, 0.18, 0.06); plume.position.set(4.4, 0, 16); plume.rotation.x = Math.PI / 2; jet.add(plume)
jet.visible = num('jet', 1) > 0; scene.add(jet)
const balls = new Group(); balls.visible = num('balls', 0) > 0; scene.add(balls)
;[[0, 1], [0.25, 1], [0.6, 1], [0.3, 0], [0.9, 0]].forEach(([r, m], i) => { const o = new Mesh(new SphereGeometry(1.4, 48, 32), patchMaterial(new MeshStandardMaterial({ color: m ? 0xe8e8e8 : 0xb0b0b0, roughness: r, metalness: m }))); o.position.set(i * 3.4 - 6.8, 0, 0); o.castShadow = true; balls.add(o) })
const buildings = new Group(); scene.add(buildings)
if (alt - ground < 3000) for (let i = 0; i < 24; i++) { const h = 6 + (i * 37 % 17), o = new Mesh(new BoxGeometry(18 + i % 3 * 12, h, 24), patchMaterial(new MeshStandardMaterial({ color: 0xb9b2a4, roughness: 0.85 }))); o.position.set(-400 + i * 95, h / 2, -110 - (i % 4) * 38); o.castShadow = true; buildings.add(o) }

const sky = await createSky({ renderer, scene, camera, world })
sky.setTime(new Date(q.get('utc') ?? '2026-06-21T19:45:00Z'))
sky.setWeather(q.get('weather') ?? 'scattered', { immediate: true })
sky.setQuality(q.get('q') ?? 'high'); sky.dynamicResolution = num('dyn', 0) > 0; sky.timer.profile = num('profile', 0) > 0
if (q.has('bias')) sky.exposureBias = num('bias')

// kinematics
const speed = num('move', 0), dist0 = num('dist', 0), camera0 = { back: num('back', 43), up: num('up', 7), yaw: num('yaw', 0), look: num('look', 0) }
let travelled = dist0, simTime = 0
const ctx = { dt: 0, realDt: 0, time: 0, state, world, camera, renderer, scene, sky, view: 'chase', ground }
const e = new Vector3(), n = new Vector3(), u = new Vector3(), f = new Vector3(), tmp = new Vector3(), qq = new Quaternion(), qy = new Quaternion(), Y = new Vector3(0, 1, 0)
const camQ = new Quaternion(), camPos = new Vector3(), geo = {}
function pose() {
  enuBasis(lat, lon, e, n, u)
  const h = heading * Math.PI / 180, th = travelled / 6378000
  f.set(0, 0, 0).addScaledVector(e, Math.sin(h)).addScaledVector(n, Math.cos(h))
  tmp.copy(u).multiplyScalar(Math.cos(th)).addScaledVector(f, Math.sin(th)).multiplyScalar(6378000).addScaledVector(u, -6378000).add(geodeticToECEF(lat, lon, 0))
  ecefToGeodetic(tmp, geo); geodeticToECEF(geo.lat, geo.lon, alt, state.position)
  attitudeQuaternion(geo.lat, geo.lon, heading, num('jetpitch', 0), num('bank', 0), state.quaternion)
  attitudeQuaternion(geo.lat, geo.lon, heading + camera0.yaw, pitch, 0, camQ)
  // chase offset in the yawed frame so the aircraft stays in view
  camPos.set(0, camera0.up, camera0.back); attitudeQuaternion(geo.lat, geo.lon, heading + camera0.yaw, 0, 0, qq); camPos.applyQuaternion(qq).add(state.position)
}
function step(dt) {
  travelled += speed * dt; simTime += dt
  pose(); if (world.update(state.position)) stats.rebases++
  jet.position.copy(state.position).sub(world.origin); jet.quaternion.copy(state.quaternion)
  camera.position.copy(camPos).sub(world.origin); camera.quaternion.copy(camQ); camera.updateMatrixWorld(true)
  groundMesh.position.copy(world.toWorld(anchor)); buildings.position.copy(groundMesh.position); mapFrameQuaternion(lat, lon, buildings.quaternion)
  balls.position.set(num('bx', 0), num('by', 0), -14).applyMatrix4(camera.matrixWorld); balls.quaternion.copy(camera.quaternion)
  ctx.dt = ctx.realDt = dt; ctx.time += dt
  sky.update(ctx); renderer.info.reset(); sky.render(dt)
}
const stats = { rebases: 0, times: [] }
window.H = { sky, step, renderer, scene, camera, state, world, stats, ctx, lightingUniforms, set travelled(v) { travelled = v }, get travelled() { return travelled } }
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); sky.setSize(innerWidth, innerHeight) })
renderer.info.autoReset = false
const fixed = num('fixed', 0) // deterministic stepping driven from the outside
if (fixed) { for (let i = 0; i < num('warm', 40); i++) step(1 / 60); window.__ready = true }
else {
  let last = performance.now(), k = 0
  const loop = now => { requestAnimationFrame(loop); const dt = Math.min(0.05, (now - last) / 1000); stats.times.push(now - last); if (stats.times.length > 240) stats.times.shift(); last = now; step(dt); if (++k === num('warm', 70)) window.__ready = true }
  requestAnimationFrame(loop)
}
