// Live image-based light: a small sky cube (Bruneton sky, horizon haze, lit ground, cloud deck) prefiltered with PMREM.
// One cube face or one roughness level per frame, into a back buffer, then swapped: no frame ever pays for a full rebuild.
import { BackSide, BoxGeometry, Color, CubeCamera, GLSL3, HalfFloatType, LinearFilter, Mesh, NoBlending, PMREMGenerator, RawShaderMaterial, Scene, Vector3, Vector4, WebGLCubeRenderTarget } from 'three'
import { ATMOSPHERE_GLSL, atmosphereDefines, atmosphereUniforms } from './passes.js'

const SIZE = 128
const INTEGRATION_LEVELS = 3, GGX_SAMPLES = 256 // as in three r187's PMREMGenerator
export class SkyEnvironment {
  constructor(renderer, atmosphere, luts, weatherTexture) {
    this.renderer = renderer
    this.material = new RawShaderMaterial({
      name: 'SkyEnvironment', glslVersion: GLSL3, side: BackSide, depthTest: false, depthWrite: false, blending: NoBlending, toneMapped: false,
      defines: atmosphereDefines(luts),
      uniforms: {
        ...atmosphereUniforms(atmosphere, luts),
        uCam: { value: new Vector3() }, uSun: { value: new Vector3() }, uSunOn: { value: 1 }, uMoon: { value: new Vector3() }, uMoonScale: { value: new Vector3() }, uNight: { value: new Vector3() },
        uGround: { value: new Color(0.13, 0.12, 0.1) }, uDeck: { value: new Vector4(0, 1, 2, 0.2) }, uHaze: { value: new Vector4() }, uInCloud: { value: new Vector4() }, uFlash: { value: 0 }, uDeckLight: { value: new Vector3() },
        tWeather: { value: weatherTexture }
      },
      vertexShader: /* glsl */`precision highp float; uniform mat4 projectionMatrix, modelViewMatrix; in vec3 position; out vec3 vDir;
void main() { vDir = position; gl_Position = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0); }`,
      fragmentShader: /* glsl */`${ATMOSPHERE_GLSL}
uniform vec3 uCam, uSun, uMoon, uMoonScale, uNight, uGround; uniform vec4 uDeck, uHaze, uInCloud; uniform vec3 uDeckLight; uniform float uSunOn, uFlash; uniform sampler2D tWeather;
in vec3 vDir; out vec4 o;
void main() {
  vec3 ray = normalize(vDir), cam = uCam; float r = max(length(cam), 6360.003); vec3 up = normalize(cam); cam = up * r;
  float mu = dot(up, ray); vec3 T, L;
  bool ground = RayIntersectsGround(ATMOSPHERE, r, mu);
  vec3 sunSky; vec3 sunE = uSunOn > 0.0 ? GetSunAndSkyIrradiance(up * 6360.01, up, uSun, sunSky) : vec3(0.0); if (uSunOn <= 0.0) sunSky = vec3(0.0);
  vec3 mSky; if (uMoonScale.g > 0.0) { sunE += GetSunAndSkyIrradiance(up * 6360.01, up, uMoon, mSky) * uMoonScale; sunSky += mSky * uMoonScale; }
  sunSky += uNight;
  if (ground) {
    float d = DistanceToBottomAtmosphereBoundary(ATMOSPHERE, r, mu);
    float under = r - 6360.0 < uDeck.y ? uDeck.x : 0.0;
    vec3 surf = uGround * RECIPROCAL_PI_ * (sunE * (1.0 - under * 0.85) + sunSky);
    if (r - 6360.0 > uDeck.y && uDeck.x > 0.01) {
      float dc = max((r - 6360.0 - uDeck.y) / max(-mu, 0.02), 0.0); vec3 q = ray * dc * 0.011;
      float n = texture(tWeather, vec2(dot(q, vec3(0.8, -0.6, 0.0)), dot(q, vec3(0.3, 0.4, 0.87)))).g;
      float cov = smoothstep(1.0 - uDeck.x, 1.0 - uDeck.x + 0.35, n * 0.75 + 0.2 * uDeck.x);
      surf = mix(surf, 0.68 * RECIPROCAL_PI_ * (sunE + sunSky), cov); d = mix(d, dc, cov);
    }
    L = uSunOn > 0.0 ? skyToDistance(cam, ray, d, uSun, T) : vec3(0.0);
    if (uSunOn <= 0.0 && uMoonScale.g <= 0.0) skyToDistance(cam, ray, d, uMoon, T);
    if (uMoonScale.g > 0.0) { vec3 Tm; L += skyToDistance(cam, ray, d, uMoon, Tm) * uMoonScale; if (uSunOn <= 0.0) T = Tm; }
    L += surf * T;
  } else {
    L = uSunOn > 0.0 ? GetSkyRadiance(cam, ray, 0.0, uSun, T) : vec3(0.0);
    if (uMoonScale.g > 0.0) { vec3 Tm; L += GetSkyRadiance(cam, ray, 0.0, uMoon, Tm) * uMoonScale; }
    L = min(L, vec3(4.0)) + uNight * 0.3183;
    if (r - 6360.0 < uDeck.z && uDeck.x > 0.01) {
      vec3 deck = uDeckLight * (0.8 + 0.35 * mu);
      float dc = (uDeck.y + 0.6) / max(mu, 0.03); vec3 q = ray * dc * 0.011;
      float n = texture(tWeather, vec2(dot(q, vec3(0.8, -0.6, 0.0)), dot(q, vec3(0.3, 0.4, 0.87)))).g;
      float cov = smoothstep(1.0 - uDeck.x, 1.0 - uDeck.x + 0.35, n * 0.75 + 0.2 * uDeck.x) * smoothstep(0.0, 0.08, mu);
      cov = max(cov, smoothstep(0.7, 0.95, uDeck.x));
      L = mix(L, deck, cov);
    }
  }
  if (uInCloud.w > 0.0) L = mix(L, uInCloud.rgb * (0.8 + 0.35 * mu), clamp(uInCloud.w * 120.0, 0.0, 1.0));
  L += vec3(0.6, 0.72, 1.0) * uFlash * (0.6 + 0.4 * mu);
  o = vec4(clamp(L, 0.0, 8.0), 1.0);
}`.replaceAll('RECIPROCAL_PI_', '0.31830988')
    })
    this.u = this.material.uniforms
    this.scene = new Scene()
    this.scene.add(new Mesh(new BoxGeometry(2, 2, 2), this.material))
    this.scene.children[0].frustumCulled = false
    this.cube = new WebGLCubeRenderTarget(SIZE, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false, depthBuffer: false })
    this.cube.texture.isRenderTargetTexture = true
    this.camera = new CubeCamera(0.1, 10, this.cube)
    this.camera.coordinateSystem = renderer.coordinateSystem
    this.camera.updateCoordinateSystem(); this.camera.updateMatrixWorld(true)
    this.pmrem = new PMREMGenerator(renderer)
    this.targets = [null, null]; this.front = 0; this.step = 0; this.ready = false; this.version = 0
  }
  face(i) {
    const { renderer } = this, t = renderer.getRenderTarget(), f = renderer.getActiveCubeFace(), a = renderer.autoClear
    renderer.autoClear = false
    renderer.setRenderTarget(this.cube, i)
    renderer.render(this.scene, this.camera.children[i])
    renderer.setRenderTarget(t, f); renderer.autoClear = a
  }
  // Synchronous full rebuild: first frame, time jumps, teleports.
  rebuild() {
    for (let i = 0; i < 6; i++) this.face(i)
    const t = this.renderer.getRenderTarget()
    const back = 1 - this.front
    this.targets[back] = this.pmrem.fromCubemap(this.cube.texture, this.targets[back])
    this.renderer.setRenderTarget(t)
    this.front = back; this.step = 0; this.ready = true; this.version++
    return this.targets[back].texture
  }
  // Returns a new texture when a rebuild completes, else null.
  tick() {
    if (!this.ready) return this.rebuild()
    const s = this.step++
    if (s < 6) { this.face(s); return null }
    // The prefilter itself is the generator's private schedule, spread across frames when its internals are available.
    const p = this.pmrem, back = 1 - this.front
    if (!p._renderCube || !p._textureToCubemap || !p._ggxMaterial || !this.targets[back]) return this.rebuild()
    const out = this.targets[back], maxLod = out.texture.mipmaps.length - 1, lod = s - 7
    const t = this.renderer.getRenderTarget()
    let done = null
    if (lod < 0) { p._setSize(SIZE); p._textureToCubemap(this.cube.texture) }
    else {
      const size = p._cubeSize, rough = PMREMGenerator.lodToRoughness(lod, maxLod)
      const G = p._ggxMaterial.uniforms, I = p._integrationMaterial.uniforms
      // The last two levels use the integration material; its sourceLod was set by the full build at start-up.
      if (lod === 0) p._renderCube(out, 0, p._cubemapMaterial) // a mirror needs no filtering
      else if (lod > maxLod - INTEGRATION_LEVELS) { I.envMap.value = p._sourceTarget.texture; I.roughness.value = rough; p._renderCube(out, lod, p._integrationMaterial) }
      else { G.envMap.value = p._sourceTarget.texture; G.roughness.value = rough; G.lodBias.value = this.bias(rough, size); p._renderCube(out, lod, p._ggxMaterial) }
      if (lod >= maxLod) { this.front = back; this.step = 0; this.version++; done = out.texture }
    }
    this.renderer.setRenderTarget(t)
    return done
  }
  bias(rough, size) { return rough > 0 ? Math.log2(size) + 0.5 * Math.log2(6 / (GGX_SAMPLES * rough ** 4)) + 0.5 : 0 }
}
