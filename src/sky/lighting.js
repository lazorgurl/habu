// Shared lighting for every surface shader. sky/index.js feeds the uniforms; all modules consume them.
//
// Custom ShaderMaterials: spread `lightingUniforms` into `uniforms` and include LIGHTING_PARS_GLSL in the fragment
// shader (safe next to three's <common>, before or after it). Never clone the uniforms: they are shared by reference.
//   vec3  skySunIrradiance(worldPos, worldNormal, out skyIrradiance)  direct sun+moon (N.L included, unshadowed), and sky
//   float skySunVisibility(worldPos)                                  object cascades * cloud shadow
//   float skySunVisibilityN(worldPos, worldNormal)                    same, with normal-offset bias (prefer when available)
//   float skyCloudVisibility(worldPos)                                cloud shadow only (cheap; for far terrain/ocean)
//   float skyWetness()
import { Matrix4, ShaderChunk, Vector2, Vector3, Vector4 } from 'three'

export const SKY_CASCADES = 4
export const SKY_CLOUD_CASCADES = 3
const mats = n => Array.from({ length: n }, () => new Matrix4())

export const lightingUniforms = {
  uSunDirWorld: { value: new Vector3(0.3, 0.5, 0.8).normalize() },
  uSkyReady: { value: 0 },                               // 1 once the Bruneton LUTs are resident
  uSkyTransmittanceTex: { value: null },
  uSkyIrradianceTex: { value: null },
  uSkyOriginKm: { value: new Vector3(0, 0, 6360) },      // world origin in the osculating-sphere atmosphere frame, km
  uSkyLightDir: { value: new Vector3(0.3, 0.5, 0.8).normalize() }, // light casting the shadows: sun, or moon at night
  uSkyMoonDir: { value: new Vector3(0, 0, 1) },
  uSkyMoonIrr: { value: new Vector3() },                 // moon irradiance above the atmosphere
  uSkyNight: { value: new Vector3() },                   // airglow + starlight irradiance
  uSkySunScale: { value: 1 },                            // eclipse/debug hook
  uSkyOvercast: { value: new Vector4(0, 1, 2, 0) },      // cloud amount, base km, top km, mean transmittance
  uSkyFlash: { value: new Vector4() },                   // lightning: world position (m), intensity
  uSkyWet: { value: 0 },
  // object shadow cascades: one 2x2 depth atlas
  uSkyShadowTex: { value: null },
  uSkyShadowMat: { value: mats(SKY_CASCADES) },          // world -> [0,1]^3 of the cascade
  uSkyShadowInfo: { value: Array.from({ length: SKY_CASCADES }, () => new Vector4()) }, // texel m, depth span m, enabled, penumbra max texels
  uSkyShadowTile: { value: 2048 },
  // cloud beer shadow maps (previous frame)
  uSkyCloudTex: { value: null },
  uSkyCloudMat: { value: mats(SKY_CLOUD_CASCADES) },
  uSkyCloudInfo: { value: new Vector4(0, 1, 0, 0) },     // cascade count, shadow top height km, texel size (uv), strength
  uSkyShadowQuality: { value: new Vector2(1, 1) }
}

export const LIGHTING_PARS_GLSL = /* glsl */`
#ifndef SKY_LIGHTING_PARS
#define SKY_LIGHTING_PARS
#define SKY_BOTTOM_KM 6360.0
#define SKY_TOP_KM 6420.0
#define SKY_H_KM 875.6711596
uniform vec3 uSunDirWorld;                       // unit, towards the sun, world (=ECEF) axes
uniform float uSkyReady;
uniform highp sampler2D uSkyTransmittanceTex;
uniform highp sampler2D uSkyIrradianceTex;
uniform vec3 uSkyOriginKm;
uniform vec3 uSkyLightDir;
uniform vec3 uSkyMoonDir;
uniform vec3 uSkyMoonIrr;
uniform vec3 uSkyNight;
uniform float uSkySunScale;
uniform vec4 uSkyOvercast;
uniform vec4 uSkyFlash;
uniform float uSkyWet;
uniform highp sampler2D uSkyShadowTex;
uniform mat4 uSkyShadowMat[${SKY_CASCADES}];
uniform vec4 uSkyShadowInfo[${SKY_CASCADES}];
uniform float uSkyShadowTile;
uniform highp sampler2DArray uSkyCloudTex;
uniform mat4 uSkyCloudMat[${SKY_CLOUD_CASCADES}];
uniform vec4 uSkyCloudInfo;

const vec3 SKY_SOLAR = vec3(1.9129, 1.7098, 1.6788);  // solar irradiance * sun luminance coefficients
const vec3 SKY_SKYLUM = vec3(1.51874, 0.94192, 0.86273); // sky radiance -> scene units

vec3 skyAtmosPosition(vec3 worldPos) { return worldPos * 0.001 + uSkyOriginKm; }

// Bruneton transmittance LUT (256x64) from radius r (km) towards a light at cosine mu, including the soft horizon.
vec3 skyTransmittanceToLight(float r, float mu) {
  float rr = clamp(r, SKY_BOTTOM_KM + 0.001, SKY_TOP_KM);
  float rho = sqrt(max(rr * rr - SKY_BOTTOM_KM * SKY_BOTTOM_KM, 0.0));
  float d = max(-rr * mu + sqrt(max(rr * rr * (mu * mu - 1.0) + SKY_TOP_KM * SKY_TOP_KM, 0.0)), 0.0);
  float dMin = SKY_TOP_KM - rr;
  vec2 x = vec2((d - dMin) / max(rho + SKY_H_KM - dMin, 1e-4), rho / SKY_H_KM);
  vec2 texUv = 0.5 / vec2(256.0, 64.0) + clamp(x, 0.0, 1.0) * (1.0 - 1.0 / vec2(256.0, 64.0));
  float sinH = SKY_BOTTOM_KM / rr;
  float cosH = -sqrt(max(1.0 - sinH * sinH, 0.0));
  return textureLod(uSkyTransmittanceTex, texUv, 0.0).rgb * smoothstep(-sinH * 0.004675, sinH * 0.004675, mu - cosH);
}
vec3 skyIrradianceLUT(float r, float mu) {
  vec2 x = vec2(mu * 0.5 + 0.5, clamp((r - SKY_BOTTOM_KM) / (SKY_TOP_KM - SKY_BOTTOM_KM), 0.0, 1.0));
  return max(textureLod(uSkyIrradianceTex, 0.5 / vec2(64.0, 16.0) + x * (1.0 - 1.0 / vec2(64.0, 16.0)), 0.0).rgb, 0.0) * SKY_SKYLUM;
}

vec3 skySunIrradiance(vec3 worldPos, vec3 worldNormal, out vec3 skyIrradiance) {
  // returns direct sun irradiance on the surface (N.L included, unshadowed) and sky irradiance
  vec3 p = skyAtmosPosition(worldPos);
  float r = length(p);
  vec3 up = p / r;
  float hemi = 0.5 + 0.5 * dot(worldNormal, up);
  float muS = dot(up, uSunDirWorld);
  if (uSkyReady < 0.5) {
    float day = smoothstep(-0.1, 0.25, muS);
    skyIrradiance = vec3(0.10, 0.145, 0.22) * day * hemi + 0.0015;
    return vec3(1.45, 1.32, 1.18) * smoothstep(-0.02, 0.2, muS) * max(dot(worldNormal, uSunDirWorld), 0.0);
  }
  vec3 sunT = skyTransmittanceToLight(r, muS) * SKY_SOLAR * uSkySunScale;
  vec3 direct = sunT * max(dot(worldNormal, uSunDirWorld), 0.0);
  vec3 sky = skyIrradianceLUT(r, muS) * uSkySunScale;
  vec3 horizontal = sunT * max(muS, 0.0);
  if (uSkyMoonIrr.g > 0.0) {
    float muM = dot(up, uSkyMoonDir);
    vec3 moonT = skyTransmittanceToLight(r, muM) * uSkyMoonIrr;
    direct += moonT * max(dot(worldNormal, uSkyMoonDir), 0.0);
    sky += skyIrradianceLUT(r, muM) * uSkyMoonIrr / SKY_SOLAR;
    horizontal += moonT * max(muM, 0.0);
  }
  // Below a cloud deck the dome is the deck: grey, lit through the clouds. Fades out inside/above the deck.
  float under = uSkyOvercast.x * (1.0 - smoothstep(uSkyOvercast.y, uSkyOvercast.z, r - SKY_BOTTOM_KM));
  sky = mix(sky, sky * 0.5 + dot(horizontal, vec3(0.2126, 0.7152, 0.0722)) * vec3(0.98, 1.0, 1.04) * uSkyOvercast.w, under);
  // Ground bounce fills the lower hemisphere.
  skyIrradiance = sky * hemi + (horizontal * (1.0 - under * 0.85) + sky) * 0.13 * (1.0 - hemi) + uSkyNight * (0.6 + 0.4 * hemi);
  if (uSkyFlash.w > 0.0) {
    vec3 toFlash = uSkyFlash.xyz - worldPos;
    float d2 = dot(toFlash, toFlash) * 1e-6;
    skyIrradiance += vec3(0.75, 0.85, 1.15) * uSkyFlash.w * (0.35 + 0.65 * max(dot(worldNormal, normalize(toFlash)), 0.0)) / (1.0 + 0.12 * d2);
  }
  return direct;
}

float skyShadowDepthCmp(vec2 texel, ivec2 base, float ref) {
  // manual bilinear comparison inside one atlas tile
  vec2 q = clamp(texel, vec2(1.0), vec2(uSkyShadowTile - 2.0)) - 0.5;
  ivec2 i = ivec2(floor(q));
  vec2 f = q - vec2(i);
  i += base;
  vec4 d = vec4(texelFetch(uSkyShadowTex, i, 0).r, texelFetch(uSkyShadowTex, i + ivec2(1, 0), 0).r,
                texelFetch(uSkyShadowTex, i + ivec2(0, 1), 0).r, texelFetch(uSkyShadowTex, i + ivec2(1, 1), 0).r);
  vec4 c = step(vec4(ref), d);
  return mix(mix(c.x, c.y, f.x), mix(c.z, c.w, f.x), f.y);
}
vec2 skyDisk(int i, float n, float rot) {
  float a = float(i) * 2.399963 + rot;
  return sqrt((float(i) + 0.5) / n) * vec2(cos(a), sin(a));
}
float skyCascadeVisibility(int c, vec3 q, vec2 px) {
  vec4 info = uSkyShadowInfo[c];
  ivec2 base = ivec2(c % 2, c / 2) * int(uSkyShadowTile);
  vec2 texel = q.xy * uSkyShadowTile;
  float rot = 6.2831853 * fract(52.9829189 * fract(dot(px, vec2(0.06711056, 0.00583715))));
  // Blocker search over the widest penumbra this cascade supports.
  float maxR = info.w, sum = 0.0, count = 0.0;
  for (int i = 0; i < 8; i++) {
    ivec2 t = ivec2(clamp(texel + skyDisk(i, 8.0, rot) * maxR, vec2(1.0), vec2(uSkyShadowTile - 2.0))) + base;
    float d = texelFetch(uSkyShadowTex, t, 0).r;
    if (d < q.z) { sum += d; count += 1.0; }
  }
  if (count < 0.5) return 1.0;
  // Solar disc: penumbra diameter = 0.0093 * blocker distance.
  float radius = clamp((q.z - sum / count) * info.y * 0.00465 / info.x, 1.1, maxR);
  float vis = 0.0;
  float turn = rot * smoothstep(2.5, 5.0, radius);
  for (int i = 0; i < 12; i++) vis += skyShadowDepthCmp(texel + skyDisk(i, 12.0, turn) * radius, base, q.z);
  return vis / 12.0;
}
float skyObjectVisibility(vec3 worldPos, vec3 offsetDir) {
  float vis = 1.0, remaining = 1.0;
  for (int c = 0; c < ${SKY_CASCADES}; c++) {
    vec4 info = uSkyShadowInfo[c];
    if (info.z < 0.5) continue;
    vec3 q = (uSkyShadowMat[c] * vec4(worldPos + offsetDir * info.x, 1.0)).xyz;
    vec2 e = abs(q.xy - 0.5) * 2.0;
    float edge = max(e.x, e.y);
    if (edge >= 0.985 || q.z <= 0.0 || q.z >= 1.0) continue;
    float w = remaining * (1.0 - smoothstep(0.85, 0.98, edge));
    vis -= w * (1.0 - skyCascadeVisibility(c, q, gl_FragCoord.xy));
    remaining -= w;
    if (remaining < 0.01) break;
  }
  return clamp(vis, 0.0, 1.0);
}

float skyCloudVisibility(vec3 worldPos) {
  vec3 p = skyAtmosPosition(worldPos);
  float r = length(p);
  // Outside the shadow maps (far away, or sun too low for them) a closed deck still blocks the sun.
  float base = 1.0 - 0.96 * uSkyOvercast.x * uSkyOvercast.x * (1.0 - smoothstep(uSkyOvercast.y, uSkyOvercast.z, r - SKY_BOTTOM_KM));
  if (uSkyCloudInfo.x < 0.5) return base;
  float b = dot(p, uSkyLightDir);
  float R = SKY_BOTTOM_KM + uSkyCloudInfo.y;
  if (r >= R) return 1.0;
  float toTop = (sqrt(max(b * b - (r - R) * (r + R), 0.0)) - b) * 1000.0;
  for (int c = 0; c < int(uSkyCloudInfo.x + 0.5); c++) {
    vec4 clip = uSkyCloudMat[c] * vec4(worldPos, 1.0);
    vec2 q = clip.xy / clip.w * 0.5 + 0.5;
    vec2 e = abs(q - 0.5) * 2.0;
    float edge = max(e.x, e.y);
    if (edge > 0.97) continue;
    float od = 0.0;
    for (int i = 0; i < 4; i++) {
      vec2 o = vec2(i % 2, i / 2) - 0.5;
      vec4 s = textureLod(uSkyCloudTex, vec3(q + o * uSkyCloudInfo.z * 1.5, float(c)), 0.0);
      od += min(s.b, s.g * max(0.0, toTop - s.r)); // front depth, mean extinction, max optical depth
    }
    float last = c == int(uSkyCloudInfo.x + 0.5) - 1 ? 1.0 - smoothstep(0.8, 0.97, edge) : 1.0;
    return mix(base, exp(-od * 0.25), last * uSkyCloudInfo.w);
  }
  return base;
}
float skySunVisibilityN(vec3 worldPos, vec3 worldNormal) {
  // Offset along the normal, more at grazing light: acne-free without detaching contact shadows.
  float ndl = clamp(dot(worldNormal, uSkyLightDir), 0.0, 1.0);
  float vis = skyCloudVisibility(worldPos);
  if (vis > 0.004) vis *= skyObjectVisibility(worldPos, worldNormal * (0.6 + 1.6 * sqrt(1.0 - ndl * ndl)) + uSkyLightDir * 0.4);
  return vis;
}
float skySunVisibility(vec3 worldPos) { // object shadow cascades * cloud shadow, 0..1
  float vis = skyCloudVisibility(worldPos);
  if (vis > 0.004) vis *= skyObjectVisibility(worldPos, uSkyLightDir * 1.5);
  return vis;
}
float skyWetness() { return uSkyWet; }           // 0 dry .. 1 soaked, from weather
#endif
`

const LIGHTS_BEGIN = ShaderChunk.lights_fragment_begin.replace(
  /getDirectionalLightInfo\(\s*directionalLight,\s*(?:geometryPosition,\s*)?directLight\s*\);/,
  m => `${m}\n\t\tdirectLight.color *= skyVis;`)
if (!LIGHTS_BEGIN.includes('skyVis')) console.warn('[sky] lights_fragment_begin changed; patched materials lose shadows')

// Patches a MeshStandard/PhysicalMaterial so its directional light honours cascades + cloud shadows and weather wetness.
// options.wet=false keeps the surface dry (cockpit interiors, hot metal). Idempotent.
export function patchMaterial(material, { wet = true } = {}) {
  if (!material || material.userData?.skyPatched) return material
  material.userData.skyPatched = true
  const previousCompile = material.onBeforeCompile
  const previousKey = material.customProgramCacheKey.bind(material)
  const inheritedKey = previousKey() // stringified previous onBeforeCompile, captured before we replace it
  const ownKey = Object.prototype.hasOwnProperty.call(material, 'customProgramCacheKey')
  material.onBeforeCompile = function (shader, renderer) {
    previousCompile?.call(this, shader, renderer)
    Object.assign(shader.uniforms, lightingUniforms)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${LIGHTING_PARS_GLSL}`)
      .replace('#include <normal_fragment_maps>', /* glsl */`#include <normal_fragment_maps>
	mat3 skyViewToWorld = transpose(mat3(viewMatrix));
	vec3 skyWorldPos = cameraPosition - skyViewToWorld * vViewPosition;
	${wet ? /* glsl */`if (uSkyWet > 0.001) {
		float skyUp = dot(skyViewToWorld * normal, normalize(skyAtmosPosition(skyWorldPos)));
		float skyW = uSkyWet * smoothstep(0.1, 0.8, skyUp);
		diffuseColor.rgb *= mix(1.0, 0.55, skyW * (1.0 - metalnessFactor));
		roughnessFactor = mix(roughnessFactor, min(roughnessFactor, 0.14), skyW * 0.85);
	}` : ''}`)
      .replace('#include <lights_fragment_begin>', /* glsl */`
	float skyVis = skySunVisibilityN(skyWorldPos, skyViewToWorld * nonPerturbedNormal);
	${LIGHTS_BEGIN}`)
  }
  material.customProgramCacheKey = () => `sky2${wet ? 'w' : 'd'}|${ownKey ? previousKey() : inheritedKey}`
  material.needsUpdate = true
  return material
}
