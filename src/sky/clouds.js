// Drives @takram/three-clouds outside an EffectComposer, with four shader patches: per-layer coverage, large-scale
// coverage variation (hides tiling from 25 km), lightning inside the cloud, and a night ambient term.
import { BasicDepthPacking, HalfFloatType, ImageLoader, LinearFilter, LinearMipmapLinearFilter, Matrix4, NoColorSpace, RedFormat, RepeatWrapping, Data3DTexture, Texture, Vector2, Vector3, Vector4 } from 'three'
import { CloudsEffect, CLOUD_SHAPE_DETAIL_TEXTURE_SIZE as DETAIL, CLOUD_SHAPE_TEXTURE_SIZE as SHAPE } from '@takram/three-clouds'
import { DataTextureLoader, parseUint8Array } from '@takram/three-geospatial'
import { resizeKeeping } from './passes.js'
import { lightingUniforms as L, SKY_CLOUD_CASCADES } from './lighting.js'
import { SLOTS } from './weather.js'

const T = new Matrix4(), v = new Vector3(), v2 = new Vector3()
const loadShape = (url, size) => new DataTextureLoader(Data3DTexture, parseUint8Array, {
  width: size, height: size, depth: size, format: RedFormat, minFilter: LinearFilter, magFilter: LinearFilter,
  wrapS: RepeatWrapping, wrapT: RepeatWrapping, wrapR: RepeatWrapping, colorSpace: NoColorSpace
}).loadAsync(url)
async function loadImage(url) {
  const image = await new ImageLoader().loadAsync(url)
  const t = new Texture(image)
  t.wrapS = t.wrapT = RepeatWrapping; t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter
  t.colorSpace = NoColorSpace; t.needsUpdate = true
  return t
}

const QUALITY = {
  low:    { scale: 0.7, detail: false, turb: false, accurate: false, iter: 160, minStep: 110, ground: 0, sun: 1, minT: 0.08, oct: 6, cascades: 2, map: 256, sIter: 25, every: 3 },
  medium: { scale: 0.85, detail: true, turb: false, accurate: false, iter: 260, minStep: 80, ground: 0, sun: 2, minT: 0.03, oct: 7, cascades: 3, map: 256, sIter: 32, every: 2 },
  high:   { scale: 1, detail: true, turb: true, accurate: false, iter: 320, minStep: 62, ground: 1, sun: 2, minT: 0.03, oct: 8, cascades: 3, map: 448, sIter: 36, every: 2 },
  ultra:  { scale: 1, detail: true, turb: true, accurate: true, iter: 500, minStep: 35, ground: 2, sun: 3, minT: 0.01, oct: 8, cascades: 3, map: 768, sIter: 60, every: 1 }
}

export class Clouds {
  static async load(renderer, camera, base, atmosphere, luts, stbn) {
    const [weather, shape, detail, turbulence] = await Promise.all([
      loadImage(`${base}assets/clouds/local_weather.png`), loadShape(`${base}assets/clouds/shape.bin`, SHAPE),
      loadShape(`${base}assets/clouds/shape_detail.bin`, DETAIL), loadImage(`${base}assets/clouds/turbulence.png`)])
    return new Clouds(renderer, camera, atmosphere, luts, stbn, { weather, shape, detail, turbulence })
  }
  constructor(renderer, camera, atmosphere, luts, stbn, tex) {
    const fx = this.fx = new CloudsEffect(camera, {}, atmosphere)
    Object.assign(this, { renderer, enabled: false, tex })
    fx.initialize(renderer, false, HalfFloatType)
    fx.localWeatherTexture = tex.weather; fx.shapeTexture = tex.shape; fx.shapeDetailTexture = tex.detail; fx.turbulenceTexture = tex.turbulence
    fx.stbnTexture = stbn
    fx.irradianceTexture = luts.irradianceTexture; fx.scatteringTexture = luts.scatteringTexture; fx.transmittanceTexture = luts.transmittanceTexture
    fx.singleMieScatteringTexture = luts.singleMieScatteringTexture ?? null; fx.higherOrderScatteringTexture = luts.higherOrderScatteringTexture ?? null
    fx.haze = false // our own height haze is composited exactly, at full resolution
    fx.lightShafts = false
    fx.localWeatherRepeat.setScalar(100)
    fx.shadow.farScale = 1; fx.shadow.splitLambda = 0.62
    fx.cloudLayers.forEach((l, i) => { l.channel = 'rgba'[i]; l.shadow = i < 2 })
    fx.cloudLayers[3].densityProfile.set(0, 0, 0, 1)
    this.material = fx.cloudsPass.currentMaterial
    this.shadowMaterial = fx.shadowPass.currentMaterial
    this.uniforms = {
      uWxCoverage: { value: new Vector4() }, uWxFlash: { value: new Vector4() }, uWxAmbient: { value: new Vector3() }, uWxMacro: { value: 0.55 }, uWxInscatter: { value: 1 }, uWxGrey: { value: 0 }, uWxSelf: { value: 1 }, uWxMottle: { value: 0 }
    }
    this.sunLum = atmosphere.sunRadianceToRelativeLuminance.clone(); this.skyLum = atmosphere.skyRadianceToRelativeLuminance.clone()
    this.material.uniforms.SUN_SPECTRAL_RADIANCE_TO_LUMINANCE = { value: this.sunLum.clone() }
    this.material.uniforms.SKY_SPECTRAL_RADIANCE_TO_LUMINANCE = { value: this.skyLum.clone() }
    for (const m of [this.material, this.shadowMaterial]) { Object.assign(m.uniforms, this.uniforms); this.patch(m) }
    // Where history is missing (frame edges, after a cut) fall back to a smooth sample instead of a 4x4 block.
    const up = fx.cloudsPass.resolveMaterial, target = 'vec4 currentColor = texelFetch(colorBuffer, lowResCoord, 0);'
    if (!up.fragmentShader.includes(target)) console.warn('[sky] cloud upscaler patch target missing')
    up.fragmentShader = up.fragmentShader.replace(target, 'vec4 currentColor = currentFrame ? texelFetch(colorBuffer, lowResCoord, 0) : texture(colorBuffer, vUv);')
    up.needsUpdate = true
    this.readWeather()
    // The beer shadow maps move slowly: refresh them every few frames, matrices and texture together.
    this.tickCount = 0; this.shadowFrame = 0; this.forceShadow = true; this.shadowDue = true
    const maps = fx.shadowMaps, pass = fx.shadowPass, updateMaps = maps.update.bind(maps), updatePass = pass.update.bind(pass)
    maps.update = (...a) => { if (this.shadowDue) updateMaps(...a) }
    pass.update = (r, frame, dt) => { if (this.shadowDue && this.shadowing) updatePass(r, this.shadowFrame++, dt) }
  }
  patch(m) {
    const rep = (a, b, required = true) => {
      if (!m.fragmentShader.includes(a)) { if (required) console.warn(`[sky] cloud shader patch target missing: ${a.slice(0, 60)}`); return }
      m.fragmentShader = m.fragmentShader.replace(a, b)
    }
    rep('uniform float coverage;', 'uniform float coverage;\nuniform vec4 uWxCoverage;\nuniform vec4 uWxFlash;\nuniform vec3 uWxAmbient;\nuniform float uWxMacro;\nuniform float uWxInscatter;\nuniform float uWxGrey;\nuniform float uWxSelf;\nuniform float uWxMottle;')
    // Coverage varies over ~700 km so that weather systems, not wallpaper, are visible from the stratosphere.
    rep('vec4 factor = 1.0 - coverage * heightScale;', `vec2 wxUv = uv * localWeatherRepeat;
  float wxMacro = textureLod(localWeatherTexture, wxUv * 0.1373 + 0.27, max(0.0, mipLevel - 2.0)).g - 0.42;
  float wxMeso = textureLod(localWeatherTexture, wxUv.yx * 0.391 + 0.61, max(0.0, mipLevel - 1.0)).r - 0.42;
  vec4 wxC = uWxCoverage * clamp(1.0 + uWxMacro * (1.6 * wxMacro + 0.9 * wxMeso) * vec4(1.0, 1.0, 1.0, 0.35), 0.0, 1.7);
  if (weather.heightFraction.z > 0.0 && weather.heightFraction.z < 1.0) { // cirrus: combed fibres instead of puffs
    vec2 cu = mat2(0.82, 0.57, -0.57, 0.82) * wxUv;
    vec2 warp = textureLod(localWeatherTexture, cu * 0.23, 0.0).rg - 0.45;
    float f1 = textureLod(localWeatherTexture, vec2(cu.x * 0.45, cu.y * 2.6) + warp * vec2(0.1, 0.5), mipLevel).g;
    float f2 = textureLod(localWeatherTexture, vec2(cu.x * 1.1, cu.y * 11.0) + warp * vec2(0.3, 1.9), mipLevel).r;
    localWeather.z = clamp(localWeather.z * 0.35 + f1 * 0.55 + (f2 - 0.35) * 0.55, 0.0, 1.0);
  }
  vec4 factor = 1.0 - min(wxC, vec4(1.0)) * heightScale;`)
    rep('radiance += skyIrradiance * RECIPROCAL_PI4 * skyGradient * skyLightScale;', `skyIrradiance = mix(skyIrradiance, vec3(0.95, 1.0, 1.06) * dot(skyIrradiance, vec3(0.2126, 0.7152, 0.0722)), uWxGrey); // deep cloud filters the blue out
      radiance += (skyIrradiance * skyLightScale + uWxAmbient) * RECIPROCAL_PI4 * skyGradient;
      if (uWxFlash.w > 0.0) {
        float wxD = length(position - uWxFlash.xyz) * 1e-3;
        radiance += vec3(0.72, 0.84, 1.2) * uWxFlash.w * exp(-wxD * 0.42) / (0.35 + wxD * wxD * 0.6);
      }`, m === this.material)
    // Seen from below, a closed deck is lit evenly and would be a blank sheet: thin and thick patches give it a ceiling.
    rep('radiance *= media.scattering;', `radiance *= media.scattering;
      if (uWxMottle > 0.0) {
        vec2 wxM = uv * localWeatherRepeat;
        float wxN = textureLod(localWeatherTexture, wxM * 3.7 + 0.13, 0.0).g * 0.6 + textureLod(localWeatherTexture, wxM.yx * 11.3 + 0.41, 0.0).r * 0.4;
        float wxB = dot(media.weight.xy, 1.0 - smoothstep(0.15, 0.6, weather.heightFraction.xy));
        radiance *= mix(1.0, clamp(0.25 + 1.75 * wxN, 0.3, 1.7), uWxMottle * wxB);
      }`, m === this.material)
    rep('color.rgb * transmittance + inscatter * color.a', 'color.rgb * transmittance + inscatter * uWxInscatter * color.a', m === this.material)
    rep('opticalDepth += sampleShadowOpticalDepth(', 'opticalDepth += uWxSelf * sampleShadowOpticalDepth(', m === this.material)
    // Empty-space steps are jittered individually, otherwise their growth outruns the initial jitter and bands thin layers.
    m.fragmentShader = m.fragmentShader.replaceAll('rayDistance += mix(stepSize, maxStepSize, min(1.0, mipLevel));', 'rayDistance += mix(stepSize, maxStepSize, min(1.0, mipLevel)) * (0.5 + jitter);')
    m.needsUpdate = true
  }
  setQuality(q) {
    const o = QUALITY[q], fx = this.fx
    this.q = o
    fx.shapeDetail = o.detail; fx.turbulence = o.turb
    Object.assign(fx.clouds, { accurateSunSkyLight: o.accurate, maxIterationCount: o.iter, minStepSize: o.minStep, maxIterationCountToGround: o.ground, maxIterationCountToSun: o.sun, minTransmittance: o.minT, multiScatteringOctaves: o.oct, minDensity: 5e-5, minExtinction: 5e-5, perspectiveStepScale: 1.012 })
    Object.assign(fx.shadow, { cascadeCount: o.cascades, maxIterationCount: o.sIter })
    fx.shadow.mapSize = new Vector2(o.map, o.map)
    this.forceShadow = true
    if (this.w) this.setSize(this.w, this.h, this.k)
  }
  // scale: extra reduction from the resolution governor, on top of the preset's
  setSize(w, h, scale = 1) {
    this.w = w; this.h = h; this.k = scale
    const fx = this.fx, pass = fx.cloudsPass, r = (this.q?.scale ?? 1) * scale
    const apply = () => { fx.resolutionScale = r; fx.setSize(w, h) }
    // A resize clears the upscaler's history, which then shows its 4x4 pattern for 16 frames: carry it over instead.
    if (this.sized && this.enabled) resizeKeeping(this.renderer, pass.historyRenderTarget, apply)
    else apply()
    this.sized = true
  }
  // weather: current (interpolated) preset; ground: smoothed terrain elevation under the camera
  apply(weather, ground, dt, wind) {
    const { fx, uniforms: U } = this
    let any = false, sum = 0
    for (let i = 0; i < 4; i++) {
      const s = weather[SLOTS[i]], l = fx.cloudLayers[i], on = s[0] > 0.004
      any ||= on
      l.altitude = Math.max(i === 2 ? s[1] : s[1] + ground, i === 3 ? 0.5 : 60)
      l.height = on ? s[2] : 0
      l.densityScale = s[3]; l.shapeAmount = s[4]; l.shapeDetailAmount = s[5]; l.weatherExponent = s[6]; l.shapeAlteringBias = s[7]; l.coverageFilterWidth = s[8]
      if (i < 2) l.shadow = on
      U.uWxCoverage.value.setComponent(i, on ? s[0] : 0)
      if (i < 2) sum += s[0]
    }
    fx.coverage = Math.min(1, sum * 0.7)
    this.enabled = any
    this.thin = Math.min(1, weather.ground[0]) * (1 - Math.min(1, weather.low[0] * 3)) // fog bank alone
    this.shadowing = weather.low[0] > 0.02 || weather.tall[0] > 0.02
    // drift with the wind: one weather tile is ~100 km of cube face
    const k = 1 / 1.0e7 * 100
    fx.localWeatherVelocity.set(wind.east * k * 0.5, wind.north * k * 0.5)
    fx.shapeDetailVelocity.set(0.0006, 0, 0.0004)
  }
  // skyScale: how much open sky lights the cloud (less inside a storm); macro: large-scale coverage variation
  setLight(dir, sunScale, scale, ambient, skyScale = 1, macro = 0.55) {
    this.fx.clouds.skyLightScale = skyScale; this.uniforms.uWxMacro.value = macro
    this.fx.sunDirection.copy(dir)
    this.material.uniforms.SUN_SPECTRAL_RADIANCE_TO_LUMINANCE.value.copy(this.sunLum).multiply(sunScale)
    this.material.uniforms.SKY_SPECTRAL_RADIANCE_TO_LUMINANCE.value.copy(this.skyLum).multiply(scale)
    this.uniforms.uWxAmbient.value.copy(ambient)
  }
  render(depthTexture, worldToECEF, cameraHeight, dt) {
    const fx = this.fx
    if (!this.enabled) { this.forceShadow = true; return }
    this.shadowDue = this.forceShadow || ++this.tickCount % this.q.every === 0
    this.forceShadow = false
    fx.worldToECEFMatrix.copy(worldToECEF)
    fx.setDepthTexture(depthTexture, BasicDepthPacking)
    // The march's step grows with distance to the layer; from the stratosphere that would skip whole cumuli.
    const hi = Math.min(1, Math.max(0, cameraHeight - 6000) / 12000)
    // From high up nothing is near, so spend the shadow cascades evenly, and trust their coarse texels less for
    // self-shadowing (they would grey out the tops).
    fx.shadow.maxFar = Math.min(1.9e5, 4e4 + Math.max(0, cameraHeight) * 8)
    fx.shadow.splitLambda = 0.62 - 0.45 * hi
    this.uniforms.uWxSelf.value = 1 - 0.45 * hi
    fx.clouds.perspectiveStepScale = 1.012 - 0.006 * hi
    fx.clouds.maxStepSize = 1000 - 550 * hi
    fx.clouds.minStepSize = this.q.minStep * (1 - this.thin * 0.6)
    fx.clouds.maxRayDistance = 2e5
    fx.update(this.renderer, null, dt)
  }
  // Hands the freshly rendered beer shadow maps to the surface shaders; they use them from the next frame on.
  publishShadow(strength) {
    const fx = this.fx, info = L.uSkyCloudInfo.value
    if (!this.enabled || !this.shadowing || strength <= 0) { info.x = 0; return }
    const n = Math.min(SKY_CLOUD_CASCADES, fx.shadowMaps.cascadeCount)
    L.uSkyCloudTex.value = fx.shadowPass.outputBuffer
    for (let i = 0; i < n; i++) L.uSkyCloudMat.value[i].copy(fx.shadowMaps.cascades[i].matrix)
    info.set(n, fx.layerUniforms.shadowTopHeight.value / 1000, 1 / fx.shadowMaps.mapSize.x, strength)
  }
  // world_old = world_new + shift: every matrix that consumes old world positions gets the translation folded in.
  rebase(shift) {
    this.forceShadow = true // cascade matrices are in the old frame
    T.makeTranslation(shift.x, shift.y, shift.z)
    this.material.previousViewMatrix?.multiply(T)
    for (const m of this.shadowMaterial.uniforms.reprojectionMatrices.value) m.multiply(T)
    for (const m of L.uSkyCloudMat.value) m.multiply(T)
  }
  get output() { return this.enabled ? this.fx.cloudsPass.outputBuffer : null }
  get depthVelocity() { return this.fx.cloudsPass.currentRenderTarget?.depthVelocity ?? null }

  // --- CPU density probe at a point (whiteout, turbulence) -----------------------------------------------------------
  readWeather() {
    const img = this.tex.weather.image, c = document.createElement('canvas')
    c.width = img.width; c.height = img.height
    const g = c.getContext('2d', { willReadFrequently: true })
    g.drawImage(img, 0, 0)
    this.wx = { d: g.getImageData(0, 0, img.width, img.height).data, w: img.width, h: img.height }
  }
  sampleWx(u, vv, ch) {
    const { d, w, h } = this.wx
    const x = (u - Math.floor(u)) * w - 0.5, y = (1 - (vv - Math.floor(vv))) * h - 0.5 // flipY
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0
    const at = (i, j) => d[((((j % h) + h) % h) * w + (((i % w) + w) % w)) * 4 + ch] / 255
    return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy
  }
  // Extinction (1/m) at an ECEF point, matching sampleWeather/sampleMedia without the detail octave.
  extinctionAt(ecef) {
    if (!this.enabled) return 0
    const fx = this.fx, pos = v.copy(ecef).add(fx.altitudeCorrection)
    const height = pos.length() - 6360000
    let uv = null, total = 0
    for (let i = 0; i < 4; i++) {
      const l = fx.cloudLayers[i], cov = this.uniforms.uWxCoverage.value.getComponent(i)
      if (!l.height || !cov) continue
      const hf = (height - l.altitude) / l.height
      if (hf <= 0 || hf >= 1) continue
      uv ??= cubeSphereUv(pos)
      const R = fx.localWeatherRepeat.x, wu = uv.x * R, wv = uv.y * R, o = fx.localWeatherOffset
      const w = this.sampleWx(wu + o.x, wv + o.y, i) ** l.weatherExponent
      const macro = this.sampleWx(wu * 0.1373 + 0.27, wv * 0.1373 + 0.27, 1) - 0.42, meso = this.sampleWx(wv * 0.391 + 0.61, wu * 0.391 + 0.61, 0) - 0.42
      const c = Math.min(1, cov * Math.min(1.7, Math.max(0, 1 + this.uniforms.uWxMacro.value * (1.6 * macro + 0.9 * meso) * (i === 3 ? 0.35 : 1))))
      const b = Math.min(1, Math.max(-1, hf ** l.shapeAlteringBias * 2 - 1)), hs = 1 - b * b
      const f = 1 - c * hs, m = w + (1 - w) * l.coverageFilterWidth
      let d = Math.min(1, Math.max(0, (m - f) / l.coverageFilterWidth))
      const s = this.tex.shape.image.data, q = fx.shapeRepeat.x * SHAPE
      v2.copy(pos).normalize().multiplyScalar(-Math.hypot(o.x, o.y) * 2e4).add(pos)
      const I = a => ((Math.floor(a * q) % SHAPE) + SHAPE) % SHAPE
      const shape = s[(I(v2.z) * SHAPE + I(v2.y)) * SHAPE + I(v2.x)] / 255
      const lo = (1 - shape) * l.shapeAmount
      d = Math.min(1, Math.max(0, (d - lo) / Math.max(1e-3, 1 - lo)))
      const p = l.densityProfile
      total += Math.min(1, d * l.densityScale * (p.linearTerm * hf + p.constantTerm))
    }
    return total * fx.scatteringCoefficient
  }
}
const uvOut = new Vector2()
function cubeSphereUv(p) {
  const l = p.length(), n = [p.x / l, p.y / l, p.z / l], f = n.map(Math.abs), k = Math.max(...f), c = n.map(x => x / k)
  let m
  if (f[1] > f[0] && f[1] > f[2]) m = c[1] > 0 ? [-n[0], n[2]] : [n[0], n[2]]
  else if (f[0] > f[1] && f[0] > f[2]) m = c[0] > 0 ? [n[1], n[2]] : [-n[1], n[2]]
  else m = c[2] > 0 ? [n[0], n[1]] : [n[0], -n[1]]
  const mx = m[0] * m[0], my = m[1] * m[1], q = -2 * mx + 2 * my - 3, q2 = q * q
  const x = Math.sqrt(Math.max(0, 1.5 + mx - my - 0.5 * Math.sqrt(Math.max(0, -24 * mx + q2)))) * (m[0] > 0 ? 1 : -1)
  return uvOut.set(x * 0.5 + 0.5, Math.sqrt(6 / (3 - x * x)) * m[1] * 0.5 + 0.5)
}
