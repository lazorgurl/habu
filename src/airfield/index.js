// Airfields: Groom Lake in detail, the other Blackbird bases from the same builder.
// Map data (c) OpenStreetMap contributors, ODbL. Elevations: Terrain Tiles on AWS (USGS 3DEP and others).
import { Group, Vector3 } from 'three'
import { createFrame } from './frame.js'
import { sharedTextures } from './textures.js'
import { buildGround } from './ground.js'
import { createGroundMaterial, lightmapUniforms } from './groundMaterial.js'
import { buildStructures } from './structures.js'
import { createLights } from './lights.js'
import { buildSpawns } from './spawns.js'
import groom from './data/groom.json'
import beale from './data/beale.json'
import palmdale from './data/palmdale.json'
import edwards from './data/edwards.json'
import kadena from './data/kadena.json'
import mildenhall from './data/mildenhall.json'
import eielson from './data/eielson.json'

export const ATTRIBUTION = '© OpenStreetMap contributors (ODbL); elevation: Terrain Tiles, Mapzen/AWS, USGS 3DEP'
const DATA = [groom, beale, palmdale, edwards, kadena, mildenhall, eielson]
const ICAO = { groom: 'KXTA', beale: 'KBAB', palmdale: 'KPMD', edwards: 'KEDW', kadena: 'RODN', mildenhall: 'EGUN', eielson: 'PAEI' }
const SOIL = { groom: [0.468, 0.402, 0.284], beale: [0.27, 0.225, 0.13], palmdale: [0.36, 0.28, 0.19], edwards: [0.42, 0.34, 0.25], kadena: [0.17, 0.19, 0.085], mildenhall: [0.14, 0.165, 0.065], eielson: [0.21, 0.20, 0.135] }
const RANGE = 80000

const mulberry = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }

class Field {
  constructor(data, { world, globe, renderer }) {
    Object.assign(this, { data, world, renderer, id: data.id })
    this.frame = createFrame(data, !!globe?.supportsFlattenPlane)
    this.group = new Group(); this.group.name = `airfield-${data.id}`; this.group.visible = false
    this.group.quaternion.copy(this.frame.quaternion)
    this.group.position.copy(world.toWorld(this.frame.anchor))
    this.ready = false; this.steps = null; this.parts = []
    data.flat.forEach((f, i) => globe?.addFlatten?.({
      polygon: f.poly, blend: f.blend, height: i ? f.h : this.frame.h0,
      ...(!i && globe.supportsFlattenPlane ? { plane: this.frame.plane } : {})
    }))
  }
  // One step per frame keeps the build out of the frame budget when a field comes into range at speed.
  *build() {
    const { data, frame, renderer } = this, rng = mulberry(data.id.length * 977 + 5)
    const tex = sharedTextures(renderer); yield
    const lm = this.lm = lightmapUniforms()
    const structures = buildStructures({ data, frame, rng, tex, lm, renderer })
    let r; while (!(r = structures.next()).done) yield
    const built = r.value
    const ground = buildGround(data, frame, rng); yield
    built.ground?.(ground)
    this.group.add(ground.mesh(createGroundMaterial(tex, SOIL[data.id], lm))); yield
    for (const o of built.objects) this.group.add(o)
    this.parts.push(...built.parts)
    yield
    const lights = createLights({ data, frame, rng, lm, floods: built.floods, streets: built.streets, beacon: built.beacon, obstruction: built.obstruction })
    for (const o of lights.objects) this.group.add(o)
    this.parts.push(lights)
    this.group.traverse(o => { if (o !== this.group) { o.matrixAutoUpdate = !!o.userData.moves; o.updateMatrix() } })
  }
  advance(all) {
    if (this.ready) return
    this.steps ??= this.build()
    do { if (this.steps.next().done) { this.ready = true; this.group.visible = true; break } } while (all)
  }
}

export function createAirfields({ world, globe, renderer }) {
  const group = new Group(); group.name = 'airfields'
  const fields = DATA.map(d => new Field(d, { world, globe, renderer }))
  const byId = Object.fromEntries(fields.map(f => [f.id, f]))
  const runways = []
  for (const f of fields) {
    group.add(f.group)
    for (const r of f.data.runways) {
      if (r.closed) continue
      const dE = r.b[0] - r.a[0], dN = r.b[1] - r.a[1], length = Math.hypot(dE, dN)
      const lat = (r.lla[0] + r.llb[0]) / 2, lon = (r.lla[1] + r.llb[1]) / 2, salt = r.surface === 'salt'
      const ends = [[r.lla, r.llb], [r.llb, r.lla]]
      r.ids.forEach((name, i) => {
        const [t, o] = ends[i]
        const h = (Math.atan2((o[1] - t[1]) * Math.cos(lat * Math.PI / 180) * 1.00336, (o[0] - t[0]) * (1 - 0.00336 * Math.cos(2 * lat * Math.PI / 180))) * 180 / Math.PI + 360) % 360
        const wgs = headingTrue(t, o) ?? h
        runways.push({
          id: `${ICAO[f.id]}-${name}`, airport: ICAO[f.id], airportName: f.data.name, field: f.id, name, designator: name, lat, lon, heading: wgs, length, width: r.width,
          elevation: salt ? f.data.flat[1].h : f.frame.planeHeight(t[0], t[1]), surface: r.surface, lit: !!r.lights, threshold: { lat: t[0], lon: t[1] }
        })
      })
    }
  }
  const heightAt = (id, lat, lon) => byId[id].frame.planeHeight(lat, lon)
  const spawns = buildSpawns(runways, { heightAt, ramp: rampSpot(byId.groom) })

  const place = () => { for (const f of fields) world.toWorld(f.frame.anchor, f.group.position) }
  world.onRebase?.(place)
  const cam = new Vector3(), rel = new Vector3()
  const env = { night: 0, camera: rel, time: 0, dt: 0, windE: 0, windN: 0, pixel: 1, vis: 1 }

  function update(ctx) {
    world.toECEF(ctx.camera.position, cam)
    const sky = ctx.sky, el = sky?.sunElevation ?? 0.6
    // lamps come on through dusk, and by day in poor visibility
    const murk = Math.min(1, Math.max(0, ((sky?.weather?.cur ?? sky?.weather?.preset ?? sky?.weather)?.haze ?? 0) - 0.03) / 0.04)
    env.night = 1 - Math.min(1, Math.max(0, (el + 0.055) / 0.11)); env.murk = murk
    env.time = ctx.time ?? 0; env.dt = ctx.dt ?? 0; env.sky = sky
    const size = ctx.renderer?.domElement?.height ?? 900
    env.pixel = 2 * Math.tan((ctx.camera.fov ?? 50) * Math.PI / 360) / (sky?.h || size); env.height = size
    env.lamp = 0.9 / Math.max(1, sky?.exposure ?? 10) // lamp radiance is authored display-referred: the eye adapts far less than a camera would
    const w = sky?.windAt?.(1400); env.windE = w?.east ?? 3; env.windN = w?.north ?? 1
    let stepped = false
    for (const f of fields) {
      const d = cam.distanceTo(f.frame.anchor)
      if (d > RANGE) { f.group.visible = false; continue }
      if (!f.ready && (d < 16000 || !stepped)) { f.advance(d < 16000); stepped = true }
      if (!f.ready) continue
      f.group.visible = true
      world.toWorld(f.frame.anchor, f.group.position)
      rel.copy(cam).sub(f.frame.anchor).applyQuaternion(f.frame.inverse)
      env.distance = d
      for (const p of f.parts) p.update(env)
      f.lm.night.value = env.night; f.lm.lamp.value = env.lamp
    }
  }
  return { group, update, runways, spawns, fields: byId, attribution: ATTRIBUTION }
}

function headingTrue(a, b) {
  const D = Math.PI / 180, e2 = 6.69437999014e-3, m = (a[0] + b[0]) / 2 * D, W = 1 - e2 * Math.sin(m) ** 2
  const n = (b[0] - a[0]) * (1 - e2) / W ** 1.5, e = (b[1] - a[1]) * Math.cos(m) / Math.sqrt(W)
  return (Math.atan2(e, n) / D + 360) % 360
}
function rampSpot(f) {
  const h = f.data.bld.find(b => b.open), c = Math.cos(h.a), s = Math.sin(h.a), off = -h.w / 2 + h.w / h.bays * 1.5 // second bay from the west
  const e = h.x + c * off - s * (h.d / 2 + 21), n = h.y + s * off + c * (h.d / 2 + 21), p = f.frame.toLatLon(e, n)
  return { lat: p.lat, lon: p.lon, altitude: f.frame.planeHeight(p.lat, p.lon), heading: (450 - h.a * 180 / Math.PI) % 360 }
}
