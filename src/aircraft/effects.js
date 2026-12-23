// Everything around the airframe that glows, smokes or streams. Body-fixed effects hang on the aircraft group;
// contrails and particles live in world space relative to an ECEF anchor, so floating-origin rebases cannot move them.
import {
  BackSide, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, CustomBlending, DoubleSide, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedBufferGeometry,
  LineBasicMaterial, LineSegments, Mesh, MeshStandardMaterial, OneFactor, OneMinusSrcAlphaFactor, PlaneGeometry, ShaderMaterial, SpotLight, SRGBColorSpace, Vector3
} from 'three'
import { LIGHTING_PARS_GLSL, lightingUniforms, patchMaterial } from '../sky/lighting.js'
import { bodyBot, bodyTop, CG_S, clamp, edgeY, nacX, nacY, sstep, wingTop } from './shape.js'
import { GEAR } from './airframe.js'

const NOISE = /* glsl */`
float hh(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float vn3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.-2.*f);
  return mix(mix(mix(hh(i),hh(i+vec3(1,0,0)),f.x),mix(hh(i+vec3(0,1,0)),hh(i+vec3(1,1,0)),f.x),f.y),mix(mix(hh(i+vec3(0,0,1)),hh(i+vec3(1,0,1)),f.x),mix(hh(i+vec3(0,1,1)),hh(i+vec3(1,1,1)),f.x),f.y),f.z); }
float fb3(vec3 p){ return .5333*vn3(p) + .2667*vn3(p*2.03+7.1) + .1333*vn3(p*4.1+3.7) + .0667*vn3(p*8.2+1.3); }`
const VS = ['#include <common>\n#include <logdepthbuf_pars_vertex>\n', '\n#include <logdepthbuf_vertex>\n'], FS = ['#include <common>\n#include <logdepthbuf_pars_fragment>\n', '\n#include <logdepthbuf_fragment>\n']
const premul = { transparent: true, depthWrite: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor }
const additive = { transparent: true, depthWrite: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneFactor }
const B = (x, y, s) => new Vector3(x, y, s - CG_S)
const E1 = new Vector3(), E2 = new Vector3(), E3 = new Vector3()

// ---------------------------------------------------------------- afterburner
function makePlume(side) {
  const L = 19, R = 1.55, geo = new BoxGeometry(2 * R, 2 * R, L + 1.6).translate(0, 0, (L - 1.6) / 2)
  const u = { uB: { value: 0 }, uT: { value: 0 }, uCell: { value: 1.15 }, uExpand: { value: 0 }, uSeed: { value: side * 3.7 }, uDry: { value: 0 } }
  const mat = new ShaderMaterial({
    name: 'habu-plume', uniforms: u, side: BackSide, ...additive,
    vertexShader: `${VS[0]}varying vec3 vP; flat varying vec3 vCam; void main(){ vP = position; vCam = (inverse(modelMatrix) * vec4(cameraPosition, 1.)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); ${VS[1]} }`,
    fragmentShader: `${FS[0]}${NOISE}
varying vec3 vP; flat varying vec3 vCam; uniform float uB, uT, uCell, uExpand, uSeed, uDry;
vec3 emit(vec3 p){
  float z = p.z, r = length(p.xy), zp = max(z, 0.);
  float fl = vn3(vec3(p.xy * 2.2, z * .9 - uT * 46.) + uSeed), fl2 = vn3(vec3(p.xy * 5., z * 2.4 - uT * 90.) + uSeed);
  float pulse = .90 + .10 * sin(uT * 61. + uSeed) * sin(uT * 37.3);
  float c = zp / uCell - .15, n = floor(c), f = fract(c), damp = exp(-zp / (uCell * 7.));
  float bulge = sin(3.14159 * f);
  float rj = mix(.50, .61, smoothstep(-.8, .3, z)) * (1. + uExpand * .75 * smoothstep(0., uCell * 1.5, zp)) * (1. + .10 * bulge * damp) + .020 * zp * (.7 + .6 * fl);   // jet boundary
  float q = r / rj;
  float life = 1. - smoothstep(uCell * 8.5, uCell * 12.6, zp + fl * uCell * 1.4);
  // diamonds: two cones meeting on the axis at every cell joint, with a hot Mach disc between them
  float d = abs(f - .5) * 2., body = smoothstep(.0, .32, (1. - d * 1.02) * .62 - q);
  float cone = exp(-pow((q - abs(f - .5) * 1.75) * 7.5, 2.)) * smoothstep(1.02, .7, q);
  float disc = exp(-pow((f - .5) * uCell / .11, 2.)) * smoothstep(.36, .08, q);
  float first = smoothstep(-.2, .8, z), k = damp * first * step(0., c);
  vec3 hot = mix(vec3(1., .80, .58), vec3(1., .47, .20), smoothstep(0., 9., n + f));
  k *= k * .55 + .45; vec3 e = hot * (body * 2.3 + cone * .20 + disc * 2.4) * k * (.7 + .6 * fl2);
  // blue-violet supersonic core, thinning into an orange mixing layer
  float core = smoothstep(1., .25, q) * exp(-zp / (uCell * 4.2));
  e += vec3(.22, .30, 1.) * core * .42 + vec3(.55, .22, .85) * core * core * .16;
  float sheath = smoothstep(1.22, .92, q) * smoothstep(.45, .95, q);
  e += vec3(1., .33, .09) * sheath * (.10 + .30 * fl * fl) * exp(-zp / (uCell * 7.)) * smoothstep(-.4, 1.4, z);
  e += vec3(1., .42, .14) * smoothstep(1., 0., q) * .10 * life * smoothstep(uCell * 1.5, uCell * 6., zp) * (.4 + 1.2 * fl);
  // inside the tailpipe: the burner itself
  e += vec3(1., .62, .34) * smoothstep(1.05, .2, q) * smoothstep(.25, -1.4, z) * 1.5 * (.7 + .6 * fl2);
  return e * life * pulse;
}
void main(){${FS[1]}
  vec3 ro = vCam, rd = normalize(vP - vCam);
  vec3 lo = vec3(-${R}, -${R}, -1.6), hi = vec3(${R}, ${R}, ${L}.), iv = 1. / (rd + vec3(1e-6)), a = (lo - ro) * iv, b = (hi - ro) * iv, mn = min(a, b), mx = max(a, b);
  float t0 = max(max(mn.x, max(mn.y, mn.z)), 0.), t1 = min(mx.x, min(mx.y, mx.z));
  // tighten to the jet cylinder so the samples are spent where the light is
  float A = dot(rd.xy, rd.xy), Bq = dot(ro.xy, rd.xy), C = dot(ro.xy, ro.xy) - ${(R * R).toFixed(3)} * .82, D = Bq * Bq - A * C;
  if (D <= 0. || t1 <= t0) discard;
  D = sqrt(D); if (A > 1e-5) { t0 = max(t0, (-Bq - D) / A); t1 = min(t1, (-Bq + D) / A); } if (t1 <= t0) discard;
  float len = min(t1 - t0, 26.); int N = int(clamp(len * 9., 20., 56.)); float dt = len / float(N);
  float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))) + uT * 7.13);
  vec3 s = vec3(0.); for (int i = 0; i < N; i++) s += emit(ro + rd * (t0 + (float(i) + j) * dt)) * dt;
  gl_FragColor = vec4(s * uB, 0.);
}`
  })
  const m = new Mesh(geo, mat); m.position.set(side * nacX(29.5), nacY(29.5), 29.0 - CG_S); m.rotation.x = -.022; m.frustumCulled = true; m.visible = false; m.renderOrder = 6; m.updateMatrix(); m.name = 'plume'
  return { m, u }
}

// ---------------------------------------------------------------- lamp glows, one instanced draw
function makeFlares() {
  const list = [                                                       // position, colour, world radius, kind (0 nav, 1 strobe, 2 landing, 3 burner L, 4 burner R)
    [B(-8.52, wingTop(8.4, 28.92), 28.88), [1, .05, .03], .34, 0], [B(8.52, wingTop(8.4, 28.92), 28.88), [.05, 1, .30], .34, 0], [B(0, edgeY(32.6) + .16, 32.82), [1, .93, .8], .30, 0],
    [B(0, bodyTop(0, 13.2) + .10, 13.2), [1, .06, .03], 1.0, 1], [B(0, bodyBot(0, 14.6) - .10, 14.6), [1, .06, .03], 1.0, 1],
    [B(-.115, -.75, 10.46), [1, .95, .86], 1.1, 2], [B(.115, -.75, 10.46), [1, .95, .86], 1.1, 2],
    [B(-nacX(29.5), nacY(29.5), 29.9), [1, .50, .24], 2.7, 3], [B(nacX(29.5), nacY(29.5), 29.9), [1, .50, .24], 2.7, 4]]
  const g = new InstancedBufferGeometry(), q = new PlaneGeometry(2, 2); g.index = q.index; g.setAttribute('position', q.attributes.position); g.instanceCount = list.length
  const P = new Float32Array(list.length * 4), C = new Float32Array(list.length * 4)
  list.forEach(([p, c, r, k], i) => { P.set([p.x, p.y, p.z, r], i * 4); C.set([...c, k], i * 4) })
  g.setAttribute('iP', new InstancedBufferAttribute(P, 4)); g.setAttribute('iC', new InstancedBufferAttribute(C, 4))
  const u = { uI: { value: [0, 0, 0, 0, 0] }, uPx: { value: .001 }, uDay: { value: 1 } }
  const mat = new ShaderMaterial({ name: 'habu-flares', uniforms: u, ...additive,
    vertexShader: `${VS[0]}attribute vec4 iP, iC; uniform float uI[5], uPx, uDay; varying vec2 vQ; varying vec3 vC;
void main(){ int k = int(iC.w + .5); float I = uI[k]; vQ = position.xy; vec4 v = modelViewMatrix * vec4(iP.xyz, 1.); float d = length(v.xyz);
  vec3 n = normalize(mat3(modelViewMatrix) * (k == 2 ? vec3(0., -.05, -1.) : k > 2 ? vec3(0., 0., 1.) : vec3(0., 0., 1.))); float face = dot(n, -v.xyz / d);
  float w = k == 2 ? pow(max(face, 0.), 6.) : k > 2 ? smoothstep(-.35, .7, face) : 1.;
  float r0 = iP.w * (k > 2 ? 1. : mix(1., k == 1 ? .28 : .5, uDay)), r = max(r0, d * uPx * (k > 2 ? 0. : 4.)); vC = iC.rgb * I * w * (k > 2 ? 1. : min(1., pow(r0 / r, 1.2) * 2.));
  v.xyz -= v.xyz / d * (k > 2 ? .4 : .25); v.xy += position.xy * r; gl_Position = I * w < 1e-4 ? vec4(2., 2., 2., 1.) : projectionMatrix * v; ${VS[1]} }`,
    fragmentShader: `${FS[0]}varying vec2 vQ; varying vec3 vC; void main(){${FS[1]} float r = length(vQ); if (r > 1.) discard; float f = 1. - r; float a = (.007 / (r * r + .004) + .03) * f * f * f; gl_FragColor = vec4(vC * a, 0.); }` })
  const m = new Mesh(g, mat); m.frustumCulled = false; m.renderOrder = 7; m.name = 'flares'; return { m, u }
}

// ---------------------------------------------------------------- particles (world space): tyre smoke, unstart puff, fuel drips and their splashes
const NP = 640
function makeParticles() {
  const g = new InstancedBufferGeometry(), q = new PlaneGeometry(2, 2); g.index = q.index; g.setAttribute('position', q.attributes.position); g.instanceCount = NP
  const mk = () => { const a = new InstancedBufferAttribute(new Float32Array(NP * 4), 4); a.setUsage(DynamicDrawUsage); return a }
  const a = mk(), b = mk(), c = mk(); g.setAttribute('iA', a); g.setAttribute('iB', b); g.setAttribute('iC', c)   // A: pos, birth  B: vel, life  C: size0, size1, kind, seed
  for (let i = 0; i < NP; i++) { a.array[i * 4 + 3] = -1e6; b.array[i * 4 + 3] = 1 }
  const u = { ...lightingUniforms, uT: { value: 0 }, uUp: { value: new Vector3(0, 1, 0) }, uWind: { value: new Vector3() } }
  const mat = new ShaderMaterial({ name: 'habu-particles', uniforms: u, ...premul,
    vertexShader: `${VS[0]}attribute vec4 iA, iB, iC; uniform float uT; uniform vec3 uUp, uWind; varying vec2 vQ; varying vec4 vK; varying vec3 vW;
void main(){ float age = uT - iA.w, t = age / iB.w, kind = iC.z; vQ = position.xy; vK = vec4(t, kind, iC.w, age);
  if (t < 0. || t > 1.) { gl_Position = vec4(2., 2., 2., 1.); return; }
  float drag = kind < 1.5 ? 2.2 : 0.; vec3 p = iA.xyz + iB.xyz * (drag > 0. ? (1. - exp(-drag * age)) / drag : age);
  if (kind < 1.5) p += uUp * (.55 * age * min(age, 2.)) + uWind * max(age - .3, 0.); else if (kind < 2.5) p -= uUp * 4.905 * age * age;
  float s = mix(iC.x, iC.y, kind < 1.5 ? 1. - exp(-3. * t) : kind < 2.5 ? 0. : sqrt(min(t * 12., 1.)));
  vec4 v;
  if (kind > 2.5) { vec3 e = normalize(cross(uUp, vec3(.31, .87, .39))), f = cross(uUp, e); vec3 w = p + (e * position.x + f * position.y) * s; v = modelViewMatrix * vec4(w, 1.); }
  else { v = modelViewMatrix * vec4(p, 1.); float a = iC.w * 6.28 + age * (iC.w - .5) * .8; vec2 k = mat2(cos(a), sin(a), -sin(a), cos(a)) * position.xy;
    if (kind > 1.5) { vec3 d = normalize(mat3(modelViewMatrix) * uUp); k = position.x * vec2(d.y, -d.x) + position.y * d.xy * (1.6 + age * 9.); } v.xy += k * s; }
  vW = (modelMatrix * vec4(p, 1.)).xyz; gl_Position = projectionMatrix * v; ${VS[1]} }`,
    fragmentShader: `${FS[0]}${NOISE}${LIGHTING_PARS_GLSL}
varying vec2 vQ; varying vec4 vK; varying vec3 vW; uniform vec3 uUp;
void main(){${FS[1]} float r = length(vQ); if (r > 1.) discard; float t = vK.x, k = vK.y; vec3 sky, L = skySunIrradiance(vW, normalize(uUp + uSunDirWorld * .8), sky); vec3 E = L * .75 + sky; vec3 col; float a;
  if (k < 1.5) { float n = fb3(vec3(vQ * 1.7, vK.z * 31. + vK.w * .35)); a = smoothstep(1., .15, r + (n - .5) * 1.1) * pow(1. - t, 1.5) * smoothstep(0., .04, t);
    a *= k < .5 ? .30 : .42; vec3 alb = k < .5 ? vec3(.62, .63, .66) : mix(vec3(.50, .47, .44), vec3(.85), smoothstep(0., .35, t)); col = alb * E * .3183 * (.75 + .5 * n);
    if (k > .5) col += vec3(1., .42, .12) * .9 * exp(-t * 30.) * smoothstep(.8, 0., r); }
  else if (k < 2.5) { a = smoothstep(1., .3, r) * .5; col = E * .10 + sky * .2; }
  else { a = smoothstep(1., .72, r + .22 * vn3(vec3(vQ * 3., vK.z * 40.))) * .20 * (1. - smoothstep(.4, 1., t)); col = E * .012 + sky * .05; }
  gl_FragColor = vec4(col * a, a); }` })
  const m = new Mesh(g, mat); m.frustumCulled = false; m.renderOrder = 4; m.name = 'particles'; m.visible = false
  const P = { m, u, i: 0, anchor: new Vector3(), last: -1e9, dirty: false,
    // positions/velocities are ECEF doubles
    emit(pos, vel, life, s0, s1, kind, delay = 0) {
      const now = u.uT.value
      if (now > P.last + 1 || pos.distanceToSquared(P.anchor) > 4e8) { P.anchor.copy(pos); for (let i = 0; i < NP; i++) a.array[i * 4 + 3] = -1e6 }
      const o = P.i * 4; P.i = (P.i + 1) % NP
      a.array[o] = pos.x - P.anchor.x; a.array[o + 1] = pos.y - P.anchor.y; a.array[o + 2] = pos.z - P.anchor.z; a.array[o + 3] = now + delay
      b.array[o] = vel.x; b.array[o + 1] = vel.y; b.array[o + 2] = vel.z; b.array[o + 3] = life
      c.array[o] = s0; c.array[o + 1] = s1; c.array[o + 2] = kind; c.array[o + 3] = Math.random(); P.last = Math.max(P.last, now + delay + life); P.dirty = true
    },
    flush(world, now) { m.visible = now < P.last; if (P.dirty) { a.needsUpdate = b.needsUpdate = c.needsUpdate = true; P.dirty = false } world.toWorld(P.anchor, m.position) }
  }
  return P
}

// ---------------------------------------------------------------- contrails: two ring-buffered ribbons in ECEF
const NC = 720
function makeContrail() {
  const V = NC * 2 * 2, g = new BufferGeometry(), pos = new BufferAttribute(new Float32Array(V * 3), 3), dir = new BufferAttribute(new Float32Array(V * 3), 3), aux = new BufferAttribute(new Float32Array(V * 4), 4)
  for (const x of [pos, dir, aux]) x.setUsage(DynamicDrawUsage)
  g.setAttribute('position', pos); g.setAttribute('aDir', dir); g.setAttribute('aAux', aux)         // aux: birth, side, metres along, strength
  const I = []; for (let t = 0; t < 2; t++) for (let i = 0; i < NC; i++) { const a = (t * NC + i) * 2, b = (t * NC + (i + 1) % NC) * 2; I.push(a, a + 1, b, b, a + 1, b + 1) } g.setIndex(I)
  const u = { ...lightingUniforms, uT: { value: 0 }, uUp: { value: new Vector3(0, 1, 0) } }
  const mat = new ShaderMaterial({ name: 'habu-contrail', uniforms: u, side: DoubleSide, ...premul,
    vertexShader: `${VS[0]}attribute vec3 aDir; attribute vec4 aAux; uniform float uT; uniform vec3 uUp; varying vec4 vA; varying vec3 vW; varying float vD;
void main(){ float age = max(uT - aAux.x, 0.); float w = 1.1 + 2.6 * sqrt(age) + .16 * age; vec3 p = position - uUp * (4. * (1. - exp(-age * .12)));
  vec3 wp = (modelMatrix * vec4(p, 1.)).xyz, c = cameraPosition - wp; vec3 s = cross(aDir, c); float l = length(s); s = l > 1e-3 ? s / l : vec3(0.);
  wp += s * aAux.y * w; vA = vec4(age, aAux.y, aAux.z, aAux.w); vW = wp; vD = length(c); gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.); ${VS[1]} }`,
    fragmentShader: `${FS[0]}${NOISE}${LIGHTING_PARS_GLSL}
varying vec4 vA; varying vec3 vW; varying float vD; uniform vec3 uUp;
void main(){${FS[1]} float age = vA.x, y = vA.y; float w = 1.1 + 2.6 * sqrt(age), ax = vA.z / 5.5 + y * .7, n = mix(fb3(vec3(ax, y * 1.9, age * .05)), fb3(vec3(ax * .31, y * 2.3, 5.)), smoothstep(1., 9., age)), lump = fb3(vec3(vA.z * .021, y * .8, 3.));
  float e = 1. - y * y; float a = smoothstep(.0, .75, e - (n - .35) * .95 * smoothstep(.2, 3., age)); a *= smoothstep(.035, .16, age) * exp(-age / 26.) * (1. - smoothstep(48., 70., age)) * vA.w * (.75 + .5 * lump) * .92;
  a *= smoothstep(3., 60., vD); if (a < .002) discard;
  vec3 sky, L = skySunIrradiance(vW, uSunDirWorld, sky); float mu = dot(normalize(vW - cameraPosition), uSunDirWorld);
  vec3 col = (L * (.62 + .5 * pow(max(mu, 0.), 6.) + .2 * (n - .4)) + sky * 1.3) * .3183 * .95; gl_FragColor = vec4(col * a, a); }` })
  const m = new Mesh(g, mat); m.frustumCulled = false; m.renderOrder = 3; m.name = 'contrail'; m.visible = false
  const anchor = new Vector3(), last = new Vector3(), tail = [new Vector3(), new Vector3()]
  let head = 0, live = false, dist = 0, newest = -1e9, primed = false
  const write = (t, i, p, d, birth, along, k) => { for (let s = 0; s < 2; s++) { const v = (t * NC + i) * 2 + s; pos.setXYZ(v, p.x - anchor.x, p.y - anchor.y, p.z - anchor.z); dir.setXYZ(v, d.x, d.y, d.z); aux.setXYZW(v, birth, s ? 1 : -1, along, k) } }
  return { m, u,
    update(st, ctx, k, nozzles, now) {
      u.uT.value = now
      if (k > .01 || now - newest < 72) {
        if (!primed || last.distanceToSquared(st.position) > 9e6) { anchor.copy(st.position); aux.array.fill(0); pos.array.fill(0); primed = true; last.copy(st.position); live = false }   // start, or a teleport
        else if (anchor.distanceToSquared(st.position) > 6.4e9) {                    // keep float32 offsets small on very long trails
          E3.copy(st.position).sub(anchor); for (let i = 0; i < V; i++) pos.setXYZ(i, pos.getX(i) - E3.x, pos.getY(i) - E3.y, pos.getZ(i) - E3.z); anchor.copy(st.position); pos.clearUpdateRanges()
        }
        E1.copy(st.velocity); const v = E1.length(); if (v > 1) E1.multiplyScalar(1 / v); else E1.set(0, 0, 1)
        const step = Math.max(14, v * 70 / NC), moved = last.distanceTo(st.position)
        if (moved > step) { dist += moved; head = (head + 1) % NC; last.copy(st.position); if (k > .01) newest = now; live = true }
        const nx = (head + 1) % NC
        for (let t = 0; t < 2; t++) { E2.copy(nozzles[t]).applyQuaternion(st.quaternion).add(st.position); write(t, head, E2, E1, now, dist + (moved > step ? 0 : moved), k); write(t, nx, E2, E1, now, dist, 0) }
        pos.needsUpdate = dir.needsUpdate = aux.needsUpdate = true
      }
      m.visible = live && now - newest < 72; if (m.visible) ctx.world.toWorld(anchor, m.position)
    } }
}

// ---------------------------------------------------------------- transonic vapour: shock-terminated condensation shells
function makeVapour() {
  const v = [], ix = [], rings = 30, seg = 72
  const shell = (s0, s1, y, r0, r1, ey, pw, id) => { const b = v.length / 8; for (let i = 0; i <= rings; i++) for (let j = 0; j <= seg; j++) { const t = i / rings, a = j / seg * Math.PI * 2, r = r0 + (r1 - r0) * Math.pow(t, pw); v.push(Math.cos(a) * r, y + Math.sin(a) * r * ey, s0 + (s1 - s0) * t - CG_S, Math.cos(a) * ey, Math.sin(a), t, a, id) }
    for (let i = 0; i < rings; i++) for (let j = 0; j < seg; j++) { const a = b + i * (seg + 1) + j, c = a + seg + 1; ix.push(a, c, a + 1, a + 1, c, c + 1) } }
  shell(17.6, 27.4, .1, 1.2, 9.4, .50, .72, 0); shell(18.6, 27.2, .1, 1.3, 7.9, .44, .8, 1); shell(24.5, 31.4, .5, 2.6, 7.2, .5, .75, 3)
  const g = new BufferGeometry(), F = new Float32Array(v), n = v.length / 8, P = new Float32Array(n * 3), N = new Float32Array(n * 3), A = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) { P.set(F.subarray(i * 8, i * 8 + 3), i * 3); const l = Math.hypot(F[i * 8 + 3], F[i * 8 + 4]); N.set([F[i * 8 + 3] / l, F[i * 8 + 4] / l, 0], i * 3); A.set(F.subarray(i * 8 + 5, i * 8 + 8), i * 3) }
  g.setAttribute('position', new BufferAttribute(P, 3)); g.setAttribute('normal', new BufferAttribute(N, 3)); g.setAttribute('aV', new BufferAttribute(A, 3)); g.setIndex(ix)
  const u = { ...lightingUniforms, uT: { value: 0 }, uK: { value: 0 } }
  const mat = new ShaderMaterial({ name: 'habu-vapour', uniforms: u, side: DoubleSide, ...premul,
    vertexShader: `${VS[0]}attribute vec3 aV; varying vec3 vV, vN, vW, vL; void main(){ vV = aV; vL = position; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; ${VS[1]} }`,
    fragmentShader: `${FS[0]}${NOISE}${LIGHTING_PARS_GLSL}
varying vec3 vV, vN, vW, vL; uniform float uT, uK;
void main(){${FS[1]} float t = vV.x, id = vV.z; vec3 q = vec3(vL.xy * .55, vL.z * .32 - uT * 9.) + id * 9.; float n = fb3(q), m = vn3(vec3(vL.xy * .9, uT * 2.6 + id * 4.));
  float edge = .955 + .03 * (m - .5) + .03 * (n - .5); float a = smoothstep(.22, .92, t) * (1. - smoothstep(edge - .06, edge, t));
  a *= smoothstep(.36, .86, n + .26 * t) * (.45 + .6 * m); vec3 V = normalize(cameraPosition - vW); float rim = abs(dot(V, normalize(cross(dFdx(vW), dFdy(vW))))); a *= smoothstep(.02, mix(.85, .5, smoothstep(.35, 1., t)), rim);
  a = clamp(a * uK * (id < .5 ? .60 : id < 1.5 ? .34 : id < 2.5 ? .13 : .20), 0., .9); if (a < .003) discard;
  vec3 sky, L = skySunIrradiance(vW, normalize(vN + uSunDirWorld * 1.4), sky); float mu = max(dot(-V, uSunDirWorld), 0.); vec3 col = (L * (.8 + .7 * pow(mu, 5.)) + sky * 1.2) * .3183; gl_FragColor = vec4(col * a, a); }` })
  const m = new Mesh(g, mat); m.frustumCulled = false; m.renderOrder = 8; m.visible = false; m.name = 'vapour'; return { m, u }
}

// ---------------------------------------------------------------- vortices: camera-facing cores off the chines and wingtips
function makeVortices() {
  const S = 40, src = [[1.50, .02, 6.6, .10, 0, 24], [1.95, .02, 16.6, .14, 0, 22], [8.46, .02, 29.1, .06, 1, 38]], P = [], A = [], C = [], I = []
  for (const k of [-1, 1]) src.forEach(([x, y, s, r, id, len], e) => { const b = P.length / 3; for (let i = 0; i <= S; i++) { const t = i / S, z = s + len * t; for (const q of [-1, 1]) { P.push(k * x, y, z - CG_S); A.push(t, q, r, id); C.push(k, e * 3.1 + k) } if (i) { const a = b + i * 2; I.push(a - 2, a - 1, a, a, a - 1, a + 1) } } })
  const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(P), 3)); g.setAttribute('aA', new BufferAttribute(new Float32Array(A), 4)); g.setAttribute('aC', new BufferAttribute(new Float32Array(C), 2)); g.setIndex(I)
  const u = { ...lightingUniforms, uT: { value: 0 }, uK: { value: 0 }, uAoa: { value: 0 } }
  const mat = new ShaderMaterial({ name: 'habu-vortex', uniforms: u, side: DoubleSide, ...premul,
    vertexShader: `${VS[0]}attribute vec4 aA; attribute vec2 aC; uniform float uT, uAoa; varying vec3 vV; varying vec3 vW;
void main(){ vec3 p = position; float t = aA.x; float L = p.z; p.y += (aA.w < .5 ? .40 * sqrt(t) : 0.) + t * t * 24. * sin(uAoa) * .7; p.x += aC.x * (aA.w < .5 ? .5 * t : -.8 * t);
  float ph = L * 1.1 - uT * 30. + aC.y; p.xy += vec2(cos(ph), sin(ph)) * .05 * smoothstep(0., .3, t);
  vec3 s = normalize(cross(vec3(0., .15, 1.), (inverse(modelMatrix) * vec4(cameraPosition, 1.)).xyz - p)); p += s * aA.y * (aA.z + t * (aA.w < .5 ? .42 : .22)); vV = vec3(t, aA.y, aC.y); vW = (modelMatrix * vec4(p, 1.)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.); ${VS[1]} }`,
    fragmentShader: `${FS[0]}${NOISE}${LIGHTING_PARS_GLSL}
varying vec3 vV; varying vec3 vW; uniform float uT, uK;
void main(){${FS[1]} float t = vV.x, y = vV.y, n = fb3(vec3(t * 22. - uT * 6., y * 1.4, vV.z * 5.)); float a = (exp(-y * y * 9.) * .8 + .5 * smoothstep(1., 0., abs(y))) * smoothstep(.0, .05, t) * pow(1. - t, 1.3) * smoothstep(.15, .7, n + .25 * (1. - t)); a = clamp(a * uK * .42, 0., .8); if (a < .003) discard;
  vec3 sky, L = skySunIrradiance(vW, uSunDirWorld, sky); gl_FragColor = vec4((L * .8 + sky) * .3183 * a, a); }` })
  const m = new Mesh(g, mat); m.frustumCulled = false; m.renderOrder = 5; m.visible = false; m.name = 'vortices'; return { m, u }
}

// ---------------------------------------------------------------- 12 m ribbon drag parachute
function makeChute() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 256; const x = c.getContext('2d'); x.fillStyle = '#cfcabd'; x.fillRect(0, 0, 1024, 256)
  for (let i = 0; i < 24; i++) { x.fillStyle = i % 2 ? 'rgba(120,112,98,.16)' : 'rgba(255,255,255,.12)'; x.fillRect(i * 1024 / 24, 0, 1024 / 24, 256); x.fillStyle = 'rgba(70,64,54,.75)'; x.fillRect(i * 1024 / 24 - 1, 0, 2, 256) }
  x.globalCompositeOperation = 'destination-out'; for (let r = 0; r < 15; r++) x.fillRect(0, 14 + r * 16, 1024, 4.5)
  const tx = new CanvasTexture(c); tx.colorSpace = SRGBColorSpace; tx.anisotropy = 4
  const N = 96, H = 18, P = [], T = [], I = []
  for (let i = 0; i <= H; i++) for (let j = 0; j <= N; j++) { P.push(i / H, j / N * Math.PI * 2, 0); T.push(j / N, 1 - i / H) } for (let i = 0; i < H; i++) for (let j = 0; j < N; j++) { const a = i * (N + 1) + j, b = a + N + 1; I.push(a, a + 1, b, b, a + 1, b + 1) }
  const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(P), 3)); g.setAttribute('normal', new BufferAttribute(new Float32Array(P.length), 3)); g.setAttribute('uv', new BufferAttribute(new Float32Array(T), 2)); g.setIndex(I)
  const u = { uOpen: { value: 0 }, uTc: { value: 0 } }, SHAPE = /* glsl */`uniform float uOpen, uTc;
vec3 chuteP(float h, float a){ float o = uOpen, R = mix(.35, 5.3, o * o * (3. - 2. * o)), t = .16 + h * 1.42; float g = 1. - .035 * o * pow(abs(cos(a * 12.)), 2.) * h, w = .06 * sin(uTc * 7. + a * 3.) + .04 * sin(uTc * 11.3 - a * 5.);
  float r = R * sin(t) * g * (1. + w * h), z = mix(4., 24., min(1., o * 1.6)) + (cos(t)) * mix(5.5, 3.1, o); return vec3(r * cos(a), r * sin(a) + z * .135 * o + .3 * sin(uTc * 1.7) * o, z + w * .8); }`   // rides high enough to clear the runway

  const mat = new MeshStandardMaterial({ map: tx, alphaTest: .5, side: DoubleSide, roughness: .9 })
  mat.onBeforeCompile = s => { Object.assign(s.uniforms, u); s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${SHAPE}`)
    .replace('#include <beginnormal_vertex>', 'vec3 cA = chuteP(position.x, position.y), cB = chuteP(position.x + .02, position.y), cC = chuteP(position.x, position.y + .03); vec3 objectNormal = -normalize(cross(cB - cA, cC - cA));').replace('#include <begin_vertex>', 'vec3 transformed = cA;') }
  mat.customProgramCacheKey = () => 'habu-chute'; patchMaterial(mat)
  const m = new Mesh(g, mat); m.frustumCulled = false; m.castShadow = false; m.position.copy(B(0, 1.0, 25.5)); m.visible = false; m.name = 'chute'
  const LP = []; for (let i = 0; i < 24; i++) LP.push(-1, i, 0, 1, i / 24 * Math.PI * 2, 0); const lg = new BufferGeometry(); lg.setAttribute('position', new BufferAttribute(new Float32Array(LP), 3))
  const lm = new ShaderMaterial({ name: 'habu-chute-lines', uniforms: u, vertexShader: `${VS[0]}${SHAPE} void main(){ vec3 p = position.x < 0. ? vec3(0.) : chuteP(1., position.y); gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.); ${VS[1]} }`, fragmentShader: `${FS[0]} void main(){${FS[1]} gl_FragColor = vec4(vec3(.10), 1.); }` })
  const l = new LineSegments(lg, lm); l.frustumCulled = false; m.add(l); return { m, u }
}

export function createEffects({ group }) {
  const root = new Group(); root.name = 'SR-71A effects (world)'
  const plumes = [-1, 1].map(makePlume), fl = makeFlares(), P = makeParticles(), trail = makeContrail(), vap = makeVapour(), vort = makeVortices(), chute = makeChute()
  const nozzles = [-1, 1].map(k => B(k * nacX(29.9), nacY(29.9), 30.2)), intakes = [-1, 1].map(k => B(k * 4.15, .15, 18.2))
  group.add(...plumes.map(p => p.m), fl.m, vap.m, vort.m, chute.m); root.add(trail.m, P.m)
  const lamp = new SpotLight(0xfff2de, 0, 0, .20, .55, 2); lamp.position.copy(B(0, -.75, 10.3)); lamp.target.position.copy(B(0, -7.5, -60)); group.add(lamp, lamp.target); lamp.castShadow = false
  const wheels = [B(0, GEAR.nose.y - GEAR.noseR, GEAR.nose.s), B(-GEAR.main.x, GEAR.main.y - GEAR.mainR, GEAR.main.s), B(GEAR.main.x, GEAR.main.y - GEAR.mainR, GEAR.main.s)], smoke = [0, 0, 0], was = [1, 1, 1], pop = [0, 0]
  const leaks = []; for (let i = 0; i < 16; i++) { const s = 17 + (i * 7.31 % 11), x = ((i * 3.77) % 5.4) - 2.7; leaks.push(B(x, bodyBot(x, s) - .02, s)) }
  const haze = [0, 1].map(() => ({ position: new Vector3(), radius: 2.4, strength: 0 })), hazeAt = [-1, 1].map(k => B(k * nacX(29.5), nacY(29.5), 34)); let hazeFor = null
  let drip = 0, clock = 0, cockpit = false; const pos = new Vector3(), vel = new Vector3(), up = new Vector3(), wind = new Vector3(), east = new Vector3(), north = new Vector3()
  const jit = a => (Math.random() - .5) * 2 * a

  function update(ctx, mu) {
    const st = ctx.state, dt = Math.min(ctx.dt ?? 0, .1), camera = ctx.camera; clock += dt; const now = clock
    up.copy(st.position).normalize(); east.set(-up.y, up.x, 0).normalize(); north.crossVectors(up, east)
    const w = ctx.sky?.windAt?.(st.altitude); w ? wind.copy(east).multiplyScalar(w.east).addScaledVector(north, w.north) : wind.set(0, 0, 0)
    // self-luminous effects follow the camera's exposure part of the way, so burners neither vanish by day nor clip to white at night
    const ad = Math.pow(8.6 / clamp(ctx.sky?.exposure ?? 8.6, 5, 200), .62); mu.uAdapt.value = ad
    if (ctx.sky?.setHeatHaze) { if (hazeFor !== ctx.sky) { hazeFor = ctx.sky; ctx.sky.setHeatHaze(haze) } for (let i = 0; i < 2; i++) { const e = st.engines[i]; haze[i].position.copy(hazeAt[i]).applyMatrix4(group.matrixWorld); haze[i].strength = e.running && !cockpit ? .25 + .5 * e.burner : 0 } }
    // ambient pressure from dynamic pressure would be circular: use the standard atmosphere
    const h = st.altitude, pr = h < 11000 ? Math.pow(1 - 2.25577e-5 * h, 5.2559) : .2234 * Math.exp(-(h - 11000) / 6341.6)
    for (let i = 0; i < 2; i++) {
      const e = st.engines[i], p = plumes[i], b = e.burner * (1 - .85 * e.unstart); p.m.visible = b > .01
      if (p.m.visible) {
        const u = p.u; u.uT.value = now % 97; const ram = sstep(1.2, 3, st.mach)
        u.uCell.value = 1.12 * Math.min(1.62, Math.pow(1 / Math.max(pr, .02), .17)); u.uExpand.value = clamp(.22 * Math.log(1 / Math.max(pr, .01)) * (1 - .55 * ram), 0, .8)
        u.uB.value = (.35 + .65 * b) * Math.min(1, b * 3) * lerp(1, .6, clamp(1 - pr, 0, 1)) * ad
      }
      // unstart: the expelled shock blows a cloud out of the intake
      if (e.unstart > .5 && pop[i] <= 0 && dt > 0) { pop[i] = 2.2; for (let k = 0; k < 24; k++) { pos.copy(intakes[i]); pos.x += jit(.6); pos.y += jit(.6); pos.z += jit(.5); vel.set(jit(16), jit(16), -15 - Math.random() * 40); pos.applyQuaternion(st.quaternion).add(st.position); vel.applyQuaternion(st.quaternion).addScaledVector(st.velocity, .94 - Math.random() * .12); P.emit(pos, vel, .25 + Math.random() * .4, .22, .9 + Math.random() * 1.1, 1) } }
      if (e.unstart < .2) pop[i] = Math.max(0, pop[i] - dt * 3)
    }
    // lamps are lost in sunlight: pinpoints by day, a proper flash after dusk
    const day = sstep(-.10, .12, ctx.sky?.sunElevation ?? .6); mu.uLamp.value = 1 - .8 * day; fl.u.uDay.value = day
    const I = fl.u.uI.value; I[0] = mu.uNav.value * lerp(.22 * ad, .06, day); I[1] = mu.uFlash.value * lerp(1.8 * ad * ad, .22, day); I[2] = mu.uLand.value * lerp(7 * ad * ad, 1.6, day); I[3] = plumes[0].m.visible ? plumes[0].u.uB.value * .28 : 0; I[4] = plumes[1].m.visible ? plumes[1].u.uB.value * .28 : 0
    fl.u.uPx.value = 2 * Math.tan(camera.fov * Math.PI / 360) / (ctx.renderer?.domElement.clientHeight || 900); fl.m.visible = !cockpit
    lamp.intensity = mu.uLand.value * 22
    // tyre smoke: a burst whenever a wheel is spun up from flight
    if (st.gear > .9) for (let i = 0; i < 3; i++) {
      const c = st.gearCompression[i]; if (c > .01 && was[i] <= .01 && st.groundSpeed > 40) smoke[i] = i ? .45 : .2; was[i] = c
      if (smoke[i] > 0 && dt > 0) { smoke[i] -= dt; const n = i ? 5 : 2; for (let k = 0; k < n; k++) { pos.copy(wheels[i]); pos.x += jit(i ? .42 : .2); pos.y += c + .1; pos.z += Math.random() * st.groundSpeed * dt; vel.set(jit(2.4), .6 + Math.random() * 1.6, 0); pos.applyQuaternion(st.quaternion).add(st.position); vel.applyQuaternion(st.quaternion).addScaledVector(st.velocity, .10 + Math.random() * .12); P.emit(pos, vel, 1.8 + Math.random() * 2, .35, 2.6 + Math.random() * 2.4, 0) } }
    }
    // cold tanks weep JP-7 until the skin has grown to temperature
    if (st.onGround && st.skinTemp < 340 && st.groundSpeed < 60 && dt > 0) { drip += dt * 9; while (drip > 1) { drip--; const L = leaks[Math.random() * leaks.length | 0]; pos.copy(L); pos.x += jit(.10); pos.z += jit(.35); pos.applyQuaternion(st.quaternion).add(st.position); const hgt = Math.max(.2, L.y + 1.73), f = Math.sqrt(hgt / 4.905); vel.copy(st.velocity); P.emit(pos, vel, f, .010, .010, 2); pos.addScaledVector(up, -hgt + .012).addScaledVector(st.velocity, f); vel.set(0, 0, 0); P.emit(pos, vel, 26, .02, .05 + Math.random() * .09, 3, f) } }
    P.u.uT.value = now; P.u.uUp.value.copy(up); P.u.uWind.value.copy(wind); P.flush(ctx.world, now)
    // contrails: cold air, engines burning, not in the dry stratosphere above ~16 km
    const run = (st.engines[0].running ? .5 : 0) + (st.engines[1].running ? .5 : 0), ck = st.onGround ? 0 : run * sstep(236, 228, st.oat) * sstep(7600, 8600, h) * sstep(17000, 14500, h) * sstep(60, 120, st.tas)
    trail.u.uUp.value.copy(up); trail.update(st, ctx, ck, nozzles, now)
    // condensation
    const humid = sstep(5200, 1800, h) * sstep(262, 278, st.oat), g = Math.max(0, st.gLoad - 1)
    const vk = Math.exp(-(((st.mach - .985) / .032) ** 2)) * humid; vap.m.visible = vk > .02 && !cockpit; vap.u.uK.value = vk; vap.u.uT.value = now % 311
    const xk = Math.max(sstep(9, 15, st.alpha), sstep(2.2, 4.2, g + 1) * .9) * sstep(6500, 2500, h) * sstep(70, 120, st.tas); vort.m.visible = xk > .02; vort.u.uK.value = xk; vort.u.uAoa.value = st.alpha * Math.PI / 180; vort.u.uT.value = now % 311
    chute.m.visible = st.chute > .12; chute.u.uOpen.value = sstep(.15, 1, st.chute); chute.u.uTc.value = now % 311
  }
  const lerp = (a, b, t) => a + (b - a) * t
  return { group: root, update, setCockpitView(v) { cockpit = v }, nozzles }
}
