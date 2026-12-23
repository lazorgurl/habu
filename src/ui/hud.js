// In-flight HUD: three small titanium instrument plates pinned to the corners, a heading tape, annunciators and a hint placard.
// DOM text is written only when it changes; the two canvases redraw only when their quantised inputs change.
import { el, text, flag, cssVar, hidpi, int, fix, pad3, clamp, kToC, KT, FT, NM, LB } from './util.js'
import { F_ENGRAVED, F_TEXT } from './fonts.js'

const INK = '#ece6d6', DIM = 'rgba(236,230,214,.55)', AMBER = '#ffb24a', RED = '#ff5a43', BLACK = '#0b0c0d'
const LIMIT_CIT = 427, MIL = 0.8

const win = (label, unit, cls = '') => {
  const v = el('b')
  return { node: el(`div.win${cls}`, null, el('span.lb', null, label), v, el('i', null, unit)), set: text(v), el: v }
}
const lamp = (label) => {
  const n = el('span.lamp', null, label)
  const on = flag(n, 'on'), warn = flag(n, 'warn'), cau = flag(n, 'cau'), t = text(n)
  return { node: n, set(state) { on(state === 1); cau(state === 2); warn(state === 3) }, label: t }
}

export function createHUD() {
  // ---- air data plate, bottom left
  const att = hidpi('att')
  const keas = win('KEAS', 'KT'), mach = win('MACH', 'NO.'), alt = win('ALT', 'FT')
  const vs = win('V/S', 'FT/MIN', '.sm'), aoa = win('ALPHA', 'DEG', '.sm'), g = win('LOAD', 'G', '.sm'), agl = win('AGL', 'FT', '.sm')
  const attBank = text(el('b')), pitchT = el('b'), bankT = el('b')
  const air = el('section.plate.air', { 'aria-label': 'Air data' },
    el('div.ball', null, att.cv, el('div.pb', null, el('span', null, 'P ', pitchT), el('span', null, 'B ', bankT))),
    el('div.tdi', null, keas.node, mach.node, alt.node),
    el('div.sub', null, vs.node, aoa.node, g.node, agl.node))
  const setPitch = text(pitchT), setBank = text(bankT)
  const alphaHot = flag(aoa.node, 'hot'), alphaRed = flag(aoa.node, 'red'), gRed = flag(g.node, 'red'), kRed = flag(keas.node, 'red')

  // ---- propulsion plate, bottom right
  const lever = el('div.lever', null, el('div.ab'), el('div.fill'), el('div.fill.r'), el('div.knob'), el('span.t1', null, 'MAX'), el('span.t2', null, 'MIL'), el('span.t3', null, 'IDLE'))
  const lk = cssVar(lever, '--t'), le = cssVar(lever, '--l'), re = cssVar(lever, '--r')
  const thrT = el('b'), thrU = el('i')
  const setThr = text(thrT), setThrU = text(thrU), burn = flag(lever, 'lit')
  const row = (label, unit) => {
    const v = el('b'), bar = el('s'), n = el('div.row', null, el('span.lb', null, label), v, el('i', null, unit), bar)
    return { node: n, set: text(v), frac: cssVar(bar, '--f'), hot: flag(n, 'hot'), red: flag(n, 'red') }
  }
  const fuel = row('FUEL', 'LB'), cit = row('CIT', '°C'), skin = row('SKIN', '°C')
  const L = { gear: lamp('GEAR DN'), brk: lamp('BRAKE'), chute: lamp('CHUTE'), nav: lamp('NAV LT'), ldg: lamp('LDG LT') }
  const prop = el('section.plate.prop', { 'aria-label': 'Propulsion and systems' },
    el('div.thr', null, el('span.lb', null, 'THROTTLE'), lever, el('div.thv', null, thrT, thrU)),
    el('div.rows', null, fuel.node, cit.node, skin.node),
    el('div.lamps', null, ...Object.values(L).map(l => l.node)))

  // ---- top centre: heading tape, modes, warnings
  const tape = hidpi('tape')
  const ap = el('span.ap'), warp = el('span.warp'), apT = text(ap), warpT = text(warp), apOn = flag(ap, 'on'), warpOn = flag(warp, 'on')
  const w0 = el('div.w0'), w1 = el('div.w1'), w0t = text(w0), w1t = text(w1), w0o = flag(w0, 'on'), w1o = flag(w1, 'on')
  const top = el('section.top', null, el('div.tapebox', null, tape.cv, el('span.u', null, 'HDG °T')), el('div.modes', null, ap, warp), el('div.warns', { role: 'alert' }, w0, w1))

  // ---- nearest runway / ILS, top right (map canvas is mounted into .mm by the owner)
  const rwName = el('b'), rwBrg = el('b'), rwDst = el('b'), ils = hidpi('ils')
  const nameT = text(rwName), brgT = text(rwBrg), dstT = text(rwDst)
  const mm = el('div.mm'), ilsTx = el('p'), ilsBox = el('div.ilsbox', null, ils.cv, el('div', null, el('span.lb', null, 'ILS'), ilsTx))
  const navBox = el('section.plate.nav', { 'aria-label': 'Navigation' }, mm,
    el('div.rw', null, el('span.lb', null, 'NEAREST RUNWAY'), rwName, el('div.bd', null, el('span', null, rwBrg, el('i', null, '°T')), el('span', null, rwDst, el('i', null, 'NM')))),
    ilsBox)
  const navOn = flag(navBox, 'on'), ilsOn = flag(ilsBox, 'on'), ilsT = text(ilsTx)

  // ---- objective tracker and hint placard
  const obHead = el('h2'), obNow = el('p.now'), obHint = el('p.how'), obList = el('ol')
  const obHT = text(obHead), obNT = text(obNow), obHiT = text(obHint)
  const obj = el('section.obj', { 'aria-label': 'Sortie objectives', 'aria-live': 'polite' }, obHead, obNow, obHint, obList), objOn = flag(obj, 'on')
  const hintKey = el('kbd'), hintTx = el('span'), hint = el('div.hint', { role: 'status' }, hintKey, hintTx)
  const hkT = text(hintKey), htT = text(hintTx), hintOn = flag(hint, 'on'), hkHide = flag(hintKey, 'none')
  const toast = el('div.toast', { role: 'status' }), toastT = text(toast), toastOn = flag(toast, 'on')
  let toastUntil = 0

  const root = el('div.hud', null, obj, top, navBox, air, prop, el('div.foot', null, toast, hint))
  const inCockpit = flag(root, 'cockpit'), hidden = flag(root, 'off'), clean = flag(root, 'clean')

  let u = 1, attKey = '', tapeKey = '', ilsKey = ''
  function layout(scale) {
    u = scale
    att.fit(Math.round(132 * u), Math.round(132 * u)); tape.fit(Math.round(430 * u), Math.round(40 * u)); ils.fit(Math.round(86 * u), Math.round(86 * u))
    attKey = tapeKey = ilsKey = ''
  }

  function drawAtt(pitch, bank, fpa) {
    const k = `${Math.round(pitch * 5)}|${Math.round(bank * 3)}|${Math.round(fpa * 4)}`
    if (k === attKey) return
    attKey = k
    const { g: c, w, dpr } = att, R = w / 2, s = u, ppd = 1.75 * s
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, w); c.translate(R, R)
    c.save()
    c.beginPath(); c.arc(0, 0, R - 9 * s, 0, 7); c.clip()
    c.rotate(-bank * Math.PI / 180)
    const y = clamp(pitch, -80, 80) * ppd
    c.fillStyle = '#aeb0a8'; c.fillRect(-R, -3 * R, 2 * R, 3 * R + y)
    c.fillStyle = '#17181a'; c.fillRect(-R, y, 2 * R, 4 * R)
    c.fillStyle = INK; c.fillRect(-R, y - 0.75 * s, 2 * R, 1.5 * s)
    c.font = `${10 * s}px ${F_ENGRAVED}`; c.textAlign = 'center'; c.textBaseline = 'middle'
    const p0 = Math.round(pitch / 10) * 10
    for (let p = p0 - 30; p <= p0 + 30; p += 10) {
      if (!p || p > 90 || p < -90) continue
      const yy = y - p * ppd
      c.fillStyle = c.strokeStyle = p > 0 ? '#101112' : INK
      const h = p % 30 ? 10 : 17
      c.fillRect(-h * s, yy - 0.5 * s, h * 2 * s, s)
      if (p % 20 === 0 || p % 30 === 0) { c.fillText(Math.abs(p), (h + 9) * s, yy); c.fillText(Math.abs(p), -(h + 9) * s, yy) }
    }
    // ground perspective lines, as on a drum-type indicator
    c.strokeStyle = 'rgba(236,230,214,.2)'; c.lineWidth = s; c.beginPath()
    for (const x of [-60, -28, 0, 28, 60]) { c.moveTo(x * 0.18 * s, y); c.lineTo(x * 1.6 * s, y + 90 * s) }
    c.stroke()
    c.restore()
    c.strokeStyle = 'rgba(236,230,214,.3)'; c.lineWidth = 1.5 * s; c.beginPath(); c.arc(0, 0, R - 9 * s, 0, 7); c.stroke()
    // bank scale + pointer
    c.strokeStyle = INK; c.lineWidth = 1.2 * s; c.beginPath()
    for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
      const r = a * Math.PI / 180, l = a % 30 ? 4 : 8
      c.moveTo(Math.sin(r) * (R - 1), -Math.cos(r) * (R - 1)); c.lineTo(Math.sin(r) * (R - 1 - l * s), -Math.cos(r) * (R - 1 - l * s))
    }
    c.stroke()
    c.save(); c.rotate(-bank * Math.PI / 180); c.fillStyle = '#ff5a43'
    c.beginPath(); c.moveTo(0, -R + 9 * s); c.lineTo(-5 * s, -R + 18 * s); c.lineTo(5 * s, -R + 18 * s); c.fill(); c.restore()
    // flight path marker
    const fy = clamp((pitch - fpa) * ppd, -44 * s, 44 * s)
    c.strokeStyle = '#0b0c0d'; c.lineWidth = 3.6 * s; c.beginPath(); c.arc(0, fy, 3.8 * s, 0, 7); c.stroke()
    c.strokeStyle = AMBER; c.lineWidth = 1.8 * s; c.stroke()
    // fixed aircraft symbol
    for (const [lw, col] of [[5 * s, BLACK], [2.4 * s, '#ff7a3a']]) {
      c.strokeStyle = col; c.lineWidth = lw; c.lineCap = 'round'; c.beginPath()
      c.moveTo(-38 * s, 0); c.lineTo(-17 * s, 0); c.lineTo(-9 * s, 6 * s); c.lineTo(0, 0); c.lineTo(9 * s, 6 * s); c.lineTo(17 * s, 0); c.lineTo(38 * s, 0); c.stroke()
    }
  }

  function drawTape(h, bug, brg) {
    const k = `${Math.round(h * 5)}|${bug ?? ''}|${brg == null ? '' : Math.round(brg)}`
    if (k === tapeKey) return
    tapeKey = k
    const { g: c, w, h: H, dpr } = tape, s = u, ppd = w / 72
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, H)
    c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.fillStyle = INK
    c.font = `${15 * s}px ${F_ENGRAVED}`
    const fade = x => clamp((w / 2 - Math.abs(x - w / 2)) / (46 * s), 0, 1)
    for (let d = Math.ceil((h - 36) / 5) * 5; d <= h + 36; d += 5) {
      const x = w / 2 + (d - h) * ppd, a = fade(x)
      if (a <= 0) continue
      c.globalAlpha = a
      const L10 = d % 10 === 0
      c.fillRect(x - 0.6 * s, H - (L10 ? 11 : 6) * s, 1.2 * s, (L10 ? 11 : 6) * s)
      if (L10 && Math.abs(x - w / 2) > 27 * s) {
        const n = ((d % 360) + 360) % 360
        c.fillText({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[n] ?? String(n / 10).padStart(2, '0'), x, H - 15 * s)
      }
    }
    c.globalAlpha = 1
    const mark = (deg, col, shape) => {
      let d = ((deg - h + 540) % 360) - 180
      const x = clamp(w / 2 + d * ppd, 5 * s, w - 5 * s)
      c.fillStyle = col; c.beginPath()
      if (shape) { c.moveTo(x - 7 * s, H - 9 * s); c.lineTo(x + 7 * s, H - 9 * s); c.lineTo(x + 7 * s, H); c.lineTo(x + 3 * s, H); c.lineTo(x, H - 5 * s); c.lineTo(x - 3 * s, H); c.lineTo(x - 7 * s, H) }
      else { c.moveTo(x, H - 13 * s); c.lineTo(x + 5 * s, H - 6 * s); c.lineTo(x, H + 1); c.lineTo(x - 5 * s, H - 6 * s) }
      c.fill()
    }
    if (brg != null) mark(brg, '#9fb8a0', 0)
    if (bug != null) mark(bug, AMBER, 1)
    // lubber box
    c.fillStyle = BLACK; c.fillRect(w / 2 - 25 * s, 1 * s, 50 * s, 24 * s)
    c.strokeStyle = INK; c.lineWidth = s; c.strokeRect(w / 2 - 25 * s, 1.5 * s, 50 * s, 23.5 * s)
    c.fillStyle = INK; c.font = `600 ${22 * s}px ${F_TEXT}`; c.fillText(pad3(h), w / 2, 20.5 * s)
    c.beginPath(); c.moveTo(w / 2 - 6 * s, 25 * s); c.lineTo(w / 2 + 6 * s, 25 * s); c.lineTo(w / 2, 32 * s); c.fill()
  }

  function drawILS(loc, gs) {
    const k = `${Math.round(loc * 50)}|${Math.round(gs * 50)}`
    if (k === ilsKey) return
    ilsKey = k
    const { g: c, w, dpr } = ils, m = w / 2, s = u, R = 34 * s
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, w)
    c.fillStyle = DIM
    for (const d of [-1, -0.5, 0.5, 1]) { c.beginPath(); c.arc(m + d * R, m, 2 * s, 0, 7); c.arc(m, m + d * R, 2 * s, 0, 7); c.fill() }
    c.strokeStyle = INK; c.lineWidth = 1.2 * s; c.beginPath(); c.arc(m, m, 5 * s, 0, 7); c.stroke()
    const lx = m + clamp(loc, -1.12, 1.12) * R, gy = m - clamp(gs, -1.12, 1.12) * R
    c.lineWidth = 2.4 * s; c.lineCap = 'round'
    c.strokeStyle = Math.abs(loc) >= 1 ? RED : AMBER; c.beginPath(); c.moveTo(lx, m - R); c.lineTo(lx, m + R); c.stroke()
    c.strokeStyle = Math.abs(gs) >= 1 ? RED : AMBER; c.beginPath(); c.moveTo(m - R, gy); c.lineTo(m + R, gy); c.stroke()
  }

  const obItems = []
  function objectives(o) {
    objOn(!!o)
    if (!o) return
    obHT(o.title); obNT(o.now); obHiT(o.hint)
    while (obItems.length < o.steps.length) { const n = el('li'); obList.append(n); obItems.push({ n, done: flag(n, 'done'), cur: flag(n, 'cur'), show: flag(n, 'show') }) }
    obItems.forEach((it, i) => { it.show(i < o.steps.length); it.done(i < o.steps.length && o.steps[i].done); it.cur(i === o.index) })
  }

  const annunciate = w => typeof w === 'string' ? w : w?.text ?? w?.label ?? ''
  function update(s, { cockpit, nav, objective, hintNow, now, show, cleanMode }) {
    hidden(!show); clean(cleanMode)
    if (!show) return
    inCockpit(cockpit)
    toastOn(now < toastUntil)
    if (cleanMode) return
    const ws = s.warnings ?? []
    w0o(ws.length > 0); if (ws.length) w0t(annunciate(ws[0]).toUpperCase())
    w1o(ws.length > 1); if (ws.length > 1) w1t(ws.slice(1, 4).map(annunciate).join('  ·  ').toUpperCase())
    const a = s.autopilot
    apOn(a?.enabled)
    if (a?.enabled) {
      const m = (a.mode || '').toUpperCase()
      apT(`AUTOPILOT  ${m ? m + '  ' : ''}HDG ${pad3(a.heading)}°  ALT ${int(a.altitude * FT / 100) === '---' ? '---' : int(Math.round(a.altitude * FT / 100) * 100)} FT${a.mach > 0 ? `  M ${fix(a.mach, 2)}` : ''}`)
    }
    warpOn(s.timeScale !== 1); if (s.timeScale !== 1) warpT(`TIME ×${s.timeScale}`)
    objectives(objective)
    hintOn(!!hintNow)
    if (hintNow) { hkHide(!hintNow.key); if (hintNow.key) hkT(hintNow.key); htT(hintNow.text) }

    navOn(!!nav)
    if (nav) {
      nameT(nav.name); brgT(pad3(nav.bearing)); dstT(nav.distance >= 99.5 * NM ? int(nav.distance / NM) : fix(nav.distance / NM, 1))
      ilsOn(nav.ils)
      if (nav.ils) { drawILS(nav.loc, nav.gs); ilsT(nav.hint || 'Fly toward the bars') }
    }
    if (cockpit) return

    drawTape(s.heading, a?.enabled ? Math.round(a.heading) : null, nav ? nav.bearing : null)
    const fpa = s.tas > 15 && !s.onGround ? Math.asin(clamp(s.verticalSpeed / Math.max(s.tas, 1), -1, 1)) * 57.2958 : 0
    drawAtt(s.pitch, s.bank, fpa)
    setPitch(`${s.pitch < 0 ? '−' : '+'}${Math.abs(Math.round(s.pitch))}°`)
    setBank(`${Math.abs(Math.round(s.bank))}°${Math.abs(s.bank) < 0.5 ? '' : s.bank > 0 ? 'R' : 'L'}`)
    keas.set(String(Math.round(s.keas))); kRed(s.keas > 450)
    mach.set(fix(s.mach, 2))
    const af = s.altitude * FT
    alt.set(int(af > 20000 ? Math.round(af / 50) * 50 : Math.round(af / 10) * 10))
    const v = Math.round(s.verticalSpeed * FT * 60 / 50) * 50
    vs.set(`${v > 0 ? '+' : v < 0 ? '−' : ''}${int(Math.abs(v))}`)
    aoa.set(fix(s.alpha, 1).replace('-', '−')); alphaHot(s.alpha > 11 && s.alpha <= 14); alphaRed(s.alpha > 14)
    g.set(fix(s.gLoad, 1).replace('-', '−')); gRed(s.gLoad > 2.6 || s.gLoad < -0.2)
    const h = Math.max(0, s.agl * FT); agl.set(h < 5000 ? int(h < 200 ? h : Math.round(h / 10) * 10) : '5,000+')

    const t = clamp(s.throttle, 0, 1), e0 = s.engines[0], e1 = s.engines[1], b = Math.max(e0.burner, e1.burner)
    const level = e => e.running === false ? 0 : e.burner > 0.02 ? MIL + (1 - MIL) * e.burner : MIL * clamp(((e.n1 > 2 ? e.n1 / 100 : e.n1) - 0.4) / 0.6, 0, 1)
    lk(t.toFixed(3)); le(level(e0).toFixed(2)); re(level(e1).toFixed(2)); burn(b > 0.05)
    if (t > MIL + 0.002) { setThr(`AB ${Math.round((t - MIL) / (1 - MIL) * 100)}`); setThrU('%') } else { setThr(String(Math.round(t / MIL * 100))); setThrU('% MIL') }
    const lb = s.fuel * LB
    fuel.set(int(Math.round(lb / 100) * 100)); fuel.frac(clamp(lb / 80280, 0, 1).toFixed(3)); fuel.hot(lb < 15000 && lb >= 6000); fuel.red(lb < 6000)
    const ci = kToC(s.tit), sk = kToC(s.skinTemp)
    cit.set(String(Math.round(ci)).replace('-', '−')); cit.frac(clamp(ci / 500, 0, 1).toFixed(2)); cit.hot(ci > LIMIT_CIT - 25 && ci <= LIMIT_CIT); cit.red(ci > LIMIT_CIT)
    skin.set(String(Math.round(sk)).replace('-', '−')); skin.frac(clamp(sk / 500, 0, 1).toFixed(2)); skin.hot(sk > 400 && sk <= 440); skin.red(sk > 440)
    const moving = Math.abs(s.gear - s.gearTarget) > 0.01
    L.gear.label(moving ? 'GEAR ···' : s.gear > 0.5 ? 'GEAR DN' : 'GEAR UP'); L.gear.set(moving ? 2 : s.gear > 0.5 ? 1 : 0)
    L.brk.set(s.brakes > 0.05 ? 2 : 0); L.chute.set(s.chute > 0.02 ? 3 : 0)
    L.nav.set(s.lights?.nav || s.lights?.strobe ? 1 : 0); L.ldg.set(s.lights?.landing ? 1 : 0)
  }
  return { root, mm, layout, update, toast(msg, now, secs = 2.6) { toastT(msg); toastUntil = now + secs } }
}
