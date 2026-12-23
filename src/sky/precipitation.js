// Rain streaks / snowflakes in a box that wraps around the camera, and lightning bolts. All drawn in the late layer.
import { AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NormalBlending, ShaderMaterial, Vector3 } from 'three'
import { enuBasis } from '../core/geo.js'

const N = 9000, BOX = 44
const e = new Vector3(), n = new Vector3(), u = new Vector3(), vel = new Vector3(), prev = new Vector3(), d = new Vector3()

export class Precipitation {
  constructor() {
    const g = new InstancedBufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3))
    g.setIndex([0, 1, 2, 0, 2, 3])
    const seeds = new Float32Array(N * 4)
    let s = 12345
    for (let i = 0; i < seeds.length; i++) { s = (s * 16807) % 2147483647; seeds[i] = s / 2147483647 }
    g.setAttribute('seed', new InstancedBufferAttribute(seeds, 4))
    g.instanceCount = 0
    this.offset = new Vector3() // particle-field displacement relative to the camera, wrapped, doubles
    this.material = new ShaderMaterial({
      name: 'SkyPrecipitation', transparent: true, depthWrite: false, blending: NormalBlending, side: DoubleSide,
      uniforms: { uOffset: { value: new Vector3() }, uCamera: { value: new Vector3() }, uStreak: { value: new Vector3() }, uSnow: { value: 0 }, uColor: { value: new Vector3() }, uAlpha: { value: 1 }, uTime: { value: 0 } },
      vertexShader: /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec4 seed; uniform vec3 uOffset, uCamera, uStreak; uniform float uSnow, uAlpha, uTime; varying vec2 vQ; varying float vA;
void main() {
  float B = ${BOX.toFixed(1)};
  vec3 p = (fract(seed.xyz + uOffset / B) - 0.5) * B;
  if (uSnow > 0.5) p += 0.35 * sin(uTime * (0.7 + seed.w) + seed.yzx * 40.0);
  vec4 a = viewMatrix * vec4(uCamera + p, 1.0), b = viewMatrix * vec4(uCamera + p + uStreak, 1.0);
  // keep both ends in front of the eye so fast streaks never flip
  float nearZ = -0.4; if (a.z > nearZ && b.z > nearZ) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  if (a.z > nearZ) a.xyz = mix(a.xyz, b.xyz, (nearZ - a.z) / (b.z - a.z)); if (b.z > nearZ) b.xyz = mix(b.xyz, a.xyz, (nearZ - b.z) / (a.z - b.z));
  vec4 c = mix(a, b, position.y);
  vec2 dir = b.xy / -b.z - a.xy / -a.z; float l = length(dir); dir = l > 1e-5 ? dir / l : vec2(0.0, 1.0);
  float size = uSnow > 0.5 ? 0.012 + 0.014 * seed.w : 0.003 + 0.002 * seed.w;
  float px = max(size, 0.00075 * -c.z); // never thinner than about a pixel; alpha makes up the difference
  c.xy += vec2(-dir.y, dir.x) * position.x * px;
  if (uSnow > 0.5) c.xy += dir * (position.y - 0.5) * 2.0 * px;
  vQ = vec2(position.x, position.y * 2.0 - 1.0);
  float dist = length(p);
  vA = uAlpha * (size / px) * smoothstep(B * 0.5, B * 0.28, dist) * smoothstep(0.6, 2.0, dist);
  gl_Position = projectionMatrix * c;
  #include <logdepthbuf_vertex>
}`,
      fragmentShader: /* glsl */`#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uColor; uniform float uSnow; varying vec2 vQ; varying float vA;
void main() {
  #include <logdepthbuf_fragment>
  float a = uSnow > 0.5 ? smoothstep(1.0, 0.2, length(vQ)) : (1.0 - vQ.x * vQ.x) * (1.0 - vQ.y * vQ.y);
  gl_FragColor = vec4(uColor, a * vA);
}`
    })
    this.mesh = new Mesh(g, this.material)
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 50; this.mesh.name = 'precipitation'
    this.valid = false
  }
  // amount 0..1, already masked by cloud base/coverage; light: ambient radiance colour of the scene around the camera
  update(dt, camera, cameraECEF, geo, amount, snow, wind, light) {
    const g = this.mesh.geometry, m = this.material.uniforms
    this.mesh.visible = amount > 0.01
    if (!this.mesh.visible) { this.valid = false; return }
    if (!this.valid) { prev.copy(cameraECEF); this.valid = true }
    enuBasis(geo.lat, geo.lon, e, n, u)
    const isSnow = snow > 0.5
    vel.set(0, 0, 0).addScaledVector(e, wind.east).addScaledVector(n, wind.north).addScaledVector(u, isSnow ? -1.6 : -8.5)
    d.copy(cameraECEF).sub(prev); prev.copy(cameraECEF)
    const step = Math.max(dt, 1 / 240)
    if (d.length() > 3000) d.set(0, 0, 0)
    this.offset.addScaledVector(vel, dt).sub(d)
    for (const k of ['x', 'y', 'z']) this.offset[k] %= BOX
    m.uOffset.value.copy(this.offset)
    m.uCamera.value.copy(camera.position)
    // streak = motion relative to the camera during a ~1/45 s shutter
    vel.addScaledVector(d, -1 / step)
    const len = Math.min(vel.length() * (isSnow ? 0.006 : 0.022), 5)
    m.uStreak.value.copy(vel).normalize().multiplyScalar(-Math.max(len, isSnow ? 0.001 : 0.12))
    m.uSnow.value = isSnow ? 1 : 0
    m.uTime.value += dt
    m.uColor.value.copy(light)
    m.uAlpha.value = isSnow ? 0.85 : 0.62
    g.instanceCount = Math.floor(N * Math.min(1, amount) * (isSnow ? 0.8 : 1))
  }
}

export class LightningBolt {
  constructor() {
    this.max = 260
    const g = new BufferGeometry()
    this.pos = new Float32Array(this.max * 4 * 3); this.dir = new Float32Array(this.max * 4 * 3); this.side = new Float32Array(this.max * 4 * 2)
    const idx = []
    for (let i = 0; i < this.max; i++) idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3)
    g.setAttribute('position', new BufferAttribute(this.pos, 3)); g.setAttribute('dir', new BufferAttribute(this.dir, 3)); g.setAttribute('side', new BufferAttribute(this.side, 2))
    g.setIndex(idx)
    this.material = new ShaderMaterial({
      name: 'SkyBolt', transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, uniforms: { uI: { value: 0 } },
      vertexShader: /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 dir; attribute vec2 side; varying vec2 vS;
void main() {
  vec4 p = modelViewMatrix * vec4(position, 1.0); vec3 t = normalize(mat3(modelViewMatrix) * dir);
  float w = side.y * max(4.5, 0.0016 * -p.z);
  p.xyz += normalize(cross(t, normalize(p.xyz))) * side.x * w; vS = side;
  gl_Position = projectionMatrix * p;
  #include <logdepthbuf_vertex>
}`,
      fragmentShader: /* glsl */`#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uI; varying vec2 vS;
void main() {
  #include <logdepthbuf_fragment>
  float x = abs(vS.x), core = exp(-x * x * 40.0), halo = exp(-x * x * 5.0) * 0.12 * (1.0 - x);
  gl_FragColor = vec4(vec3(0.75, 0.85, 1.25) * (core + halo) * uI * (0.3 + 0.7 * vS.y), 1.0);
}`
    })
    this.mesh = new Mesh(g, this.material)
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.name = 'lightning'
    this.anchor = new Vector3(); this.strike = -1
  }
  build(weather, geo, ground) {
    // midpoint-displaced main channel from the cloud base to the ground, with a few dying branches
    enuBasis(geo.lat, geo.lon, e, n, u)
    const r = weather.rng, H = Math.max(300, weather.base - ground + 250)
    this.anchor.copy(weather.flashPos)
    let k = 0
    const flashH = Math.max(0, weather.flashAlt ?? 0)
    const put = (a, b, w) => {
      if (k >= this.max) return
      const t = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
      for (let j = 0; j < 4; j++) {
        const p = j < 2 ? a : b, o = (k * 4 + j) * 3
        for (let c = 0; c < 3; c++) {
          const key = 'xyz'[c]
          this.pos[o + c] = e[key] * p[0] + n[key] * p[1] + u[key] * p[2]
          this.dir[o + c] = e[key] * t[0] + n[key] * t[1] + u[key] * t[2]
        }
        this.side[(k * 4 + j) * 2] = j % 2 ? 1 : -1; this.side[(k * 4 + j) * 2 + 1] = w
      }
      k++
    }
    const channel = (start, len, w, depth) => {
      const seg = depth ? 14 : 46; let p = start.slice(), bx = (r() - 0.5) * 0.7, by = (r() - 0.5) * 0.7
      for (let i = 0; i < seg; i++) {
        const s = len / seg, q = [p[0] + (bx + (r() - 0.5) * 1.5) * s, p[1] + (by + (r() - 0.5) * 1.5) * s, p[2] - s * (0.75 + r() * 0.5)]
        put(p, q, w * (depth ? 1 - i / seg : 1))
        if (depth < 2 && r() < (depth ? 0.08 : 0.13)) channel(q, len * (0.12 + r() * 0.25), w * 0.45, depth + 1)
        p = q
      }
    }
    channel([0, 0, -flashH], H, 1, 0)
    const g = this.mesh.geometry
    g.setDrawRange(0, k * 6)
    for (const a of ['position', 'dir', 'side']) g.attributes[a].needsUpdate = true
  }
  update(weather, world, geo, ground) {
    const on = weather.bolt > 0.01
    if (on && this.strike !== weather.strikes) {
      this.strike = weather.strikes
      weather.flashAlt = Math.max(0, weather.flashHeight - weather.base)
      this.build(weather, geo, ground)
    }
    this.mesh.visible = on && weather.flash > 0.01
    if (this.mesh.visible) { world.toWorld(this.anchor, this.mesh.position); this.material.uniforms.uI.value = 9 * weather.flash }
  }
}
