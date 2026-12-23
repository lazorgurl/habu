// Camera rig: chase, cockpit, orbit, flyby, wing, belly. All maths in ECEF doubles; the camera object lives in world space.
import { Matrix4, Quaternion, Vector3 } from 'three'
import { ecefToGeodetic, enuBasis, DEG } from './core/geo.js'

export const VIEWS = ['chase', 'cockpit', 'orbit', 'flyby', 'wing', 'tail']
const NAMES = { chase: 'Chase', cockpit: 'Cockpit', orbit: 'Orbit', flyby: 'Flyby', wing: 'Wing', tail: 'Tail' }
const v1 = new Vector3(), v2 = new Vector3(), v3 = new Vector3(), look = new Vector3()
const e = new Vector3(), n = new Vector3(), up = new Vector3()
const m = new Matrix4(), q1 = new Quaternion(), q2 = new Quaternion()
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt))
const geo = {}

export class CameraRig {
  constructor(camera, world, globe) {
    Object.assign(this, { camera, world, globe })
    this.view = 'chase'
    this.position = new Vector3()       // ECEF
    this.yaw = 0; this.pitch = 0; this.zoom = 1
    this.yawT = 0; this.pitchT = 0; this.zoomT = 1
    this.frame = new Quaternion()       // lagged attitude for chase
    this.flybyAnchor = new Vector3(); this.flybyValid = false
    this.shake = 0; this.t = 0; this.fov = 50
    this.aside = 0                      // 0..1, chase boom swung clear of the drag chute
    this.cut = true
    this.cockpitEye = new Vector3(0, 1.35, -9.5)
    this.seat = new Vector3(0, 0.075, 0.03) // seat raised so the runway clears the glare shield on approach
  }
  get name() { return NAMES[this.view] }
  get isCockpit() { return this.view === 'cockpit' }
  set(view) {
    if (!VIEWS.includes(view)) return
    this.view = view; this.cut = true; this.flybyValid = false
    this.yaw = this.yawT = this.pitch = this.pitchT = 0; this.zoom = this.zoomT = 1
  }
  next() { this.set(VIEWS[(VIEWS.indexOf(this.view) + 1) % VIEWS.length]) }
  recenter() { this.yawT = 0; this.pitchT = 0; this.zoomT = 1 }
  // axes -1..1 from held keys
  orbit(x, y, z, dt) {
    this.yawT += x * 95 * dt
    this.pitchT = Math.max(-80, Math.min(80, this.pitchT + y * 65 * dt))
    this.zoomT = Math.max(0.35, Math.min(12, this.zoomT * Math.exp(z * 1.3 * dt)))
  }
  update(state, dt, realDt) {
    const { camera } = this
    this.t += realDt
    this.yaw = damp(this.yaw, this.yawT, 9, realDt)
    this.pitch = damp(this.pitch, this.pitchT, 9, realDt)
    this.zoom = damp(this.zoom, this.zoomT, 7, realDt)
    ecefToGeodetic(state.position, geo)
    enuBasis(geo.lat, geo.lon, e, n, up)
    let fov = 50
    const P = state.position, Q = state.quaternion

    if (this.view === 'cockpit') {
      this.position.copy(this.cockpitEye).add(this.seat).applyQuaternion(Q).add(P)
      q1.setFromAxisAngle(v1.set(0, 1, 0), -this.yaw * DEG)
      q2.setFromAxisAngle(v1.set(1, 0, 0), (this.pitch - 6) * DEG)
      camera.quaternion.copy(Q).multiply(q1).multiply(q2)
      fov = 65 / Math.max(0.6, Math.min(2.5, 1 / this.zoom))
      this.finish(fov, state, realDt, 0.4)
      return
    }
    if (this.view === 'wing' || this.view === 'tail') {
      v1.set(...(this.view === 'wing' ? [-7.4, 2.1, 9.5] : [0, 6.4, 19]))
      this.position.copy(v1).applyQuaternion(Q).add(P)
      q1.setFromAxisAngle(v1.set(0, 1, 0), (this.view === 'wing' ? -14 : 0) * DEG - this.yaw * DEG)
      q2.setFromAxisAngle(v1.set(1, 0, 0), (this.pitch - (this.view === 'wing' ? 5 : 11)) * DEG)
      camera.quaternion.copy(Q).multiply(q1).multiply(q2)
      fov = 62 * Math.min(1.4, this.zoom)
      this.finish(fov, state, realDt, 0.5)
      return
    }
    if (this.view === 'flyby') {
      const speed = Math.max(state.velocity.length(), 1)
      const d = v1.copy(P).sub(this.flybyAnchor).dot(state.velocity) / speed
      if (!this.flybyValid || d > Math.max(260, speed * 1.6)) {
        v2.copy(state.velocity).normalize()
        if (speed < 5) v2.set(0, 0, -1).applyQuaternion(Q)
        v3.crossVectors(v2, up).normalize()
        const side = this.flip = -(this.flip ?? -1)
        this.flybyAnchor.copy(P).addScaledVector(v2, Math.min(speed * 1.5, 1300) + 60)
          .addScaledVector(v3, side * (38 + speed * 0.03)).addScaledVector(up, -4 - Math.min(12, speed * 0.02))
        this.clampGround(this.flybyAnchor, 2.2)
        this.flybyValid = true
      }
      this.position.copy(this.flybyAnchor)
      const dist = v1.copy(P).sub(this.position).length()
      fov = Math.max(5, Math.min(55, 2 * Math.atan(26 / dist) / DEG)) * Math.min(2, this.zoom)
      this.aim(P, up)
      this.finish(fov, state, realDt, 0)
      return
    }

    // chase / orbit share a boom around the aircraft
    const chase = this.view === 'chase'
    const base = chase ? 43 : 52
    if (chase) {
      // follow heading and flight path, only part of the bank, with lag so manoeuvres read
      const k = this.cut ? 1 : 1 - Math.exp(-3.4 * realDt)
      v1.set(0, 0, -1).applyQuaternion(Q)
      v2.copy(state.velocity)
      const sp = v2.length()
      if (sp > 40) v1.lerp(v2.divideScalar(sp), 0.45).normalize()
      v3.set(0, 1, 0).applyQuaternion(Q).lerp(up, 0.62)
      if (v3.lengthSq() < 1e-3) v3.copy(up)
      m.lookAt(v2.set(0, 0, 0), v1, v3)
      q1.setFromRotationMatrix(m)
      this.frame.slerp(q1, k)
    } else {
      v1.set(0, 0, -1).applyQuaternion(Q); v1.addScaledVector(up, -v1.dot(up))
      if (v1.lengthSq() < 1e-4) v1.copy(n)
      m.lookAt(v2.set(0, 0, 0), v1.normalize(), up)
      this.frame.slerp(q1.setFromRotationMatrix(m), this.cut ? 1 : 1 - Math.exp(-2 * realDt))
    }
    this.aside = this.cut ? +(state.chute > 0.1) : damp(this.aside, +(state.chute > 0.1), 2.2, realDt)
    const yaw = (chase ? this.yaw + this.aside * 40 : this.yaw + 145) * DEG
    const pit = Math.max(-85, Math.min(85, this.pitch + (chase ? 11 + this.aside * 5 : 14))) * DEG
    v1.set(-Math.sin(yaw) * Math.cos(pit), Math.sin(pit), Math.cos(yaw) * Math.cos(pit)).multiplyScalar(base * this.zoom)
    v1.applyQuaternion(this.frame)
    this.position.copy(P).add(v1)
    this.clampGround(this.position, 1.6)
    look.set(0, chase ? 2.6 : 0.5, chase ? -4 : 0).applyQuaternion(this.frame).add(P)
    v3.set(0, 1, 0).applyQuaternion(this.frame)
    this.aim(look, v3)
    fov = 48 + Math.min(10, state.mach * 3)
    this.finish(fov, state, realDt, 0.15)
  }
  aim(target, upv) {
    m.lookAt(v1.copy(this.position), target, upv)
    this.camera.quaternion.setFromRotationMatrix(m)
  }
  clampGround(p, clearance) {
    const g = ecefToGeodetic(p, geo)
    const h = Math.max(this.globe.heightAt(g.lat, g.lon) ?? 0, 0) + clearance
    if (g.h < h) {
      enuBasis(g.lat, g.lon, v2, v3, up)
      p.addScaledVector(up, h - g.h)
    }
  }
  finish(fov, state, dt, shakeScale) {
    const c = this.camera
    const burner = Math.max(state.engines[0].burner, state.engines[1].burner)
    const target = shakeScale * (Math.min(1, state.dynamicPressure / 60000) * 0.12 + burner * 0.1 + (state.onGround ? Math.min(0.25, state.wheelSpeed / 400) : 0)
      + (state.engines[0].unstart + state.engines[1].unstart) * 1.4 + (state.buffet ?? 0) * 0.6)
    this.shake = damp(this.shake, target, 5, dt)
    if (this.shake > 1e-3) {
      const t = this.t * 31, s = this.shake * 0.35 * DEG
      q1.set(Math.sin(t * 1.3) * s, Math.sin(t * 0.9 + 2) * s * 0.7, Math.sin(t * 1.7 + 4) * s * 0.6, 1).normalize()
      c.quaternion.multiply(q1)
    }
    this.fov = this.cut ? fov : damp(this.fov, fov, 6, dt)
    if (Math.abs(c.fov - this.fov) > 0.01) { c.fov = this.fov; c.updateProjectionMatrix() }
    c.position.copy(this.position).sub(this.world.origin)
    c.updateMatrixWorld(true)
    this.cut = false
  }
}
