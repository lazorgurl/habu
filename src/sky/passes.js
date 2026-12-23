// Full-screen passes: atmosphere/cloud composite, copy, TAA resolve, final grade. All GLSL3, all HDR until the last one.
import { BufferAttribute, BufferGeometry, GLSL3, Matrix4, Mesh, NoBlending, OrthographicCamera, RawShaderMaterial, Vector2, Vector3, Vector4, Color } from 'three'
import { common, definitions, runtime } from '@takram/three-atmosphere/shaders/bruneton'
import {
  IRRADIANCE_TEXTURE_HEIGHT, IRRADIANCE_TEXTURE_WIDTH, SCATTERING_TEXTURE_MU_SIZE, SCATTERING_TEXTURE_MU_S_SIZE, SCATTERING_TEXTURE_NU_SIZE,
  SCATTERING_TEXTURE_R_SIZE, TRANSMITTANCE_TEXTURE_HEIGHT, TRANSMITTANCE_TEXTURE_WIDTH
} from '@takram/three-atmosphere'

const geometry = new BufferGeometry()
geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
const quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
export class FullscreenPass {
  constructor(params) {
    this.material = new RawShaderMaterial({ glslVersion: GLSL3, depthTest: false, depthWrite: false, blending: NoBlending, toneMapped: false, vertexShader: VERT, ...params })
    this.mesh = new Mesh(geometry, this.material)
    this.mesh.frustumCulled = false
    this.u = this.material.uniforms
  }
  render(renderer, target) {
    renderer.setRenderTarget(target)
    renderer.render(this.mesh, quadCamera)
  }
}
const VERT = /* glsl */`precision highp float;
in vec3 position; out vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`

export function atmosphereUniforms(atmosphere, luts) {
  return {
    ATMOSPHERE: atmosphere.toUniform(),
    SUN_SPECTRAL_RADIANCE_TO_LUMINANCE: { value: atmosphere.sunRadianceToRelativeLuminance },
    SKY_SPECTRAL_RADIANCE_TO_LUMINANCE: { value: atmosphere.skyRadianceToRelativeLuminance },
    irradiance_texture: { value: luts.irradianceTexture }, scattering_texture: { value: luts.scatteringTexture },
    transmittance_texture: { value: luts.transmittanceTexture }, single_mie_scattering_texture: { value: luts.singleMieScatteringTexture ?? null },
    higher_order_scattering_texture: { value: null }
  }
}
export const atmosphereDefines = luts => ({
  TRANSMITTANCE_TEXTURE_WIDTH, TRANSMITTANCE_TEXTURE_HEIGHT, SCATTERING_TEXTURE_R_SIZE, SCATTERING_TEXTURE_MU_SIZE, SCATTERING_TEXTURE_MU_S_SIZE, SCATTERING_TEXTURE_NU_SIZE,
  IRRADIANCE_TEXTURE_WIDTH, IRRADIANCE_TEXTURE_HEIGHT, METER_TO_LENGTH_UNIT: '0.001', PI: '3.141592653589793', GROUND: 1,
  ...(luts.singleMieScatteringTexture ? {} : { COMBINED_SCATTERING_TEXTURES: 1 })
})

// Bruneton runtime plus a view-ray form of GetSkyRadianceToPoint that stays exact for objects metres from the camera
// (positions in km as float32 cannot express the direction to something 20 m away).
export const ATMOSPHERE_GLSL = /* glsl */`
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler3D;
${definitions}
uniform AtmosphereParameters ATMOSPHERE;
uniform vec3 SUN_SPECTRAL_RADIANCE_TO_LUMINANCE, SKY_SPECTRAL_RADIANCE_TO_LUMINANCE;
uniform sampler2D transmittance_texture; uniform sampler3D scattering_texture; uniform sampler2D irradiance_texture;
uniform sampler3D single_mie_scattering_texture; uniform sampler3D higher_order_scattering_texture;
${common}
${runtime}
vec3 skyToDistance(vec3 cam, vec3 ray, float dist, vec3 sun, out vec3 T) {
  float r = clamp(length(cam), ATMOSPHERE.bottom_radius + 0.002, ATMOSPHERE.top_radius - 0.01);
  float mu = clamp(dot(cam, ray) / length(cam), -1.0, 1.0);
  bool hitsGround = RayIntersectsGround(ATMOSPHERE, r, mu);
  float d = max(dist, 0.5);
  if (hitsGround) d = min(d, DistanceToBottomAtmosphereBoundary(ATMOSPHERE, r, mu));
  else {
    d = min(d, DistanceToTopAtmosphereBoundary(ATMOSPHERE, r, mu));
    float muH = -SafeSqrt(1.0 - (ATMOSPHERE.bottom_radius * ATMOSPHERE.bottom_radius) / (r * r));
    mu = max(mu, muH + 0.004);
  }
  float muS = dot(cam, sun) / length(cam), nu = dot(ray, sun);
  T = GetTransmittance(ATMOSPHERE, transmittance_texture, r, mu, d, hitsGround);
  vec3 mie, mieP;
  vec3 s = GetCombinedScattering(ATMOSPHERE, scattering_texture, single_mie_scattering_texture, r, mu, muS, nu, hitsGround, mie);
  float rp = ClampRadius(ATMOSPHERE, sqrt(d * d + 2.0 * r * mu * d + r * r));
  float mup = clamp((r * mu + d) / rp, -1.0, 1.0), musp = clamp((r * muS + d * nu) / rp, -1.0, 1.0);
  vec3 sp = GetCombinedScattering(ATMOSPHERE, scattering_texture, single_mie_scattering_texture, rp, mup, musp, nu, hitsGround, mieP);
  s = max(s - T * sp, 0.0);
  mie = mie - T * mieP;
#ifdef COMBINED_SCATTERING_TEXTURES
  mie = GetExtrapolatedSingleMieScattering(ATMOSPHERE, vec4(s, mie.r));
#endif
  mie = max(mie, 0.0) * smoothstep(0.0, 0.01, muS);
  vec3 L = (s * RayleighPhaseFunction(nu) + mie * MiePhaseFunction(ATMOSPHERE.mie_phase_function_g, nu)) * SKY_SPECTRAL_RADIANCE_TO_LUMINANCE;
  float k = clamp(dist / d, 0.0, 1.0);
  T = pow(max(T, vec3(1e-6)), vec3(k));
  return L * k;
}
`

const LOGDEPTH = /* glsl */`
uniform float uLogFar; // log2(far + 1)
float depthToW(float d) { return exp2(d * uLogFar) - 1.0; }
`

export function createComposite(atmosphere, luts) {
  return new FullscreenPass({
    name: 'SkyComposite', defines: atmosphereDefines(luts),
    uniforms: {
      ...atmosphereUniforms(atmosphere, luts),
      tColor: { value: null }, tDepth: { value: null }, tClouds: { value: null }, tCloudDepth: { value: null }, uCloudsOn: { value: 0 },
      uLogFar: { value: 1 }, uRayX: { value: new Vector3() }, uRayY: { value: new Vector3() }, uRayZ: { value: new Vector3() },
      uCam: { value: new Vector3() }, uSun: { value: new Vector3() }, uSunOn: { value: 1 }, uMoon: { value: new Vector3() }, uMoonScale: { value: new Vector3() },
      uMoonDisc: { value: new Vector4(0.0052, 0.03, 0, 0) }, uNight: { value: new Vector3() }, uClampMax: { value: 60 },
      uHaze: { value: new Vector4() }, uHazeSun: { value: new Vector3() }, uHazeSky: { value: new Vector3() },
      uFlash: { value: new Vector4() }, uInCloud: { value: new Vector4() }, uFrame: { value: 0 }, uInscatter: { value: 1 }, uCloudOther: { value: 0 }
    },
    vertexShader: /* glsl */`precision highp float;
precision highp sampler2D;
in vec3 position; out vec2 vUv; out vec3 vRay; flat out vec3 vFogColor;
uniform vec3 uRayX, uRayY, uRayZ; uniform vec4 uInCloud; uniform sampler2D tClouds, tDepth; uniform float uCloudsOn;
void main() {
  // Whiteout colour for things a few metres away: what the cloud march found in the open parts of the frame.
  vFogColor = uInCloud.rgb;
  if (uInCloud.w > 0.0 && uCloudsOn > 0.5) {
    vec4 s = vec4(0.0);
    for (int i = 0; i < 16; i++) {
      float a = float(i) * 2.399963, r = 0.2 + 0.27 * float(i) / 15.0; vec2 q = 0.5 + r * vec2(cos(a), sin(a));
      s += textureLod(tClouds, q, 0.0) * step(0.62, textureLod(tDepth, q, 0.0).r); // beyond ~50 km or sky
    }
    vFogColor = mix(vFogColor, s.rgb / max(s.a, 1e-3), clamp(s.a * 0.5, 0.0, 1.0));
  } vUv = position.xy * 0.5 + 0.5; vRay = uRayX * position.x + uRayY * position.y + uRayZ; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */`${ATMOSPHERE_GLSL}${LOGDEPTH}
uniform sampler2D tColor, tDepth, tClouds, tCloudDepth;
uniform float uCloudsOn, uSunOn, uClampMax, uFrame, uInscatter;
uniform vec3 uCam, uSun, uMoon, uMoonScale, uNight, uHazeSun, uHazeSky;
uniform vec4 uMoonDisc, uHaze, uFlash, uInCloud;
in vec2 vUv; in vec3 vRay; flat in vec3 vFogColor; uniform float uCloudOther; out vec4 o;

float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vnoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
// Exponential height haze (humidity, mist, rain): exact on each side of the ray's lowest point.
float hazeDepth(float r, float mu, float d) { // km
  float H = uHaze.y, h0 = max(r - ATMOSPHERE.bottom_radius - uHaze.z, 0.0);
  float dl = clamp(-r * mu, 0.0, d), od = 0.0;
  float rl = sqrt(max(r * r + dl * dl + 2.0 * r * mu * dl, 0.0));
  float hl = max(rl - ATMOSPHERE.bottom_radius - uHaze.z, 0.0);
  float r1 = sqrt(max(r * r + d * d + 2.0 * r * mu * d, 0.0)), h1 = max(r1 - ATMOSPHERE.bottom_radius - uHaze.z, 0.0);
  if (dl > 0.0) { float a = (h0 - hl) / H; od += dl * exp(-hl / H) * (abs(a) < 1e-3 ? 1.0 : (1.0 - exp(-a)) / a); }
  float rest = d - dl;
  if (rest > 0.0) { float a = (h1 - hl) / H; od += rest * exp(-hl / H) * (abs(a) < 1e-3 ? 1.0 : (1.0 - exp(-a)) / a); }
  return od * uHaze.x;
}
vec3 hazeLight(vec3 ray) {
  float c = dot(ray, uSunOn > 0.5 ? uSun : uMoon);
  float hg = 0.0796 * (1.0 - 0.5776) / pow(1.5776 - 1.52 * c, 1.5);
  return uHazeSun * mix(hg, 0.0796, 0.55) + uHazeSky * 0.0796 * 3.6;
}
void main() {
  vec3 ray = normalize(vRay);
  float len = length(vRay); // |ray| per unit view depth
  float depth = texture(tDepth, vUv).r;
  vec4 src = texture(tColor, vUv);
  bool sky = depth >= 0.9999999;
  float w = depthToW(depth), dist = w * len * 0.001; // km
  float r = length(uCam), mu = dot(uCam, ray) / r;
  vec3 color, T;
  if (sky) {
    vec3 cam = uCam * (max(r, ATMOSPHERE.bottom_radius + 0.002) / r);
    vec3 L = uSunOn > 0.0 ? GetSkyRadiance(cam, ray, 0.0, uSun, T) : vec3(0.0);
    if (uSunOn <= 0.0) GetSkyRadiance(cam, ray, 0.0, uMoon, T);
    if (uMoonScale.g > 0.0) { vec3 Tm; L += GetSkyRadiance(cam, ray, 0.0, uMoon, Tm) * uMoonScale; }
    // airglow brightens towards the horizon, fades with the layer below the aircraft
    float up = max(mu, 0.0);
    L += uNight * 0.2 * (0.55 + 0.9 * exp(-up * 5.0));
    color = src.rgb * T + L * uInscatter;
    float cs = dot(ray, uSun);
    if (cs > 0.9998) {
      float a = acos(min(cs, 1.0)), px = fwidth(a) + 1e-6;
      float limb = sqrt(max(1.0 - pow(min(a / 0.004675, 1.0), 2.0), 0.0));
      color += T * vec3(1.0, 0.93, 0.86) * 220.0 * (0.4 + 0.6 * limb) * smoothstep(0.004675 + px, 0.004675 - px, a);
    }
    float cm = dot(ray, uMoon);
    if (cm > 0.9995) {
      float R = uMoonDisc.x, a = acos(min(cm, 1.0)), px = fwidth(a) + 1e-6;
      if (a < R + px * 2.0) {
        vec3 q = (ray - uMoon * cm) / R; float z = sqrt(max(1.0 - dot(q, q), 0.0));
        vec3 n = normalize(q - uMoon * z);
        float lit = smoothstep(-0.03, 0.18, dot(n, uSun)) * (0.55 + 0.45 * max(dot(n, uSun), 0.0));
        float maria = smoothstep(0.42, 0.62, vnoise(n * 2.3 + 4.0) * 0.6 + vnoise(n * 5.1) * 0.4);
        float craters = 0.92 + 0.16 * vnoise(n * 17.0);
        color += T * vec3(1.0, 0.95, 0.87) * uMoonDisc.y * (lit * mix(1.0, 0.55, maria) * craters + 0.006) * smoothstep(R + px, R - px, a);
      }
    }
    dist = mu < 0.0 && RayIntersectsGround(ATMOSPHERE, max(r, 6360.002), mu) ? DistanceToBottomAtmosphereBoundary(ATMOSPHERE, max(r, 6360.002), mu) : 400.0;
  } else {
    vec3 L = vec3(0.0);
    if (uSunOn > 0.0) L = skyToDistance(uCam, ray, dist, uSun, T);
    else if (uMoonScale.g <= 0.0) skyToDistance(uCam, ray, dist, uMoon, T); // no light at all: transmittance only
    if (uMoonScale.g > 0.0) { vec3 Tm; L += skyToDistance(uCam, ray, dist, uMoon, Tm) * uMoonScale; if (uSunOn <= 0.0) T = Tm; }
    color = src.rgb * T + L * uInscatter + uNight * 0.3183 * 0.5 * (1.0 - T.b);
  }
  bool hazy = uHaze.x > 1e-5;
  vec3 hl = hazy ? hazeLight(ray) : vec3(0.0);
  if (hazy) { float t = exp(-hazeDepth(max(r, 6360.0), mu, min(dist, 500.0))); color = color * t + hl * (1.0 - t); }

  if (uCloudsOn > 0.5) {
    vec4 c = max(texture(tClouds, vUv), 0.0);
    c.a = min(c.a, 1.0);
    float cd = texture(tCloudDepth, vUv).r * 0.001;
    if (!sky && dist < 0.3) {
      // Metres away the ray march has no samples to spend. Inside cloud use the probed extinction, else nothing.
      float near = 1.0 - smoothstep(0.12, 0.3, dist);
      float a = 1.0 - exp(-uInCloud.w * dist * 1000.0);
      a *= mix(0.62, 1.0, smoothstep(0.08, 0.2, dist)); // the player's own jet stays readable in a whiteout
      c = mix(c, vec4(vFogColor, 1.0) * a, near);
      cd = dist;
    }
    // The cloud pass knows one light; the other body's in-scattering in front of the cloud is added here.
    if (uCloudOther > 0.5 && c.a > 0.002) {
      vec3 Tc; float dc = clamp(cd, 0.01, dist);
      if (uCloudOther < 1.5) c.rgb += c.a * skyToDistance(uCam, ray, dc, uMoon, Tc) * uMoonScale;
      else c.rgb += c.a * skyToDistance(uCam, ray, dc, uSun, Tc) * uInscatter;
    }
    if (hazy && c.a > 0.001) { float t = exp(-hazeDepth(max(r, 6360.0), mu, clamp(cd, 0.0, dist))); c.rgb = c.rgb * t + hl * (1.0 - t) * c.a; }
    color = color * (1.0 - c.a) + c.rgb;
  }
  if (uFlash.w > 0.0) color += vec3(0.6, 0.72, 1.0) * uFlash.w * (0.25 + 0.75 * pow(max(dot(ray, uFlash.xyz), 0.0), 6.0)) * (sky ? 1.0 : 1.0 - exp(-dist * 0.12));
  o = vec4(clamp(color, 0.0, uClampMax), 1.0);
  if (any(isnan(o)) || any(isinf(o))) o = vec4(0.0, 0.0, 0.0, 1.0);
}`
  })
}

// Bilinear resample, for carrying temporal history across a resolution change.
export const createResample = () => new FullscreenPass({
  name: 'SkyResample', uniforms: { tColor: { value: null } },
  fragmentShader: /* glsl */`precision highp float; uniform sampler2D tColor; in vec2 vUv; out vec4 o; void main() { o = texture(tColor, vUv); }`
})
const resample = createResample()
export function resizeKeeping(renderer, target, resize) {
  const old = target.clone(), rt = renderer.getRenderTarget(), auto = renderer.autoClear
  renderer.autoClear = false
  resample.u.tColor.value = target.texture; resample.render(renderer, old)
  resize()
  resample.u.tColor.value = old.texture; resample.render(renderer, target)
  resample.u.tColor.value = null
  renderer.setRenderTarget(rt); renderer.autoClear = auto
  old.dispose()
}
export const createCopy = () => new FullscreenPass({
  name: 'SkyCopy', uniforms: { tColor: { value: null } },
  fragmentShader: /* glsl */`precision highp float; uniform sampler2D tColor; in vec2 vUv; out vec4 o; void main() { o = texelFetch(tColor, ivec2(gl_FragCoord.xy), 0); }`
})

// Depth for the cloud march with everything near removed, so the quarter-resolution clouds run on behind the aircraft and
// leave no holes along its silhouette. The composite decides what covers near objects.
export const createCloudDepth = () => new FullscreenPass({
  name: 'SkyCloudDepth', uniforms: { tDepth: { value: null }, uNear: { value: 0 } },
  fragmentShader: /* glsl */`precision highp float; uniform highp sampler2D tDepth; uniform float uNear; out vec4 o;
void main() { float d = texelFetch(tDepth, ivec2(gl_FragCoord.xy), 0).r; o = vec4(d < uNear ? 1.0 : d, 0.0, 0.0, 1.0); }`
})

// Temporal AA. Static world and aircraft have separate reprojections: pixels inside the aircraft's body-frame box follow
// the aircraft, everything else follows the planet, cloud pixels use the cloud front depth.
export const createTAA = () => new FullscreenPass({
  name: 'SkyTAA',
  uniforms: {
    tColor: { value: null }, tDepth: { value: null }, tHistory: { value: null }, tClouds: { value: null }, tCloudDepth: { value: null }, uCloudsOn: { value: 0 },
    uTexel: { value: new Vector2() }, uJitter: { value: new Vector2() }, uLogFar: { value: 1 }, uTan: { value: new Vector2() }, uExposure: { value: 10 }, uReset: { value: 1 },
    uViewToPrev: { value: new Matrix4() }, uViewToPrevBody: { value: new Matrix4() }, uViewToBody: { value: new Matrix4() }, uBoxMin: { value: new Vector3(1, 1, 1) }, uBoxMax: { value: new Vector3(-1, -1, -1) }
  },
  fragmentShader: /* glsl */`precision highp float; precision highp sampler2D;${LOGDEPTH}
uniform sampler2D tColor, tDepth, tHistory, tClouds, tCloudDepth;
uniform vec2 uTexel, uJitter, uTan; uniform float uExposure, uReset, uCloudsOn;
uniform mat4 uViewToPrev, uViewToPrevBody, uViewToBody; uniform vec3 uBoxMin, uBoxMax;
in vec2 vUv; out vec4 o;
vec3 enc(vec3 c) { c = max(c, 0.0) * uExposure; c /= 1.0 + max(c.r, max(c.g, c.b)); return vec3(dot(c, vec3(0.25, 0.5, 0.25)), 0.5 * (c.r - c.b), dot(c, vec3(-0.25, 0.5, -0.25))); }
vec3 dec(vec3 y) { vec3 c = max(vec3(y.x + y.y - y.z, y.x + y.z, y.x - y.y - y.z), 0.0); return c / max(1.0 - max(c.r, max(c.g, c.b)), 1e-3) / uExposure; }
vec3 history(vec2 uv) { // 5-tap Catmull-Rom
  vec2 p = uv / uTexel, c = floor(p - 0.5) + 0.5, f = p - c;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2, t0 = (c - 1.0) * uTexel, t3 = (c + 2.0) * uTexel, t12 = (c + w2 / w12) * uTexel;
  vec4 s = vec4(texture(tHistory, vec2(t12.x, t0.y)).rgb, 1.0) * w12.x * w0.y + vec4(texture(tHistory, vec2(t0.x, t12.y)).rgb, 1.0) * w0.x * w12.y
    + vec4(texture(tHistory, t12).rgb, 1.0) * w12.x * w12.y + vec4(texture(tHistory, vec2(t3.x, t12.y)).rgb, 1.0) * w3.x * w12.y + vec4(texture(tHistory, vec2(t12.x, t3.y)).rgb, 1.0) * w12.x * w3.y;
  return max(s.rgb / s.a, 0.0);
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), hi = textureSize(tColor, 0) - 1;
  vec3 m1 = vec3(0.0), m2 = vec3(0.0), mn = vec3(1e9), mx = vec3(-1e9), cur = vec3(0.0); float wSum = 0.0, dMin = 2.0; ivec2 pMin = p;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 q = clamp(p + ivec2(x, y), ivec2(0), hi);
    vec3 c = enc(texelFetch(tColor, q, 0).rgb);
    float d = texelFetch(tDepth, q, 0).r;
    if (d < dMin) { dMin = d; pMin = q; }
    m1 += c; m2 += c * c; mn = min(mn, c); mx = max(mx, c);
    vec2 off = vec2(x, y) - uJitter; float w = exp(-2.29 * dot(off, off)); // Blackman-Harris-like reconstruction
    cur += c * w; wSum += w;
  }
  cur /= wSum;
  if (uReset > 0.5) { o = vec4(dec(cur), 1.0); return; }
  vec2 ndc = (vec2(pMin) + 0.5) * uTexel * 2.0 - 1.0;
  bool sky = dMin >= 0.9999999;
  float w = sky ? 2e7 : depthToW(dMin);
  if (uCloudsOn > 0.5) { float a = texture(tClouds, vUv).a, cd = texture(tCloudDepth, vUv).r; if (a > 0.5 && cd > 1.0 && cd < w) w = cd; }
  vec4 view = vec4(ndc * uTan * w, -w, 1.0);
  vec3 body = (uViewToBody * view).xyz;
  bool jet = w < 400.0 && all(greaterThan(body, uBoxMin)) && all(lessThan(body, uBoxMax));
  vec4 clip = (jet ? uViewToPrevBody : uViewToPrev) * view;
  vec2 prev = clip.xy / clip.w * 0.5 + 0.5 + (vUv - (vec2(pMin) + 0.5) * uTexel);
  if (clip.w <= 0.0 || any(lessThan(prev, vec2(0.0))) || any(greaterThan(prev, vec2(1.0)))) { o = vec4(dec(cur), 1.0); return; }
  vec3 h = enc(history(prev));
  vec3 mean = m1 / 9.0, sd = sqrt(max(m2 / 9.0 - mean * mean, 0.0));
  float speed = length((prev - vUv) / uTexel);
  float g = mix(1.5, 1.0, clamp(speed * 0.1, 0.0, 1.0));
  vec3 lo = max(mn, mean - g * sd), up = min(mx, mean + g * sd);
  vec3 ctr = 0.5 * (lo + up), ext = 0.5 * (up - lo) + 1e-5, v = h - ctr, a = abs(v / ext);
  float k = max(a.x, max(a.y, a.z)); if (k > 1.0) h = ctr + v / k;
  float alpha = mix(0.06, 0.16, clamp(speed * 0.05, 0.0, 1.0));
  o = vec4(dec(mix(h, cur, alpha)), 1.0);
  if (any(isnan(o))) o = vec4(dec(cur), 1.0);
}`
})

export const MAX_HEAT = 4
export const createFinal = () => new FullscreenPass({
  name: 'SkyFinal',
  uniforms: {
    tColor: { value: null }, tBloom: { value: null }, tDepth: { value: null }, tClouds: { value: null }, uCloudsOn: { value: 0 },
    uExposure: { value: 10 }, uBloom: { value: 0.045 }, uTexel: { value: new Vector2() }, uAspect: { value: 1 }, uTime: { value: 0 }, uSharp: { value: 0.35 },
    uSunUv: { value: new Vector4() }, uSunColor: { value: new Color() }, uVignette: { value: 0.32 }, uGrade: { value: new Vector3(1.2, 1.2, 0) },
    uHeat: { value: Array.from({ length: MAX_HEAT }, () => new Vector4()) }, uHeatN: { value: 0 }
  },
  vertexShader: /* glsl */`precision highp float; precision highp sampler2D;
in vec3 position; out vec2 vUv; flat out float vSun;
uniform sampler2D tDepth, tClouds; uniform vec4 uSunUv; uniform float uCloudsOn, uAspect;
void main() {
  vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0);
  float v = 0.0;
  if (uSunUv.z > 0.0) for (int i = 0; i < 24; i++) { // visible fraction of the solar disc
    float a = float(i) * 2.399963, r = sqrt((float(i) + 0.5) / 24.0) * uSunUv.w;
    vec2 q = uSunUv.xy + r * vec2(cos(a) / uAspect, sin(a));
    vec2 c = clamp(q, vec2(0.001), vec2(0.999));
    float s = step(0.9999999, textureLod(tDepth, c, 0.0).r);
    if (uCloudsOn > 0.5) { float t = 1.0 - clamp(textureLod(tClouds, c, 0.0).a, 0.0, 1.0); s *= t * t; }
    v += s / 24.0;
  }
  vSun = v * uSunUv.z;
}`,
  fragmentShader: /* glsl */`precision highp float; precision highp sampler2D;
uniform sampler2D tColor, tBloom; uniform vec2 uTexel; uniform vec3 uSunColor, uGrade; uniform vec4 uSunUv, uHeat[${MAX_HEAT}];
uniform float uExposure, uBloom, uAspect, uTime, uSharp, uVignette; uniform int uHeatN;
in vec2 vUv; flat in float vSun; out vec4 o;
float h12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h12(i), h12(i + vec2(1, 0)), f.x), mix(h12(i + vec2(0, 1)), h12(i + vec2(1, 1)), f.x), f.y); }
const mat3 TO2020 = mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.0880), vec3(0.0433, 0.0113, 0.8956));
const mat3 TO709 = mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
vec3 agx(vec3 c) {
  const mat3 inset = mat3(vec3(0.856627153315983, 0.137318972929847, 0.11189821299995), vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903), vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
  const mat3 outset = mat3(vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826), vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294), vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
  c = inset * (TO2020 * c);
  c = clamp((log2(max(c, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
  vec3 x2 = c * c, x4 = x2 * x2;
  c = 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232;
  // look: slope/power/saturation around the AgX log curve
  c = pow(max(c, 0.0), vec3(uGrade.x)) * 1.07;
  float l = dot(c, vec3(0.2627, 0.6780, 0.0593));
  c = max(l + (c - l) * uGrade.y, 0.0);
  c = pow(max(outset * c, 0.0), vec3(2.2));
  return clamp(TO709 * c, 0.0, 1.0);
}
void main() {
  vec2 uv = vUv, asp = vec2(uAspect, 1.0);
  for (int i = 0; i < uHeatN; i++) { // jet-exhaust shimmer: screen centre, radius, strength
    vec4 s = uHeat[i]; vec2 d = (uv - s.xy) * asp; float f = exp(-dot(d, d) / (s.z * s.z)) * s.w;
    if (f > 0.002) { vec2 q = d / s.z * 5.0; uv += (vec2(n2(q + vec2(0.0, -uTime * 9.0)), n2(q + vec2(7.3, -uTime * 11.0))) - 0.5) * f * 0.012; }
  }
  vec3 c = texture(tColor, uv).rgb;
  vec3 n = texture(tColor, uv + vec2(0.0, uTexel.y)).rgb, s = texture(tColor, uv - vec2(0.0, uTexel.y)).rgb, e = texture(tColor, uv + vec2(uTexel.x, 0.0)).rgb, w = texture(tColor, uv - vec2(uTexel.x, 0.0)).rgb;
  vec3 mn = min(c, min(min(n, s), min(e, w))), mx = max(c, max(max(n, s), max(e, w)));
  c = clamp(c + (c * 4.0 - n - s - e - w) * uSharp * 0.25, mn, mx);
  c = mix(c, texture(tBloom, uv).rgb, uBloom) * uExposure;
  if (vSun > 0.001) {
    vec2 d = (vUv - uSunUv.xy) * asp; float r = length(d), a = atan(d.y, d.x);
    float glow = 0.011 / (r * r * 60.0 + 0.012) + 0.16 * exp(-r * 5.5);
    float rays = pow(0.5 + 0.5 * sin(a * 7.0 + 0.6), 26.0) * 0.55 + pow(0.5 + 0.5 * sin(a * 7.0 + 2.2), 60.0) * 0.4;
    glow += rays * 0.10 * exp(-r * 8.0);
    vec3 f = uSunColor * glow;
    vec2 ax = (0.5 - uSunUv.xy) * asp, pp = (vUv - 0.5) * asp; // ghosts along the sun-centre axis
    float g1 = smoothstep(0.055, 0.045, length(pp - ax * 0.55)), g2 = smoothstep(0.022, 0.017, length(pp - ax * 0.95)), g3 = smoothstep(0.11, 0.09, length(pp - ax * 1.5));
    f += uSunColor * (vec3(0.10, 0.22, 0.16) * g1 + vec3(0.25, 0.14, 0.08) * g2 + vec3(0.07, 0.09, 0.2) * g3) * 0.045;
    float ring = exp(-pow((r - 0.46) * 26.0, 2.0));
    f += uSunColor * mix(vec3(0.9, 0.35, 0.2), vec3(0.2, 0.45, 0.9), smoothstep(0.44, 0.48, r)) * ring * 0.006;
    c += f * vSun;
  }
  vec2 vg = (vUv - 0.5) * vec2(mix(1.0, uAspect, 0.35), 1.0);
  c *= 1.0 - uVignette * smoothstep(0.25, 1.0, dot(vg, vg) * 1.9);
  c = agx(c);
  c = mix(12.92 * c, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  vec2 q = gl_FragCoord.xy + fract(uTime * 7.13) * 91.7; // triangular dither, 1 LSB
  c += (vec3(h12(q), h12(q + 17.3), h12(q + 41.9)) + vec3(h12(q + 5.1), h12(q + 71.7), h12(q + 23.3)) - 1.0) / 255.0;
  o = vec4(c, 1.0);
}`
})
