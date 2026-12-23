// HABU user interface: loading sheet, title/menu, pause, help, chart, debrief, credits, and the in-flight HUD.
// Keyboard only. The integrator offers every keydown to handleKey() first; flight keys are never bound here
// (toggle keys for help/chart/pause are looked up in flight's KEYMAP so the same key closes what it opened).
import './style.css'
import { Vector3 } from 'three'
import { greatCircle, enuBasis, DEG } from '../core/geo.js'
import { el, text, flag, cssVar, clamp, int, fix, hms, pad3, store, hidpi, kToC, KT, FT, NM, LB } from './util.js'
import { fontsReady } from './fonts.js'
import { planSVG } from './drawing.js'
import { createHUD } from './hud.js'
import { createTrack, drawMap, PLACES, scaleBar, THEMES, worldReady, zoomAt, zoomSteps } from './map.js'

const keyModules = import.meta.glob('../flight/input.js', { eager: true })
const E = new Vector3(), N = new Vector3(), U = new Vector3()

export const OWN_CREDITS = [
  { title: 'Lettering', text: 'Routed Gothic, © 2017 Darren Embry. Barlow Condensed, © 2017 The Barlow Project Authors. Big Shoulders Stencil, © 2019 The Big Shoulders Project Authors. All under the SIL Open Font License 1.1.' },
  { title: 'World chart', text: 'Made with Natural Earth. Free vector and raster map data, naturalearthdata.com. Public domain.' }
]

// ---- time of day: solve for the UTC instant with a given sun elevation (or clock solar time) at a place
const TIMES = [
  { id: 'briefed', label: 'As briefed' }, { id: 'dawn', label: 'Sunrise', elev: 1.5, rising: true }, { id: 'morning', label: 'Morning', hour: 9 },
  { id: 'noon', label: 'High noon', hour: 12 }, { id: 'golden', label: 'Late afternoon', elev: 10 }, { id: 'sunset', label: 'Sunset', elev: 1 },
  { id: 'dusk', label: 'Dusk', elev: -5 }, { id: 'night', label: 'Night', hour: 23 }
]
export function utcFor(t, lat, lon, ref = new Date()) {
  const day = Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate())
  const n = Math.floor((day - Date.UTC(ref.getUTCFullYear(), 0, 0)) / 864e5), b = 2 * Math.PI * (n - 81) / 364
  const eot = (9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b)) / 60
  let hour = t.hour
  if (hour == null) {
    const dec = 23.44 * DEG * Math.sin(b), la = lat * DEG
    const c = (Math.sin(t.elev * DEG) - Math.sin(la) * Math.sin(dec)) / (Math.cos(la) * Math.cos(dec))
    const H = Math.acos(clamp(c, -1, 1)) / DEG / 15
    hour = t.rising ? 12 - H : 12 + H
  }
  return new Date(day + (hour - lon / 15 - eot) * 36e5)
}

const QUALITY = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']]
const rawQuality = () => { try { return localStorage.getItem('habu.quality') } catch { return null } }

export function createUI(opts) {
  const { root, onAction = () => {} } = opts
  const S = () => opts.state
  const keymap = opts.keymap ?? Object.values(keyModules)[0]?.KEYMAP ?? []
  const spawns = () => opts.airfields?.spawns ?? []
  const spawnName = s => s?.name ?? s?.label ?? s?.title ?? s?.id ?? 'Sortie'
  const spawnNote = s => s?.description ?? s?.note ?? s?.desc ?? s?.blurb ?? ''
  const cap = k => k?.key ?? k?.label ?? k?.code
  const keyFor = (action, dir) => cap(keymap.find(k => k.action === action && (dir == null || k.dir === dir)))
  const now = () => performance.now() / 1000

  // ---------------------------------------------------------------- settings
  const saved = store('ui') ?? {}
  const set = { spawn: saved.spawn ?? null, time: 'briefed', weather: 'briefed', quality: rawQuality() ?? 'high', assists: saved.assists ?? true, sound: saved.sound ?? true }
  const persist = () => store('ui', { spawn: set.spawn, assists: set.assists, sound: set.sound })
  const curSpawn = () => spawns().find(s => s.id === set.spawn) ?? spawns()[0]
  const presets = () => (opts.sky?.presets ? (Array.isArray(opts.sky.presets) ? opts.sky.presets : Object.keys(opts.sky.presets)) : []).map(p => typeof p === 'string' ? { name: p, label: p } : p)
  const title = s => { s = String(s ?? '').replace(/[-_]/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1) }

  const hud = createHUD()
  const host = el('div#habu-ui')
  const stage = el('div.stage')
  host.append(hud.root, stage)
  root.append(host)
  const night = flag(host, 'night')

  const track = createTrack()
  let screen = null, stack = [], hudMode = store('hud') === 'clean' ? 'clean' : 'full', titled = false, inMenu = true, loading = false, viewCockpit = false
  const own = {}
  const resetStats = () => Object.assign(own, { t0: null, time: 0, distance: 0, mach: 0, alt: 0, keas: 0, g: 1, skin: 0, fuel0: null, lat: null, lon: null, td: null, tdCount: 0, wasGround: true, vs: 0 })
  resetStats()

  // ---------------------------------------------------------------- list navigation
  // items: [{ node, enter, left, right }]
  function lister(items, start = 0) {
    let i = start
    const paint = () => items.forEach((it, k) => { it.node.classList.toggle('foc', k === i); it.node.tabIndex = k === i ? 0 : -1 })
    const focus = () => { paint(); const n = items[i]?.node; n?.focus({ preventScroll: true }); n?.scrollIntoView({ block: 'nearest' }); items[i]?.focused?.() }
    items.forEach((it, k) => {
      it.node.addEventListener('click', e => { e.preventDefault(); i = k; focus(); (it.enter ?? it.right)?.() })
    })
    return {
      focus, get index() { return i }, set index(v) { i = v },
      key(code) {
        const it = items[i]
        if (code === 'ArrowDown' || code === 'ArrowUp') { i = (i + (code === 'ArrowDown' ? 1 : -1) + items.length) % items.length; focus() }
        else if (code === 'ArrowLeft') it?.left ? it.left() : this.key('ArrowUp')
        else if (code === 'ArrowRight') it?.right ? it.right() : this.key('ArrowDown')
        else if (code === 'Enter') (it?.enter ?? it?.right)?.()
      }
    }
  }
  const btn = (label, enter, cls = '', note) => ({ node: el(`button.act${cls}`, { type: 'button' }, el('span', null, label), note ? el('em', null, note) : null), enter })
  function option(label, values, get, put, note) {
    const v = el('b'), nt = note ? el('em') : null
    const node = el('button.opt', { type: 'button' }, el('span.lb', null, label), el('span.sel', null, el('i.l'), v, el('i.r')), nt)
    const refresh = () => {
      const list = values(), cur = list.find(x => x[0] === get()) ?? list[0]
      v.textContent = cur?.[1] ?? 'Not available'
      node.setAttribute('aria-label', `${label}: ${v.textContent}`)
      if (nt) nt.textContent = note()
    }
    const step = d => { const list = values(); if (!list.length) return; const k = Math.max(0, list.findIndex(x => x[0] === get())); put(list[(k + d + list.length) % list.length][0]); refresh() }
    refresh()
    return { node, left: () => step(-1), right: () => step(1), refresh }
  }

  // ---------------------------------------------------------------- shared option rows
  const place = () => inMenu ? curSpawn() ?? S() : S()
  const sendTime = () => {
    const t = TIMES.find(x => x.id === set.time), p = place()
    if (t.id === 'briefed') { if (inMenu && curSpawn()?.utc) onAction({ type: 'time', utc: new Date(curSpawn().utc) }) }
    else onAction({ type: 'time', utc: utcFor(t, p.lat, p.lon, curSpawn()?.utc ? new Date(curSpawn().utc) : new Date()) })
  }
  const sendWeather = () => {
    const w = set.weather === 'briefed' ? curSpawn()?.weather : set.weather
    if (w) onAction({ type: 'weather', name: w })
  }
  const flightTimes = TIMES.slice(1).map(t => [t.id, t.label])
  const optTime = () => option('Time of day', () => inMenu ? TIMES.map(t => [t.id, t.label]) : set.time === 'briefed' ? [['briefed', 'As flown'], ...flightTimes] : flightTimes, () => set.time, v => { set.time = v; sendTime() })
  const optWx = () => option('Weather', () => {
    const list = presets().map(p => [p.name, p.label ?? title(p.name)])
    if (inMenu) return [['briefed', 'As briefed'], ...list]
    const cur = opts.sky?.weather?.name ?? opts.sky?.weather
    if (typeof cur === 'string') set.weather = cur
    return list
  }, () => set.weather, v => { set.weather = v; sendWeather() })
  const optQual = () => option('Picture quality', () => QUALITY, () => set.quality, v => { set.quality = v; onAction({ type: 'quality', value: v }) })
  const optAssist = () => option('Flight assists', () => [[true, 'On'], [false, 'Off']], () => set.assists, v => { set.assists = v; persist(); onAction({ type: 'assists', value: v }) })
  const optSound = () => option('Sound', () => [[true, 'On'], [false, 'Off']], () => set.sound, v => { set.sound = v; persist(); onAction({ type: 'mute', value: !v }) })

  // ---------------------------------------------------------------- sheet furniture
  // Drafting-sheet border with zone references along the edges
  function frame(node, cols = 8, rows = 5) {
    const f = el('div.frame', { 'aria-hidden': 'true' })
    for (let i = 0; i < cols; i++) f.append(el('i.zt', { style: `left:${(i + 0.5) / cols * 100}%` }, String(cols - i)), el('i.zb', { style: `left:${(i + 0.5) / cols * 100}%` }, String(cols - i)))
    for (let i = 0; i < rows; i++) f.append(el('i.zl', { style: `top:${(i + 0.5) / rows * 100}%` }, 'EDCBAFGH'[i]), el('i.zr', { style: `top:${(i + 0.5) / rows * 100}%` }, 'EDCBAFGH'[i]))
    for (let i = 1; i < cols; i++) f.append(el('u.zt', { style: `left:${i / cols * 100}%` }), el('u.zb', { style: `left:${i / cols * 100}%` }))
    for (let i = 1; i < rows; i++) f.append(el('u.zl', { style: `top:${i / rows * 100}%` }), el('u.zr', { style: `top:${i / rows * 100}%` }))
    node.prepend(f)
    return node
  }
  const cells = pairs => el('dl.cells', null, ...pairs.map(([k, v]) => el('div', null, el('dt', null, k), v instanceof Node ? el('dd', null, v) : el('dd', null, v))))
  const keys = (...pairs) => el('p.keys', null, ...pairs.map(([k, t]) => el('span', null, ...[k].flat().map(x => el('kbd', null, x)), ` ${t}`)))

  // ---------------------------------------------------------------- screens
  const screens = {}

  screens.loading = () => {
    const pct = el('b'), what = el('span.what')
    const node = frame(el('div.scr.loading', { role: 'progressbar', 'aria-label': 'Loading' },
      el('div.draw', { html: planSVG() }),
      el('div.block', null, el('h1.sten', null, 'HABU'), cells([['Drawing', 'Airframe, plan view'], ['Now setting', what], ['Complete', pct]]), el('div.bar'))))
    return { node, set: { p: cssVar(node, '--p'), pct: text(pct), what: text(what) }, key() {}, pauses: true }
  }

  screens.title = () => {
    const node = frame(el('div.scr.title', null, el('div.band', null,
      el('h1.sten', null, 'HABU'),
      el('div', null, el('p.sub', null, 'Fly the SR-71 from the runway to 80,000 feet and Mach 3.2.'), el('p.press', null, el('kbd', null, 'Enter'), ' to open the hangar')))))
    return { node, key(c) { if (c === 'Enter') { titled = true; go('menu') } }, pauses: true }
  }

  screens.menu = () => {
    const chart = hidpi('locator'), spec = el('p.brief')
    const sortie = option('Sortie', () => spawns().map(s => [s.id, spawnName(s)]), () => curSpawn()?.id, v => { set.spawn = v; persist(); if (set.time === 'briefed') sendTime(); if (set.weather === 'briefed') sendWeather(); redraw() })
    sortie.node.classList.add('big')
    const launch = btn('Fly this sortie', () => {
      const s = curSpawn(), t = TIMES.find(x => x.id === set.time)
      if (!s) return toast('No sortie available: airfields did not load')
      const a = { type: 'start', spawn: s }
      if (t.id !== 'briefed') a.utc = utcFor(t, s.lat, s.lon, s.utc ? new Date(s.utc) : new Date())
      if (set.weather !== 'briefed') a.weather = set.weather
      begin(); onAction(a)
    }, '.go')
    const items = [sortie, optTime(), optWx(), optQual(), optAssist(), optSound(), launch,
      btn('World chart', () => go('map', true)), btn('Controls', () => go('help', true)), btn('Credits', () => go('credits', true))]
    const nav = lister(items, 6)
    function redraw() {
      const s = curSpawn()
      if (!s) return
      spec.textContent = spawnNote(s) || [s.onGround === false ? `Airborne at ${int((s.altitude ?? 0) * FT)} ft` : 'Lined up on the runway', s.heading != null ? `heading ${pad3(s.heading)}°` : ''].filter(Boolean).join(', ')
      const W = Math.round(480 * u), H = Math.round(180 * u)
      chart.fit(W, H)
      chart.g.setTransform(chart.dpr, 0, 0, chart.dpr, 0, 0)
      drawMap(chart.g, W, H, { lat: s.lat, lon: s.lon + 1.7, ppd: 34 * u }, { theme: THEMES.panel, u, runways: opts.airfields?.runways, me: { lat: s.lat, lon: s.lon, heading: s.heading ?? 0 }, labels: false })
    }
    const node = frame(el('div.scr.menu', null, el('div.slab', null,
      el('h1.sten', null, 'HABU'),
      el('div.group', null, sortie.node, el('div.loc', null, chart.cv), spec),
      el('div.group.two', null, ...items.slice(1, 6).map(i => i.node)),
      launch.node,
      el('div.links', null, ...items.slice(7).map(i => i.node)),
      keys([['↑', '↓'], 'choose'], [['←', '→'], 'change'], ['Enter', 'confirm']))))
    worldReady.then(redraw)
    return { node, nav, resize: redraw, shown() { redraw(); items.forEach(i => i.refresh?.()) }, pauses: true }
  }

  screens.pause = () => {
    const items = [btn('Resume flight', resume, '.go'), btn('Restart sortie', () => { begin(); onAction({ type: 'restart' }) }), btn('World chart', () => go('map', true)), btn('Controls', () => go('help', true)),
      optTime(), optWx(), optQual(), optAssist(), optSound(), btn('End sortie', () => showDebrief(null))]
    const nav = lister(items, 0)
    const node = el('div.scr.pause', null, el('div.slab', null, el('h1.sten', null, 'Holding'), el('p.brief', null, 'The aircraft is frozen where you left it.'),
      el('div.group', null, ...items.slice(0, 4).map(i => i.node)), el('div.group.two', null, ...items.slice(4, 9).map(i => i.node)), items[9].node,
      keys([['↑', '↓'], 'choose'], [['←', '→'], 'change'], ['Esc', 'resume'])))
    return { node, nav, back: resume, shown() { nav.index = 0; items.forEach(i => i.refresh?.()) }, pauses: true, toggle: /^(pause)$/ }
  }

  screens.help = () => {
    const groups = new Map()
    for (const k of keymap) {
      const g = k.group ?? 'General', id = `${k.action}|${k.dir ?? ''}`
      if (!groups.has(g)) groups.set(g, new Map())
      const m = groups.get(g)
      if (!m.has(id)) m.set(id, { name: k.description ?? k.label ?? title(String(k.action ?? '').split('.').pop()), keys: [] })
      const ks = m.get(id).keys
      if (!ks.includes(cap(k)) && ks.length < 3) ks.push(cap(k))
    }
    const body = el('div.cols', { tabindex: '0' }, ...[...groups].map(([g, m]) => el('section', null, el('h2', null, title(g)),
      el('dl', null, ...[...m.values()].map(r => el('div', null, el('dt', null, ...r.keys.map(k => el('kbd', null, k))), el('dd', null, r.name)))))))
    if (!groups.size) body.append(el('p', null, 'The control list could not be read from the flight module.'))
    const node = frame(el('div.scr.paper.help', null, el('div.sheet', null, el('header', null, el('h1', null, 'Controls'), el('p', null, 'Everything is on the keyboard. Tap for small corrections, hold for full deflection.')), body, keys(['Esc', 'close'], [['↑', '↓'], 'scroll']))))
    return { node, scroll: body, back, pauses: true, toggle: /^help$/, shown() { body.focus({ preventScroll: true }) } }
  }

  screens.credits = () => {
    const list = [...(opts.credits ?? []), ...OWN_CREDITS].map(c => typeof c === 'string' ? { title: '', text: c } : c)
    const body = el('div.cols.cred', { tabindex: '0' }, ...list.map(c => el('section', null, c.title ? el('h2', null, c.title) : null, el('p', null, c.text))))
    const node = frame(el('div.scr.paper.credits', null, el('div.sheet', null, el('header', null, el('h1', null, 'Credits'), el('p', null, 'An independent, original simulation. Not affiliated with or endorsed by Lockheed Martin, NASA or the United States Air Force.')), body, keys(['Esc', 'close'], [['↑', '↓'], 'scroll']))))
    return { node, scroll: body, back, pauses: true, shown() { body.focus({ preventScroll: true }) } }
  }

  // ---- world chart with teleport
  screens.map = () => {
    const cv = hidpi('chart'), list = el('div.stations', { role: 'listbox', 'aria-label': 'Places' }), info = el('p.brief')
    const bar = el('span.scale'), barT = el('span'), where = el('span')
    let stations = [], rows = [], sel = 0, zoom = 2, view = null, target = null, dirty = true, lastMe = ''
    const node = frame(el('div.scr.paper.map', null, el('div.chartbox', null, cv.cv, el('div.scalebox', null, bar, barT)),
      el('aside.side', null, el('h1', null, 'World chart'), where, list, info, keys([['↑', '↓'], 'place'], [['←', '→'], 'scale'], ['Enter', 'go there'], ['Esc', 'close']))))
    function build() {
      stations = [
        ...spawns().filter(s => s.lat != null).map(s => ({ name: spawnName(s), short: s.airport ?? s.short, note: spawnNote(s) || 'Sortie start', lat: s.lat, lon: s.lon, spawn: s })),
        ...PLACES
      ]
      list.replaceChildren(...stations.map((s, i) => { const n = el('button.st', { type: 'button', role: 'option', on: { click: () => { sel = i; focus(); fly() } } }, s.name); return n }))
      rows = [...list.children]
    }
    function focus() {
      rows.forEach((r, i) => { r.classList.toggle('foc', i === sel); r.setAttribute('aria-selected', i === sel) })
      rows[sel]?.scrollIntoView({ block: 'nearest' }); rows[sel]?.focus({ preventScroll: true })
      const s = stations[sel], st = S(), gc = greatCircle(st.lat, st.lon, s.lat, s.lon)
      info.replaceChildren(s.note, el('br'), inMenu ? '' : `${int(gc.distance / NM)} NM, bearing ${pad3(gc.bearing)}° from you`)
      target = { lat: s.lat, lon: s.lon }; dirty = true
    }
    function fly() {
      const s = stations[sel]
      begin()
      if (s.spawn) onAction({ type: 'start', spawn: s.spawn })
      else onAction({ type: 'teleport', lat: s.lat, lon: s.lon, altitude: s.altitude, heading: s.heading, speed: s.speed })
    }
    function draw() {
      const st = S(), b = cv.cv.parentElement, W = b.clientWidth, H = b.clientHeight
      if (!W || !view) return
      if (cv.fit(W, H)) dirty = true
      const k = 0.2, dz = zoom - view.z, dLat = target.lat - view.lat
      let dLon = target.lon - view.lon; dLon -= Math.round(dLon / 360) * 360
      if (Math.abs(dz) + Math.abs(dLat) * view.ppd * 0.01 + Math.abs(dLon) * view.ppd * 0.01 > 0.004) { view.z += dz * k; view.lat += dLat * k; view.lon += dLon * k; dirty = true }
      const me = `${st.lat.toFixed(3)}${st.lon.toFixed(3)}`
      if (me !== lastMe) { lastMe = me; dirty = true }
      if (!dirty) return
      dirty = false
      const base = zoomAt(view.z) * Math.min(W / 1180, H / 800)
      view.ppd = Math.max(base, H / 178)
      const half = H / 2 / view.ppd, la = clamp(view.lat, -86 + half, 86 - half)
      cv.g.setTransform(cv.dpr, 0, 0, cv.dpr, 0, 0)
      drawMap(cv.g, W, H, { lat: half > 85 ? 0 : la, lon: view.lon, ppd: view.ppd }, { theme: isNight ? THEMES.lamp : THEMES.vellum, u, labels: true, track: inMenu ? null : track.pts, runways: opts.airfields?.runways, stations, selected: sel, me: inMenu ? null : st })
      const sb = scaleBar(view.ppd, 180 * u); bar.style.width = `${sb.px}px`; barT.textContent = `${int(sb.nm)} NM`
    }
    worldReady.then(() => { dirty = true })
    return {
      node, back, pauses: true, toggle: /^map$/, resize() { dirty = true },
      shown() {
        build(); const st = S()
        sel = Math.min(sel, stations.length - 1); view = { lat: st.lat, lon: st.lon, z: zoom, ppd: 20 }; dirty = true
        focus(); if (!inMenu) target = { lat: st.lat, lon: st.lon }
        where.textContent = inMenu ? 'Pick a place to start.' : `You are at ${fix(Math.abs(st.lat), 2)}°${st.lat < 0 ? 'S' : 'N'} ${fix(Math.abs(st.lon), 2)}°${st.lon < 0 ? 'W' : 'E'}.`
      },
      tick: draw,
      key(c) {
        if (c === 'ArrowDown' || c === 'ArrowUp') { sel = (sel + (c === 'ArrowDown' ? 1 : -1) + stations.length) % stations.length; focus() }
        else if (c === 'ArrowRight') { zoom = Math.min(zoomSteps.length - 1, zoom + 1); dirty = true } else if (c === 'ArrowLeft') { zoom = Math.max(0, zoom - 1); dirty = true }
        else if (c === 'Enter') fly()
      }
    }
  }

  // ---- debrief: after a loss, or when the pilot ends the sortie
  let debriefReason = null, debriefStats = {}
  screens.debrief = () => {
    const h = el('h1'), why = el('p.why'), table = el('div.tbl'), cv = hidpi('dchart'), again = btn('Fly it again', () => { begin(); onAction({ type: 'restart' }) }, '.go')
    const items = [again, btn('World chart', () => go('map', true)), btn('Back to the hangar', () => { stack = []; onAction({ type: 'menu' }); if (screen !== 'menu') go('menu') })]
    const nav = lister(items, 0)
    const node = frame(el('div.scr.paper.debrief', null, el('div.sheet', null, el('header', null, h, why), el('div.split', null, table, el('div.dc', null, cv.cv)), el('div.acts', null, ...items.map(i => i.node)), keys([['↑', '↓'], 'choose'], ['Enter', 'confirm']))))
    function draw() {
      const b = cv.cv.parentElement, W = b.clientWidth, H = b.clientHeight
      if (!W) return
      cv.fit(W, H); cv.g.setTransform(cv.dpr, 0, 0, cv.dpr, 0, 0)
      const st = S(), P = track.pts.length ? track.pts : [[st.lat, st.lon]]
      const la = P.map(p => p[0]).concat(st.lat), lo = P.map(p => p[1]).concat(st.lon)
      const a0 = Math.min(...la), a1 = Math.max(...la), o0 = Math.min(...lo), o1 = Math.max(...lo), cs = Math.max(0.2, Math.cos((a0 + a1) / 2 * DEG))
      const ppd = clamp(Math.min(H * 0.62 / Math.max(a1 - a0, 0.01), W * 0.62 / Math.max((o1 - o0) * cs, 0.01)), 3, 150)
      drawMap(cv.g, W, H, { lat: (a0 + a1) / 2, lon: (o0 + o1) / 2, ppd }, { theme: isNight ? THEMES.lamp : THEMES.vellum, u, labels: true, track: P, me: st, runways: opts.airfields?.runways })
    }
    return {
      node, nav, pauses: true, resize: draw, back: null,
      shown() {
        const lost = debriefReason != null, st = S(), s = debriefStats
        node.classList.toggle('lost', lost)
        h.textContent = lost ? 'Aircraft lost' : 'Sortie report'
        why.textContent = lost ? debriefReason || 'Cause not established.' : own.tdCount && st.onGround ? 'Aircraft recovered. Crew returned to physiological support.' : 'Sortie ended in the air.'
        const pick = (...v) => v.find(x => Number.isFinite(x))
        const rowsD = [
          ['Time aloft', hms(pick(s.time, own.time))], ['Distance', `${int(pick(s.distance, own.distance) / NM)} NM`],
          ['Top speed', `Mach ${fix(pick(s.topMach, own.mach), 2)}`], ['Highest', `${int(Math.round(pick(s.topAltitude, own.alt) * FT / 100) * 100)} ft`],
          ['Peak airspeed', `${int(own.keas)} KEAS`], ['Peak load', `${fix(own.g, 1)} g`],
          ['Hottest skin', `${int(kToC(own.skin || st.skinTemp))} °C`], ['Fuel burned', `${int(Math.max(0, (own.fuel0 ?? st.fuel) - st.fuel) * LB)} lb`],
          [lost ? 'Sink rate at impact' : 'Last touchdown', own.td != null ? `${int(Math.abs(own.td) * FT * 60)} ft/min` : 'None']
        ]
        table.replaceChildren(cells(rowsD))
        nav.index = 0; draw(); worldReady.then(draw)
      }
    }
  }

  // ---------------------------------------------------------------- screen control
  const built = {}
  let hideTimer = 0
  function go(name, push = false) {
    if (push && screen) stack.push(screen)
    const prev = screen && built[screen]
    screen = name
    prev?.node.classList.remove('on')
    host.classList.toggle('open', !!name)
    if (!name) { stack = []; document.activeElement?.blur?.(); return }
    const s = built[name] ??= screens[name]()
    if (!s.node.parentNode) stage.append(s.node)
    s.node.classList.add('on')
    s.shown?.(); s.nav?.focus()
  }
  function back() { const p = stack.pop(); p ? go(p) : inMenu ? go('menu') : resume() }
  function resume() { go(null); onAction({ type: 'resume' }) }
  function begin() { stack = []; resetStats(); track.clear() }
  function showDebrief(reason, stats) { debriefReason = reason; debriefStats = stats ?? opts.flight?.stats ?? {}; stack = []; go('debrief') }
  const overlay = (name) => { if (loading) return; screen === name ? back() : go(name, !!screen) }

  let toastPending = null
  const toast = m => { hud.toast(m, now()); toastPending = m }

  let u = 1, isNight = false
  function resize() {
    u = clamp(Math.min(innerWidth / 1600, innerHeight / 900), 0.84, 2)
    host.style.setProperty('--u', `${u}px`)
    hud.layout(u); mini.fit(Math.round(206 * u), Math.round(150 * u)); miniKey = 0
    if (screen) built[screen]?.resize?.()
  }

  // ---------------------------------------------------------------- minimap
  const mini = hidpi('mini'), miniScale = el('span.ms')
  hud.mm.append(mini.cv, miniScale)
  let miniKey = 0, miniPpd = 60
  function drawMini(st, nav, t) {
    if (t < miniKey) return
    miniKey = t + 0.5
    const want = clamp(16000 / Math.max(60, st.groundSpeed || st.tas || 0) * u, 8 * u, 240 * u)
    miniPpd += (want - miniPpd) * 0.35
    const { g, w, h, dpr } = mini
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    drawMap(g, w, h, { lat: st.lat, lon: st.lon, ppd: miniPpd }, { theme: THEMES.panel, u: u * 0.9, track: track.pts, runways: opts.airfields?.runways, me: st, approach: nav?.ils ? nav.runway : null })
    const sb = scaleBar(miniPpd, 60 * u)
    miniScale.style.width = `${sb.px}px`; miniScale.textContent = `${sb.nm} NM`
  }

  // ---------------------------------------------------------------- navigation and objectives, read defensively
  let navCache = null, navAt = 0
  const NV = { name: '', bearing: 0, distance: 0, ils: false, loc: 0, gs: 0, runway: null }
  function readNav(st, t) {
    const n = opts.flight?.nav
    const runways = opts.airfields?.runways ?? []
    const r = n?.runway ?? n?.nearest
    let rw = typeof r === 'object' && r ? r : runways.find(x => x.id === (r ?? n?.id))
    let distance = n?.distance ?? n?.range, bearing = n?.bearing
    if (!rw || distance == null || bearing == null) {
      if (t > navAt || !navCache) {
        navAt = t + 0.5; navCache = null
        for (const x of runways) { const g = greatCircle(st.lat, st.lon, x.lat, x.lon); if (!navCache || g.distance < navCache.distance) navCache = { rw: x, ...g } }
      }
      if (!navCache) return null
      rw ??= navCache.rw; distance ??= navCache.distance; bearing ??= navCache.bearing
    }
    NV.runway = rw
    NV.name = [rw.airportName?.replace(/\s*\(.*\)$/, '').replace(' USAF Plant 42', '') ?? rw.airport ?? n?.airport, rw.name ?? rw.id].filter(Boolean).join(' ')
    NV.distance = distance; NV.bearing = bearing
    const ils = typeof n?.ils === 'object' && n.ils ? n.ils : n
    const loc = ils?.localizer ?? ils?.loc ?? ils?.locDev, gs = ils?.glideslope ?? ils?.gs ?? ils?.gsDev
    NV.ils = !st.onGround && Number.isFinite(loc) && Number.isFinite(gs) && (typeof n?.ils === 'boolean' ? n.ils : n?.onApproach ?? n?.approach ?? ils?.valid ?? ils?.active ?? distance < 18 * NM) !== false
    NV.hint = n?.hint ?? ''; NV.loc = loc ?? 0; NV.gs = gs ?? 0
    return NV
  }
  const OB = { title: '', now: '', hint: '', steps: [], index: 0 }
  function readObjectives() {
    const o = opts.flight?.objectives
    if (!o) return null
    const steps = Array.isArray(o) ? o : o.steps ?? o.items ?? o.list
    if (!steps?.length) return null
    const isDone = s => !!(s.done ?? s.complete ?? s.completed)
    let i = o.index ?? o.current ?? steps.findIndex(s => s.active)
    if (typeof i !== 'number') i = steps.findIndex(s => s === i || s.id === i)
    if (i < 0) i = steps.findIndex(s => !isDone(s))
    if (o.active === false || i < 0 || i >= steps.length) return null
    const c = steps[i]
    OB.title = o.title ?? 'First sortie'; OB.now = c.text ?? c.label ?? c.title ?? ''; OB.hint = c.hint ?? c.help ?? ''
    if (OB.steps.length !== steps.length) OB.steps = steps.map(() => ({ done: false }))
    steps.forEach((s, k) => { OB.steps[k].done = isDone(s) || k < i })
    OB.index = i
    return OB
  }

  // ---------------------------------------------------------------- beginner hints: shown until the thing has been done once or twice
  const learned = store('learned') ?? {}
  const pull = () => keyFor('pitch', opts.flight?.input?.invertPitch ? -1 : 1) ?? 'S'
  const up = () => keyFor('throttle', 1) ?? 'Shift'
  const HINTS = [
    { id: 'throttle', key: up, text: 'Hold for more throttle. Press again past MIL to light the burners', when: s => s.onGround && s.throttle < 0.75 && s.keas < 60 && !own.tdCount, done: s => s.throttle > 0.8 },
    { id: 'burnerlight', key: up, text: 'Press again to go past MIL into afterburner', when: s => s.onGround && s.throttle > 0.78 && s.throttle <= 0.81 && !own.tdCount, done: s => s.throttle > 0.83 },
    { id: 'rotate', key: pull, text: '180 KEAS: hold to raise the nose about 10°', when: s => s.onGround && s.keas > 165 && s.throttle > 0.5 && !own.tdCount, done: s => !s.onGround && s.keas > 150 },
    { id: 'gear', key: () => keyFor('gear') ?? 'G', text: 'Gear up before 300 KEAS', when: s => !s.onGround && s.gearTarget > 0.5 && s.verticalSpeed > 3 && s.agl > 15 && s.agl < 3000, done: s => !s.onGround && s.gearTarget < 0.5 },
    { id: 'burner', key: up, text: 'Burners on to push through Mach 1', when: s => !s.onGround && s.mach > 0.85 && s.mach < 1.05 && s.throttle < 0.8 && s.altitude > 6000 && s.gear < 0.1, done: s => s.mach > 1.1 },
    { id: 'climb', key: () => keyFor('ap.climb'), text: 'Let the autopilot fly the climb to Mach 3.2', when: s => !s.onGround && s.gear < 0.1 && s.agl > 1500 && s.verticalSpeed > 5 && s.mach < 2.5 && !s.autopilot?.enabled, done: s => s.autopilot?.enabled },
    { id: 'ap', key: () => keyFor('ap.hold'), text: 'Hold this altitude, heading and Mach', when: s => !s.onGround && s.mach > 2.5 && !s.autopilot?.enabled && Math.abs(s.bank) < 10, done: s => s.autopilot?.enabled },
    { id: 'warp', key: () => keyFor('warp.up'), text: 'Speed up time on a long leg', when: s => !s.onGround && s.mach > 2.8 && s.autopilot?.enabled && s.timeScale === 1, done: s => s.timeScale > 1 },
    { id: 'geardn', key: () => keyFor('gear') ?? 'G', text: 'Gear down for landing', when: s => !s.onGround && s.gearTarget < 0.5 && s.agl < 700 && s.keas < 300 && s.verticalSpeed < -1.5, done: s => !s.onGround && s.gearTarget > 0.5 && s.verticalSpeed < -1.5 },
    { id: 'chute', key: () => keyFor('chute') ?? 'P', text: 'Drag chute, then brakes', when: s => s.onGround && own.tdCount > 0 && s.keas > 60 && s.chute < 0.05, done: s => s.chute > 0.3 }
  ]
  let hintCur = null, hintSince = 0
  const HN = { key: '', text: '' }
  function hints(st, t) {
    if (hintCur) {
      if (hintCur.done(st)) { learned[hintCur.id] = (learned[hintCur.id] ?? 0) + 1; store('learned', learned); hintCur = null }
      else if (!hintCur.when(st) && t - hintSince > 1.5) hintCur = null
      else if (t - hintSince > 25) hintCur = null
    }
    if (!hintCur && !st.crashed) { for (const h of HINTS) if ((learned[h.id] ?? 0) < 2 && h.when(st) && h.key()) { if (h !== hintLast || t - hintSince > 60) { hintCur = hintLast = h; hintSince = t; HN.key = h.key(); HN.text = h.text } break } }
    return hintCur ? HN : null
  }
  let hintLast = null

  // ---------------------------------------------------------------- per-frame
  function sample(st, dt) {
    if (own.fuel0 == null || st.fuel > own.fuel0) own.fuel0 = st.fuel
    if (!st.onGround || st.groundSpeed > 5) { own.time += dt; own.distance += (st.groundSpeed || 0) * dt }
    if (st.mach > own.mach) own.mach = st.mach
    if (st.altitude > own.alt) own.alt = st.altitude
    if (st.keas > own.keas) own.keas = st.keas
    if (Math.abs(st.gLoad) > Math.abs(own.g) && own.time > 1) own.g = st.gLoad
    if (st.skinTemp > own.skin) own.skin = st.skinTemp
    if (st.onGround && !own.wasGround) { own.td = own.vs; own.tdCount++ }
    if (st.crashed && own.td == null) own.td = own.vs
    own.wasGround = st.onGround
    if (!st.onGround) own.vs = st.verticalSpeed
    track.push(st.lat, st.lon)
  }
  let nightAt = 0, lastSpawnKey = ''
  function update(ctx = {}) {
    const st = ctx.state ?? S(), t = now()
    viewCockpit = ctx.view === 'cockpit' || ctx.view?.mode === 'cockpit'
    if (t > nightAt) {
      nightAt = t + 0.5
      const sd = (ctx.sky ?? opts.sky)?.sunDirection
      if (sd) { enuBasis(st.lat, st.lon, E, N, U); isNight = sd.dot(U) < -0.03; night(isNight) }
    }
    const flying = !inMenu && !loading
    if (flying && !ctx.paused && !screen) sample(st, ctx.dt ?? 0)
    const show = flying && !screen
    const nav = show ? readNav(st, t) : null
    HARG.cockpit = viewCockpit; HARG.nav = nav; HARG.objective = show ? readObjectives() : null; HARG.hintNow = show ? hints(st, t) : null
    HARG.now = t; HARG.show = show; HARG.cleanMode = hudMode === 'clean'
    hud.update(st, HARG)
    if (show && hudMode === 'full' && !viewCockpit) drawMini(st, nav, t)
    if (screen) built[screen]?.tick?.()
  }
  const HARG = {}

  // ---------------------------------------------------------------- keys
  const CODES = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Escape'])
  function handleKey(e) {
    if (!screen) return false
    if (e.type === 'keyup') return false
    if (e.metaKey || e.ctrlKey || e.altKey || /^F\d+$/.test(e.code)) return false
    const s = built[screen], code = e.code === 'NumpadEnter' ? 'Enter' : e.code
    if (!CODES.has(code)) {
      if (s.toggle && !e.repeat && keymap.some(k => k.code === code && s.toggle.test(k.action))) back()
      return true
    }
    if (code === 'Escape') { if (!e.repeat) s.back?.(); return true }
    if (code === 'Enter' && e.repeat) return true
    if (s.nav) s.nav.key(code)
    else if (s.key) s.key(code)
    else if (s.scroll) s.scroll.scrollBy({ top: code === 'ArrowDown' ? 120 : code === 'ArrowUp' ? -120 : 0 })
    return true
  }

  // ---------------------------------------------------------------- loading
  function setLoading(p, what = '') {
    clearTimeout(hideTimer)
    p = clamp(p ?? 0, 0, 1)
    if (!loading && p >= 1) return
    if (!loading) { loading = true; go('loading') }
    const s = built.loading.set
    s.p(p.toFixed(3)); s.pct(`${Math.round(p * 100)}%`); if (what) s.what(what)
    if (p >= 1) { loading = false; if (screen === 'loading') hideTimer = setTimeout(() => { if (screen === 'loading') go(null) }, 400) }
  }

  addEventListener('resize', resize)
  resize()
  fontsReady.then(() => { hud.layout(u); if (screen) built[screen]?.resize?.() })

  const ui = {
    root: host, hud,
    update, handleKey, setLoading, toast,
    get isOpen() { return !!screen },
    get pausesSim() { return !!screen && built[screen].pauses },
    get screen() { return screen },
    showMenu() {
      clearTimeout(hideTimer); loading = false; stack = []
      if (inMenu && !titled) { if (!set.assists) onAction({ type: 'assists', value: false }); if (!set.sound) onAction({ type: 'mute', value: true }) }
      inMenu = true; set.time = set.weather = 'briefed'
      go(titled ? 'menu' : 'title')
    },
    hideMenu() { clearTimeout(hideTimer); loading = false; inMenu = false; titled = true; begin(); go(null) },
    showPause() { if (!loading && !inMenu && screen !== 'pause' && screen !== 'debrief') go('pause') },
    showHelp() { if (screen !== 'help') overlay('help') },
    toggleHelp() { overlay('help') }, toggleMap() { overlay('map') },
    toggleHud() { hudMode = hudMode === 'full' ? 'clean' : 'full'; store('hud', hudMode); if (hudMode === 'full') toast('Instruments on') },
    showCrash(reason, stats) { if (!inMenu) showDebrief(reason ?? '', stats) },
    showCredits() { go('credits', !!screen) }
  }
  return ui
}
