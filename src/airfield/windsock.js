// Windsocks: static striped pole-and-frame geometry plus an instanced sock that streams with sky.windAt().
import { BufferAttribute, BufferGeometry, Color, DoubleSide, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3 } from 'three'
import { patchMaterial } from '../sky/lighting.js'

export function createWindsock(frame, spots) {
  const p = [], c = [], ix = [], N = 12, S = 15, or = new Color(0.72, 0.16, 0.015), wh = new Color(0.74, 0.74, 0.70), g = new Color(0.5, 0.5, 0.5)
  // sock along +x from the ring; aX = 0..1 along it for the droop
  const put = (x, y, z, k, col) => { p.push(x, y, z); c.push(col.r, col.g, col.b); a.push(k); return p.length / 3 - 1 }, a = []
  for (let j = 0; j < S; j++) for (let i = 0; i < N; i++) {
    const t0 = i / N * 6.2832, t1 = (i + 1) / N * 6.2832, x0 = j / S, x1 = (j + 1) / S, r = x => 0.46 - 0.24 * x, col = Math.floor(j / 3) % 2 ? wh : or
    const o = put(x0 * 3.7, r(x0) * Math.cos(t0), r(x0) * Math.sin(t0), x0, col); put(x1 * 3.7, r(x1) * Math.cos(t0), r(x1) * Math.sin(t0), x1, col); put(x1 * 3.7, r(x1) * Math.cos(t1), r(x1) * Math.sin(t1), x1, col); put(x0 * 3.7, r(x0) * Math.cos(t1), r(x0) * Math.sin(t1), x0, col)
    ix.push(o, o + 1, o + 2, o, o + 2, o + 3)
  }
  for (let i = 0; i < 8; i++) { const t0 = i / 8 * 6.2832, t1 = (i + 1) / 8 * 6.2832, o = put(0.09 * Math.cos(t0), -6.1, 0.09 * Math.sin(t0), -1, g); put(0.06 * Math.cos(t0), 0.5, 0.06 * Math.sin(t0), -1, g); put(0.06 * Math.cos(t1), 0.5, 0.06 * Math.sin(t1), -1, g); put(0.09 * Math.cos(t1), -6.1, 0.09 * Math.sin(t1), -1, g); ix.push(o, o + 1, o + 2, o, o + 2, o + 3) }
  const geo = new BufferGeometry(); geo.setAttribute('position', new BufferAttribute(new Float32Array(p), 3)); geo.setAttribute('color', new BufferAttribute(new Float32Array(c), 3)); geo.setAttribute('aX', new BufferAttribute(new Float32Array(a), 1)); geo.setIndex(ix); geo.computeVertexNormals()
  const U = { uDroop: { value: 0 }, uT: { value: 0 }, uWind: { value: 0 }, uLampN: { value: 0 } }
  const mat = new MeshStandardMaterial({ vertexColors: true, side: DoubleSide, roughness: 0.85 })
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, U)
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aX; uniform float uDroop, uT, uWind;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
if (aX >= 0.) {
  float ang = -uDroop * (0.35 + 0.65 * aX) + .10 * uWind * sin(uT * 7. - aX * 6. + float(gl_InstanceID)) * aX;
  float x = transformed.x; transformed.x = x * cos(ang) - transformed.y * sin(ang); transformed.y = x * sin(ang) + transformed.y * cos(ang);
  transformed.z += .12 * uWind * aX * sin(uT * 5.3 - aX * 5. + 2. * float(gl_InstanceID)) * 3.7 * .3;
}`)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uLampN;').replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * uLampN * .12;')
  }
  mat.customProgramCacheKey = () => 'airfield-sock'
  const mesh = new InstancedMesh(geo, patchMaterial(mat), spots.length); mesh.castShadow = true; mesh.frustumCulled = false; mesh.name = 'windsocks'
  const M = new Matrix4(), q = new Quaternion(), P = new Vector3(), one = new Vector3(1, 1, 1), Y = new Vector3(0, 1, 0); let last = 99
  return {
    objects: [mesh],
    update(env) {
      const sp = Math.hypot(env.windE, env.windN), gust = 0.85 + 0.15 * Math.sin(env.time * 0.7) * Math.sin(env.time * 0.31)
      U.uT.value = env.time; U.uWind.value = Math.min(1, sp / 7); U.uDroop.value = 1.42 * (1 - Math.min(1, sp * gust / 7.7)) + 0.03; U.uLampN.value = env.night
      const yaw = Math.atan2(env.windN, env.windE) // the sock points where the wind blows to; local x east, z south
      if (Math.abs(yaw - last) > 0.002) { last = yaw; q.setFromAxisAngle(Y, yaw); spots.forEach((s, i) => mesh.setMatrixAt(i, M.compose(P.set(s[0], frame.y(s[0], s[1]) + 6.1, -s[1]), q, one))); mesh.instanceMatrix.needsUpdate = true }
    }
  }
}
