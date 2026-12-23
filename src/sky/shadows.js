// Object shadow cascades in one 2x2 depth atlas. Casters are visible opaque meshes with castShadow.
// Cascade 0 rides on the aircraft (2 cm texels); the others are texel-snapped in ECEF so they never crawl.
import { DepthTexture, DoubleSide, FloatType, Matrix4, NearestFilter, OrthographicCamera, RedFormat, ShaderMaterial, UnsignedByteType, Vector3, WebGLRenderTarget } from 'three'
import { lightingUniforms as L, SKY_CASCADES } from './lighting.js'

export const CASTER_LAYER = 30
const RADII = [20.5, 95, 520, 3000]
const RANGE = 6000 // metres either side of the focus along the light
const BIAS = new Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
const X = new Vector3(), Y = new Vector3(), Z = new Vector3(), C = new Vector3(), P = new Vector3(), F = new Vector3()

export class ObjectShadows {
  constructor(renderer, scene, world, tile = 2048) {
    Object.assign(this, { renderer, scene, world })
    this.cameras = RADII.map(r => {
      const c = new OrthographicCamera(-r, r, r, -r, 0, RANGE * 2)
      c.matrixAutoUpdate = c.matrixWorldAutoUpdate = false
      c.layers.set(CASTER_LAYER)
      c.updateProjectionMatrix()
      return c
    })
    // Plain depth (the light camera is orthographic, so no logarithmic depth); instancing and skinning supported.
    this.material = new ShaderMaterial({
      name: 'SkyShadowCaster', side: DoubleSide,
      vertexShader: `#include <common>
#include <batching_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
void main() {
  #include <batching_vertex>
  #include <skinbase_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
}`,
      fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }'
    })
    this.setTile(tile)
  }
  setTile(tile) {
    if (tile === this.tile) return
    this.tile = tile
    this.target?.depthTexture.dispose()
    this.target?.dispose()
    const depth = new DepthTexture(tile * 2, tile * 2, FloatType)
    depth.minFilter = depth.magFilter = NearestFilter
    this.target = new WebGLRenderTarget(tile * 2, tile * 2, { format: RedFormat, type: UnsignedByteType, depthTexture: depth, generateMipmaps: false })
    this.target.scissorTest = true
    L.uSkyShadowTex.value = depth
    L.uSkyShadowTile.value = tile
  }
  // focus: ECEF of the aircraft (or view centre); agl in metres; casters: number found by the caller's scene scan
  render(focus, camera, lightDir, lightUp, agl, casters) {
    const { renderer, scene, world, tile } = this
    const info = L.uSkyShadowInfo.value
    const lit = lightUp > -0.03 && casters > 0
    for (let c = 0; c < SKY_CASCADES; c++) info[c].z = lit && (c === 0 || agl < 5000) ? 1 : 0
    if (!lit) return
    Z.copy(lightDir)
    X.set(0, 0, 1).cross(Z); if (X.lengthSq() < 1e-4) X.set(1, 0, 0).cross(Z)
    X.normalize(); Y.crossVectors(Z, X)
    F.set(0, 0, -1).transformDirection(camera.matrixWorld)

    const prevTarget = renderer.getRenderTarget(), prevOverride = scene.overrideMaterial, prevAuto = scene.matrixWorldAutoUpdate, prevClear = renderer.autoClear
    scene.overrideMaterial = this.material
    scene.matrixWorldAutoUpdate = false // the main pass has already refreshed the graph
    renderer.autoClear = true
    for (let c = 0; c < SKY_CASCADES; c++) {
      if (!info[c].z) continue
      const r = RADII[c], texel = 2 * r / tile, cam = this.cameras[c]
      if (c < 2) C.copy(focus)
      else world.toECEF(P.copy(camera.position).addScaledVector(F, r * 0.55), C)
      if (c > 0) {
        const x = C.dot(X), y = C.dot(Y)
        C.addScaledVector(X, Math.round(x / texel) * texel - x).addScaledVector(Y, Math.round(y / texel) * texel - y)
      }
      world.toWorld(C, P).addScaledVector(Z, RANGE)
      cam.matrixWorld.makeBasis(X, Y, Z).setPosition(P)
      cam.matrixWorldInverse.copy(cam.matrixWorld).invert()
      L.uSkyShadowMat.value[c].copy(BIAS).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse)
      info[c].set(texel, RANGE * 2, 1, c === 0 ? 14 : c === 1 ? 7 : 3)
      this.target.viewport.set((c % 2) * tile, (c >> 1) * tile, tile, tile)
      this.target.scissor.copy(this.target.viewport)
      renderer.setRenderTarget(this.target)
      renderer.render(scene, cam)
    }
    scene.overrideMaterial = prevOverride
    scene.matrixWorldAutoUpdate = prevAuto
    renderer.autoClear = prevClear
    renderer.setRenderTarget(prevTarget)
  }
}
