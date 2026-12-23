// Procedural, tileable close-range detail: baked once on the GPU into a mipmapped texture array.
// rg = slope (dh/dx, dh/dy) * 0.25 + 0.5, b = albedo multiplier * 0.5, a = layer specific mask/height
import {
  LinearFilter, LinearMipmapLinearFilter, Mesh, NoBlending, OrthographicCamera, PlaneGeometry, RepeatWrapping, RGBAFormat,
  Scene, ShaderMaterial, UnsignedByteType, WebGLArrayRenderTarget
} from 'three'

export const LAYERS = { PLAYA: 0, GRAVEL: 1, SCRUB: 2, ROCK: 3, CANOPY: 4, RIPPLE: 5, WATER: 6, MACRO: 7 }

const FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform int uLayer;
uniform float uTexel;
uint hu(uint x){ x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }
vec3 h3(ivec2 p, int per, int seed){
  p = ((p % per) + per) % per;
  uint a = hu(uint(p.x) + 7919u * uint(p.y) + 104729u * uint(seed)), b = hu(a + 1u), c = hu(b + 1u);
  return vec3(a, b, c) / 4294967295.0;
}
float gn(vec2 p, int per, int seed){       // periodic gradient noise, about -1..1
  ivec2 i = ivec2(floor(p)); vec2 f = fract(p), u = f*f*f*(f*(f*6.-15.)+10.);
  float v[4];
  for (int k = 0; k < 4; k++) { ivec2 o = ivec2(k & 1, k >> 1); float a = h3(i + o, per, seed).x * 6.2831853; v[k] = dot(vec2(cos(a), sin(a)), f - vec2(o)); }
  return mix(mix(v[0], v[1], u.x), mix(v[2], v[3], u.x), u.y) * 1.5;
}
float fbm(vec2 uv, int per, int oct, int seed, float gain){
  float s = 0., a = 1., n = 0.;
  for (int i = 0; i < oct; i++) { s += a * gn(uv * float(per), per, seed + i); n += a; a *= gain; per *= 2; }
  return s / n * 1.4;
}
float ridged(vec2 uv, int per, int oct, int seed){
  float s = 0., a = 1., n = 0.;
  for (int i = 0; i < oct; i++) { float v = 1. - abs(gn(uv * float(per), per, seed + i)); s += a * v * v; n += a; a *= .5; per *= 2; }
  return s / n;
}
// F1, edge distance, id
vec3 voro(vec2 p, int per, int seed, float jit){
  ivec2 n = ivec2(floor(p)); vec2 f = fract(p); vec2 mr = vec2(0.); ivec2 mg = ivec2(0); float md = 9.;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { ivec2 g = ivec2(i, j); vec2 r = vec2(g) + .5 + (h3(n + g, per, seed).xy - .5) * jit - f; float d = dot(r, r); if (d < md) { md = d; mr = r; mg = g; } }
  float e = 9.;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) { ivec2 g = mg + ivec2(i, j); vec2 r = vec2(g) + .5 + (h3(n + g, per, seed).xy - .5) * jit - f; if (dot(mr - r, mr - r) > 1e-5) e = min(e, dot(.5 * (mr + r), normalize(r - mr))); }
  return vec3(sqrt(md), e, h3(n + mg, per, seed + 77).x);
}
// returns height (in units of the tile side), albedo multiplier, mask
vec3 layer(vec2 uv){
  if (uLayer == 0) {                       // dry lake: two generations of polygonal cracks with curled plates
    vec2 w = uv + .012 * vec2(fbm(uv, 6, 3, 1, .5), fbm(uv, 6, 3, 5, .5));
    vec3 a = voro(w * 14., 14, 11, .95), b = voro(w * 42., 42, 12, .9);
    float wd = .035 + .05 * h3(ivec2(a.z * 91.), 97, 3).x;
    float c1 = 1. - smoothstep(wd * .4, wd, a.y), c2 = (1. - smoothstep(.02, .10, b.y)) * smoothstep(.35, .6, fbm(uv, 5, 2, 31, .5) * .5 + .55);
    float curl = exp(-a.y * 9.) * .5;
    float gr = fbm(uv, 64, 3, 41, .6);
    float h = (-c1 * 1.0 - c2 * .35 + curl * .35 + gr * .05 + a.z * .1) * .0030;
    float al = 1.03 + .05 * (a.z - .5) + .04 * gr + .06 * fbm(uv, 4, 4, 51, .55) - .42 * c1 - .17 * c2;
    return vec3(h, al, c1);
  }
  if (uLayer == 1) {                       // gravel and coarse sand
    float h = 0., al = 1., top = 0.;
    for (int k = 0; k < 3; k++) {
      int per = k == 0 ? 22 : k == 1 ? 48 : 104; float amp = k == 0 ? .0085 : k == 1 ? .0042 : .0020;
      vec3 v = voro(uv * float(per) + .15 * vec2(gn(uv * float(per * 2), per * 2, 3), gn(uv * float(per * 2), per * 2, 4)), per, 21 + k, .95);
      float on = step(k == 0 ? .62 : k == 1 ? .4 : .12, v.z), sz = .30 + .22 * fract(v.z * 13.7);
      float s = on * smoothstep(0., .35, 1. - v.x / sz);
      h = max(h, s * amp); 
      float tone = .62 + .85 * fract(v.z * 37.1);
      al = mix(al, tone, s * .75); al *= 1. - .30 * on * smoothstep(.12, 0., abs(v.x - sz - .03)); top = max(top, s);
    }
    float sand = fbm(uv, 90, 3, 61, .7);
    return vec3(h + sand * .0008, al * (1. + .13 * sand), top);
  }
  if (uLayer == 2) {                       // desert shrubs on hardpan: creosote/saltbush clumps, runnels
    float n = fbm(uv, 8, 6, 71, .55), h = n * .0014, al = 1.10 + .16 * n, m = 0.;
    float run = smoothstep(.80, .97, ridged(uv + .03 * n, 3, 3, 81)); al += .10 * run; h -= run * .0012;
    for (int k = 0; k < 2; k++) {
      int per = k == 0 ? 17 : 41;
      vec3 v = voro(uv * float(per), per, 91 + k, .9);
      float on = step(k == 0 ? .34 : .52, v.z) * (1. - run), r = (k == 0 ? .10 + .20 * fract(v.z * 17.) : .11 + .15 * fract(v.z * 9.)), ang = 1. + .35 * fbm(uv, 170, 2, 95, .7);
      float s = on * smoothstep(1., .45, v.x * ang / r);
      h += s * (k == 0 ? .0120 : .0040) * (.75 + .35 * fbm(uv, 240, 2, 99, .6));
      al = mix(al, .40 + .25 * fract(v.z * 53.), s * .85); m = max(m, s);
      al *= 1. - .18 * on * smoothstep(1.6, 1., v.x / r) * (1. - s);
    }
    return vec3(h, al, m);
  }
  if (uLayer == 3) {                       // fractured, bedded rock. v runs along altitude when used on faces
    vec2 w = uv + .02 * vec2(fbm(uv, 4, 4, 101, .5), fbm(uv, 4, 4, 105, .5));
    float bed = gn(vec2(w.x * 2., w.y * 26.), 26, 111) * .6 + gn(vec2(w.x * 4., w.y * 58.), 58, 112) * .4;
    vec3 a = voro(w * vec2(9., 9.), 9, 121, 1.), b = voro(w * 27., 27, 122, 1.);
    float cr = (1. - smoothstep(.0, .07, a.y)) * .8 + (1. - smoothstep(0., .1, b.y)) * .35;
    float n = fbm(uv, 12, 6, 131, .6), r = ridged(uv, 5, 5, 141);
    float h = (a.z * .35 + b.z * .16 - cr * .28 + n * .35 + r * .35 + smoothstep(-.2, .3, bed) * .22) * .030;
    float al = 1.02 + .22 * bed + .18 * n + .22 * (a.z - .5) + .12 * (b.z - .5) - .32 * cr;
    return vec3(h, al, cr);
  }
  if (uLayer == 4) {                       // tree canopy
    float h = 0., al = .55, t = 0.;
    for (int k = 0; k < 2; k++) {
      int per = k == 0 ? 11 : 23;
      vec3 v = voro(uv * float(per), per, 151 + k, .95);
      float r = .42 + .25 * fract(v.z * 7.), d = clamp(1. - v.x / r, 0., 1.), dome = sqrt(d) * (k == 0 ? .055 : .034) * (.7 + .5 * v.z);
      dome *= 1. + .25 * fbm(uv, 90, 3, 161, .65);
      if (dome > h) { h = dome; al = .55 + .75 * fract(v.z * 31.) + .55 * (d - .4); }
    }
    return vec3(h, al * (1. + .2 * fbm(uv, 70, 3, 171, .7)), h * 16.);
  }
  if (uLayer == 5) {                       // wind ripples: sand and sastrugi
    float w = fbm(uv, 4, 4, 181, .5), n = fbm(uv, 20, 5, 191, .55);
    float p = uv.y * 26. + w * 3.2 + .8 * n, s = sin(p * 6.2831853) * .5 + .5;
    float am = smoothstep(-.5, .6, fbm(uv, 3, 3, 195, .5));
    float h = (pow(s, 1.6) * am + n * .5 + w * .7) * .0042;
    return vec3(h, 1. + .05 * n + .035 * (s - .5) * am, s);
  }
  // water: isotropic-ish sum of integer wave vectors, k^-1.6 spectrum, wind along +x
  float h = 0.;
  for (int i = 0; i < 56; i++) {
    vec3 r = h3(ivec2(i, 3), 997, 201), q = h3(ivec2(i, 9), 997, 202);
    float k = 2.5 * pow(20., r.x), a = (r.y - .5) * 2.7;
    vec2 kv = floor(vec2(cos(a), sin(a)) * k + .5); k = max(length(kv), 1.);
    float ph = dot(kv, uv) * 6.2831853 + q.x * 6.2831853;
    h += pow(k, -1.55) * (sin(ph) + .22 * cos(2. * ph));
  }
  return vec3(h * .020, 1., .5);
}
void main(){
  if (uLayer == 7) {
    gl_FragColor = vec4(fbm(vUv, 4, 7, 301, .55), fbm(vUv, 4, 7, 321, .55), fbm(vUv, 8, 6, 341, .6), ridged(vUv, 4, 6, 361) * 2. - 1.) * .5 + .5;
    return;
  }
  vec3 c = layer(vUv);
  float e = uTexel * .75;
  vec2 s = vec2(layer(vUv + vec2(e, 0.)).x - layer(vUv - vec2(e, 0.)).x, layer(vUv + vec2(0., e)).x - layer(vUv - vec2(0., e)).x) / (2. * e);
  gl_FragColor = vec4(clamp(s, -2., 2.) * .25 + .5, clamp(c.y, 0., 2.) * .5, clamp(c.z, 0., 1.));
}`

export function bakeDetail(renderer, size = 1024) {
  const rt = new WebGLArrayRenderTarget(size, size, 8, { depthBuffer: false, format: RGBAFormat, type: UnsignedByteType })
  Object.assign(rt.texture, { wrapS: RepeatWrapping, wrapT: RepeatWrapping, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, generateMipmaps: false, anisotropy: 8 })
  const mat = new ShaderMaterial({
    uniforms: { uLayer: { value: 0 }, uTexel: { value: 1 / size } }, fragmentShader: FRAG, blending: NoBlending, depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }'
  })
  const scene = new Scene(), cam = new OrthographicCamera(), mesh = new Mesh(new PlaneGeometry(2, 2), mat)
  mesh.frustumCulled = false
  scene.add(mesh)
  const prev = renderer.getRenderTarget(), ac = renderer.autoClear
  renderer.autoClear = false
  for (let i = 0; i < 8; i++) {
    if (i === 7) rt.texture.generateMipmaps = true   // mip the array once, after the last layer
    mat.uniforms.uLayer.value = i
    renderer.setRenderTarget(rt, i)
    renderer.render(scene, cam)
  }
  renderer.setRenderTarget(prev)
  renderer.autoClear = ac
  mat.dispose(); mesh.geometry.dispose()
  return rt.texture
}
