// GPU timings through EXT_disjoint_timer_query_webgl2. Debug only (`profile = true`): on tile-based GPUs the passes overlap, so compare
// them with each other, never with the frame budget.
export class GpuTimer {
  constructor(renderer) {
    this.gl = renderer.getContext()
    this.ext = this.gl.getExtension('EXT_disjoint_timer_query_webgl2')
    this.pending = []; this.pool = []; this.active = null; this.profile = false; this.ms = {}; this.total = null
  }
  reset() { this.total = null; this.ms = {}; this.skip = 6 }
  frame() {
    const { gl, ext } = this
    if (!ext) return
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) { for (const p of this.pending) this.pool.push(p.q); this.pending.length = 0 }
    while (this.pending.length && gl.getQueryParameter(this.pending[0].q, gl.QUERY_RESULT_AVAILABLE)) {
      const p = this.pending.shift(), v = gl.getQueryParameter(p.q, gl.QUERY_RESULT) / 1e6
      this.pool.push(p.q)
      if (this.skip > 0) { this.skip--; continue }
      this.ms[p.name] = this.ms[p.name] === undefined ? v : this.ms[p.name] * 0.9 + v * 0.1
    }
    this.total = Object.values(this.ms).reduce((a, b) => a + b, 0)
  }
  start(name) {
    if (this.pending.length > 60) return
    const q = this.pool.pop() ?? this.gl.createQuery()
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q)
    this.active = { q, name }
  }
  begin(name) { if (this.ext && this.profile) { this.stop(); this.start(name) } }
  stop() { if (this.active) { this.gl.endQuery(this.ext.TIME_ELAPSED_EXT); this.pending.push(this.active); this.active = null } }
  end() { if (this.ext) this.stop() }
}
