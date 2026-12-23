// Texture-array pools with explicit per-layer mip uploads (three would re-mip the whole array for every tile).
import { ExternalTexture } from 'three'

export class LayerPool {
  constructor(renderer, { size, layers, kind }) {
    const gl = this.gl = renderer.getContext()
    this.renderer = renderer; this.size = size; this.layers = layers
    const K = { rgba8: [gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE], rgba16f: [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT], r8: [gl.R8, gl.RED, gl.UNSIGNED_BYTE] }[kind]
    this.format = K[1]; this.type = K[2]
    const tex = gl.createTexture(), levels = Math.log2(size) + 1
    renderer.state.activeTexture(gl.TEXTURE0)
    renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, tex)
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, K[0], size, size, layers)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    const ext = gl.getExtension('EXT_texture_filter_anisotropic')
    if (ext && kind !== 'r8') gl.texParameterf(gl.TEXTURE_2D_ARRAY, ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(kind === 'rgba8' ? 12 : 4, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)))
    this.tex = tex
    this.texture = new ExternalTexture(tex)
    this.free = []
    for (let i = layers - 1; i >= 0; i--) this.free.push(i)
  }
  alloc() { return this.free.length ? this.free.pop() : -1 }
  release(l) { if (l >= 0) this.free.push(l) }
  upload(layer, mips) {
    const { gl, renderer: { state } } = this
    state.activeTexture(gl.TEXTURE0)
    state.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex)
    state.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); state.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    state.pixelStorei(gl.UNPACK_ALIGNMENT, 1); state.pixelStorei(gl.UNPACK_ROW_LENGTH, 0)
    state.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, 0)
    state.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0); state.pixelStorei(gl.UNPACK_SKIP_ROWS, 0); state.pixelStorei(gl.UNPACK_SKIP_IMAGES, 0)
    for (let i = 0, s = this.size; i < mips.length; i++, s >>= 1) gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, i, 0, 0, layer, s, s, 1, this.format, this.type, mips[i])
  }
}
