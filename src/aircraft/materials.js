import { DoubleSide, FrontSide, MeshPhysicalMaterial, MeshStandardMaterial, Vector2 } from 'three'
import { patchMaterial } from '../sky/lighting.js'

// Lets our own shader edits coexist with whatever patchMaterial() installs, in either chaining style.
function install(mat, key, edit) {
  let done = null
  const mine = (sh) => { if (done === sh) return; done = sh; edit(sh) }
  mat.onBeforeCompile = mine; mat.customProgramCacheKey = () => key
  const out = patchMaterial(mat) ?? mat, theirs = out.onBeforeCompile, tkey = out.customProgramCacheKey
  if (theirs !== mine) out.onBeforeCompile = function (sh, r) { done = null; theirs.call(this, sh, r); mine(sh) }
  out.customProgramCacheKey = function () { return key + '|' + (tkey?.call(this) ?? '') }
  return out
}

export const uniforms = {
  uBurn: { value: new Vector2() }, uHot: { value: new Vector2() },   // per engine [right, left]: afterburner 0..1, tailpipe heat 0..1
  uSkin: { value: 288 }, uTime: { value: 0 }, uFlash: { value: 0 }, uLand: { value: 0 }, uNav: { value: 1 }, uAdapt: { value: 1 }, uLamp: { value: 1 }
}
const EMIT = /* glsl */`
uniform vec2 uBurn, uHot; uniform float uSkin, uTime, uFlash, uLand, uNav, uAdapt, uLamp;
vec3 hotMetal(float t){ return vec3(1., .22, .035) * pow(t, 1.4) * .35 + vec3(1., .55, .22) * pow(t, 5.) * 1.1; }`

export function createMaterials([t0, t1]) {
  const paint = install(new MeshPhysicalMaterial({
    name: 'habu-paint', color: 0xffffff, map: t0, normalMap: t1, roughness: 1, metalness: .03, normalScale: new Vector2(1, 1),
    clearcoat: .035, clearcoatRoughness: .3, specularIntensity: .2, envMapIntensity: 1, side: FrontSide
  }), 'habu-paint-2', sh => {
    Object.assign(sh.uniforms, uniforms)
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${EMIT}\nfloat gHeat = 0.;`)
      .replace('#include <map_fragment>', /* glsl */`
        vec4 tA = texture2D(map, vMapUv), tB = texture2D(normalMap, vNormalMapUv); gHeat = tB.w;
        diffuseColor.rgb = tA.rgb * tA.rgb;
        float hs = smoothstep(480., 640., uSkin);                                   // hot paint turns bluer and flatter
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.92, 1.02, 1.36), hs * .8);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(tA.a + .05 * hs, .3, 1.);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metalness + .45 * gHeat;')
      .replace('#include <normal_fragment_maps>', /* glsl */`
        vec3 mapN = vec3(tB.xy * 2. - 1., 0.); mapN.xy *= normalScale; mapN.z = sqrt(max(0., 1. - dot(mapN.xy, mapN.xy))); normal = normalize(tbn * mapN);
        #undef USE_NORMALMAP_TANGENTSPACE
        #include <normal_fragment_maps>`)
      .replace('#include <aomap_fragment>', `
        reflectedLight.indirectDiffuse *= tB.z; reflectedLight.indirectSpecular *= tB.z; reflectedLight.directSpecular *= (.4 + .6 * tB.z) * .3;   // iron-ball paint: satin, stays black against a low sun
        #ifdef USE_CLEARCOAT
          clearcoatSpecularDirect *= .4;
          clearcoatSpecularIndirect *= tB.z;
        #endif`)
      .replace('#include <emissivemap_fragment>', `
        { float t = clamp((uSkin - 540.) / 200., 0., 1.); totalEmissiveRadiance += vec3(1., .16, .03) * t * t * .0065 * uAdapt * (.12 + gHeat * 1.6); }`)
  })
  const parts = install(new MeshStandardMaterial({ name: 'habu-parts', color: 0xffffff, vertexColors: true, roughness: 1, metalness: 1, side: DoubleSide }), 'habu-parts-1', sh => {
    Object.assign(sh.uniforms, uniforms)
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aMat; varying vec4 vMat;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvMat = aMat;')
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${EMIT}\nvarying vec4 vMat;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vMat.x;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vMat.y;')
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= vMat.z; reflectedLight.indirectSpecular *= vMat.z * mix(.55, 1., vMat.z); reflectedLight.directSpecular *= sqrt(vMat.z);')
      .replace('#include <emissivemap_fragment>', /* glsl */`
        { vec3 was = totalEmissiveRadiance; float g = floor(abs(vMat.w) + .5), b = vMat.w > 0. ? uBurn.x : uBurn.y, h = vMat.w > 0. ? uHot.x : uHot.y;
          if (g == 1.) totalEmissiveRadiance += vec3(1., .30, .07) * b * .16 * vMat.z + hotMetal(h) * .004;
          else if (g == 2.) totalEmissiveRadiance += vec3(1., .42, .13) * b * .55 + hotMetal(h) * .012;
          else if (g == 3.) totalEmissiveRadiance += vec3(1., .66, .34) * b * 1.7 + hotMetal(h) * .05 + vec3(.25, .4, 1.) * b * .3;
          else if (vMat.w == 4.) totalEmissiveRadiance += vec3(1., .03, .01) * (.02 + uFlash * 6. * uLamp);
          else if (vMat.w == 5.) totalEmissiveRadiance += vec3(.02, 1., .25) * uNav * 1.6;
          else if (vMat.w == 6.) totalEmissiveRadiance += vec3(1., .04, .02) * uNav * 1.6;
          else if (vMat.w == 7.) totalEmissiveRadiance += vec3(1., .95, .85) * uNav * 1.2;
          else if (vMat.w == 8.) totalEmissiveRadiance += vec3(1., .96, .88) * uLand * 14.; totalEmissiveRadiance = was + (totalEmissiveRadiance - was) * uAdapt; }`)
  })
  const glass = install(new MeshPhysicalMaterial({ name: 'habu-glass', color: 0x05080a, roughness: .035, metalness: 0, ior: 1.52, specularIntensity: 1, specularColor: 0xfff2dc, clearcoat: 1, clearcoatRoughness: .02, transparent: true, opacity: .80, envMapIntensity: 1.35, side: FrontSide, depthWrite: false }), 'habu-glass-1', sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `
      { vec3 sp = reflectedLight.directSpecular + reflectedLight.indirectSpecular; float f = 1. - saturate(dot(normal, normalize(vViewPosition)));
        diffuseColor.a = clamp(opacity + .5 * f * f * f + max(sp.r, max(sp.g, sp.b)) * 6., 0., 1.); outgoingLight = outgoingLight / max(diffuseColor.a, .05) * mix(1., diffuseColor.a, .3); }
      #include <opaque_fragment>`)
  })
  return { paint, parts, glass }
}
