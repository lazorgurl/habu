export const KT = 1.943844, FT = 3.28084, NM = 1852, LB = 2.204623
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v
export const kToC = k => k - 273.15

// el('div.cls#id', { attrs }, ...children)
export function el(spec, attrs, ...kids) {
  const [, tag, id, cls] = spec.match(/^([\w-]+)(?:#([\w-]+))?((?:\.[\w-]+)*)$/)
  const n = document.createElement(tag)
  if (id) n.id = id
  if (cls) n.className = cls.slice(1).replaceAll('.', ' ')
  if (attrs) for (const k in attrs) {
    const v = attrs[k]
    if (v == null || v === false) continue
    if (k === 'on') for (const e in v) n.addEventListener(e, v[e])
    else if (k === 'html') n.innerHTML = v
    else n.setAttribute(k, v === true ? '' : v)
  }
  for (const c of kids.flat()) if (c != null && c !== false) n.append(c)
  return n
}

// Text/class/style writers that only touch the DOM when the value changes.
export function text(node) {
  let last = null
  return v => { if (v !== last) { last = v; node.textContent = v } }
}
export function flag(node, cls) {
  let last = null
  return v => { v = !!v; if (v !== last) { last = v; node.classList.toggle(cls, v) } }
}
export function cssVar(node, name) {
  let last = null
  return v => { if (v !== last) { last = v; node.style.setProperty(name, v) } }
}
const NF = new Intl.NumberFormat('en-US')
export const int = v => Number.isFinite(v) ? NF.format(Math.round(v)) : '---'
export const fix = (v, d) => Number.isFinite(v) ? v.toFixed(d) : '---'
export const pad3 = v => String(((Math.round(v) % 360) + 360) % 360).padStart(3, '0')
export const hms = s => {
  s = Math.max(0, Math.floor(s || 0))
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60
  return `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}
export function store(key, val) {
  try {
    if (val === undefined) return JSON.parse(localStorage.getItem(`habu.${key}`))
    localStorage.setItem(`habu.${key}`, JSON.stringify(val))
  } catch { /* private mode: settings simply do not persist */ }
  return null
}
// device-pixel canvas; returns { cv, g, fit(cssW, cssH) }
export function hidpi(cls) {
  const cv = el(`canvas${cls ? '.' + cls : ''}`), g = cv.getContext('2d')
  const o = { cv, g, w: 0, h: 0, dpr: 1 }
  o.fit = (w, h) => {
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    if (w === o.w && h === o.h && dpr === o.dpr) return false
    Object.assign(o, { w, h, dpr })
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr)
    cv.style.width = `${w}px`; cv.style.height = `${h}px`
    return true
  }
  return o
}
