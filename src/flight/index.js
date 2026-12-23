// Flight: fixed 240 Hz simulation behind the shared state object. update(realDt) applies state.timeScale itself.
import { Quaternion, Vector3 } from 'three'
import { attitudeFromQuaternion, attitudeQuaternion, ecefToGeodetic, enuBasis, geodeticToECEF } from '../core/geo.js'
import { FT, KT, RHO0, atmosphere } from './atmosphere.js'
import { DEG, G0, SPEC, alphaForLift, dragCoefficient, engineRatings } from './model.js'
import { DT, K_STRUT, createBody, geodesy, kinematics, resetEngines, step, triggerUnstart, mulberry } from './physics.js'
import { createControl } from './control.js'
import { AP_DT, createAutopilot } from './autopilot.js'
import { alongOf, createNav, createObjectives, surfaceOf } from './nav.js'
import { createInput } from './input.js'

export { KEYMAP } from './input.js'
const clamp = (x, a, b) => x < a ? a : x > b ? b : x
const WARPS = [1, 2, 4, 8, 16]
const SLOW = Math.round(AP_DT / DT)                          // autopilot, nav, wind: every 12 steps
const DETENT = 0.8

export function createFlight({ state, globe, airfields, sky, contactPoints, input: givenInput } = {}) {
  const b = createBody(contactPoints)
  const control = createControl()
  const navSystem = createNav(airfields?.runways ?? [])
  const autopilot = createAutopilot(navSystem, (la, lo) => heightAt(la, lo))
  const input = givenInput ?? createInput().attach()
  const listeners = new Map()
  const on = (event, fn) => { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(fn); return () => listeners.get(event).delete(fn) }
  const emit = (event, detail = {}) => { for (const fn of listeners.get(event) ?? []) fn(detail); for (const fn of listeners.get('*') ?? []) fn(event, detail) }
  const say = text => emit('message', { text })
  const objectives = createObjectives(emit)
  const stats = { topMach: 0, topAltitude: 0, distance: 0, time: 0 }

  const act = { throttle: 0, brake: 0, gear: null, chute: null, parking: true, done: false }
  const stick = { pitch: 0, roll: 0, yaw: 0, pitchOn: false, rollOn: false }
  let lever = 0, detent = 0, detentPress = 0, lastEff = 0
  let accumulator = 0, slow = 0, wantedWarp = 0, brakes = 0, lastBrakeKey = false, airborne = false, groundTick = 0, terrainAhead = -1e9, warnTick = 0
  const prevP = new Vector3(), prevQ = new Quaternion(), curQ = new Quaternion(), geo = {}, att = {}
  const e = new Vector3(), n = new Vector3(), u = new Vector3()

  // ---------------------------------------------------------------- terrain
  const heightAt = (lat, lon) => { const h = globe?.heightAt?.(lat, lon); return Number.isFinite(h) ? h : 0 }
  function sampleGround(teleported) {
    const g = b.ground, was = b.agl, had = g.valid && !teleported
    const rw = b.h < 9000 ? navSystem.runwayUnder(b) : null
    let hE = 0, hN = 0
    if (rw) {
      g.height = surfaceOf(rw, alongOf(rw, b)); g.paved = true
      hE = rw.slope * Math.sin(rw.heading * DEG); hN = rw.slope * Math.cos(rw.heading * DEG)
    } else {
      g.paved = false
      g.height = heightAt(b.lat, b.lon)
      if (b.h - g.height < 400) {
        const d = 12, dLat = d / 111320, dLon = d / (111320 * Math.max(0.05, Math.cos(b.lat * DEG)))
        hE = clamp((heightAt(b.lat, b.lon + dLon) - g.height) / d, -0.35, 0.35)
        hN = clamp((heightAt(b.lat + dLat, b.lon) - g.height) / d, -0.35, 0.35)
      }
    }
    const nx = b.ux - b.ex * hE - b.nx * hN, ny = b.uy - b.ey * hE - b.ny * hN, nz = b.uz - b.nz * hN, l = 1 / Math.hypot(nx, ny, nz)
    const d = b.h - g.height
    g.px = b.x - b.ux * d; g.py = b.y - b.uy * d; g.pz = b.z - b.uz * d
    g.nx = nx * l; g.ny = ny * l; g.nz = nz * l; g.valid = true
    b.agl = d * (b.ux * g.nx + b.uy * g.ny + b.uz * g.nz)
    // A finer terrain tile arriving under a parked aircraft must lift it, not launch it.
    const jump = (was - b.agl) / (b.ux * g.nx + b.uy * g.ny + b.uz * g.nz)
    if (had && b.wow && Math.abs(jump) > 0.2 + b.gs * 0.012) {
      b.x += b.ux * jump; b.y += b.uy * jump; b.z += b.uz * jump; b.agl = was
      prevP.addScaledVector(u.set(b.ux, b.uy, b.uz), jump)
    }
  }

  // ---------------------------------------------------------------- pilot actions
  const setWarp = i => { wantedWarp = i; applyWarp(true) }
  function warpCap() {
    if (b.wow || b.crash) return 0
    const slowTerrain = !control.assists ? 1e9 : b.agl
    return slowTerrain < 350 ? 0 : slowTerrain < 1500 ? 2 : 4
  }
  function applyWarp(user) {
    const cap = warpCap(), w = Math.min(wantedWarp, cap)
    if (wantedWarp > cap) { if (user && cap === 0) say('Time warp works once you are airborne and clear of the ground'); wantedWarp = cap }
    if (state.timeScale !== WARPS[w]) { state.timeScale = WARPS[w]; emit('warp', { timeScale: WARPS[w] }) }
  }
  const apOff = why => { if (autopilot.enabled) { lever = clamp(autopilot.thrFilter, 0, 1); autopilot.disengage(control); emit('autopilot', { mode: '' }); if (why) say(why) } }
  const apOn = (mode, text) => {
    if (b.crash) return
    if (mode !== 'CLIMB' && b.wow) return say('Take off first, then press Z')
    act.done = false
    autopilot.engage(mode, b, lever)
    if (autopilot.enabled) { emit('autopilot', { mode }); say(text) }
  }
  const setGear = down => {
    if (b.gearTarget === (down ? 1 : 0)) return
    if (!down && b.wow) return say('The gear stays down while you are on the ground')
    b.gearTarget = down ? 1 : 0; state.gearTarget = b.gearTarget; emit('gear', { down })
  }
  const setChute = out => {
    if (out === b.chuteOut) return
    if (out && !b.wow && b.agl > 12) return say('Drag chute: wait until the wheels are down')
    if (out && b.keas > SPEC.chuteLimitKeas) return say('Too fast for the chute: below 210 knots')
    if (out && b.keas < 40) return
    b.chuteOut = out; emit('chute', { out })
  }
  const setLever = t => { if (autopilot.enabled) apOff('Autopilot off: you have the throttle'); lever = t; detent = 0 }
  const bind = {
    gear: () => setGear(b.gearTarget < 0.5),
    chute: () => setChute(!b.chuteOut),
    lights: () => { state.lights.landing = !state.lights.landing },
    refuel: () => { b.fuel = SPEC.fuelMax; for (const g of b.eng) g.teb = 16; say('Tanks full: 80,280 lb of JP-7') },
    unstarts: () => { b.unstartsEnabled = !b.unstartsEnabled; say(b.unstartsEnabled ? 'Inlet unstarts on' : 'Inlet unstarts off') },
    'pitch.invert': () => { input.invertPitch = !input.invertPitch; say(input.invertPitch ? 'Pitch keys: up is nose up' : 'Pitch keys: down is nose up') },
    'throttle.max': () => { setLever(1) }, 'throttle.mil': () => { setLever(DETENT) }, 'throttle.idle': () => { setLever(0) },
    'ap.hold': () => autopilot.enabled ? apOff('Autopilot off') : apOn('HOLD', 'Autopilot on: holding altitude, heading and Mach'),
    'ap.climb': () => autopilot.mode === 'CLIMB' ? apOff('Autopilot off') : apOn('CLIMB', 'Auto climb: Mach 3.2 at 80,000 ft'),
    'ap.land': () => autopilot.mode === 'LAND' ? apOff('Autopilot off') : apOn('LAND', `Auto approach: ${navSystem.current?.airport ?? 'nearest runway'}`),
    'warp.up': () => { if (wantedWarp > 0 && wantedWarp >= warpCap()) setWarp(0); else setWarp((wantedWarp + 1) % WARPS.length) },
    'warp.reset': () => setWarp(0)
  }
  for (const [a, fn] of Object.entries(bind)) input.on(a, fn)

  // Throttle keys: smooth travel with a hard stop at military. Press again, or keep holding a second, to enter burner.
  function moveLever(dt) {
    const k = input.axis('throttle')
    if (k === 0) { detent = 0; return }
    if (autopilot.enabled) {
      if (autopilot.mode === 'HOLD') { autopilot.mach = clamp(autopilot.mach + k * dt * 0.12, 0.3, SPEC.maxMach); return }
      apOff('Autopilot off: you have the throttle')
    }
    if (detent > 0) {
      detent -= dt
      if (input.presses('throttle') === detentPress && detent > 0) return
      detent = 0
      lever += k * 1e-4
    }
    const next = clamp(lever + k * dt * (lever > DETENT ? 0.22 : 0.36), 0, 1)
    if ((lever < DETENT && next >= DETENT) || (lever > DETENT && next <= DETENT)) {
      lever = DETENT; detent = k > 0 ? 0.9 : 0.35; detentPress = input.presses('throttle')
    } else lever = next
  }

  // ---------------------------------------------------------------- one physics step
  function tick() {
    const warp = state.timeScale, real = DT / warp
    const shaped = input.step(real)
    // Under time warp the keys keep their real-time meaning: the commanded rate is divided by the warp factor.
    stick.pitch = shaped.pitch / warp; stick.roll = shaped.roll / warp; stick.yaw = shaped.yaw
    stick.pitchOn = input.axis('pitch') !== 0; stick.rollOn = input.axis('roll') !== 0
    moveLever(real)

    if (slow-- <= 0) {
      slow = SLOW - 1
      const w = sky?.windAt?.(b.h)
      b.windE = w?.east ?? 0; b.windN = w?.north ?? 0; b.turbulence = clamp(sky?.turbulence ?? 0, 0, 1)
      navSystem.update(b, (b.psi / DEG + 360) % 360)
      objectives.update(b, AP_DT)
      const { nav } = navSystem
      control.trackBias = nav.onRunway && Math.abs(Math.sin(b.psi - nav.runwayHeading * DEG)) < 0.2 && b.gs > 8
        ? nav.runwayHeading * DEG - clamp(nav.cross / Math.max(120, b.gs * 6), -0.05, 0.05) : null
      if (autopilot.enabled) {
        if (stick.pitch !== 0 && autopilot.mode !== 'HOLD' && !b.wow) apOff('Autopilot off: you have control')
        else {
          act.gear = act.chute = null; act.brake = 0
          autopilot.update(b, control, act, stick)
          if (autopilot.enabled) lever = act.throttle
          if (act.gear !== null) setGear(act.gear === 1)
          if (act.chute !== null) setChute(act.chute)
          if (autopilot.message) { say(autopilot.message); autopilot.message = null }
          if (act.done) { act.done = false; apOff('Stopped. Welcome back.') }
        }
      } else { control.thetaCmd = null; act.brake = 0 }
      warnings()
      applyWarp(false)
    }
    if (groundTick-- <= 0) { groundTick = b.agl < 150 ? 3 : b.agl < 1500 ? 24 : 120; sampleGround(false) }

    // Assists: ease the power back before the airframe or inlet limits do it the hard way.
    let eff = lever
    if (control.assists) {
      const over = Math.max((b.keas - 464) / 30, (b.mach - 3.24) / 0.1, 0)
      if (over > 0) eff = Math.min(lever, 1 - clamp(over, 0, 1))
    }
    b.throttleRate += ((eff - lastEff) / DT / warp - b.throttleRate) * 0.05
    lastEff = b.throttle = eff
    const key = input.held('brakes')
    if (key !== lastBrakeKey) { lastBrakeKey = key; if (key) emit('brakes') }
    if (b.wow && b.gs < 1.2 && lever < 0.1 && control.assists) act.parking = true
    if (act.parking && (lever > 0.14 || !b.wow)) act.parking = false
    const goal = act.parking ? 1 : Math.max(key ? 1 : 0, act.brake)
    brakes += clamp(goal - brakes, -5 * DT, 2.2 * DT)
    b.brake = act.parking ? 1 : brakes
    control.update(b, stick)
    step(b)

    // ---- events
    if (b.event) {
      const ev = b.event; b.event = null
      emit(ev.type, ev)
      if (ev.type === 'unstart') { setWarp(0); say(`Inlet unstart, ${ev.side ? 'right' : 'left'} engine. Restarting: ease off and hold steady`) }
      if (ev.type === 'chuteTorn') say('The chute tore away: too fast')
      if (ev.type === 'tailstrike') say('Tail strike')
    }
    if (!airborne && !b.wow && b.agl + b.contacts[1].y > 1.5) { airborne = true; emit('liftoff', { keas: b.keas }) }
    if (airborne && b.wow) { airborne = false; emit('touchdown', { verticalSpeed: b.touchdown, keas: b.keas }) }
    stats.time += DT
    stats.distance += b.gs * DT
    if (b.mach > stats.topMach) stats.topMach = b.mach
    if (b.h > stats.topAltitude) stats.topAltitude = b.h
    if (b.crash) crash()
  }

  function crash() {
    apOff()
    state.crashed = true; state.crashReason = b.crash
    b.vx = b.vy = b.vz = b.p = b.q = b.r = 0
    for (const g of b.eng) Object.assign(g, { running: false, lit: false, ab: 0, n1: 0, ff: 0, thrust: 0 })
    b.V = b.gs = b.vs = b.mach = b.keas = b.qbar = 0; b.gLoad = 1; b.buffet = 0; b.wheelSpeed = 0
    state.warnings.length = 0
    wantedWarp = 0; state.timeScale = 1
    emit('crash', { reason: b.crash })
  }

  // ---------------------------------------------------------------- warnings (20 Hz)
  function warnings() {
    if (warnTick-- <= 0) {
      warnTick = 4
      const t = 9, d = b.gs * t
      terrainAhead = -1e9
      if (b.agl < 4000 && d > 100 && !navSystem.nav.onRunway) {
        const tr = b.psi, lat = b.lat + Math.cos(tr) * d / 111320, lon = b.lon + Math.sin(tr) * d / (111320 * Math.max(0.05, Math.cos(b.lat * DEG)))
        terrainAhead = heightAt(lat, lon)
      }
    }
    const w = state.warnings, air = !b.wow, E = b.eng; w.length = 0
    const landing = b.gearTarget > 0 && navSystem.nav.ils && Math.abs(navSystem.nav.locDeg) < 4
    const impact = b.vs < -4 ? b.agl / -b.vs : 1e9
    if (air && !landing && b.agl > 5 && (impact < 9 || (b.h + b.vs * 9 < terrainAhead + 45 && b.keas > 230))) w.push('PULL UP')
    b.stalled = air && b.V > 25 && (b.alpha > 15.6 * DEG || (control.limited && b.alpha > control.alphaLim - 0.6 * DEG && b.gLoad * G0 < b.gn * 0.93 * Math.cos(b.gamma)))
    if (b.stalled) w.push('STALL')
    for (const i of [0, 1]) {
      if (E[i].unstart > 0.15) w.push(i ? 'UNSTART RIGHT' : 'UNSTART LEFT')
      else if (!E[i].running) w.push(i ? 'RIGHT ENGINE OUT' : 'LEFT ENGINE OUT')
    }
    if (b.keas > 472 || b.mach > SPEC.redMach) w.push('OVERSPEED')
    if (b.tit > SPEC.citLimit) w.push('CIT LIMIT')
    if (air && b.gear > 0.03 && b.keas > SPEC.gearLimitKeas + 8) w.push('GEAR SPEED')
    if (air && b.gearTarget < 0.5 && b.agl < 320 && b.vs < -1 && b.keas < 240) w.push('GEAR UP')
    if (control.limited && !b.stalled && air) w.push('ALPHA LIMIT')
    if (b.fuel < 2720) w.push(b.fuel > 0 ? 'LOW FUEL' : 'NO FUEL')
  }

  // ---------------------------------------------------------------- publish to the shared state
  function publish(k) {
    curQ.set(b.qx, b.qy, b.qz, b.qw)
    state.position.set(prevP.x + (b.x - prevP.x) * k, prevP.y + (b.y - prevP.y) * k, prevP.z + (b.z - prevP.z) * k)
    state.quaternion.copy(prevQ).slerp(curQ, k)
    state.velocity.set(b.vx, b.vy, b.vz)
    state.angularVelocity.set(b.q, -b.r, -b.p)
    ecefToGeodetic(state.position, geo)
    attitudeFromQuaternion(state.quaternion, geo.lat, geo.lon, att)
    state.lat = geo.lat; state.lon = geo.lon; state.altitude = geo.h
    state.agl = Math.max(0, b.agl + b.contacts[1].y + (b.wow ? b.comp[1] : 0))              // wheels above ground
    state.heading = att.heading; state.pitch = att.pitch; state.bank = att.bank
    state.alpha = b.alpha / DEG; state.beta = b.beta / DEG; state.gLoad = b.gLoad; state.verticalSpeed = b.vs
    state.tas = b.V; state.keas = b.keas; state.mach = b.mach; state.groundSpeed = b.gs; state.dynamicPressure = b.qbar
    state.oat = b.atm.T; state.tit = b.tit; state.skinTemp = b.skin
    state.elevon.left = b.elevonL; state.elevon.right = b.elevonR; state.rudder = b.dRudder; state.throttle = lever
    for (let i = 0; i < 2; i++) {
      const s = state.engines[i], g = b.eng[i]
      s.running = g.running; s.n1 = g.n1; s.burner = g.lit || g.ab > 0.01 ? 0.18 + 0.82 * g.ab : 0
      s.egt = g.egt; s.fuelFlow = g.ff; s.spike = g.spike; s.bypass = g.bypass; s.unstart = g.unstart
      s.teb = g.teb; s.thrust = g.thrust
    }
    state.gear = b.gear; state.gearTarget = b.gearTarget
    for (let i = 0; i < 3; i++) state.gearCompression[i] = b.comp[i]
    state.wheelSpeed = b.wheelSpeed; state.brakes = b.wow ? b.brake : brakes; state.chute = b.chute; state.steer = b.steer / DEG
    state.fuel = b.fuel; state.mass = b.mass; state.cg = b.cg
    state.onGround = b.wow; state.stalled = !!b.stalled; state.buffet = b.buffet; state.parkingBrake = act.parking && b.wow
    const ap = state.autopilot
    ap.enabled = autopilot.enabled; ap.mode = autopilot.enabled ? (autopilot.mode === 'HOLD' ? 'HOLD' : `${autopilot.mode} ${autopilot.phase}`) : ''
    ap.altitude = autopilot.altitude; ap.heading = (autopilot.heading / DEG % 360 + 360) % 360; ap.mach = autopilot.mach
  }

  // ---------------------------------------------------------------- spawn
  // { lat, lon, heading, onGround, altitude (m MSL), speed (m/s true) | keas | mach, gear, fuel (kg), throttle, pitch }
  function reset(spawn = airfields?.spawns?.[0] ?? {}) {
    const s = spawn, airStart = s.onGround === false || (s.onGround === undefined && (s.altitude ?? 0) > 0 && !!(s.speed ?? s.keas ?? s.mach))
    autopilot.disengage(control)
    input.releaseAll()
    Object.assign(b, {
      vx: 0, vy: 0, vz: 0, p: 0, q: 0, r: 0, ax: 0, ay: 0, az: 0, cmdPitch: 0, cmdRoll: 0, cmdRudder: 0, dPitch: 0, dRoll: 0, dRudder: 0,
      mGear: 0, gustU: 0, gustV: 0, gustW: 0, chute: 0, chuteOut: false, brake: 1, steer: 0, crash: '', event: null, touched: false, touchdown: 0,
      scraped: false, stalled: false, stress: 0, hot: 0, steps: 0, wow: false, noseDown: false, wheelSpeed: 0, throttle: 0, throttleRate: 0, windE: 0, windN: 0, rnd: mulberry(71)
    })
    b.comp.fill(0); b.load.fill(0); b.sx.fill(0); b.sy.fill(0)
    b.fuel = clamp(s.fuel ?? SPEC.fuelMax, 0, SPEC.massMax - SPEC.empty - b.payload)
    b.mass = SPEC.empty + b.payload + b.fuel
    const lat = s.lat ?? 37.235, lon = s.lon ?? -115.811, hdg = s.heading ?? 0
    b.gear = b.gearTarget = airStart ? (s.gear ? 1 : 0) : 1
    const place = (h, pitch) => {
      const p = geodeticToECEF(lat, lon, h, prevP), q = attitudeQuaternion(lat, lon, hdg, pitch, 0, prevQ)
      b.x = p.x; b.y = p.y; b.z = p.z; b.qx = q.x; b.qy = q.y; b.qz = q.z; b.qw = q.w
      geodesy(b)
    }
    if (airStart) {
      const h = s.altitude ?? 3000, atm = atmosphere(h, {})
      const V = s.mach ? s.mach * atm.a : s.keas ? s.keas * KT * Math.sqrt(RHO0 / atm.rho) : s.speed ?? 260
      const M = V / atm.a, q = 0.5 * atm.rho * V * V, slope = (s.pathAngle ?? 0) * DEG
      const g = G0 * (1 - 2 * h / 6.37e6) - V * V / 6.38e6, cl = b.mass * g * Math.cos(slope) / (q * SPEC.S), alpha = clamp(alphaForLift(M, cl, 0, 0.06), 0, 0.23)
      place(h, (alpha + slope) / DEG)
      enuBasis(lat, lon, e, n, u)
      const hs = Math.sin(hdg * DEG), hc = Math.cos(hdg * DEG), cg = Math.cos(slope) * V, sg = Math.sin(slope) * V
      b.vx = (e.x * hs + n.x * hc) * cg + u.x * sg; b.vy = (e.y * hs + n.y * hc) * cg + u.y * sg; b.vz = (e.z * hs + n.z * hc) * cg + u.z * sg
      const w = sky?.windAt?.(h)                             // same airspeed whatever the wind
      if (w) { b.vx += e.x * w.east + n.x * w.north; b.vy += e.y * w.east + n.y * w.north; b.vz += n.z * w.north; b.windE = w.east; b.windN = w.north }
      const D = q * SPEC.S * dragCoefficient(M, alpha, cl, 0.05, b.gear, 0) + b.mass * g * Math.sin(slope), r = engineRatings(M, atm, {}), F = D / 2
      lever = s.throttle ?? (F > r.mil ? 0.8 + 0.2 * clamp((F - r.mil) / (r.max - r.mil), 0, 1) : 0.8 * Math.pow(clamp((F - r.idle) / (r.mil - r.idle), 0, 1), 0.8))
      b.cg = 0.205 + 0.045 * clamp((M - 1) / 1.6, 0, 1)
      act.parking = false; act.throttle = lever
    } else {
      place(s.altitude ?? 0, 0)
      const rw = navSystem.runwayUnder(b), ground = rw ? surfaceOf(rw, alongOf(rw, b)) : heightAt(lat, lon)   // rw may be the opposite end of a sloping runway
      const [nose, left] = b.contacts, base = left.z - nose.z, W = b.mass * 9.79
      const cN = W * left.z / base / K_STRUT[0], cM = W * -nose.z / base / 2 / K_STRUT[1]
      const pitch = Math.atan2((left.y + cM) - (nose.y + cN), base)                       // both struts carrying their share
      place(ground - (left.y + cM) + left.z * Math.sin(pitch), pitch / DEG * -1)
      lever = 0; act.parking = true
      b.cg = 0.205
    }
    b.ground.valid = false
    kinematics(b); sampleGround(true); kinematics(b)
    b.throttle = lastEff = lever
    b.skin = airStart ? b.atm.T * (1 + 0.17 * b.mach * b.mach) : b.atm.T
    b.tit = b.atm.T * (1 + 0.2 * b.mach ** 2)
    resetEngines(b, lever, lever > 0.803)
    for (const g of b.eng) g.egt = 400 + 380 * lever
    control.reset(b)
    if (!airStart) {
      b.wow = true; control.air = false
      const steps = 480
      for (let i = 0; i < steps; i++) { b.throttle = 0; b.brake = 1; stick.pitch = stick.roll = stick.yaw = 0; control.update(b, stick); step(b) }
      b.vx = b.vy = b.vz = b.p = b.q = b.r = 0; b.event = null
      control.reset(b); b.steps = 0; b.rnd = mulberry(71)
      prevP.set(b.x, b.y, b.z); prevQ.set(b.qx, b.qy, b.qz, b.qw)
    }
    airborne = airStart
    brakes = airStart ? 0 : 1; act.brake = 0; act.done = false; accumulator = 0; slow = 0; groundTick = 0; warnTick = 0; wantedWarp = 0; detent = 0
    state.timeScale = 1; state.crashed = false; state.crashReason = ''; state.warnings.length = 0
    stats.topMach = b.mach; stats.topAltitude = b.h; stats.distance = stats.time = 0
    objectives.reset(airStart, airStart && b.gearTarget > 0.5)
    navSystem.locked = navSystem.current = null; navSystem.countdown = 0
    navSystem.update(b, hdg)
    kinematics(b)
    publish(1)
    emit('reset', { spawn: s })
  }

  // ---------------------------------------------------------------- frame
  function update(realDt) {
    if (!(realDt > 0)) return
    if (state.crashed) { for (const g of b.eng) g.egt += (300 - g.egt) * Math.min(1, realDt * 0.2); publish(1); return }
    accumulator += Math.min(realDt, 0.1) * state.timeScale
    while (accumulator >= DT - 1e-9) {
      accumulator -= DT
      prevP.set(b.x, b.y, b.z); prevQ.set(b.qx, b.qy, b.qz, b.qw)
      tick()
      if (state.crashed) { prevP.set(b.x, b.y, b.z); break }
    }
    if (accumulator < 0) accumulator = 0
    publish(state.crashed ? 1 : accumulator / DT)
  }

  const flight = {
    update, reset, input, autopilot, on, stats, objectives: objectives.list, nav: navSystem.nav, runwayEnds: navSystem.ends,
    controls: { setGear, setChute, setThrottle: setLever, setWarp: x => setWarp(Math.max(0, WARPS.indexOf(x))), engage: m => bind[{ HOLD: 'ap.hold', CLIMB: 'ap.climb', LAND: 'ap.land' }[m]]?.(), get throttle() { return lever }, stick },
    get assists() { return control.assists },
    set assists(v) { control.assists = !!v },
    get unstarts() { return b.unstartsEnabled },
    set unstarts(v) { b.unstartsEnabled = !!v },
    get objective() { return objectives.current },
    triggerUnstart: i => { b.stress = 1; triggerUnstart(b, i) },
    body: b, control                                          // for tests and debugging
  }
  state.nav = flight.nav; state.objectives = flight.objectives
  reset()
  return flight
}
