// Atmosphere, weather, shadows, image-based light and the whole render pipeline.
//   update(ctx): time, weather, light uniforms.   render(dt): shadows -> opaque HDR -> clouds -> composite -> transparent
//   -> TAA -> bloom -> grade.  Transparent objects are moved to LATE_LAYER so clouds and haze never wipe them out.
import {
  Color, DepthTexture, FloatType, HalfFloatType, LinearFilter, Matrix4, NearestFilter, NoColorSpace, Points, Quaternion, RedFormat, Scene, ShaderMaterial, AdditiveBlending, Vector2, Vector3, WebGLRenderTarget, FileLoader
} from 'three'
import { MipmapBlurPass } from 'postprocessing'
import {
  AtmosphereParameters, PrecomputedTexturesLoader, StarsGeometry, SunDirectionalLight, getAltitudeCorrectionOffset, getECIToECEFRotationMatrix, getMoonDirectionECEF, getSunDirectionECEF, getSunLightColor
} from '@takram/three-atmosphere'
import { Ellipsoid, STBNLoader } from '@takram/three-geospatial'
import { ecefToGeodetic } from '../core/geo.js'
import { lightingUniforms as L } from './lighting.js'
import { CASTER_LAYER, ObjectShadows } from './shadows.js'
import { PRESETS, Weather } from './weather.js'
import { Clouds } from './clouds.js'
import { SkyEnvironment } from './envmap.js'
import { LightningBolt, Precipitation } from './precipitation.js'
import { MAX_HEAT, createCloudDepth, createComposite, createCopy, createFinal, createTAA, resizeKeeping } from './passes.js'
import { GpuTimer } from './gputimer.js'

export const LATE_LAYER = 29
const RAD = Math.PI / 180
const QUALITY = {
  low:    { scale: 0.75, tile: 1024, bloom: 5, envEvery: 3 },
  medium: { scale: 0.9, tile: 1536, bloom: 6, envEvery: 2 },
  high:   { scale: 1, tile: 2048, bloom: 7, envEvery: 1 },
  ultra:  { scale: 1, tile: 3072, bloom: 7, envEvery: 1 }
}
// Resolution governor: [scene, clouds]. Clouds give way first; the scene never drops below 0.8 of the preset.
const STEPS = [[1, 1], [1, 0.8], [1, 0.64], [0.9, 0.64], [0.8, 0.6]]
const HALTON = Array.from({ length: 16 }, (_, i) => { const h = b => { let f = 1, r = 0, n = i + 1; while (n) { f /= b; r += f * (n % b); n = Math.floor(n / b) } return r - 0.5 }; return [h(2), h(3)] })
const lum = c => 0.2126 * (c.r ?? c.x) + 0.7152 * (c.g ?? c.y) + 0.0722 * (c.b ?? c.z)
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
const MOON_IRRADIANCE = 0.013 // full moon, relative to the sun. ~5000x reality: keeps night readable at exposures lamps can live with.
const MOON_TINT = new Color(0.72, 0.92, 1.3)
const ELLIPSOID = Ellipsoid.WGS84

export async function createSky({ renderer, scene, camera, world }) {
  const base = import.meta.env.BASE_URL
  const atmosphere = AtmosphereParameters.DEFAULT
  const [luts, stbn, starData] = await Promise.all([
    new PrecomputedTexturesLoader({ format: 'binary', higherOrderScattering: false }).setType(renderer).loadAsync(`${base}assets/atmosphere`),
    new STBNLoader().loadAsync(`${base}assets/stbn.bin`),
    new FileLoader().setResponseType('arraybuffer').loadAsync(`${base}assets/atmosphere/stars.bin`)
  ])
  L.uSkyTransmittanceTex.value = luts.transmittanceTexture
  L.uSkyIrradianceTex.value = luts.irradianceTexture
  L.uSkyReady.value = 1
  const clouds = await Clouds.load(renderer, camera, base, atmosphere, luts, stbn)
  return new Sky({ renderer, scene, camera, world, atmosphere, luts, starData, clouds })
}

class Sky {
  constructor({ renderer, scene, camera, world, atmosphere, luts, starData, clouds }) {
    Object.assign(this, { renderer, scene, camera, world, atmosphere, luts, clouds })
    this.presets = PRESETS
    this.wx = new Weather()
    this.date = new Date(); this.time = 0
    this.sunDirection = new Vector3(0, 0, 1); this.moonDirection = new Vector3(0, 0, 1)
    this.sunElevation = 0; this.moonElevation = 0; this.moonPhase = 1 // radians, radians, illuminated fraction
    this.exposure = 10; this.exposureBias = 0; this.turbulence = 0; this.flash = 0
    this.groundAlbedo = new Color(0.13, 0.12, 0.1)
    this.dynamicResolution = true; this.resolutionStep = 0; this.heatSources = []
    this.camECEF = new Vector3(); this.geo = { lat: 0, lon: 0, h: 0 }; this.up = new Vector3(0, 0, 1)
    this.correction = new Vector3(); this.camKm = new Vector3(); this.ground = 0; this.lastGround = 0; this.lastCam = null; this.settle = 10; this.inCloud = 0
    this.sunColor = new Color(); this.moonColor = new Color(); this.skyColor = new Color(); this.night = new Vector3()
    this.state = null; this.lastDateMs = NaN; this.frame = 0; this.dirty = true; this.casters = 0

    this.sunLight = new SunDirectionalLight({ transmittanceTexture: luts.transmittanceTexture, distance: 1 })
    this.sunLight.transmittanceTexture = luts.transmittanceTexture
    this.sunLight.layers.enableAll(); this.sunLight.name = 'sun'
    scene.add(this.sunLight, this.sunLight.target)
    this.shadows = new ObjectShadows(renderer, scene, world)
    this.env = new SkyEnvironment(renderer, atmosphere, luts, clouds.tex.weather)
    this.rain = new Precipitation(); this.boltMesh = new LightningBolt()
    this.setupStars(starData)
    this.lateScene = new Scene(); this.lateScene.add(this.rain.mesh, this.boltMesh.mesh)
    this.composite = createComposite(atmosphere, luts); this.copy = createCopy(); this.cloudDepth = createCloudDepth(); this.taa = createTAA(); this.final = createFinal()
    this.bloom = new MipmapBlurPass(); this.bloom.radius = 0.8
    this.timer = new GpuTimer(renderer)
    this.prev = { proj: new Matrix4(), cam: new Vector3(), quat: new Quaternion(), pos: new Vector3(), q: new Quaternion(), valid: false }
    this.size = new Vector2()

    const depth = new DepthTexture(4, 4, FloatType); depth.minFilter = depth.magFilter = NearestFilter
    const hdr = o => new WebGLRenderTarget(4, 4, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, generateMipmaps: false, colorSpace: NoColorSpace, ...o })
    this.sceneRT = hdr({ depthBuffer: true, depthTexture: depth })
    this.depthRT = hdr({ type: FloatType, format: RedFormat, minFilter: NearestFilter, magFilter: NearestFilter })
    this.compRT = hdr(); this.histA = hdr(); this.histB = hdr()

    world.onRebase(shift => clouds.rebase(shift))
    this.quality = 'high'
    this.setQuality('high')
    this.setTime(this.date)
  }

  // ---- public API ------------------------------------------------------------------------------------------------------
  get weather() { return this.wx.preset }
  setWeather(name, opts) { this.wx.set(name, opts); if (opts?.immediate) this.dirty = true }
  setTime(date) { this.date = new Date(date); this.updateCelestial(true); this.dirty = true }
  advanceTime(sec) { this.date = new Date(+this.date + sec * 1000) }
  windAt(alt) { return this.wx.windAt(alt) }
  // fn(distanceMetres, delaySeconds) fires when the sound arrives, not when the flash happens.
  onThunder(fn) { this.wx.listeners.add(fn); return () => this.wx.listeners.delete(fn) }
  setQuality(q) {
    if (!QUALITY[q]) return
    this.quality = q; this.Q = QUALITY[q]; this.resolutionStep = 0
    this.shadows.setTile(this.Q.tile)
    this.bloom.levels = this.Q.bloom; this.bloom.initialize(this.renderer, false, HalfFloatType)
    this.clouds.setQuality(q)
    this.resize()
  }
  setSize() { this.resize() } // follows the renderer's drawing buffer, whatever its pixel ratio
  // Exhaust shimmer. sources: [{ position: Vector3 (world), radius: m, strength: 0..1 }], at most 4; pass live objects.
  setHeatHaze(sources) { this.heatSources = sources ?? [] }

  resize() {
    const s = this.renderer.getDrawingBufferSize(this.size), [scene, cloud] = STEPS[this.resolutionStep], k = this.Q.scale * scene
    const w = Math.max(16, Math.round(s.x * k)), h = Math.max(16, Math.round(s.y * k))
    if (w === this.w && h === this.h && cloud === this.cloudScale && this.sizedFor === this.quality) return
    const sameScene = w === this.w && h === this.h
    this.w = w; this.h = h; this.cloudScale = cloud; this.sizedFor = this.quality
    if (!sameScene) {
      for (const t of [this.sceneRT, this.depthRT, this.compRT, this.histB]) t.setSize(w, h)
      if (this.prev.valid) resizeKeeping(this.renderer, this.histA, () => this.histA.setSize(w, h)); else this.histA.setSize(w, h)
      this.bloom.setSize(w, h)
    }
    this.clouds.setSize(w, h, cloud)
  }

  // ---- per-frame state -------------------------------------------------------------------------------------------------
  updateCelestial(force) {
    const ms = +this.date
    if (!force && Math.abs(ms - this.lastDateMs) < 250) return
    if (Math.abs(ms - this.lastDateMs) > 60000) this.dirty = true
    this.lastDateMs = ms
    getSunDirectionECEF(this.date, this.sunDirection)
    getMoonDirectionECEF(this.date, this.moonDirection, this.camECEF.lengthSq() > 1 ? this.camECEF : undefined)
    this.moonPhase = (1 - this.sunDirection.dot(this.moonDirection)) / 2
    getECIToECEFRotationMatrix(this.date, this.stars.matrix)
  }
  irradianceAt(r, mu, out) {
    const { data, width: W, height: H } = this.luts.irradianceTexture.image
    const x = Math.min(W - 1.001, Math.max(0, (mu * 0.5 + 0.5) * (W - 1))), y = Math.min(H - 1.001, Math.max(0, (r - 6360) / 60 * (H - 1)))
    const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, s = this.atmosphere.skyRadianceToRelativeLuminance
    const g = c => { const a = k => half(data, k * 4 + c); return (a(j * W + i) * (1 - fx) + a(j * W + i + 1) * fx) * (1 - fy) + (a((j + 1) * W + i) * (1 - fx) + a((j + 1) * W + i + 1) * fx) * fy }
    return out.setRGB(Math.max(0, g(0)) * s.x, Math.max(0, g(1)) * s.y, Math.max(0, g(2)) * s.z)
  }

  update(ctx) {
    const { world, camera } = this, dt = ctx.dt ?? 0, real = ctx.realDt ?? dt
    this.state = ctx.state ?? null; this.ctx = ctx
    this.time += real
    world.toECEF(camera.position, this.camECEF)
    const geo = ecefToGeodetic(this.camECEF, this.geo)
    ELLIPSOID.getSurfaceNormal(this.camECEF, this.up)
    getAltitudeCorrectionOffset(this.camECEF, this.atmosphere.bottomRadius, ELLIPSOID, this.correction)
    this.camKm.copy(this.camECEF).add(this.correction).multiplyScalar(0.001)
    this.updateCelestial(false)
    const sinS = this.up.dot(this.sunDirection), sinM = this.up.dot(this.moonDirection)
    this.sunElevation = Math.asin(sinS); this.moonElevation = Math.asin(sinM)

    // terrain under the camera: cloud bases are above ground, not above the ellipsoid
    const h = ctx.globe?.heightAt?.(geo.lat, geo.lon)
    const g = Number.isFinite(h) ? h : ctx.state && ctx.state.agl > 0 ? ctx.state.altitude - ctx.state.agl : ctx.ground ?? 0
    this.followGround(Math.max(0, g), real, ctx.paused)
    this.wx.ground = this.ground

    const ext = this.clouds.extinctionAt(this.camECEF)
    this.inCloud += (ext - this.inCloud) * (this.dirty ? 1 : 1 - Math.exp(-real / 0.12))
    this.wx.update(dt || (ctx.paused ? 0 : real), this.camECEF, geo, this.inCloud)
    this.turbulence = this.wx.turbulence; this.flash = this.wx.flash
    this.updateLight(real)
  }

  // Relief is eased, or the cloud deck would ride up and down over every ridge. Two things must not be eased, because
  // the deck would be left at the old height with the aircraft inside it: a cut (spawn, teleport), and terrain that
  // arrives late, when heightAt() steps from sea level to the real elevation under a camera that has not moved.
  followGround(g, real, paused) {
    const moved = this.lastCam ? this.lastCam.distanceTo(this.camECEF) : Infinity
    if (moved > 3000 && moved > 20000 * real) { this.dirty = true; this.settle = 10; this.wx.finish() }
    if (this.dirty) { this.ground = g; this.settle = Math.max(this.settle, 10) }
    else {
      const step = g - this.lastGround
      if (this.settle > 0 && Math.abs(step) > 15 + 1.5 * moved) this.ground += step
      this.ground += (g - this.ground) * (1 - Math.exp(-real / 25))
    }
    if (!paused) this.settle = Math.max(0, this.settle - real)
    this.lastGround = g; (this.lastCam ??= new Vector3()).copy(this.camECEF)
  }

  updateLight(dt) {
    const { up, camECEF, camKm, wx, atmosphere, luts } = this, c = wx.cur, geo = this.geo
    const sinS = Math.sin(this.sunElevation), sinM = Math.sin(this.moonElevation), r = camKm.length()
    getSunLightColor(luts.transmittanceTexture, camECEF, this.sunDirection, this.sunColor, undefined, atmosphere)
    getSunLightColor(luts.transmittanceTexture, camECEF, this.moonDirection, this.moonColor, undefined, atmosphere)
    // moonlight: ramps in as the sun leaves; brighter near full
    const el = this.sunElevation / RAD, nightF = sstep(-3, -11, el)
    const moonE = MOON_IRRADIANCE * Math.pow(this.moonPhase, 1.6) * nightF * sstep(-0.06, 0.05, sinM)
    // cooler than physical: the eye's blue shift in dim light
    this.moonColor.multiplyScalar(moonE).multiply(MOON_TINT)
    this.moonE = moonE
    this.night.set(0.42, 0.62, 1).multiplyScalar(0.0027 * sstep(1, -8, el) + 0.0035 * sstep(1, -4, el) * sstep(-13, -6, el))
    const useSun = lum(this.sunColor) > Math.max(2e-4, lum(this.moonColor)) || nightF < 0.05
    const dir = useSun ? this.sunDirection : this.moonDirection
    this.lightDir = dir; this.lightColor = useSun ? this.sunColor : this.moonColor
    const light = this.sunLight
    light.target.position.copy(this.camera.position); light.position.copy(this.camera.position).add(dir)
    light.color.copy(this.lightColor); light.intensity = 1
    light.target.updateMatrixWorld(); light.updateMatrixWorld()

    // overcast: horizontal irradiance reaching the ground through the deck
    const cover = Math.min(1, 1 - (1 - sstep(0.4, 0.86, c.low[0])) * (1 - 0.8 * sstep(0.45, 0.8, c.tall[0])))
    const baseKm = (c.low[1] + this.ground) / 1000, topKm = baseKm + 0.2 + c.low[2] / 1000
    const through = 0.24 - 0.11 * c.lightning
    this.cover = cover
    this.under = cover * (1 - sstep(baseKm, topKm, geo.h / 1000))
    L.uSkyOvercast.value.set(cover, baseKm, topKm, through)

    L.uSunDirWorld.value.copy(this.sunDirection)
    L.uSkyLightDir.value.copy(dir)
    L.uSkyMoonDir.value.copy(this.moonDirection)
    const sol = atmosphere.solarIrradiance, sl = atmosphere.sunRadianceToRelativeLuminance
    L.uSkyMoonIrr.value.set(sol.x * sl.x, sol.y * sl.y, sol.z * sl.z).multiplyScalar(moonE).multiply(V1.set(MOON_TINT.r, MOON_TINT.g, MOON_TINT.b))
    L.uSkyNight.value.copy(this.night)
    L.uSkyWet.value = wx.wet
    L.uSkyOriginKm.value.copy(this.world.origin).add(this.correction).multiplyScalar(0.001)
    this.world.toWorld(wx.flashPos, L.uSkyFlash.value) // sets xyz
    L.uSkyFlash.value.w = wx.flash * 0.35

    // irradiance near the ground and at the camera, for haze, whiteout, exposure
    const rg = 6360 + Math.min(Math.max(geo.h, 0), 1500) / 1000
    this.irradianceAt(rg, sinS, this.skyColor)
    const m = this._m ??= new Color(); this.irradianceAt(rg, sinM, m)
    this.skyColor.r += m.r * moonE + this.night.x; this.skyColor.g += m.g * moonE + this.night.y; this.skyColor.b += m.b * moonE + this.night.z
    const lc = this.lightColor, k = 1 - this.under * (1 - 0.07 * sstep(0.05, 0.3, sinS)), horiz = Math.max(0, up.dot(dir))
    this.composite.u.uHazeSun.value.set(lc.r, lc.g, lc.b).multiplyScalar(k)
    const amb = this.composite.u.uHazeSky.value.set(this.skyColor.r, this.skyColor.g, this.skyColor.b)
    const diffuse = lum(lc) * horiz * through * this.under
    { const g = lum(this.skyColor), k = 0.75 * this.under; amb.x += (g - amb.x) * k; amb.y += (g - amb.y) * k; amb.z += (g * 1.06 - amb.z) * k } // cloud filters the blue out
    amb.multiplyScalar(1 - (0.5 + 0.3 * c.lightning) * this.under); amb.x += diffuse * 0.98; amb.y += diffuse; amb.z += diffuse * 1.03
    this.ambient = (this._amb ??= new Vector3()).copy(amb)

    amb.multiplyScalar(1 - 0.35 * this.under)
    // exposure: photographic, from irradiance; partial adaptation so dusk stays dusky and night stays night
    const E = lum(lc) * Math.max(horiz, 0.08) * (1 - this.under) + lum(this.ambient)
    const high = sstep(9000, 20000, geo.h)
    let ev = 6.9 * Math.pow(1.35 / Math.max(E, 1e-4), 0.34)
    ev = Math.min(95, Math.max(5, ev)) * (1 + 0.7 * sstep(0, -6, el) + 0.7 * nightF) * (1 - 0.3 * c.lightning * this.under) * (1 - 0.12 * high) * Math.pow(2, this.exposureBias)
    ev = Math.min(ev, 140 * Math.pow(2, this.exposureBias)) // beyond this, lamps are only white blobs
    this.exposure = this.dirty ? ev : this.exposure * Math.pow(ev / this.exposure, 1 - Math.exp(-dt / 1.3))
  }

  // One walk over the visible graph: tag casters, route transparent things to the late layer.
  scan() {
    let casters = 0
    this.scene.traverseVisible(o => {
      if (o.isLight) { if (!(o.layers.mask & (1 << LATE_LAYER))) o.layers.enable(LATE_LAYER); return }
      const mat = o.material
      if (!mat) return
      const late = o.userData.skyLayer !== 'opaque' && (Array.isArray(mat) ? mat.length > 0 && mat.every(m => m.transparent) : mat.transparent)
      if (late) { if (o.layers.mask & 1) { o.layers.disable(0); o.layers.enable(LATE_LAYER) } o.layers.disable(CASTER_LAYER) }
      else {
        if (o.layers.mask & (1 << LATE_LAYER)) { o.layers.disable(LATE_LAYER); o.layers.enable(0) }
        if (o.castShadow && (o.layers.mask & 1)) { o.layers.enable(CASTER_LAYER); casters++ } else o.layers.disable(CASTER_LAYER)
      }
    })
    this.casters = casters
  }

  setupStars(data) {
    const g = new StarsGeometry(data)
    this.starMaterial = new ShaderMaterial({
      name: 'SkyStars', transparent: true, depthWrite: false, depthTest: true, blending: AdditiveBlending,
      uniforms: { uI: { value: 0 }, uPx: { value: 1 } },
      vertexShader: /* glsl */`attribute float magnitude; attribute vec3 color; varying vec3 vC; uniform float uI, uPx;
void main() {
  float m = mix(-2.0, 8.0, magnitude), f = pow(10.0, -0.4 * (m - 1.0) * 0.82); // slightly compressed magnitude scale
  float size = clamp(1.5 + 1.1 * log2(1.0 + f * 1.5), 1.5, 5.0) * uPx;
  vC = mix(vec3(1.0), color / max(max(color.r, color.g), max(color.b, 1e-3)), 0.75) * f * uI * 6.0 / (size * size / (uPx * uPx));
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * mat3(modelMatrix) * position, 1.0);
  gl_Position = p.xyww; gl_PointSize = size;
  if (f * uI < 1e-7) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`,
      fragmentShader: /* glsl */`varying vec3 vC; void main() { vec2 q = gl_PointCoord * 2.0 - 1.0; float a = exp(-dot(q, q) * 2.6); gl_FragColor = vec4(vC * a, 1.0); }`
    })
    this.stars = new Points(g, this.starMaterial)
    this.stars.frustumCulled = false; this.stars.matrixAutoUpdate = false
    this.starScene = new Scene(); this.starScene.add(this.stars)
  }

  // ---- render ----------------------------------------------------------------------------------------------------------
  render(dt = 1 / 60) {
    const { renderer, scene, camera, clouds, wx, timer } = this
    const { camECEF, geo } = this
    if (!this.w) this.resize()
    const autoClear = renderer.autoClear, oldTone = renderer.toneMapping, mask = camera.layers.mask
    this.scan()
    if (timer.profile) timer.frame()
    timer.begin('shadow')

    // 1. shadows. The scene graph must be current first; the main pass then skips its own refresh.
    if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld()
    const st = this.state, hasJet = st && st.position.distanceToSquared(camECEF) < 9e6
    this.focus ??= new Vector3()
    if (hasJet) this.focus.copy(st.position)
    else this.world.toECEF(V1.set(0, 0, -30).applyMatrix4(camera.matrixWorld), this.focus)
    this.shadows.render(this.focus, camera, this.lightDir, this.up.dot(this.lightDir), Math.max(0, geo.h - this.ground), this.casters)

    // 2. environment
    timer.begin('env')
    this.updateEnvironment()

    // 3. opaque scene
    timer.begin('scene')
    const jit = HALTON[this.frame % 16], P = camera.projectionMatrix, cleanP = M1.copy(P), cleanInv = M2.copy(camera.projectionMatrixInverse)
    const { w, h } = this
    P.elements[8] -= 2 * jit[0] / w; P.elements[9] -= 2 * jit[1] / h
    camera.projectionMatrixInverse.copy(P).invert()
    const sceneAuto = scene.matrixWorldAutoUpdate
    scene.matrixWorldAutoUpdate = false
    renderer.autoClear = true
    renderer.getClearColor(CLEAR); const clearA = renderer.getClearAlpha()
    renderer.setClearColor(0, 0)
    camera.layers.disable(LATE_LAYER)
    renderer.setRenderTarget(this.sceneRT)
    renderer.render(scene, camera)
    renderer.autoClear = false
    const starI = this.starIntensity()
    if (starI > 0) { this.starMaterial.uniforms.uI.value = starI; this.starMaterial.uniforms.uPx.value = Math.max(1, h / 900); this.starScene.updateMatrixWorld(); renderer.render(this.starScene, camera) }

    // 4. clouds (unjittered camera; they carry their own jitter and history)
    timer.begin('clouds')
    camera.projectionMatrix.copy(cleanP); camera.projectionMatrixInverse.copy(cleanInv)
    renderer.autoClear = true
    clouds.apply(wx.cur, this.ground, dt, wx.windAt(3000))
    // The cloud pass has one light. Hand over from sun to moon while neither lights the cloud tops.
    const el = this.sunElevation / RAD, bySun = el > -6 || this.moonE <= 0, f = bySun ? 1 : this.moonE
    const direct = bySun ? V1.setScalar(1) : V1.set(MOON_TINT.r, MOON_TINT.g, MOON_TINT.b).multiplyScalar(f * sstep(-6, -8, el))
    // A grazing sun cannot reach the underside of a closed deck; the shadow maps do not cover that case.
    direct.multiplyScalar(1 - 0.95 * this.under * (1 - sstep(0.04, 0.28, this.up.dot(bySun ? this.sunDirection : this.moonDirection))))
    const scatter = bySun ? V2.setScalar(1) : V2.set(MOON_TINT.r, MOON_TINT.g, MOON_TINT.b).multiplyScalar(f)
    // Whatever that light is not covering comes from the twilight sky itself.
    const gap = bySun ? sstep(0, -6, el) : 1 - 0.6 * sstep(-6, -8, el), sk = this.skyColor
    const nightAmb = V3.set(sk.r, sk.g, sk.b).multiplyScalar(2.6 * gap)
    clouds.setLight(bySun ? this.sunDirection : this.moonDirection, direct, scatter, nightAmb, 1 - 0.55 * wx.cur.lightning * this.cover, 0.55 - (0.4 - 0.2 * wx.cur.lightning) * this.cover)
    clouds.uniforms.uWxGrey.value = 0.75 * this.cover
    clouds.uniforms.uWxMottle.value = this.under * (0.7 + 0.3 * wx.cur.lightning)
    this.composite.u.uCloudOther.value = bySun ? (this.moonE > 1e-5 ? 1 : 0) : el > -18 ? 2 : 0
    if (wx.flash > 0) clouds.uniforms.uWxFlash.value.set(wx.flashPos.x + this.correction.x, wx.flashPos.y + this.correction.y, wx.flashPos.z + this.correction.z, wx.flash * 3.2)
    else clouds.uniforms.uWxFlash.value.w = 0
    clouds.uniforms.uWxInscatter.value = 1 - 0.78 * this.under
    if (clouds.enabled) {
      this.cloudDepth.u.tDepth.value = this.sceneRT.depthTexture; this.cloudDepth.u.uNear.value = Math.log2(301) / Math.log2(camera.far + 1)
      this.cloudDepth.render(renderer, this.depthRT)
    }
    clouds.render(this.depthRT.texture, this.world.worldToECEF, geo.h, dt)
    clouds.publishShadow((bySun ? this.sunDirection : this.moonDirection) === this.lightDir ? sstep(0.02, 0.12, this.up.dot(this.lightDir)) : 0)

    // 5. composite sky, aerial perspective, haze, clouds; copy back under the scene's depth
    timer.begin('composite')
    this.renderComposite(jit, cleanP)

    // 6. transparent layer over everything, depth-tested
    timer.begin('late')
    camera.projectionMatrix.copy(P0(cleanP, jit, w, h)); camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    renderer.autoClear = false
    this.copy.u.tColor.value = this.compRT.texture
    this.copy.render(renderer, this.sceneRT)
    camera.layers.set(LATE_LAYER)
    renderer.render(scene, camera)
    camera.layers.mask = mask
    camera.projectionMatrix.copy(cleanP); camera.projectionMatrixInverse.copy(cleanInv)
    renderer.autoClear = true

    // 7. TAA, bloom, grade
    timer.begin('post')
    this.renderTAA(jit, cleanP, hasJet)
    // Rain and lightning live for one frame, so they go in after the temporal filter.
    this.updatePrecipitation(dt)
    let out = this.histA
    if (this.rain.mesh.visible || this.boltMesh.mesh.visible) {
      this.copy.u.tColor.value = out.texture; out = this.sceneRT
      renderer.autoClear = false
      this.copy.render(renderer, out)
      renderer.render(this.lateScene, camera)
      renderer.autoClear = true
    }
    this.bloom.render(renderer, out, null)
    this.renderFinal(cleanP, out)
    timer.end()

    renderer.setClearColor(CLEAR, clearA)
    renderer.autoClear = autoClear; renderer.toneMapping = oldTone
    scene.matrixWorldAutoUpdate = sceneAuto
    this.frame++; this.dirty = false
    this.governor()
  }

  starIntensity() {
    // Stars are only worth drawing when the sky behind them is dark at the current exposure.
    const e = sstep(-4, -13, this.sunElevation / RAD)
    return e * 0.045
  }

  updateEnvironment() {
    const { env, wx } = this, u = env.u, c = wx.cur
    if (!this.dirty && this.frame % this.Q.envEvery) return
    if (env.step === 0 || this.dirty) {
      u.uCam.value.copy(this.camKm); u.uSun.value.copy(this.sunDirection); u.uMoon.value.copy(this.moonDirection)
      u.uSunOn.value = this.sunElevation > -20 * RAD ? 1 : 0
      u.uMoonScale.value.set(MOON_TINT.r, MOON_TINT.g, MOON_TINT.b).multiplyScalar(this.moonE); u.uNight.value.copy(this.night); u.uGround.value.copy(this.groundAlbedo)
      const amount = Math.max(c.low[0], c.tall[0] * 0.9), o = L.uSkyOvercast.value
      u.uDeck.value.set(amount, o.y, o.z, o.w)
      const a = this.ambient, s = this.lightColor, h = Math.max(0, this.up.dot(this.lightDir)) * 0.16 * (1 - 0.95 * this.under)
      u.uInCloud.value.set((s.r * h + a.x * 0.35) * 0.9, (s.g * h + a.y * 0.35) * 0.9, (s.b * h + a.z * 0.35) * 0.9, this.inCloud)
      u.uDeckLight.value.copy(a).multiplyScalar(0.3)
      u.uFlash.value = 0
    }
    const tex = this.dirty ? (env.rebuild(), env.rebuild()) : env.tick()
    if (tex) { this.scene.environment = tex; this.scene.environmentIntensity = 1 }
  }

  renderComposite(jit, P) {
    const { composite, clouds, camera, w, h, wx } = this, u = composite.u, c = wx.cur
    const e = camera.matrixWorld.elements, tx = 1 / P.elements[0], ty = 1 / P.elements[5]
    // off-axis projections are honoured through elements 8/9
    const ox = P.elements[8] - 2 * jit[0] / w, oy = P.elements[9] - 2 * jit[1] / h
    u.uRayX.value.set(e[0], e[1], e[2]).multiplyScalar(tx)
    u.uRayY.value.set(e[4], e[5], e[6]).multiplyScalar(ty)
    u.uRayZ.value.set(-e[8], -e[9], -e[10]).addScaledVector(u.uRayX.value, ox).addScaledVector(u.uRayY.value, oy)
    u.tColor.value = this.sceneRT.texture; u.tDepth.value = this.sceneRT.depthTexture
    u.uCloudsOn.value = clouds.enabled ? 1 : 0; u.tClouds.value = clouds.output; u.tCloudDepth.value = clouds.enabled ? clouds.depthVelocity : null
    u.uLogFar.value = Math.log2(camera.far + 1)
    u.uCam.value.copy(this.camKm); u.uSun.value.copy(this.sunDirection); u.uMoon.value.copy(this.moonDirection)
    u.uSunOn.value = this.sunElevation > -20 * RAD ? 1 : 0
    u.uMoonScale.value.set(MOON_TINT.r, MOON_TINT.g, MOON_TINT.b).multiplyScalar(this.moonE)
    u.uMoonDisc.value.y = 0.05 + 0.05 * (1 - sstep(-11, -3, this.sunElevation / RAD))
    u.uNight.value.copy(this.night)
    u.uHaze.value.set(c.haze, c.hazeH, this.ground / 1000, 0)
    u.uInscatter.value = clouds.uniforms.uWxInscatter.value
    u.uClampMax.value = 900 / this.exposure
    const a = this.ambient, s = this.lightColor, hz = Math.max(0, this.up.dot(this.lightDir)) * 0.16 * (1 - 0.95 * this.under)
    u.uInCloud.value.set((s.r * hz + a.x * 0.35) * 0.9, (s.g * hz + a.y * 0.35) * 0.9, (s.b * hz + a.z * 0.35) * 0.9, this.inCloud)
    if (wx.flash > 0) { V1.copy(wx.flashPos).sub(this.camECEF).normalize(); u.uFlash.value.set(V1.x, V1.y, V1.z, wx.flash * 0.022 * (geo_(this.geo.h, wx) ? 1 : 0.35)) } else u.uFlash.value.w = 0
    composite.render(this.renderer, this.compRT)
  }

  updatePrecipitation(dt) {
    const { wx, geo } = this, c = wx.cur
    const base = c.low[1] + this.ground
    const column = 1 - sstep(base + 100, base + 900, geo.h)
    const amount = Math.min(1, c.rain * column)
    const a = this.ambient, b = 0.32
    this.rain.update(dt, this.camera, this.camECEF, geo, amount, wx.snow, wx.windAt(geo.h), V1.set(a.x * b, a.y * b, a.z * b).multiplyScalar(1.5).addScalar(wx.flash * 0.04))
    this.boltMesh.update(wx, this.world, geo, this.ground)
  }

  renderTAA(jit, P, hasJet) {
    const { taa, prev, camera, clouds, state: st, w, h } = this, u = taa.u
    const R = MR.makeRotationFromQuaternion(camera.getWorldQuaternion(Q1))
    const valid = prev.valid && prev.cam.distanceToSquared(this.camECEF) < 2.5e7
    if (valid) {
      // everything relative to the current camera, in doubles: a floating-origin rebase is invisible here
      MV.makeRotationFromQuaternion(prev.quat).setPosition(V1.copy(prev.cam).sub(this.camECEF)).invert()
      const PV = MPV.copy(prev.proj).multiply(MV)
      u.uViewToPrev.value.copy(PV).multiply(R)
      if (hasJet && st.quaternion) {
        u.uViewToBody.value.makeRotationFromQuaternion(Q2.copy(st.quaternion)).setPosition(V1.copy(st.position).sub(this.camECEF)).invert().multiply(R)
        MB.makeRotationFromQuaternion(prev.q).setPosition(V1.copy(prev.pos).sub(this.camECEF))
        u.uViewToPrevBody.value.copy(PV).multiply(MB).multiply(u.uViewToBody.value)
        u.uBoxMin.value.set(-9.6, st.onGround ? -1.7 : -3.6, -19); u.uBoxMax.value.set(9.6, 5.2, 18.5)
      } else { u.uBoxMin.value.setScalar(1); u.uBoxMax.value.setScalar(-1) }
    }
    u.uReset.value = valid ? 0 : 1
    u.tColor.value = this.sceneRT.texture; u.tDepth.value = this.sceneRT.depthTexture; u.tHistory.value = this.histA.texture
    u.uCloudsOn.value = clouds.enabled ? 1 : 0; u.tClouds.value = clouds.output; u.tCloudDepth.value = clouds.enabled ? clouds.depthVelocity : null
    u.uTexel.value.set(1 / w, 1 / h); u.uJitter.value.set(jit[0], jit[1]); u.uLogFar.value = Math.log2(camera.far + 1)
    u.uTan.value.set(1 / P.elements[0], 1 / P.elements[5]); u.uExposure.value = this.exposure
    taa.render(this.renderer, this.histB)
    const t = this.histA; this.histA = this.histB; this.histB = t
    prev.proj.copy(P); prev.cam.copy(this.camECEF); prev.quat.copy(Q1); prev.valid = true
    if (hasJet && st.quaternion) { prev.pos.copy(st.position); prev.q.copy(st.quaternion) }
  }

  renderFinal(P, src) {
    const { final, camera, clouds, wx, size } = this, u = final.u
    u.tColor.value = src.texture; u.tBloom.value = this.bloom.texture; u.tDepth.value = this.sceneRT.depthTexture
    u.uCloudsOn.value = clouds.enabled ? 1 : 0; u.tClouds.value = clouds.output
    u.uSharp.value = this.w < size.x * 0.97 ? 0.85 : 0.6; u.uExposure.value = this.exposure; u.uTexel.value.set(1 / this.w, 1 / this.h); u.uAspect.value = size.x / size.y; u.uTime.value = this.time % 1000
    // sun glare
    V1.copy(this.sunDirection).transformDirection(camera.matrixWorldInverse)
    const s = u.uSunUv.value
    if (V1.z < -0.05 && lum(this.sunColor) > 1e-3) {
      const x = V1.x / -V1.z * P.elements[0] * 0.5 + 0.5, y = V1.y / -V1.z * P.elements[5] * 0.5 + 0.5
      const edge = Math.max(Math.abs(x - 0.5), Math.abs(y - 0.5))
      s.set(x, y, 1 - sstep(0.47, 0.56, edge), 0.0052 * P.elements[5] * 0.5)
      u.uSunColor.value.copy(this.sunColor).multiplyScalar(1.6)
    } else s.z = 0
    let n = 0
    for (const src of this.heatSources) {
      if (n >= MAX_HEAT || !(src.strength > 0.01)) continue
      V1.copy(src.position).applyMatrix4(camera.matrixWorldInverse)
      if (V1.z > -1) continue
      const k = P.elements[5] * 0.5 / -V1.z
      u.uHeat.value[n++].set(V1.x * P.elements[0] * 0.5 / -V1.z + 0.5, V1.y * k + 0.5, Math.min(0.6, src.radius * k), src.strength * Math.min(1, src.radius * k * 30))
    }
    u.uHeatN.value = n
    final.render(this.renderer, null)
  }

  // Dynamic resolution from frame pacing. (GPU timer queries over-report wildly on tile-based Metal GPUs.)
  // Steps down when frames run late, tries one step up after a calm spell, waits longer after each failed try, and
  // undoes a step that did not help, because then the bottleneck is elsewhere.
  governor() {
    const now = performance.now(), g = this.gov ??= { last: now, ema: 16.7, late: 0, calm: 0, wait: 8, hold: 0, trial: 0, before: 0 }
    const ms = now - g.last; g.last = now
    if (!this.dynamicResolution || document.hidden || ms > 120 || ms <= 0 || this.frame < 240) return // streaming hitches at start-up say nothing about the GPU
    if (this.ctx?.paused || this.settle > 7) { // loading, or just spawned: late frames are streaming, not the GPU
      g.ema = 15; g.late = g.calm = g.trial = g.hold = 0; g.wait = 8; g.raised = false
      if (this.settle > 7 && this.resolutionStep) this.stepResolution(-this.resolutionStep)
      return
    }
    g.ema += (Math.min(ms, 40) - g.ema) * 0.04
    if (g.hold > 0) { g.hold -= ms / 1000; return }
    const late = g.ema > 18.4
    g.late = late ? g.late + ms / 1000 : 0
    g.calm = g.ema < 17.4 ? g.calm + ms / 1000 : 0
    if (g.trial > 0 && (g.trial -= ms / 1000) <= 0 && g.ema > g.before * 0.95 && late) { this.stepResolution(-1); g.hold = 40; g.trial = 0; return }
    if (g.late > 0.8 && this.resolutionStep < STEPS.length - 1) {
      if (g.raised) { g.wait = Math.min(120, g.wait * 2); g.raised = false }
      g.before = g.ema; g.trial = 2; g.late = 0; this.stepResolution(1); g.hold = 0.7
    } else if (g.calm > g.wait && this.resolutionStep > 0) { g.calm = 0; g.raised = true; this.stepResolution(-1); g.hold = 0.7 }
    else if (g.calm > 20) g.raised = false
  }
  stepResolution(d) { this.resolutionStep = Math.min(STEPS.length - 1, Math.max(0, this.resolutionStep + d)); this.resize() }
}
const geo_ = (h, wx) => h < wx.cur.low[1] + (wx.ground ?? 0) + 400
function P0(P, jit, w, h) { M3.copy(P); M3.elements[8] -= 2 * jit[0] / w; M3.elements[9] -= 2 * jit[1] / h; return M3 }
const V1 = new Vector3(), V2 = new Vector3(), V3 = new Vector3(), Q1 = new Quaternion(), Q2 = new Quaternion(), CLEAR = new Color()
const M1 = new Matrix4(), M2 = new Matrix4(), M3 = new Matrix4(), MR = new Matrix4(), MV = new Matrix4(), MPV = new Matrix4(), MB = new Matrix4()
function half(data, i) {
  if (data instanceof Float32Array) return data[i]
  const v = data[i], s = v & 0x8000 ? -1 : 1, e = v >> 10 & 31, f = v & 1023
  return s * (e ? 2 ** (e - 15) * (1 + f / 1024) : 2 ** -14 * (f / 1024))
}
