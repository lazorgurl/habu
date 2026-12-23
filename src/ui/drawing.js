// General-arrangement drawing of the airframe (plan view), authored as SVG. 1 unit = 0.1 m, nose up at y=0.
const P = pts => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${(x * 10).toFixed(1)} ${(y * 10).toFixed(1)}`).join('')
const mir = pts => pts.map(([x, y]) => [-x, y])
const both = pts => P(pts) + P(mir(pts))

// smooth polyline -> quadratic path through midpoints
function S(pts, sx = 1) {
  const q = pts.map(([x, y]) => [x * sx * 10, y * 10])
  let d = `M${q[0].map(v => v.toFixed(1)).join(' ')}`
  for (let i = 1; i < q.length - 1; i++) {
    const mx = (q[i][0] + q[i + 1][0]) / 2, my = (q[i][1] + q[i + 1][1]) / 2
    d += `Q${q[i].map(v => v.toFixed(1)).join(' ')} ${mx.toFixed(1)} ${my.toFixed(1)}`
  }
  return d + `L${q.at(-1).map(v => v.toFixed(1)).join(' ')}`
}
const sm = pts => S(pts) + S(pts, -1)

const chine = [[0.05, 1.3], [0.42, 2.3], [0.86, 3.9], [1.2, 5.8], [1.46, 8], [1.6, 10.6], [1.68, 13.2], [1.8, 15.2], [2.1, 16.7], [2.75, 17.9], [3.62, 19.35]]
const nacIn = [[3.78, 17.35], [3.66, 18.4], [3.6, 20.5], [3.6, 25], [3.68, 27.6], [3.88, 29.5]]
const nacOut = nacIn.map(([x, y]) => [8.9 - x, y])
const lip = [[3.78, 17.35], [5.12, 17.35]]
const eject = [[3.88, 29.5], [5.02, 29.5]]
const outer = [[5.28, 19.6], [5.9, 20.9], [6.9, 22.7], [7.8, 24.5], [8.32, 25.9], [8.47, 26.8], [8.4, 27.5], [8.05, 27.95]]
const teOut = [[8.05, 27.95], [5.24, 28.55]]
const teIn = [[3.76, 28.75], [1.0, 29.6], [0.72, 30.1], [0.4, 31.3], [0, 32.74]]

export const OUTLINE = [
  P([[0, 0], [0, 1.3]]), sm(chine), sm(nacIn), sm(nacOut), both(lip), both(eject), sm(outer), both(teOut), both(teIn)
].join('')

export const DETAIL = [
  // spikes, spike shoulders
  both([[4.45, 15.5], [4.02, 17.35]]), both([[4.45, 15.5], [4.88, 17.35]]),
  // rudders, canted inboard
  both([[4.62, 23.4], [4.2, 26.1], [4.12, 28.5], [4.38, 28.6], [4.62, 23.4]]),
  // fuselage shoulder line
  sm([[0.1, 2.4], [0.5, 4.2], [0.74, 6.6], [0.82, 10], [0.84, 18], [0.8, 26], [0.6, 29.7]]),
  // windscreen V, canopies
  P([[0, 5.15], [0.42, 6.05], [0.46, 7.3], [-0.46, 7.3], [-0.42, 6.05], [0, 5.15]]), P([[0, 5.15], [0, 6.0]]), P([[0.42, 6.05], [0, 5.95], [-0.42, 6.05]]),
  P([[0.46, 7.75], [0.44, 9.3], [-0.44, 9.3], [-0.46, 7.75], [0.46, 7.75]]),
  // elevon hinge lines
  both([[5.3, 26.9], [7.9, 26.65], [8.05, 27.95]]), both([[3.6, 26.8], [1.05, 27.7], [1.05, 29.55]]),
  // refuelling receptacle, drag chute doors
  P([[0.2, 11.3], [0.2, 12.4], [-0.2, 12.4], [-0.2, 11.3], [0.2, 11.3]]), P([[0.28, 22.6], [0.28, 25.4], [-0.28, 25.4], [-0.28, 22.6], [0.28, 22.6]]),
  // nacelle bands
  both([[3.6, 21], [5.3, 21]]), both([[3.6, 24.2], [5.3, 24.2]]), both([[3.72, 28], [5.18, 28]]),
  // chine bays
  both([[0.8, 8.4], [1.48, 8.4]]), both([[0.83, 11.4], [1.63, 11.4]]), both([[0.84, 14.4], [1.74, 14.4]])
].join('')

export const WING_RIBS = (() => {
  let d = ''
  for (let i = 1; i < 6; i++) { const x = 1 + i * 0.44, y0 = 16.4 + i * 0.62; d += both([[x, y0 + 0.4], [x, 27.5 - i * 0.15]]) }
  for (let i = 0; i < 5; i++) { const x = 5.7 + i * 0.5; d += both([[x, 20.9 + i * 0.95], [x, 26.7]]) }
  return d
})()

// full annotated sheet; elements with .dl are drawn progressively by setting --p (0..1) on the svg
export function planSVG({ dims = true } = {}) {
  const t = (x, y, s, extra = '') => `<text x="${x}" y="${y}" ${extra}>${s}</text>`
  const arrow = (x, y, a) => `<path class="ar" transform="translate(${x} ${y}) rotate(${a})" d="M0 0L-7 -1.9L-7 1.9Z"/>`
  const stations = Array.from({ length: 11 }, (_, i) => `<path class="tk" d="M-134 ${i * 30}h${i % 5 ? 4 : 8}"/>` + (i % 5 ? '' : t(-122, i * 30 + 2.6, `STA ${i * 3} M`))).join('')
  return `<svg class="plan" viewBox="${dims ? '-142 -14 284 372' : '-90 -4 180 336'}" fill="none" aria-hidden="true">
    <path class="cl" d="M0 -10V340" pathLength="1"/>
    <path class="ribs dl d3" d="${WING_RIBS}" pathLength="1"/>
    <path class="det dl d2" d="${DETAIL}" pathLength="1"/>
    <path class="out dl d1" d="${OUTLINE}" pathLength="1"/>
    ${dims ? `<g class="dims">
      <path d="M8 0H126M6 327.4H126M118 0V150M118 178V327.4"/>${arrow(118, 0, -90)}${arrow(118, 327.4, 90)}
      ${t(118, 162, '107 FT 5 IN', 'text-anchor="middle"')}${t(118, 172, '32.74 M', 'text-anchor="middle"')}
      <path d="M-84.7 274V350M84.7 274V350M-84.7 344H-30M30 344H84.7"/>${arrow(-84.7, 344, 180)}${arrow(84.7, 344, 0)}
      ${t(0, 342, '55 FT 7 IN', 'text-anchor="middle"')}${t(0, 351, '16.94 M', 'text-anchor="middle"')}
      <path d="M-134 0V300"/>${stations}
    </g>` : ''}</svg>`
}

export const PLAN_GLYPH = [[0, -1], [0.1, -0.35], [0.2, 0.1], [0.52, 0.62], [0.5, 0.74], [0.08, 0.8], [0, 1], [-0.08, 0.8], [-0.5, 0.74], [-0.52, 0.62], [-0.2, 0.1], [-0.1, -0.35]]
