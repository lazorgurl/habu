// The one shader that draws every terrain tile: retoned imagery + height-derived normals + procedural detail + water + city lights.
import { ShaderMaterial, Vector3, Vector4 } from 'three'
import { SHADOW_PARS } from './shadow.js'
import { LIGHTING_PARS_GLSL, lightingUniforms } from '../sky/lighting.js'

const VERT = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec4 aPos;            // tile-centred ECEF xyz, morph delta along up (parent surface - own surface)
attribute float aH;
attribute vec3 aGrid;           // u, v (south), skirt
uniform vec4 uT[9];
varying vec2 vUV;
varying vec3 vWorld;
varying vec3 vUp;
varying float vH;
void main(){
  vec3 c = uT[6].xyz;
  vec3 up = normalize((c + aPos.xyz) * vec3(1., 1., 1.0067395));
  float back = aPos.w * (1. - uT[3].x);
  vec3 p = aPos.xyz + up * (back - aGrid.z * uT[3].y);
  vUV = aGrid.xy; vUp = up; vH = aH + back;
  vec4 w = modelMatrix * vec4(p, 1.);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
  #include <logdepthbuf_vertex>
}`

export const FRAG = /* glsl */`
precision highp sampler2DArray;
#include <common>
#include <logdepthbuf_pars_fragment>
${LIGHTING_PARS_GLSL}
uniform vec4 uT[9];
// 0 img uv scale,ox,oy,layer | 1 parent img | 2 nrm layer, parent nrm layer, parent quadrant xy | 3 blend, skirt, lat cos, detail units per tile
// 4 detail offset xy, img texel metres, parent img texel metres | 5 night uv scale,ox,oy,layer (<0 none) | 6 centre, zoom | 8 mercator origin relative to the shadow clipmap, size | 7 long-period detail offset xy, relief texel metres
uniform sampler2DArray uImg, uNrm, uDet, uNight;
uniform vec4 uDarkA[8]; uniform vec3 uDarkB[8];   // capsules without city light: end A + radius, end B
uniform float uPix, uTime, uDebug, uWind;
uniform vec4 uQuality;          // detail strength, detail range m, -, -
varying vec2 vUV;
varying vec3 vWorld;
varying vec3 vUp;
varying float vH;
${SHADOW_PARS}

vec4 cubicW(float t){ float t2 = t*t, t3 = t2*t; return vec4(1. - 3.*t + 3.*t2 - t3, 4. - 6.*t2 + 3.*t3, 1. + 3.*t + 3.*t2 - 3.*t3, t3) / 6.; }
vec4 bicubic(sampler2DArray s, vec3 uv, float size){
  vec2 p = uv.xy * size - .5, i = floor(p), f = p - i;
  vec4 wx = cubicW(f.x), wy = cubicW(f.y);
  vec2 gx = vec2(wx.x + wx.y, wx.z + wx.w), gy = vec2(wy.x + wy.y, wy.z + wy.w);
  vec2 hx = vec2(-1. + wx.y / gx.x, 1. + wx.w / gx.y) + i.x + .5, hy = vec2(-1. + wy.y / gy.x, 1. + wy.w / gy.y) + i.y + .5;
  vec2 lo = vec2(.5), hi = vec2(size - .5);
  #define T(X,Y) textureLod(s, vec3(clamp(vec2(X, Y), lo, hi) / size, uv.z), 0.)
  return (T(hx.x, hy.x) * gx.x + T(hx.y, hy.x) * gx.y) * gy.x + (T(hx.x, hy.y) * gx.x + T(hx.y, hy.y) * gx.y) * gy.y;
}
vec4 imagery(vec4 t, float texel, float px, vec2 warp){
  float k = smoothstep(1.6, 3.5, texel / px);
  vec3 uv = vec3(vUV * t.x + t.yz, t.w);
  vec2 e = min(uv.xy, 1. - uv.xy) * 256.; uv.xy += warp * k * smoothstep(0., 7., e) / 256.;   // fades out at the photo's own border
  vec4 a = texture(uImg, uv);
  if (k > 0.) a = mix(a, bicubic(uImg, uv, 256.), k);
  return a;
}
vec4 relief(float layer, vec2 uv, float texel, float px){
  if (texel > px * 3.) return bicubic(uNrm, vec3(uv, layer), 128.);
  return texture(uNrm, vec3(uv, layer));
}
vec4 dec(vec4 t){ return vec4((t.xy - .5) * 4., t.z * 2., t.w); }
// Tiling breaker: two randomly offset lookups, index from low-frequency noise. Gradients are explicit so there are no seams.
vec4 stoch(float layer, vec2 uv, float idx){
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  float l = idx * 24., i = floor(l), f = l - i;
  vec2 oa = fract(sin(vec2(3.1, 7.7) * (i + 3.)) * 43.37), ob = fract(sin(vec2(3.1, 7.7) * (i + 4.)) * 43.37);
  if (f < .28) return dec(textureGrad(uDet, vec3(uv + oa, layer), dx, dy));      // outside the blend band one lookup is enough
  if (f > .72) return dec(textureGrad(uDet, vec3(uv + ob, layer), dx, dy));
  vec4 a = textureGrad(uDet, vec3(uv + oa, layer), dx, dy), b = textureGrad(uDet, vec3(uv + ob, layer), dx, dy);
  float w = (f - .28) / .44;
  return dec(mix(a, b, smoothstep(.12, .88, w + .5 * (a.z - b.z) * w * (1. - w) * 4.)));
}
// Same for the four-channel noise layer (raw 0..1): without it the noise's own period shows as a grid at grazing angles.
// Smooth noise needs no anisotropic filtering: fpx (footprint in detail units) / cyc (tile size) picks the mip directly.
float fpx = 0.;
vec4 noise4(vec2 det, float cyc, float idx){
  vec2 uv = det / cyc; float lod = log2(fpx / cyc * 1024. + 1e-6);
  float l = idx * 14., i = floor(l), f = smoothstep(.15, .85, l - i);
  vec2 oa = fract(sin(vec2(5.3, 2.9) * (i + 11.)) * 91.7), ob = fract(sin(vec2(5.3, 2.9) * (i + 12.)) * 91.7);
  vec4 r = mix(textureLod(uDet, vec3(uv + oa, 7.), lod), textureLod(uDet, vec3(uv + ob, 7.), lod), f);
  return .5 + (r - .5) / sqrt(1. - 2. * f * (1. - f));          // blending two noises loses contrast; put it back
}
// Waves: the same trick on the slope map, variance kept while blending.
vec2 wave(vec2 uv, float idx){
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  float l = idx * 18., i = floor(l), f = smoothstep(.32, .68, l - i);
  vec2 oa = fract(sin(vec2(7.1, 4.3) * (i + 5.)) * 67.3), ob = fract(sin(vec2(7.1, 4.3) * (i + 6.)) * 67.3);
  if (f <= 0.) return dec(textureGrad(uDet, vec3(uv + oa, 6.), dx, dy)).xy;
  if (f >= 1.) return dec(textureGrad(uDet, vec3(uv + ob, 6.), dx, dy)).xy;
  vec2 a = dec(textureGrad(uDet, vec3(uv + oa, 6.), dx, dy)).xy, b = dec(textureGrad(uDet, vec3(uv + ob, 6.), dx, dy)).xy;
  return mix(a, b, f) / sqrt(1. - 2. * f * (1. - f));
}
float hash1(vec2 p){ p = mod(p, 512.); vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float ggxD(float nh, float a2){ float d = nh * nh * (a2 - 1.) + 1.; return a2 / (PI * d * d); }
float visSmith(float nl, float nv, float a2){ return .5 / (nl * sqrt(nv * nv * (1. - a2) + a2) + nv * sqrt(nl * nl * (1. - a2) + a2) + 1e-5); }

// Smooth curved streets: contour lines of blurred noise, constant width on the ground.
float street(vec2 det, float cyc, float lod, vec2 off, float level, float w, float f){
  float e = exp2(lod) / 1024.; vec3 uv = vec3(det / cyc + off, 7.);
  float n = textureLod(uDet, uv, lod).x;
  vec2 g = (vec2(textureLod(uDet, uv + vec3(e, 0., 0.), lod).x, textureLod(uDet, uv + vec3(0., e, 0.), lod).x) - n) / (e * cyc);
  float ww = max(w, f * .7), q = (n - level) / (length(g) + .25 / cyc) / ww;
  return exp(-q * q) * w / ww;
}
// One lamp or lit building per cell, brightness on a steep power law; its energy spreads once it is smaller than a pixel.
vec3 spots(vec2 det, float cyc, float f, float density, float seed, float rad){
  float vis = 1. - smoothstep(.22, .5, f / cyc); if (vis <= 0.) return vec3(0.);
  vec2 q = det / cyc, id = floor(q), p = q - id; id = mod(id, 8192. / cyc);
  float a = hash1(id + seed), b = hash1(id + seed + 37.), c = hash1(id.yx + seed + 91.), e = hash1(id.yx + seed + 153.);
  if (a > density) return vec3(0.);
  vec2 d = (p - (.25 + .5 * vec2(b, c))) * cyc; float r = max(rad, f * .62);
  float amp = .15 + 5. * pow(e, 7.);
  vec3 col = b < .52 ? vec3(1., .50, .16) : b < .80 ? vec3(1., .76, .46) : c < .8 ? vec3(.78, .90, 1.) : vec3(.55, 1., .80);
  return col * amp * exp(-dot(d, d) / (r * r)) * min(1., rad * rad / (r * r) * 3.) * vis;
}
vec3 cityLights(vec2 det, float f, vec3 nuv, vec3 alb){
  float I = texture(uNight, nuv).r; if (I < .006) return vec3(0.);
  float wide = textureLod(uNight, nuv, 2.5).r;
  vec4 big = textureLod(uDet, vec3(det / 2048., 7.), 1.), mid = textureLod(uDet, vec3(det / 256., 7.), 1.);
  float gl = dot(alb, vec3(.33)), built = smoothstep(.045, .20, gl) * (1. - .8 * smoothstep(.02, .16, (alb.g - max(alb.r, alb.b)) / (gl + .01)));
  float town = clamp(.5 * I + .5 * wide, 0., 1.);
  // the satellite saturates over a big city, so its centres come from noise at 2..15 km and bright roofs
  float core = pow(town, 3.) * smoothstep(.52, .74, big.x * .55 + mid.x * .30 + big.y * .15 + gl * .35 - .02);
  float gaps = smoothstep(.36, .52, mid.w * .6 + mid.y * .4 + core * .3) * mix(.25, 1., built);
  float I2 = I * sqrt(I);
  vec3 warm = vec3(1., .52, .19), white = vec3(1., .80, .55);
  // sky-glow of lit ground: dim suburbs, bright cores
  vec3 sum = mix(warm, white, core) * I2 * gaps * (.030 + .20 * core * (.4 + 1.2 * mid.z)) * (1. + smoothstep(3., 14., f));   // points merge into glow far away
  // a few sweeping motorways, then avenues and streets on grids that bend with the terrain noise
  float beads = mix(.25 + 2.2 * pow(.5 + .5 * sin(det.x * 3.1415927) * sin(det.y * 3.1415927), 3.), 1., smoothstep(.15, .6, f));
  float m1 = street(det, 4096., 4.5, vec2(.13, .41), .5, 1.3, f) + street(det, 2048., 5., vec2(.61, .27), .47, 1.1, f) * .7;
  sum += mix(warm, white, .3) * beads * m1 * .75 * I * (.4 + .6 * gaps);
  vec2 gq = det + (textureLod(uDet, vec3(det / 2048. + .31, 7.), 4.).xy - .5) * 520.;
  for (int k = 0; k < 2; k++) {
    float sp = k == 0 ? 64. : 16., fade = 1. - smoothstep(sp * .10, sp * .32, f); if (fade <= 0.) continue;
    vec2 q = gq / sp, id = mod(floor(q + .5), 8192. / sp), g = abs(q - floor(q + .5)) * sp; float w = k == 0 ? .8 : .45, ww = max(w, f * .7);
    vec2 on = vec2(hash1(vec2(id.x, 7. + float(k))), hash1(vec2(id.y, 19. + float(k)))); on = k == 0 ? .25 + 1.1 * on * on : step(.45, on) * .8;
    vec2 l = exp(-g * g / (ww * ww)) * (w / ww) * on;
    sum += warm * beads * (l.x + l.y) * (k == 0 ? .50 : .22) * I2 * gaps * fade;
  }
  // points: windows and lamps, then blocks, then landmarks that stay visible from the stratosphere
  float dens = I * gaps * (.30 + .7 * core);
  sum += (spots(det, 4., f, dens, 11., .30) * 1.6 + spots(det, 8., f, dens * .8, 29., .5) * 2.2 + spots(det + 5., 16., f, dens * .8, 53., .8) * 3.6 + spots(det + 9., 32., f, dens * .75 + .03 * I, 71., 1.2) * 5. + spots(det, 64., f, dens * .7 + .05 * I, 97., 1.9) * 6. + spots(det, 256., f, dens * .8, 143., 6.) * 3.) * (.35 + .65 * I) * (.7 + 1.8 * core);
  return min(sum, vec3(60.)) * .016;
}

void main(){
  #include <logdepthbuf_fragment>
  vec3 up = normalize(vUp), E = normalize(vec3(-up.y, up.x, 1e-6)), N = cross(up, E);
  vec3 toCam = cameraPosition - vWorld; float dist = length(toCam); vec3 V = toCam / dist;
  float px = max(dist * uPix, 1e-4), blend = uT[3].x, cosLat = uT[3].z;
  float graz = max(dot(V, up), .02);

  vec2 det = uT[4].xy + vec2(vUV.x, -vUV.y) * uT[3].w;       // unit = zoom 22 tile, about 7.6 m at 37 deg
  fpx = px / (9.55463 * cosLat) / mix(graz, 1., .12);
  vec4 mac0 = texture(uDet, vec3(det / 512., 7.)), mac = noise4(det, 128., mac0.y), mac2 = noise4(det, 16., mac.z), mac3 = noise4(det, 4., mac2.z);
  // ---- base layers with parent cross-fade. Stretched photo texels get ragged, ground-like edges instead of blur.
  vec2 warp = (mac2.xy - .5) * 3.4 + (mac3.xy - .5) * 1.6;
  vec4 img = imagery(uT[0], uT[4].z, px, warp);
  float nrmTexel = uT[7].z;
  vec4 rel = relief(uT[2].x, vUV, nrmTexel, px);
  if (blend < .999) {
    img = mix(imagery(uT[1], uT[4].w, px, warp), img, blend);
    if (uT[2].y >= 0.) rel = mix(relief(uT[2].y, vUV * .5 + uT[2].zw, nrmTexel * 2., px), rel, blend);
  }
  vec3 alb = img.rgb; vec2 slope = rel.xy; float ao = clamp(rel.z, 0., 1.);
  float steep = length(slope);

  // ---- water decision: height field for oceans, imagery on dead-flat ground for lakes
  float depth = rel.w;
  float fromH = clamp(depth / 5., -1., 1.);
  float still = smoothstep(-.7, -.05, depth) * (1. - smoothstep(.0008, .004, steep));   // oceans are stored dead flat at 0 m
  // the two sources can disagree by 200 m at a coast: a photo that is plainly water wins over low, gentle ground
  float seen = smoothstep(.62, .86, img.a) * smoothstep(-38., -24., depth) * (1. - smoothstep(.30, .60, steep));
  float sea = fromH + (img.a * 2. - 1.) * .6 + still * .95 + step(9., depth) + seen * 1.1;
  float sharp = max(fwidth(sea), .08);
  float water = depth > -38. ? smoothstep(-sharp, sharp, sea) : 0.;
  float inland = smoothstep(.45, .7, img.a) * (1. - smoothstep(.0015, .008, steep)) * step(depth, -.5) * (1. - water);
  water = max(water, inland);

  { float bl = smoothstep(1.02, 1.45, alb.b / (alb.r + .004)) * (1. - water), l0 = dot(alb, vec3(.25, .6, .15)); alb = mix(alb, l0 * vec3(.97, 1.01, .99), bl * .9); }  // blue land is sky light baked into shadows
  float snowline = smoothstep(2200., 3300., vH + (abs(up.z) > .34 ? (degrees(asin(clamp(abs(up.z), 0., 1.))) - 20.) * 130. : 0.));
  float lum = dot(alb, vec3(.25, .6, .15)), pixDet = px / (9.55463 * cosLat);
  float range = uQuality.y, near = (1. - smoothstep(range * .5, range, dist)) * uQuality.x;

  // ---- polar sea ice (absent from the imagery)
  float zlat = abs(up.z), ice = 0.;
  if (zlat > .955 && depth > .2) {
    vec4 m = texture(uDet, vec3(det / 512., 7.)), m2 = texture(uDet, vec3(det / 64., 7.));
    ice = smoothstep(up.z > 0. ? .984 : .972, up.z > 0. ? .9925 : .985, zlat + (m.x - .5) * .012) * smoothstep(.30, .36, m2.w * .6 + m.y * .4 + zlat - .985);
    alb = mix(alb, vec3(.62, .66, .70) * (.85 + .3 * m2.x), ice); water *= 1. - ice;
  }

  // bright lake beds are clipped flat in the source: give them faint drying stains at every distance
  float bed = smoothstep(.26, .36, lum) * (1. - smoothstep(.008, .03, steep)) * (1. - smoothstep(.9, 1., alb.b / (alb.r + 1e-3)));
  if (bed > 0.) { alb *= 1. + bed * ((mac0.x - .5) * .34 + (mac.y - .5) * .30 + (mac0.w - .5) * .16 + (mac2.x - .5) * .14); }
  { // steep faces shed snow even where the source is clipped to white
    float face = smoothstep(.95, 1.45, steep + (mac2.x - .5) * .9 * (1. - smoothstep(20., 60., px)) + (mac.w - .5) * .7) * smoothstep(.36, .55, lum) * snowline * (1. - water) * smoothstep(.85, .95, alb.b / (alb.r + 1e-3));
    alb = mix(alb, vec3(.150, .135, .122) * (.75 + .5 * mac2.y), face * .85); lum = dot(alb, vec3(.25, .6, .15));
  }
  // 30-500 m structure where the photo has none left: braided washes, scrub belts beside them, clumped cover
  float midk = water > .99 ? 0. : smoothstep(.8, 3.5, uT[4].z / px) * (1. - smoothstep(9., 30., px)) * (1. - water) * uQuality.x;
  if (midk > .01) {
    float dry = smoothstep(.12, -.10, (alb.g - max(alb.r, alb.b)) / (lum + .01)) * smoothstep(.07, .12, lum) * (1. - smoothstep(.33, .42, lum)) * (1. - smoothstep(.35, .7, steep));
    float w0 = noise4(det + (mac2.xy - .5) * 2.24, 64., mac0.z).w, w1 = noise4(det + (mac2.xy - .5) * 1.44, 24., mac.x).w;
    float wash = max(smoothstep(.69, .80, w0), .65 * smoothstep(.71, .81, w1)), belt = smoothstep(.52, .68, max(w0, w1 * .95)) * (1. - wash);
    float clump = smoothstep(.50, .60, mac2.x * .55 + mac3.x * .30 + mac.y * .20 - .03);
    vec3 t = vec3(1.); t *= 1. + wash * .24; t *= mix(vec3(1.), vec3(.78, .82, .74), belt * .75); t *= mix(vec3(1.05), vec3(.83, .87, .80), clump);
    alb *= mix(vec3(1.), t, midk * dry);
    float gr = (1. - dry) * (1. - smoothstep(.3, .5, lum));
    alb *= 1. + midk * gr * ((mac2.x - .5) * .5 + (mac2.w - .5) * .35 + (mac.x - .5) * .25);
    lum = dot(alb, vec3(.25, .6, .15));
  }
  vec3 bump = vec3(0.); float cav = 1.;
  float magn = smoothstep(1.5, 6., uT[4].z / px);            // how far the photo is stretched
  if (water < .99 && near > .003) {
    // broken snow cover: resolve the photo's grey mush into snow and bare rock, rock on the steep parts
    float mixz = smoothstep(.86, .97, alb.b / (alb.r + 1e-3)) * smoothstep(.09, .16, lum) * (1. - smoothstep(.55, .68, lum)) * magn * near * (1. - water) * snowline;
    if (mixz > .01) {
      float sn = smoothstep(-.10, .10, (lum - .30) * 1.7 + (mac3.x - .5) * .34 + (mac2.w - .5) * .62 - (steep - .55) * .40);
      alb = mix(alb, mix(vec3(.135, .125, .115) * (.6 + 1.2 * lum), vec3(.70, .715, .735), sn), mixz * .9); lum = dot(alb, vec3(.25, .6, .15));
    }
    float green = (alb.g - max(alb.r, alb.b)) / (lum + .01), bright = smoothstep(.26, .40, lum);
    float snow = bright * smoothstep(.80, .95, alb.b / (alb.r + 1e-3)) * snowline;
    float cliff = smoothstep(.45, .85, steep + (mac2.x - .5) * .35), flatg = 1. - smoothstep(.006, .03, steep);
    float veg = smoothstep(.02, .22, green + (mac2.y - .5) * .12) * (1. - snow) * (1. - cliff * .8);
    float dark = smoothstep(.085, .035, lum);                // dense dark forest versus grass
    float playa = smoothstep(.27, .35, lum + (mac2.z - .5) * .10 + (mac3.z - .5) * .04) * flatg * (1. - snow) * (1. - veg);
    float rock = cliff * (1. - snow * .6);
    float rest = (1. - veg) * (1. - snow) * (1. - playa) * (1. - rock);
    vec3 tone = vec3(1.);
    vec4 l;
    // mid scales: break up the magnified photo between its texel (8 m) and the close layers
    float mid = (mac2.w - .5) * .18 + (mac3.x - .5) * .34;
    tone *= 1. + mid * magn * (1. - snow * .75) * (1. - playa * .5);
    float fineA = 1. - smoothstep(.05, .10, fpx), fineB = 1. - smoothstep(.02, .045, fpx);   // patterns of 0.5 and 0.2 units
    float ix = texture(uDet, vec3(det / 32., 7.)).z, iy = texture(uDet, vec3(det / 4., 7.)).z;
    if (playa > .03) {
      if (fineA > 0.) { l = stoch(0., det * 2., iy); tone *= mix(1., l.z, playa * fineA); bump.xy += l.xy * playa * fineA; }
      tone *= 1. + (mac3.w - .5) * .22 * playa + (mac3.y - .5) * .14 * playa;
      l = stoch(0., det / 4., ix); tone *= mix(1., l.z, playa * .55); bump.xy += l.xy * playa * .25;   // giant desiccation polygons
    }
    if (rest > .03) {
      float bush = rest * smoothstep(.40, .27, lum + (mac2.y - .5) * .22 + (mac.y - .5) * .14) * mix(.55, 1., smoothstep(.35, .6, mac2.w));
      l = stoch(2., det / 8., ix); tone *= mix(vec3(1.), mix(vec3(l.z), vec3(l.z) * vec3(.95, 1.14, .92), l.w), bush); bump.xy += l.xy * bush;
      if (fineB > 0.) { l = stoch(1., det * 4., iy); tone *= mix(1., l.z, rest * .8 * fineB); bump.xy += l.xy * rest * .8 * (1. - .7 * playa) * fineB; }
    }
    if (rock > .03) {
      float hu = vH / 8.; vec2 an = abs(slope) + 1e-4; an *= an; an /= an.x + an.y; float side = smoothstep(.5, 1.1, steep);
      vec3 rb = vec3(0.); float rt = 0.;
      for (int k = 0; k < (fineA > 0. ? 2 : 1); k++) {
        float s = k == 0 ? .25 : 2.; vec4 q;
        vec3 b = vec3(0.); float t = 0.;
        if (side < .99) { q = stoch(3., det * s, ix); b += vec3(q.xy, 0.) * (1. - side); t += q.z * (1. - side); }
        if (side > .01) {
          q = stoch(3., vec2(det.x, hu) * s, ix); b += vec3(q.x, 0., q.y) * side * an.y; t += q.z * side * an.y;
          q = stoch(3., vec2(det.y, hu) * s, ix); b += vec3(0., q.x, q.y) * side * an.x; t += q.z * side * an.x;
        }
        rb += b * (k == 0 ? 1. : .7 * fineA); rt += (t - 1.) * (k == 0 ? 1. : .6 * fineA);
      }
      tone *= 1. + rt * rock; bump += rb * rock;
    }
    if (veg > .03) {
      float trees = veg * dark;
      if (trees > .03) { l = stoch(4., det / 8., ix); tone *= mix(1., l.z * 1.12, trees); bump.xy += l.xy * trees * .55; cav *= mix(1., .55 + .5 * l.w, trees); }
      float grass = veg - trees;
      if (grass > .03) { l = stoch(1., det * 4., iy); vec4 l2 = stoch(4., det * .5, ix); tone *= mix(vec3(1.), vec3(l.z * .5 + .5, l.z * .4 + .6, l.z * .5 + .5) * (l2.z * .5 + .5), grass); bump.xy += (l.xy * .5 + l2.xy * .22) * grass; }
    }
    if (snow > .01) { l = stoch(5., det * .5, ix); tone *= mix(1., l.z, snow); bump.xy += l.xy * snow * .8; l = stoch(5., det / 8., ix); bump.xy += l.xy * snow * .8; }
    tone = mix(vec3(1.), tone, near);
    alb = clamp(alb * tone, 0., .92); bump *= near;
  }

  // ---- land shading
  vec3 Ng = normalize(up - E * slope.x - N * slope.y);
  vec3 Nw = normalize(up - E * (slope.x + bump.x) - N * (slope.y + bump.y) - up * bump.z * .8);
  vec3 skyE, sunE = skySunIrradiance(vWorld, Nw, skyE);
  float vis = skySunVisibility(vWorld);
  float tsh = terrainShadow(uT[8].xy + vUV * uT[8].z);
  vis *= tsh;
  vis *= smoothstep(-.04, .06, dot(Ng, uSunDirWorld) + .02);
  float wet = skyWetness() * (1. - smoothstep(.5, 1.2, steep) * .5);
  vec3 a2 = alb * mix(1., .50, wet * (1. - smoothstep(.45, .7, lum)));
  vec3 col = a2 / PI * (sunE * vis + skyE * ao * cav + (sunE * .35 + skyE) * lum * (1. - ao));
  if (wet > .01 && water < .99) {                            // damp sheen and puddles in the low spots
    float pud = smoothstep(.55, .72, mac2.x * .5 + mac2.y * .5 + wet * .25) * wet * (1. - smoothstep(.01, .05, steep));
    vec3 n2 = normalize(mix(Nw, up, pud)), H = normalize(V + uSunDirWorld); float r = mix(.35, .06, pud), ra = r * r;
    float f = .02 + .98 * pow(1. - max(dot(n2, V), 0.), 5.), nl = max(dot(n2, uSunDirWorld), 0.);
    vec3 e2, s2 = skySunIrradiance(vWorld, uSunDirWorld, e2);
    col = mix(col, col * .6, pud) + wet * (e2 / PI * f * mix(.25, 1., pud) + s2 * vis * nl * .02 * min(ggxD(max(dot(n2, H), 0.), ra * ra) * visSmith(nl, max(dot(n2, V), .02), ra * ra), 400.) * (f / .02));
  }

  // ---- water
  if (water > .003) {
    float calm = inland > .5 ? .35 : 1.;
    vec4 wm = texture(uDet, vec3(det / 512. + uTime * 2e-4, 7.));
    float gust = calm * uWind * (.72 + .56 * smoothstep(.3, .7, mix(wm.x, mac.y, .35)));
    float fp = px / (9.55463 * cosLat) / mix(graz, 1., .35);
    vec2 s = vec2(0.); float lost = 0.;
    for (int k = 0; k < 4; k++) {                            // 4 octaves on integer-rotated lattices: 2.6 m .. 950 m tiles
      float cyc = k == 0 ? .5 : k == 1 ? 2. : k == 2 ? 16. : 64.;
      mat2 m = k == 0 ? mat2(2., 1., -1., 2.) : k == 1 ? mat2(1., 0., 0., 1.) : k == 2 ? mat2(1., 1., -1., 1.) : mat2(1., 0., 0., 1.);
      float amp = k == 0 ? .34 : k == 1 ? .42 : k == 2 ? .36 : .20;
      float keep = 1. - smoothstep(-1., 3.2, log2(fp / cyc * 50.));
      if (keep > .001) {
        vec2 uv = m * det / cyc, sc = vec2(uTime * (k == 0 ? .30 : k == 1 ? .16 : k == 2 ? .060 : .028), 0.);
        float wi = k == 3 ? mac0.x : k == 2 ? mac0.z : mac.x;
        vec2 A = wave(uv - sc, wi), B = wave(uv.yx * vec2(-1., 1.) + vec2(.37, .71) + sc * vec2(-.6, .55), 1. - wi);
        vec2 g = (A + vec2(B.y, -B.x) * .7) * .82;
        s += g * m * amp / (k == 0 ? 2.24 : k == 2 ? 1.41 : 1.);
      }
      lost += (1. - keep * keep) * amp * amp * .047;
    }
    s *= gust;
    float sig2 = (.0035 + lost) * gust * gust;
    vec3 n = normalize(up - E * s.x - N * s.y);
    float nv = max(dot(n, V), .0); nv = mix(nv, max(nv, .04), 1.);
    float rg = clamp(2. * sig2, 2e-4, .3);
    vec3 skw, sunN = skySunIrradiance(vWorld, uSunDirWorld, skw); skySunIrradiance(vWorld, up, skw);
    float ws = skySunVisibility(vWorld);
    ws *= tsh;
    vec3 H = normalize(V + uSunDirWorld); float nh = max(dot(n, H), 0.), nl = max(dot(n, uSunDirWorld), 0.), vh = max(dot(V, H), 0.);
    float fs = .02 + .98 * pow(1. - vh, 5.);
    float spec = min(ggxD(nh, rg) * visSmith(max(nl, .01), max(nv, .02), rg) * fs, 60.) * nl;
    float fr = .02 + .98 * pow(1. - nv, 5.) / (1. + 14. * sqrt(sig2) * (1. - nv * nv));
    vec3 R = reflect(-V, n); float ru = max(dot(R, up), 0.);
    vec3 skyR = skw / PI * mix(1.45, .70, smoothstep(0., .75, ru + sqrt(sig2) * .5));
    float nlUp = max(dot(up, uSunDirWorld), 0.);
    vec3 irr = sunN * ws * nlUp + skw;
    float d = max(max(depth, .15), max(seen, still * (1. - smoothstep(.02, .3, depth))) * 7.);   // unknown depth: assume 7 m
    vec3 trans = exp(-d * 2.3 * vec3(.36, .070, .052));
    float chl = smoothstep(250., 15., d);
    vec3 deep = mix(vec3(.0035, .0150, .0340), vec3(.0060, .0270, .0330), chl * .8);
    vec3 body = deep * (1. - trans) + vec3(.40, .36, .27) * .55 * trans;
    if (inland > .5) body = mix(alb, vec3(.008, .022, .026), .55) * .8;
    else body = mix(body, clamp(alb, 0., .12), .30 * smoothstep(40., 2., d) * img.a);
    vec3 w = body / PI * irr * (1. - fr) + skyR * fr + sunN * ws * spec;
    if (dist < 14000. && inland < .5) {                      // surf along the shore, scattered whitecaps
      float t = uTime * .11 + mac2.x * 3., lap = sin((d * 1.1 + t) * 6.2831853 * .7) * .5 + .5;
      vec2 tx = vec2(1. / 128., 0.);                          // distance to the waterline from the depth gradient: shallow shelves stay clear
      vec2 dg = vec2(textureLod(uNrm, vec3(vUV + tx, uT[2].x), 0.).w - textureLod(uNrm, vec3(vUV - tx, uT[2].x), 0.).w, textureLod(uNrm, vec3(vUV + tx.yx, uT[2].x), 0.).w - textureLod(uNrm, vec3(vUV - tx.yx, uT[2].x), 0.).w) / (2. * uT[7].z);
      float shore = d / max(length(dg), .012);
      float fo = smoothstep(42., 6., shore + (mac2.x - .5) * 30.) * smoothstep(2.6, .6, d) * step(-.3, depth) * (1. - smoothstep(.70, .92, textureLod(uImg, vec3(vUV * uT[0].x + uT[0].yz, uT[0].w), 4.).a)) * smoothstep(.45, .62, texture(uDet, vec3(det / 2. + vec2(uTime * .01, 0.), 7.)).x * .7 + lap * .38);
      float cap = smoothstep(.785, .86, texture(uDet, vec3(det / 8. - vec2(uTime * .012, 0.), 7.)).w * .8 + wm.y * .2) * smoothstep(.75, 1.4, gust) * .6;
      w = mix(w, vec3(.62) / PI * irr, clamp(fo * .8 + cap, 0., .85) * (1. - smoothstep(7000., 14000., dist)));
    }
    col = mix(col, w, water);
  }

  // ---- city lights
  if (uT[5].w >= 0. && water < .99) {
    float night = smoothstep(.05, -.09, dot(up, uSunDirWorld));
    for (int i = 0; i < 8; i++) {
      if (uDarkA[i].w <= 0. || night <= 0.) continue;
      vec3 a = vWorld - uDarkA[i].xyz, b = uDarkB[i] - uDarkA[i].xyz; a -= b * clamp(dot(a, b) / max(dot(b, b), 1.), 0., 1.);
      night *= smoothstep(.92, 1.12, length(a) / uDarkA[i].w);
    }
    if (night > 0.) col += cityLights(uT[7].xy + vec2(vUV.x, -vUV.y) * uT[3].w, px / (9.55463 * cosLat) / mix(graz, 1., .35), vec3(vUV * uT[5].x + uT[5].yz, uT[5].w), alb) * night * (1. - water);
  }

  if (uDebug > .5) {
    if (uDebug < 1.5) { float z = uT[6].w; col = mix(col, (.5 + .5 * cos(z * 2.1 + vec3(0., 2., 4.))) * .06, .6); if (min(min(vUV.x, vUV.y), min(1. - vUV.x, 1. - vUV.y)) < .006) col = vec3(.1); }
    else if (uDebug < 2.5) col = alb * .1;
    else if (uDebug < 3.5) col = (Nw * .5 + .5) * .1;
    else if (uDebug < 4.5) col = vec3(water, img.a, ao) * .1;
    else col = vec3(blend) * .1;
  }
  gl_FragColor = vec4(max(col, 0.), 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

export function createTerrainMaterial({ img, nrm, det, night, shadow }) {
  const uT = [...Array(9)].map(() => new Vector4())
  return new ShaderMaterial({
    name: 'GlobeTerrain', vertexShader: VERT, fragmentShader: FRAG,
    uniforms: {
      ...lightingUniforms, ...shadow,
      uT: { value: uT }, uImg: { value: img }, uNrm: { value: nrm }, uDet: { value: det }, uNight: { value: night },
      uDarkA: { value: [...Array(8)].map(() => new Vector4()) }, uDarkB: { value: [...Array(8)].map(() => new Vector3()) },
      uPix: { value: 0.001 }, uTime: { value: 0 }, uDebug: { value: 0 }, uWind: { value: 1 }, uQuality: { value: new Vector4(1, 9000, 0, 0) }
    }
  })
}
