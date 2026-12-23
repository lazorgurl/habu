// SR-71A: geometry, materials, animation and effects. See CONTRACTS.md for the public API.
import { Bone, DynamicDrawUsage, Group, Quaternion, Skeleton, SkinnedMesh, Sphere, Vector3 } from 'three'
import { buildAirframe, contactPoints, createRig, GEAR, PETALS } from './airframe.js'
import { bakeAtlas } from './textures.js'
import { createMaterials, uniforms } from './materials.js'
import { CG_S, clamp, NAC, nacX, nacY } from './shape.js'
import { createEffects } from './effects.js'

const DEG = Math.PI / 180, X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1)
const sst = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }

export function createAircraft({ renderer, atlasSize = 4096 }) {
  const T0 = performance.now()
  const group = new Group(); group.name = 'SR-71A'
  const rig = createRig(), air = buildAirframe(rig), T1 = performance.now()
  const mats = createMaterials(bakeAtlas(renderer, Math.min(atlasSize, renderer.capabilities.maxTextureSize))), T2 = performance.now()
  // Bones live in their own root at the identity, so bone matrices stay in body space: no float32 jitter far from the world origin.
  rig.root.updateMatrixWorld(true)
  const skeleton = new Skeleton(rig.bones), sphere = new Sphere(new Vector3(0, .5, -4.5), 18.5)
  const mesh = (batch, mat, params) => {
    const m = new SkinnedMesh(batch.build(params), mat); m.bindMode = 'detached'; m.bind(skeleton, m.matrixWorld.clone().identity())
    m.geometry.boundingSphere = sphere; m.boundingSphere = sphere; m.computeBoundingSphere = () => {}; group.add(m); return m
  }
  const paint = mesh(air.paint, mats.paint, false), parts = mesh(air.parts, mats.parts, true), glass = mesh(air.glass, mats.glass, false)
  for (const m of [paint, parts]) m.castShadow = m.receiveShadow = true
  glass.receiveShadow = false; glass.renderOrder = 2
  const by = rig.by, effects = createEffects({ group, renderer }), stats = { geometryMs: T1 - T0, atlasMs: T2 - T1, totalMs: performance.now() - T0, triangles: (paint.geometry.index.count + parts.geometry.index.count + glass.geometry.index.count) / 3 }

  let cockpit = false, spin = 0, petalState = [-1, -1]
  const q = new Quaternion(), a = new Vector3(), b = new Vector3(), d = new Vector3()
  const rot = (n, axis, ang) => by[n].quaternion.setFromAxisAngle(axis, ang)
  // unit brace modelled along -Y from its pivot: aim it at a body-space point and stretch
  const aim = (n, to) => { const o = by[n]; d.copy(to).sub(o.userData.pivot); const l = d.length(); o.quaternion.setFromUnitVectors(a.set(0, -1, 0), d.multiplyScalar(1 / l)); o.scale.set(1, l, 1) }
  const legPoint = (n, x, y, z, out) => out.set(x, y, z).sub(by[n].userData.pivot).applyQuaternion(by[n].quaternion).add(by[n].userData.pivot)

  function pose(st, dt, time) {
    // flight controls: + elevon = trailing edge up, + rudder = nose right (fin trailing edge to the right)
    const el = -st.elevon.left * 24 * DEG, er = -st.elevon.right * 24 * DEG
    rot('elevonInL', by.elevonInL.userData.axis, el); rot('elevonOutL', by.elevonOutL.userData.axis, el); rot('elevonInR', by.elevonInR.userData.axis, er); rot('elevonOutR', by.elevonOutR.userData.axis, er)
    rot('rudderL', by.rudderL.userData.axis, st.rudder * 20 * DEG); rot('rudderR', by.rudderR.userData.axis, st.rudder * 20 * DEG)
    for (let i = 0; i < 2; i++) {
      const e = st.engines[i], s = i ? 'R' : 'L', o = by['spike' + s]                  // engines: [left, right]
      o.position.copy(o.userData.rest).addScaledVector(o.userData.dir, .66 * e.spike)
      // ejector flaps: closed at low nozzle pressure, blown open by the burner and by ram pressure
      const open = clamp(Math.max(e.burner * .95, sst(1.1, 2.8, st.mach)) + (e.n1 ?? 0) * .12, 0, 1), k = i ? 1 : 0
      if (Math.abs(open - petalState[k]) > .002) { petalState[k] = open; for (let j = 0; j < PETALS; j++) rot(`petal${s}${j}`, by[`petal${s}${j}`].userData.axis, (1 - open) * 11.5 * DEG * (s === 'L' ? -1 : 1) - .5 * DEG) }
    }
    // canopies hinge at the rear
    rot('canopyF', X, st.canopy * 38 * DEG); rot('canopyR', X, st.canopy * 38 * DEG)
    // landing gear: doors lead, legs follow
    const g = clamp(st.gear, 0, 1), door = sst(0, .3, g), leg = sst(.22, 1, g), c = st.gearCompression
    rot('noseDoorL', Z, -door * 94 * DEG); rot('noseDoorR', Z, door * 94 * DEG)
    rot('mainDoorR', Z, -door * 88 * DEG); rot('mainDoorL', Z, door * 88 * DEG)
    rot('legDoorR', Z, leg * 92 * DEG); rot('legDoorL', Z, -leg * 92 * DEG)
    rot('noseLeg', X, (1 - leg) * 97 * DEG)
    rot('mainLegR', Z, -(1 - leg) * 94 * DEG); rot('mainLegL', Z, (1 - leg) * 94 * DEG)
    spin += st.wheelSpeed * dt * (st.onGround ? 1 : .4)
    const slide = (n, dir, v) => { const o = by[n]; o.position.copy(o.userData.rest).addScaledVector(dir, v) }
    const nd = rig.nose.d, nl = Math.hypot(...nd); slide('noseSlide', a.set(-nd[0] / nl, -nd[1] / nl, -nd[2] / nl), c[0] * nl / -nd[1])
    slide('mainSlideL', Y, c[1] - .40 * (1 - leg)); slide('mainSlideR', Y, c[2] - .40 * (1 - leg))
    const steer = st.onGround ? st.rudder * clamp(1 - st.groundSpeed / 60, .08, 1) * -28 * DEG : 0
    by.noseSlide.quaternion.setFromAxisAngle(Y, steer)
    rot('noseSpin', X, -spin / GEAR.noseR); for (const s of 'LR') rot('mainSpin' + s, X, -spin / GEAR.mainR)
    const show = leg > .02, vis = leg > .004 ? 1 : 1e-5; by.noseLeg.scale.setScalar(vis); by.mainLegL.scale.setScalar(vis); by.mainLegR.scale.setScalar(vis)
    for (const n of ['noseBrace', 'mainBraceL', 'mainBraceR', 'mainDragL', 'mainDragR']) if (!show) by[n].scale.setScalar(1e-5)
    if (show) { const nP = rig.nose.P; aim('noseBrace', legPoint('noseLeg', nP[0] + nd[0] * .46, nP[1] + nd[1] * .46, nP[2] + nd[2] * .46, b))
    for (const [s, k] of [['L', -1], ['R', 1]]) { const p = by['mainLeg' + s].userData.pivot; aim('mainBrace' + s, legPoint('mainLeg' + s, p.x - k * .02, p.y - .70, p.z, b)); aim('mainDrag' + s, legPoint('mainLeg' + s, p.x, p.y - .55, p.z + .05, b)) } }
    // drag chute doors
    const cd = sst(0, .12, st.chute); rot('chuteR', Z, -cd * 105 * DEG); rot('chuteL', Z, cd * 105 * DEG)
    // the pilot's own view: the cockpit module draws the interior, windscreen and canopy
    const h = cockpit ? 1e-5 : 1; for (const n of ['shield', 'canopyF', 'tub']) by[n].scale.setScalar(h)
    rig.root.updateMatrixWorld(true); skeleton.update()
  }

  function update(ctx) {
    const st = ctx.state, dt = ctx.dt ?? 0, time = ctx.time ?? 0
    ctx.world.toWorld(st.position, group.position); group.quaternion.copy(st.quaternion); group.updateMatrixWorld()
    const u = uniforms, L = st.engines[0], R = st.engines[1]
    u.uTime.value = time; u.uSkin.value = st.skinTemp; u.uBurn.value.set(R.burner, L.burner)
    const hot = e => e.running ? clamp((e.egt > 1 ? (e.egt > 1000 ? e.egt - 273 : e.egt) : e.n1 * 700) / 900, 0, 1) : 0; u.uHot.value.set(hot(R), hot(L))
    const f = time % 1.1; u.uFlash.value = st.lights.strobe && (f < .06 || (f > .16 && f < .22)) ? 1 : 0; u.uNav.value = st.lights.nav ? 1 : 0; u.uLand.value = st.lights.landing && st.gear > .8 ? 1 : 0
    pose(st, dt, time)
    effects.update(ctx, u)
  }
  return {
    group, update, cockpitEye: new Vector3(0, .86, 6.02 - CG_S), setCockpitView(v) { cockpit = !!v; glass.visible = !v; effects.setCockpitView?.(!!v) },
    effects: effects.group, contactPoints: contactPoints(), staticCompression: GEAR.staticCompression, stats, materials: mats, rig,
    nozzles: [-1, 1].map(k => new Vector3(k * nacX(29.9), nacY(29.9), 29.9 - CG_S))
  }
}
