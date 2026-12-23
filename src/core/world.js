// Floating origin. World axes == ECEF axes; world = ECEF - origin. Only the origin translates.
import { Matrix4, Vector3 } from 'three'

export class World {
  constructor() {
    this.origin = new Vector3()            // ECEF metres, double precision
    this.worldToECEF = new Matrix4()       // pure translation
    this.shift = new Vector3()             // newOrigin - oldOrigin on the last rebase
    this.listeners = new Set()
    this.threshold = 8000
  }
  onRebase(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn) }
  // Call once per frame BEFORE anything is positioned.
  update(focusECEF) {
    if (focusECEF.distanceToSquared(this.origin) < this.threshold ** 2) return false
    this.shift.copy(focusECEF).sub(this.origin)
    this.origin.copy(focusECEF)
    this.worldToECEF.makeTranslation(this.origin.x, this.origin.y, this.origin.z)
    for (const fn of this.listeners) fn(this.shift, this)
    return true
  }
  toWorld(ecef, out = new Vector3()) { return out.copy(ecef).sub(this.origin) }
  toECEF(world, out = new Vector3()) { return out.copy(world).add(this.origin) }
}
