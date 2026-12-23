// Bundled OFL faces, registered once and shared by the DOM UI and the cockpit canvases.
//   Routed Gothic          pantograph-routed drafting/panel lettering (engraved labels, drawing notes, gauge faces)
//   Barlow Condensed       running text and numerals
//   Big Shoulders Stencil  airframe stencils
const base = `${import.meta.env?.BASE_URL ?? './'}ui/fonts/`
const FACES = [
  ['Routed Gothic', 'routed-gothic.ttf', '400', 'truetype'],
  ['Routed Gothic Narrow', 'routed-gothic-narrow.ttf', '400', 'truetype'],
  ['Barlow Condensed', 'barlow-condensed-latin-500-normal.woff2', '500', 'woff2'],
  ['Barlow Condensed', 'barlow-condensed-latin-600-normal.woff2', '600', 'woff2'],
  ['Barlow Condensed', 'barlow-condensed-latin-700-normal.woff2', '700', 'woff2'],
  ['Big Shoulders Stencil', 'big-shoulders-stencil-display-latin-800-normal.woff2', '800', 'woff2']
]
export const fontsReady = Promise.all(FACES.map(async ([family, file, weight, format]) => {
  const face = new FontFace(family, `url("${base}${file}") format("${format}")`, { weight, display: 'block' })
  document.fonts.add(face)
  try { await face.load() } catch (e) { console.warn(`font ${file} unavailable, using fallback`, e) }
}))
export const F_ENGRAVED = '"Routed Gothic", "DIN Alternate", "Helvetica Neue", sans-serif'
export const F_ENGRAVED_NARROW = '"Routed Gothic Narrow", "DIN Condensed", "Arial Narrow", sans-serif'
export const F_TEXT = '"Barlow Condensed", "DIN Condensed", "Arial Narrow", sans-serif'
export const F_STENCIL = '"Big Shoulders Stencil", "Barlow Condensed", Impact, sans-serif'
