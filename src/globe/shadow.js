// Mountain shadows. A mercator height clipmap around the eye is marched towards the sun; at most one level per frame.
import {
  FloatType, LinearFilter, Mesh, NearestFilter, NoBlending, OrthographicCamera, PlaneGeometry, RedFormat, Scene, ShaderMaterial,
  UnsignedByteType, Vector3, Vector4, WebGLArrayRenderTarget
} from 'three'
import { CIRC, DEG, mercX, mercY } from './mercator.js'

const N = 768, LEVELS = 4
const SPAN = [14e3, 56e3, 224e3, 896e3]     // ground metres across, at the eye's latitude

export const SHADOW_PARS = /* glsl */`
uniform highp sampler2DArray uShTex;
uniform vec4 uShLevel[${LEVELS}];           // mercator centre relative to uShRef xy, half size, valid
uniform float uShOn;
float terrainShadow(vec2 merc){
  if (uShOn < .5) return 1.;
  float v = 1., rem = 1.;
  for (int i = 0; i < ${LEVELS}; i++) {
    vec4 l = uShLevel[i];
    if (l.w < .5) continue;
    vec2 q = (merc - l.xy) / l.z; float e = max(abs(q.x), abs(q.y));
    if (e > .97) continue;
    float w = rem * (1. - smoothstep(.80, .96, e));
    v -= w * (1. - textureLod(uShTex, vec3(q * .5 + .5, float(i)), 0.).r); rem -= w;
    if (rem < .01) break;
  }
  return v;
}`

export function createTerrainShadow({ renderer, sun }) {
  const heights = new WebGLArrayRenderTarget(N, N, LEVELS, { format: RedFormat, type: FloatType, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false })
  const vis = new WebGLArrayRenderTarget(N, N, LEVELS, { format: RedFormat, type: UnsignedByteType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false })
  const levels = SPAN.map(() => ({ cx: 0, cy: 0, half: 1, version: -1, frame: -999, sun: new Vector3(), pending: false, ready: false }))
  const cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1), scene = new Scene()
  scene.matrixWorldAutoUpdate = false
  const rect = { value: new Vector4() }
  const heightMat = new ShaderMaterial({
    uniforms: { uRect: rect }, depthTest: false, depthWrite: false, blending: NoBlending, side: 2,
    vertexShader: 'attribute vec3 aGrid; attribute float aH; uniform vec4 uRect; varying float h; void main(){ h = aH; gl_Position = vec4(uRect.xy + aGrid.xy * uRect.z, 0., 1.); }',
    fragmentShader: 'varying float h; void main(){ gl_FragColor = vec4(h, 0., 0., 1.); }'
  })
  const march = new ShaderMaterial({
    uniforms: { uH: { value: heights.texture }, uL: { value: levels.map(() => new Vector4()) }, uLevel: { value: 0 }, uSun: { value: new Vector3() }, uGeo: { value: new Vector4() }, uStep: { value: 1 } },
    depthTest: false, depthWrite: false, blending: NoBlending,
    vertexShader: 'varying vec2 v; void main(){ v = position.xy; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: /* glsl */`
    precision highp sampler2DArray;
    varying vec2 v; uniform sampler2DArray uH; uniform vec4 uL[${LEVELS}]; uniform int uLevel; uniform vec3 uSun; uniform vec4 uGeo; uniform float uStep;
    const float PI = 3.141592653589793, PI2 = 6.283185307179586;
    float samp(vec2 m, float s){                       // finest level that contains the point, filtered to the step size
      for (int i = uLevel; i < ${LEVELS}; i++) {
        vec4 l = uL[i]; if (l.w < .5) continue;
        vec2 q = (m - l.xy) / l.z; if (max(abs(q.x), abs(q.y)) > .995) continue;
        vec2 p = (q * .5 + .5) * ${N}. - .5, f = fract(p); ivec2 b = ivec2(floor(p)), hi = ivec2(${N - 1});
        #define H(X,Y) texelFetch(uH, ivec3(clamp(b + ivec2(X, Y), ivec2(0), hi), i), 0).r
        return mix(mix(H(0,0), H(1,0), f.x), mix(H(0,1), H(1,1), f.x), f.y);
      }
      return -1e5;
    }
    void main(){
      vec4 L = uL[uLevel]; vec2 m = L.xy + v * L.z;
      float lon = (uGeo.x + m.x) * PI2 - PI, k = PI * (1. - 2. * (uGeo.y + m.y)), lat = atan(sinh(k)), cl = cos(lat), sl = sin(lat);
      vec3 E = vec3(-sin(lon), cos(lon), 0.), U = vec3(cl * cos(lon), cl * sin(lon), sl), Nn = vec3(-sl * cos(lon), -sl * sin(lon), cl);
      float su = dot(uSun, U); vec2 az = vec2(dot(uSun, E), dot(uSun, Nn)); float ah = max(length(az), 1e-4); az /= ah;
      float tanE = su / ah, texel = L.z * 2. / ${N}. * ${CIRC.toFixed(1)} * cl, h0 = samp(m, 0.) + texel * .10 + 2.;
      vec2 dir = vec2(az.x, -az.y) / (${CIRC.toFixed(1)} * cl);
      float vis = 1., s = texel * 1.3;
      float jit = fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(.0671, .00584))));
      s *= 1. + jit * .25;
      for (int i = 0; i < 52; i++) {
        float ray = h0 + s * tanE + s * s / 12742000.;
        if (ray > 9000.) break;
        float d = ray - samp(m + dir * s, s);
        vis = min(vis, .5 + (d + texel * .10) / (s * .012 + texel * .30));
        if (vis <= 0.) break;
        s += max(texel * .9, s * .085);
      }
      gl_FragColor = vec4(clamp(vis, 0., 1.), 0., 0., 1.);
    }`
  })
  const quad = new Mesh(new PlaneGeometry(2, 2), march); quad.frustumCulled = false
  const qs = new Scene(); qs.add(quad)
  const uniforms = { uShTex: { value: vis.texture }, uShLevel: { value: levels.map(() => new Vector4()) }, uShOn: { value: 0 } }
  const ref = { x: 0, y: 0 }                 // all shader-side mercator values are relative to this

  function drawHeights(k, tiles) {
    const L = levels[k]
    renderer.setRenderTarget(heights, k)
    for (const m of scene.children) m.visible = false
    let n = 0
    for (const t of tiles) {
      if (!t.shadowMesh) continue
      const w = 2 ** -t.z, x = (t.x * w - L.cx) / L.half, y = (t.y * w - L.cy) / L.half, s = w / L.half
      if (x > 1 || y > 1 || x + s < -1 || y + s < -1) continue
      t.shadowMesh.visible = true; t.shadowMesh.userData.r.set(x, y, s, 0); n++
    }
    if (n) renderer.render(scene, cam)
    return n
  }

  return {
    uniforms, ref, heightMat, scene,
    mesh(geometry) {
      const m = new Mesh(geometry, heightMat); m.frustumCulled = false; m.matrixAutoUpdate = false; m.visible = false; m.userData.r = new Vector4()
      m.onBeforeRender = () => { rect.value.copy(m.userData.r); heightMat.uniformsNeedUpdate = true }
      scene.add(m); return m
    },
    update(view, tiles, version, frame, up) {
      const el = up.dot(sun)
      uniforms.uShOn.value = el > -0.03 && el < 0.985 && view.h < 4e5 && Math.abs(view.lat) < 80 ? 1 : 0
      if (!uniforms.uShOn.value) return
      const mx = mercX(view.lon), my = mercY(view.lat), c = Math.cos(view.lat * DEG)
      let pick = -1, score = 0
      for (let k = 0; k < LEVELS; k++) {
        if (SPAN[k] < view.h * 0.5) { levels[k].ready = false; continue }
        const L = levels[k], half = SPAN[k] / (2 * CIRC * c), age = frame - L.frame
        const move = L.ready ? Math.max(Math.abs(mx - L.cx), Math.abs(my - L.cy)) / half : 9
        let s = move > 0.12 ? 2 + move * 4 : 0
        if (L.sun.angleTo(sun) > 0.0035) s += 1.5
        if (L.version !== version && age > 25) s += 1
        s *= Math.min(age, 60) / 60 + 0.05
        if (s > score) { score = s; pick = k }
      }
      if (pick >= 0 && score > 0.1) {
        const L = levels[pick], half = SPAN[pick] / (2 * CIRC * c), snap = half * 2 / N
        L.cx = Math.round(mx / snap) * snap; L.cy = Math.round(my / snap) * snap; L.half = half
        L.version = version; L.frame = frame; L.sun.copy(sun)
        const rt = renderer.getRenderTarget(), ac = renderer.autoClear, tm = renderer.toneMapping
        renderer.autoClear = false; renderer.toneMapping = 0
        L.ready = drawHeights(pick, tiles) > 0
        ref.x = mx; ref.y = my
        const u = march.uniforms
        u.uLevel.value = pick; u.uSun.value.copy(sun); u.uGeo.value.set(ref.x, ref.y, 0, 0)
        for (let k = 0; k < LEVELS; k++) u.uL.value[k].set(levels[k].cx - ref.x, levels[k].cy - ref.y, levels[k].half, levels[k].ready ? 1 : 0)
        renderer.setRenderTarget(vis, pick); renderer.render(qs, cam)
        renderer.setRenderTarget(rt); renderer.autoClear = ac; renderer.toneMapping = tm
      }
      ref.x = mx; ref.y = my
      for (let k = 0; k < LEVELS; k++) uniforms.uShLevel.value[k].set(levels[k].cx - ref.x, levels[k].cy - ref.y, levels[k].half, levels[k].ready ? 1 : 0)
    }
  }
}
