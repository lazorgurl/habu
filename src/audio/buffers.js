// Seamless looping noise beds, generated once. Seeded so every session (and every test render) sounds the same.
function rng(seed) { let s = seed | 0; return () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 } }

// Equal-power crossfade of the overrun into the head, so the loop point has no seam. Then normalise to rms.
function finish(ctx, raw, n, fade, rms) {
  const buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0)
  let mean = 0
  for (let i = 0; i < n; i++) {
    d[i] = i < fade ? raw[i] * Math.sin(i / fade * Math.PI / 2) + raw[n + i] * Math.cos(i / fade * Math.PI / 2) : raw[i]
    mean += d[i]
  }
  mean /= n
  let e = 0
  for (let i = 0; i < n; i++) { d[i] -= mean; e += d[i] * d[i] }
  const g = rms / Math.sqrt(e / n)
  for (let i = 0; i < n; i++) d[i] *= g
  return buf
}

export function makeBuffers(ctx) {
  const sr = ctx.sampleRate, fade = Math.round(sr * 0.25)
  const bed = (seconds, seed, rms, gen) => {
    const n = Math.round(sr * seconds), raw = new Float32Array(n + fade), r = rng(seed)
    gen(raw, r)
    return finish(ctx, raw, n, fade, rms)
  }
  const white = bed(4.3, 11, 0.25, (o, r) => { for (let i = 0; i < o.length; i++) o[i] = r() * 2 - 1 })
  const pink = bed(7.1, 23, 0.25, (o, r) => {
    let a = 0, b = 0, c = 0, d = 0, e = 0, f = 0
    for (let i = 0; i < o.length; i++) {
      const w = r() * 2 - 1
      a = 0.99886 * a + w * 0.0555179; b = 0.99332 * b + w * 0.0750759; c = 0.969 * c + w * 0.153852
      d = 0.8665 * d + w * 0.3104856; e = 0.55 * e + w * 0.5329522; f = -0.7616 * f - w * 0.016898
      o[i] = a + b + c + d + e + f + w * 0.5362
    }
  })
  const brown = bed(9.7, 37, 0.25, (o, r) => {                // leaky integrator: rumble without wandering DC
    const k = Math.exp(-2 * Math.PI * 22 / sr); let y = 0
    for (let i = 0; i < o.length; i++) { y = y * k + (r() * 2 - 1) * 0.06; o[i] = y }
  })
  // Afterburner crackle: sparse, steep-fronted, skewed pressure pulses of very uneven size.
  const crackle = bed(8.3, 53, 0.22, (o, r) => {
    let next = 0
    while (next < o.length) {
      const size = Math.pow(r(), 3.2) * 1.0 + 0.05, tau = sr * (0.0005 + r() * 0.0022), len = Math.min(o.length - next, Math.round(tau * 7))
      for (let i = 0; i < len; i++) { const x = i / tau; o[next + i] += size * Math.min(1, i / (sr * 0.00012)) * (1 - 0.62 * x) * Math.exp(-x) }
      next += Math.max(1, Math.round(-Math.log(1 - r() * 0.999) * sr / 135))
    }
  })
  const drops = bed(5.9, 71, 0.18, (o, r) => {                // rain on a canopy
    let next = 0
    while (next < o.length) {
      const f = 1500 + r() * 3800, a = Math.pow(r(), 2) + 0.05, tau = sr * (0.0012 + r() * 0.002), len = Math.min(o.length - next, Math.round(tau * 6))
      for (let i = 0; i < len; i++) o[next + i] += a * Math.sin(2 * Math.PI * f * i / sr) * Math.exp(-i / tau) * Math.min(1, i / 12)
      next += Math.max(1, Math.round(-Math.log(1 - r() * 0.999) * sr / 210))
    }
  })
  // Open desert tail for booms and thunder.
  const m = Math.round(sr * 2.8), tail = ctx.createBuffer(2, m, sr)
  for (let c = 0; c < 2; c++) {
    const d = tail.getChannelData(c), r = rng(90 + c); let lp = 0
    for (let i = 0; i < m; i++) { const t = i / sr; lp += ((r() * 2 - 1) - lp) * Math.max(0.03, 0.3 * Math.exp(-t * 1.6)); d[i] = lp * Math.exp(-t * 2.1) * Math.min(1, i / (sr * 0.012)) }
  }
  return { white, pink, brown, crackle, drops, tail }
}
