// One material for everything painted on the ground. A field's pavement, shoulders, roads, markings and stains are a single
// draw call: triangles are appended in painter's order, alpha blended, depth-tested with a small bias, never writing depth.
import { MeshStandardMaterial, Vector3, Vector4 } from 'three'
import { patchMaterial } from '../sky/lighting.js'

export const K = {
  SHOULDER: 0, PAD: 1, DIRT: 2, ROAD: 3, LOT: 4, ASPHALT: 5, CONCRETE: 6, RUNWAY: 7, LINE: 8, DOUBLE: 9, HOLD: 10, SALT: 11,
  STAIN: 12, GRADED: 13, WEAR: 14, CHEVRON: 15, SALTRUN: 16, BOX: 17, FLOOR: 18, GLOW: 19
}

const VERT_PARS = /* glsl */`
attribute vec4 aP;   // u, v, edge / flag, half width
attribute vec4 aK;   // kind, params
attribute vec3 aS;   // side direction (x,z) and base half width for lines that must never get thinner than a pixel
varying vec4 vP; varying vec4 vK; varying vec3 vAx, vAz; varying vec3 vL; varying float vD;`
const VERT_MAIN = /* glsl */`
#include <begin_vertex>
vD = length((modelViewMatrix * vec4(position, 1.)).xyz);
vP = aP; vK = aK;
if (aS.z > 0.) {
  float hw = max(aS.z, vD * .0016) - aS.z;
  transformed.xz += aS.xy * hw; vP.y += sign(aP.y) * hw;
}
vL = transformed; vAx = normalize(normalMatrix * vec3(1., 0., 0.)); vAz = normalize(normalMatrix * vec3(0., 0., 1.));`

const FRAG_PARS = /* glsl */`
varying vec4 vP; varying vec4 vK; varying vec3 vAx, vAz; varying vec3 vL; varying float vD;
uniform sampler2D uN, uB, uC, uLM;
uniform vec4 uLMBox; uniform vec3 uSoil; uniform vec2 uFade; uniform float uNight, uLamp;
float bx(float x, float a, float b, float w){ return clamp((min(x + .5 * w, b) - max(x - .5 * w, a)) / w, 0., 1.); }
float pInt(float t, float per, float duty){ return floor(t / per) * duty + min(mod(t, per), duty); }
float pulse(float x, float per, float duty, float w){ return clamp((pInt(x + .5 * w, per, duty) - pInt(x - .5 * w, per, duty)) / w, 0., 1.); }
float joint(float x, float per, float hw, float w){ return pulse(x + hw, per, 2. * hw, w); }
float h21(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float glyphs(float n, vec2 p, vec2 dx, vec2 dy){            // p in 0..1 of one character, y down
  vec2 c = vec2(mod(n, 7.), floor(n / 7. + .01)), s = vec2(1. / 7., .5);
  float in01 = step(0., p.x) * step(p.x, 1.) * step(0., p.y) * step(p.y, 1.);
  return in01 * textureGrad(uC, (c + clamp(p, .012, .988)) * s, dx * s, dy * s).r;
}
// runway number (and letter) block; d metres past the threshold, r metres right of centreline
float designator(float code, float d, float r, vec2 dx, vec2 dy, float S){
  float num = floor(code / 4. + .01), side = code - num * 4., m = 0.;
  float top = 82.3 * step(.5, side) + 64. * step(side, .5);  // the letter sits nearer the threshold
  vec2 q = vec2(r / (6.1 * S), 0.);
  dx.x /= 6.1 * S; dy.x /= 6.1 * S; dx.y /= -18.3; dy.y /= -18.3;
  float y0 = top + 6.1 * step(.5, side);
  float yn = 1. - (d - y0) / 18.3;
  float a = floor(num / 10. + .01), b = num - a * 10.;
  if (a > .5) m += glyphs(a, vec2(q.x + 1.25, yn), dx, dy) + glyphs(b, vec2(q.x - .25, yn), dx, dy);
  else m += glyphs(b, vec2(q.x + .5, yn), dx, dy);
  if (side > .5) m += glyphs(9. + side, vec2(q.x + .5, 1. - (d - 64.) / 18.3), dx, dy);
  return m;
}
float gIrr = 0.; vec3 gN = vec3(0.); float gRough = .9; vec3 gCol = vec3(.2); float gA = 1.;
vec3 bumpN(vec2 uv, float ks, float kg){ vec4 b = texture(uB, uv) * 2. - 1.; return vec3(b.x * ks + b.z * kg, 0., b.y * ks + b.z * kg * .6); }

void asphalt(vec2 p, vec3 base, float age, float lane){
  vec2 w = max(vec2(length(vec2(dFdx(p.x), dFdy(p.x))), length(vec2(dFdx(p.y), dFdy(p.y)))), 1e-3);
  vec4 g = texture(uN, p / 2.3), m = texture(uN, p / 31.), b = texture(uN, p.yx / 173. + .37);
  vec2 cp = p / vec2(31., 12.) + .11; float cr = texture(uN, cp).b * smoothstep(.50, .72, b.r * .6 + m.a * .4 + age * .06);
  vec4 f1 = texture(uN, p / .61), pb = texture(uB, p / .83); float nr = 1. - smoothstep(.006, .05, max(w.x, w.y));
  float wig = (m.a - .5) * .7;
  gCol = base * (.80 + .22 * g.g + .20 * (m.r - .5) + .42 * (b.r - .5)) * (1. + nr * (.50 * (pb.a - .5) + .30 * (f1.g - .5)));
  // rectangular repairs: a few lane-wide patches, darker and smoother than the old surface
  vec2 pc = vec2(floor(p.x / 27.), floor(p.y / lane)); float ph = h21(pc + 7.);
  vec2 pf = vec2(fract(p.x / 27.) * 27., fract(p.y / lane) * lane), ps = vec2(4. + 20. * h21(pc + 3.), lane);
  float pa = step(ph, .10 * age) * bx(pf.x, 1., ps.x, w.x);
  gCol = mix(gCol, base * vec3(.62, .62, .64) * (.86 + .28 * g.g), pa);
  cr *= 1. - pa;
  // longitudinal paving seams and sealed transverse cracks
  float seam = joint(p.y + wig * .10, lane, .022, w.y) * (.55 + .45 * step(.35, h21(vec2(floor(p.x / 9.), floor(p.y / lane + .5)))));
  float tx = p.x + wig * 1.6 + 3.7 * h21(vec2(floor(p.y / lane), 5.)), cell = floor(tx / 11. + .5);
  float trans = joint(tx, 11., .028, w.x) * step(h21(vec2(cell, floor(p.y / lane) + 31.)), .34 * age);
  float tar = max(seam * .8, trans) * (1. - pa);
  gCol = mix(gCol, vec3(.030, .029, .028), clamp(tar * .85 + cr * .26 * age, 0., .9));
  gN = bumpN(p / 2.3, .34, 0.) * (1. - tar) + vec3(pb.b * 2. - 1., 0., pb.r * 2. - 1.) * .35 * nr;
  gRough = mix(.93, .62, tar) - .05 * pa;
}
void concrete(vec2 p, vec3 base, vec2 slab, float age){
  vec2 w = max(vec2(length(vec2(dFdx(p.x), dFdy(p.x))), length(vec2(dFdx(p.y), dFdy(p.y)))), 1e-3);
  vec4 g = texture(uN, p / 3.7), m = texture(uN, p / 27. + .2), b = texture(uN, p.yx / 151. + .7);
  vec2 id = floor(p / slab); float hs = h21(id), far = clamp(max(w.x / slab.x, w.y / slab.y) * 1.2, 0., 1.);
  float tone = mix(hs - .5, 0., far);
  gCol = base * (.90 + .10 * g.g + .16 * (m.r - .5) + .20 * (b.r - .5) + .13 * tone + .10 * step(.93, hs) * (1. - far));
  float cr = texture(uN, p / 13. + hs * .4).b * step(.88, h21(id + 11.)) * (1. - far); vec4 f1 = texture(uN, p / .7); float nr = 1. - smoothstep(.006, .05, max(w.x, w.y));
  gCol *= 1. + nr * .22 * (f1.g - .5);
  float j = max(joint(p.x, slab.x, .016, w.x), joint(p.y, slab.y, .016, w.y));
  float halo = max(joint(p.x, slab.x, .16, w.x), joint(p.y, slab.y, .16, w.y)) * (.4 + .6 * m.a);
  gCol *= 1. - .16 * halo;
  gCol = mix(gCol, vec3(.035, .033, .030), clamp(j * .82 + cr * .5 * age, 0., .88));
  gN = bumpN(p / 3.7, .12, 0.);
  gRough = .88 - .22 * j;
}
void gravel(vec2 p, vec3 base){
  vec4 g = texture(uN, p / 1.9), m = texture(uN, p / 14.), b = texture(uN, p.yx / 97.); float pb = texture(uB, p / 1.3).a;
  gCol = base * (.66 + .30 * pb + .22 * g.g + .26 * (m.r - .5) + .24 * (b.r - .5));
  gN = bumpN(p / 1.3, 0., .75); gRough = .97;
}
void paint(vec3 c, float cov, vec2 p, float wear){
  vec4 n = texture(uN, p / 1.7), m = texture(uN, p / 13. + .5);
  float keep = 1. - wear * smoothstep(.45, .8, n.g * .45 + m.a * .35 + m.r * .35) - .75 * texture(uN, p / 19. + .11).b;
  float k = clamp(cov * keep, 0., 1.);
  gCol = mix(gCol, c * (.86 + .2 * m.r), k); gRough = mix(gRough, .62, k); gN *= 1. - .5 * k;
}

void runway(vec2 q, float L, float hw, float flag, float cA, float cB){
  float w = max(length(vec2(dFdx(q.y), dFdy(q.y))), 1e-3), wu = max(length(vec2(dFdx(q.x), dFdy(q.x))), 1e-3);
  float endB = step(L * .5, q.x), d = mix(q.x, L - q.x, endB), r = mix(q.y, -q.y, endB), av = abs(q.y);
  float closed = step(2.5, flag);
  bool conc = flag > .5 && flag < 1.5 || flag > 1.5 && flag < 2.5 && d < 305.;
  if (conc) concrete(q, vec3(.315, .306, .268), vec2(7.62, hw * 2. / 8.), 1.);
  else asphalt(q, mix(vec3(.205, .200, .180), vec3(.262, .252, .218), closed), .7 + .6 * closed, hw * 2. / 8.);
  vec4 m = texture(uN, vec2(q.x / 260., q.y / 9.)), s = texture(uN, vec2(q.x / 90., q.y / 2.2));
  // rubber: two touchdown zones, concentrated on the wheel tracks, streaked along the runway
  float zone = exp(-pow((d - 480.) / 230., 2.)) + .35 * exp(-pow((d - 900.) / 420., 2.)) + .10;
  float lat = exp(-pow((av - 3.6) / 2.6, 2.)) + .55 * exp(-pow(q.y / 8.5, 2.));
  float rub = clamp(zone * lat * (.35 + .9 * smoothstep(.3, .75, s.r) + .3 * (m.r - .5)), 0., .92) * (1. - .75 * closed);
  float white = 0., wear = .35 + .5 * closed;
  white += bx(av, hw - 1.75, hw - .85, w);
  float n = floor(hw * 2. / 15.24 + .5) * 2., x = av - .9, bars = pulse(x, 3.5, 1.75, w) * bx(x, 0., n * 3.5 - 1.6, w) * step(av, hw - 2.2);
  white += bars * bx(d, 6.1, 51.8, wu);
  vec2 dd = vec2(endB > .5 ? -1. : 1.);
  float code = mix(cA, cB, endB), S = hw > 28. ? 1.3 : 1.;
  if (d > 60. && d < 112.) white += designator(code, d, r, vec2(dFdx(q.y), dFdx(q.x)) * dd, vec2(dFdy(q.y), dFdy(q.x)) * dd, S);
  float side = code - floor(code / 4. + .01) * 4., c0 = side > .5 ? 118.9 : 94.5;
  white += bx(q.y, -.46, .46, w) * pulse(q.x - 118.9, 61., 36.6, wu) * bx(d, c0, 1e6, wu);
  float in0 = min(11., hw * .36), trip = bx(av, in0, in0 + 1.83, w), t2 = bx(av, in0 + 3.35, in0 + 5.18, w), t3 = bx(av, in0 + 6.7, in0 + 8.53, w);
  white += bx(av, in0, in0 + min(9.1, hw * .3), w) * bx(d, 311., 356.7, wu);
  if (hw > 21.) white += (trip + t2 + t3) * bx(d, 152.4, 175.3, wu) + (trip + t2) * (bx(d, 457.2, 480., wu) + bx(d, 609.6, 632.5, wu)) + trip * (bx(d, 762., 784.9, wu) + bx(d, 914.4, 937.3, wu));
  paint(vec3(.62, .61, .57), min(white, 1.) * (1. - .55 * closed), q, wear);
  gCol = mix(gCol, vec3(.028, .027, .027), rub * .86); gRough = mix(gRough, .72, rub);
  if (closed > .5) {                                          // yellow X at both ends and every 305 m
    float cc = min(abs(d - 40.), abs(mod(q.x - 40. + 152.5, 305.) - 152.5)); vec2 a = vec2(cc, av);
    float ex = abs(a.x - a.y) * .7071, ew = max(length(vec2(dFdx(ex), dFdy(ex))), 1e-3);
    paint(vec3(.60, .40, .055), bx(ex, -1.6, 1.6, ew) * step(max(a.x, a.y), 11.), q, .3);
  }
  // blown sand along the outer edge, then an antialiased edge
  float sand = smoothstep(hw - 5., hw + .5, av + (m.a - .5) * 6. + (s.r - .5) * 3.);
  gCol = mix(gCol, uSoil * 1.05, sand * .55);
  gA *= bx(q.y, -hw, hw, w) * bx(q.x, 0., L, wu);
}

void ground(){
  int k = int(vK.x + .5); vec2 p = vP.xy; float e = vP.z, hw = vP.w;
  float w = max(length(vec2(dFdx(p.y), dFdy(p.y))), 1e-3), wu = max(length(vec2(dFdx(p.x), dFdy(p.x))), 1e-3);
  vec2 g = vL.xz; vec4 nm = texture(uN, g / 13.), nb = texture(uN, g / 71.);
  float nn = nm.a * .5 + nb.r * .5;
  vec3 dirt = uSoil;
  if (k == 0) {                                               // shoulder: e < 0 is over the pavement, 0..1 fades to nothing
    gravel(g, mix(vec3(dot(dirt, vec3(.33))) * vec3(1.02, .98, .92), dirt, .55 + .45 * smoothstep(.1, .8, e)));
    float o = e + (nn - .5) * .9 + (nm.r - .5) * .35;
    gA = e > 0. ? 1. - smoothstep(.30, 1., o) : smoothstep(.62, .86, nn + nm.r * .35 + e * 1.2) * .8 + .0;
    gA = mix(gA, 1., (1. - smoothstep(0., .05, abs(e))) * .5) * vK.y;
    gA *= 1. - smoothstep(.9, 1., e);
  } else if (k == 1) {
    gravel(g, mix(dirt, vec3(dot(dirt, vec3(.33))) * vec3(1.04, 1., .90), .3));
    float tr = smoothstep(.55, .8, texture(uN, g.yx / 41.).a);
    gCol *= 1. - .14 * tr;
    gA = (1. - smoothstep(.0, 1., e + (nn - .5) * 1.1 * step(.001, e))) * .82;
  } else if (k == 2) {
    float av = abs(p.y); gravel(g, dirt * 1.04);
    float rut = exp(-pow((av - .95) / .42, 2.)); gCol *= mix(.90, 1.13, rut); gN *= 1. - .6 * rut;
    gA = (1. - smoothstep(hw * .55, hw, av + (nn - .5) * 1.8)) * (.62 + .3 * rut);
  } else if (k == 3) {
    asphalt(p, vec3(.135, .13, .122), 1.2, hw);
    float av = abs(p.y);
    if (hw > 3.2) paint(vec3(.55, .38, .06), bx(p.y, -.07, .07, w) * pulse(p.x, 12., 3., wu), p, .7);
    if (hw > 4.) paint(vec3(.5), bx(av, hw - .75, hw - .62, w), p, .7);
    float sand = smoothstep(hw - 1.6, hw, av + (nn - .5) * 2.4); gCol = mix(gCol, dirt, sand * .75);
    gA = 1. - smoothstep(hw - .25, hw, av + (nm.a - .5) * .5);
  } else if (k == 4) {
    asphalt(p, vec3(.13, .126, .12), 1., 6.);
    float row = mod(p.y, 17.), st = bx(row, .4, 5.4, w) + bx(row, 11.6, 16.6, w);
    paint(vec3(.55), joint(p.x, 2.75, .055, wu) * st, p, .6);
    gCol *= 1. - .35 * smoothstep(.55, .75, nm.a) * st * .6;
  } else if (k == 5) asphalt(p, vec3(.226, .221, .197), 1., 7.6);
  else if (k == 6 || k == 18) {
    concrete(p, vec3(.385, .374, .325), vec2(7.62, 6.1), 1.);
    float st = smoothstep(.56, .82, texture(uN, g / 19. + .4).r * .55 + nb.a * .5); gCol *= 1. - .30 * st;
    if (k == 18) { gCol *= .92; gRough = .34; gN *= .3; gIrr = vK.y; }     // sealed hangar floor
  } else if (k == 7) runway(p, vK.z, hw, e, vK.y, vK.w);
  else if (k == 8 || k == 9) {
    float c = k == 8 ? bx(p.y, -.15, .15, w) : bx(abs(p.y), .075, .225, w);
    float bl = bx(p.y, -.34, .34, w);
    asphalt(p, vec3(.2), 0., 50.);
    gCol = vec3(.045); gA = bl * vK.y * .75;
    paint(vec3(.62, .415, .045), 1., p, .45); float keep = smoothstep(.10, .35, gCol.r);
    gCol = mix(vec3(.045), gCol, clamp(c / max(bl, .001), 0., 1.) * keep);
    gA = max(gA, c * mix(.35, .95, keep)); gN = vec3(0.);
  } else if (k == 10) {
    float s = bx(p.x, -1.05, -.75, wu) + bx(p.x, -.45, -.15, wu), da = (bx(p.x, .15, .45, wu) + bx(p.x, .75, 1.05, wu)) * pulse(p.y, 1.8, .9, w);
    gCol = vec3(.04); paint(vec3(.64, .43, .045), min(1., s + da), p, .25);
    gA = bx(p.x, -1.3, 1.3, wu) * bx(p.y, -hw, hw, w) * .93;
  } else if (k == 11) {
    gCol = vec3(.055, .048, .042) * (.8 + .5 * nm.r); gA = (1. - smoothstep(hw * .55, hw, abs(p.y) + (nn - .5) * hw * .9)) * (.45 + .4 * nb.a);
  } else if (k == 12) {
    float r = length(p), n1 = texture(uN, g / 7. + vK.y).a, n2 = texture(uN, g / 2.1 + vK.y).r;
    gCol = vec3(.022, .020, .018); gRough = mix(.75, .28, vK.z); gN = vec3(0.);
    gA = smoothstep(1., .25, r + (n1 - .5) * 1.1 + (n2 - .5) * .5) * vK.w;
  } else if (k == 13) {
    gravel(g, dirt * 1.1); float av = abs(p.y);
    gA = (1. - smoothstep(hw * .5, hw, av + (nb.r - .5) * hw * .5)) * smoothstep(0., 60., min(p.x, vK.z - p.x)) * vK.y * (.7 + .5 * (nn - .3));
  } else if (k == 14) {
    float av = abs(p.y); gCol = vec3(.035, .033, .031); gRough = .85; gN = vec3(0.);
    gA = (.30 * exp(-pow((av - 2.5) / 1.0, 2.)) + .16 * exp(-pow(av / 2.6, 2.))) * (.45 + .9 * nm.r) * vK.y;
  } else if (k == 15) {
    asphalt(p, vec3(.19, .183, .17), 1.3, 7.6);
    paint(vec3(.60, .41, .05), pulse(p.x + abs(p.y), 30.5, 1.3, max(w, wu) * 1.4) * step(abs(p.y), hw - 1.5), p, .6);
    gA = bx(p.y, -hw, hw, w);
  } else if (k == 16) {
    gravel(g, vec3(.56, .52, .45)); gN *= .25; gA = (1. - smoothstep(hw * .6, hw, abs(p.y) + (nb.r - .5) * 8.)) * .22;
  } else if (k == 19) {                                       // bare ground made visible by the lamps; nothing by day
    if (uNight < .01) discard;
    gravel(g, dirt * .8); vec3 lm = texture(uLM, (g - uLMBox.xy) * uLMBox.zw).rgb; gA = clamp(max(lm.r, lm.b) * uNight * 3.5, 0., .94);
  } else {
    gCol = vK.yzw; gA = 1.; gN = vec3(0.); gIrr = vP.z;
  }
  gA *= 1. - smoothstep(uFade.x, uFade.y, vD);
}`

export function createGroundMaterial(tex, soil, lm) {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, transparent: true, depthWrite: false })
  m.name = 'AirfieldGround'
  m.uniforms = {
    uN: { value: tex.noise }, uB: { value: tex.bump }, uC: { value: tex.chars }, uLM: lm.map, uLMBox: lm.box, uNight: lm.night, uLamp: lm.lamp,
    uSoil: { value: new Vector3(...soil) }, uFade: { value: { x: 30000, y: 48000 } }
  }
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, m.uniforms)
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0., 1., 0.);')
      .replace('#include <begin_vertex>', VERT_MAIN)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
      .replace('#include <logdepthbuf_fragment>', '#include <logdepthbuf_fragment>\n#ifdef USE_LOGARITHMIC_DEPTH_BUFFER\n gl_FragDepth -= 7e-5;\n#endif')
      .replace('#include <map_fragment>', 'ground(); if (gA < .004) discard; diffuseColor = vec4(gCol, gA);')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(gRough, .05, 1.);')
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(normal - (vAx * gN.x + vAz * gN.z));')
      .replace('#include <emissivemap_fragment>', 'if (gIrr > 0.) totalEmissiveRadiance += diffuseColor.rgb * gIrr * uLamp * vec3(1., .95, .86); else if (uNight > .001) { vec2 lu = (vL.xz - uLMBox.xy) * uLMBox.zw; totalEmissiveRadiance += diffuseColor.rgb * texture(uLM, lu).rgb * uNight * uLamp; }')
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nif (gIrr > 0.) { reflectedLight.indirectDiffuse *= .2; reflectedLight.indirectSpecular *= .2; }')
  }
  m.customProgramCacheKey = () => 'airfield-ground'
  return patchMaterial(m)
}
export const lightmapUniforms = () => ({ map: { value: null }, box: { value: new Vector4(0, 0, 1, 1) }, night: { value: 0 }, lamp: { value: 0.09 } })
