// Keyboard: the only place keys are bound. Physical positions (event.code), so WASD works on any layout.
// Ctrl is deliberately unused: Ctrl+W / Ctrl+S / Ctrl+D belong to the browser and cannot all be intercepted.
const K = (code, label, action, group, extra) => ({ code, label, action, group, ...extra })
const F = 'Flying', T = 'Throttle', S = 'Systems', A = 'Autopilot', V = 'Views', W = 'World', G = 'Game'

export const KEYMAP = [
  K('KeyS', 'Nose up (pull)', 'pitch', F, { dir: 1, key: 'S' }), K('KeyW', 'Nose down (push)', 'pitch', F, { dir: -1, key: 'W' }),
  K('KeyA', 'Bank left, steer on ground', 'roll', F, { dir: -1, key: 'A' }), K('KeyD', 'Bank right, steer on ground', 'roll', F, { dir: 1, key: 'D' }),
  K('ArrowDown', 'Nose up (pull)', 'pitch', F, { dir: 1, key: '↓' }), K('ArrowUp', 'Nose down (push)', 'pitch', F, { dir: -1, key: '↑' }),
  K('ArrowLeft', 'Bank left', 'roll', F, { dir: -1, key: '←' }), K('ArrowRight', 'Bank right', 'roll', F, { dir: 1, key: '→' }),
  K('KeyQ', 'Rudder left', 'yaw', F, { dir: -1, key: 'Q' }), K('KeyE', 'Rudder right', 'yaw', F, { dir: 1, key: 'E' }),
  K('KeyI', 'Swap pitch keys (up = nose up)', 'pitch.invert', F, { key: 'I' }),

  K('ShiftLeft', 'Throttle up (pauses at military, press again for burner)', 'throttle', T, { dir: 1, key: 'Shift' }), K('ShiftRight', 'Throttle up', 'throttle', T, { dir: 1, key: 'Shift' }),
  K('KeyX', 'Throttle down', 'throttle', T, { dir: -1, key: 'X' }),
  K('Equal', 'Throttle up', 'throttle', T, { dir: 1, key: '=' }), K('Minus', 'Throttle down', 'throttle', T, { dir: -1, key: '-' }),
  K('NumpadAdd', 'Throttle up', 'throttle', T, { dir: 1, key: 'Num +' }), K('NumpadSubtract', 'Throttle down', 'throttle', T, { dir: -1, key: 'Num -' }),
  K('Digit0', 'Full afterburner', 'throttle.max', T, { key: '0' }), K('Digit9', 'Military power (no burner)', 'throttle.mil', T, { key: '9' }),
  K('Digit8', 'Idle', 'throttle.idle', T, { key: '8' }),

  K('KeyG', 'Landing gear', 'gear', S, { key: 'G' }), K('KeyB', 'Wheel brakes (hold)', 'brakes', S, { hold: true, key: 'B' }),
  K('Space', 'Wheel brakes (hold)', 'brakes', S, { hold: true, key: 'Space' }), K('KeyP', 'Drag chute: deploy, then release', 'chute', S, { key: 'P' }),
  K('KeyL', 'Landing lights', 'lights', S, { key: 'L' }), K('KeyK', 'Refuel to full', 'refuel', S, { key: 'K' }),
  K('KeyO', 'Inlet unstarts on or off', 'unstarts', S, { key: 'O' }),

  K('KeyZ', 'Autopilot: hold altitude, heading and Mach', 'ap.hold', A, { key: 'Z' }),
  K('KeyY', 'Auto climb to Mach 3.2 at 80,000 ft (works from the runway)', 'ap.climb', A, { key: 'Y' }),
  K('KeyU', 'Auto approach and landing', 'ap.land', A, { key: 'U' }),

  K('KeyC', 'Next view', 'view.next', V, { key: 'C' }), K('Digit1', 'Chase', 'view.chase', V, { key: '1' }), K('Digit2', 'Cockpit', 'view.cockpit', V, { key: '2' }),
  K('Digit3', 'Orbit', 'view.orbit', V, { key: '3' }), K('Digit4', 'Flyby', 'view.flyby', V, { key: '4' }), K('Digit5', 'Wing', 'view.wing', V, { key: '5' }),
  K('Digit6', 'Tail', 'view.tail', V, { key: '6' }),
  K('Comma', 'Look left', 'camX', V, { dir: -1, key: ',' }), K('Period', 'Look right', 'camX', V, { dir: 1, key: '.' }),
  K('BracketRight', 'Look up', 'camY', V, { dir: 1, key: ']' }), K('BracketLeft', 'Look down', 'camY', V, { dir: -1, key: '[' }),
  K('Quote', 'Zoom in', 'camZoom', V, { dir: -1, key: "'" }), K('Semicolon', 'Zoom out', 'camZoom', V, { dir: 1, key: ';' }),
  K('Numpad4', 'Look left', 'camX', V, { dir: -1, key: 'Num 4' }), K('Numpad6', 'Look right', 'camX', V, { dir: 1, key: 'Num 6' }),
  K('Numpad8', 'Look up', 'camY', V, { dir: 1, key: 'Num 8' }), K('Numpad2', 'Look down', 'camY', V, { dir: -1, key: 'Num 2' }),
  K('Numpad9', 'Zoom in', 'camZoom', V, { dir: -1, key: 'Num 9' }), K('Numpad3', 'Zoom out', 'camZoom', V, { dir: 1, key: 'Num 3' }),
  K('Slash', 'Recentre view', 'view.recenter', V, { key: '/' }), K('Numpad5', 'Recentre view', 'view.recenter', V, { key: 'Num 5' }),

  K('KeyT', 'Time warp: 1, 2, 4, 8, 16', 'warp.up', W, { key: 'T' }), K('KeyF', 'Normal time', 'warp.reset', W, { key: 'F' }),
  K('KeyN', 'Later in the day', 'time.forward', W, { key: 'N' }), K('KeyJ', 'Earlier in the day', 'time.back', W, { key: 'J' }),
  K('KeyV', 'Next weather', 'weather.next', W, { key: 'V' }),

  K('KeyM', 'Map', 'map', G, { key: 'M' }), K('KeyH', 'Help', 'help', G, { key: 'H' }), K('Escape', 'Pause', 'pause', G, { key: 'Esc' }),
  K('Backspace', 'Main menu', 'menu', G, { key: 'Backspace' }), K('KeyR', 'Restart from the last start point', 'reset', G, { key: 'R' }),
  K('Tab', 'Show or hide the HUD', 'hud.toggle', G, { key: 'Tab' }), K('Backquote', 'Sound on or off', 'mute', G, { key: '`' })
]

const BY_CODE = new Map(KEYMAP.map(k => [k.code, k]))
const AXES = ['pitch', 'roll', 'yaw', 'throttle', 'camX', 'camY', 'camZoom']
const typing = t => !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName ?? ''))

export function createInput(target = globalThis.window) {
  const down = new Set(), handlers = new Map()
  const raw = Object.fromEntries(AXES.map(a => [a, 0])), pressed = Object.fromEntries(AXES.map(a => [a, 0]))
  const shaped = { pitch: 0, roll: 0, yaw: 0 }, heldFor = { pitch: 0, roll: 0, yaw: 0 }
  let enabled = true, attached = false

  const recompute = () => {
    for (const a of AXES) raw[a] = 0
    for (const c of down) { const k = BY_CODE.get(c); if (k?.dir) raw[k.action] += k.dir }
    for (const a of AXES) raw[a] = Math.max(-1, Math.min(1, raw[a]))
    if (input.invertPitch) raw.pitch = -raw.pitch
  }
  const emit = (action, detail) => {
    for (const fn of handlers.get(action) ?? []) fn(detail)
    for (const fn of handlers.get('*') ?? []) fn(action, detail)
  }

  const input = {
    invertPitch: false,
    get enabled() { return enabled },
    set enabled(v) { v = !!v; if (v === enabled) return; enabled = v; input.releaseAll() },
    on(action, fn) {
      if (!handlers.has(action)) handlers.set(action, new Set())
      handlers.get(action).add(fn)
      return () => handlers.get(action).delete(fn)
    },
    emit,
    // Raw key axis, -1..1. Camera axes are used directly; flight axes are shaped by step().
    axis: name => raw[name] ?? 0,
    held: action => { for (const c of down) if (BY_CODE.get(c)?.action === action) return true; return false },
    // Count of presses of an axis since start: lets the throttle detent tell "still holding" from "pressed again".
    presses: name => pressed[name],
    press(code) {
      const k = BY_CODE.get(code)
      if (!enabled || !k || down.has(code)) return !!k
      down.add(code)
      if (k.dir) pressed[k.action]++
      recompute()
      if (!k.dir) emit(k.action, { pressed: true })
      return true
    },
    release(code) {
      if (!down.delete(code)) return
      recompute()
      if (BY_CODE.get(code)?.hold) emit(BY_CODE.get(code).action, { pressed: false })
    },
    releaseAll() { for (const c of [...down]) input.release(c) },
    // Progressive deflection in real seconds: a tap gives a small precise input, holding builds to full authority.
    step(dt) {
      for (const a of ['pitch', 'roll', 'yaw']) {
        const t = raw[a], s = shaped[a]
        if (t !== 0 && s * t >= 0) {
          heldFor[a] += dt
          const h = Math.min(1, heldFor[a] / 0.75), goal = t * (0.3 + 0.7 * h * h * (3 - 2 * h))
          shaped[a] += (goal - s) * (1 - Math.exp(-dt / 0.045))
        } else {
          heldFor[a] = 0
          shaped[a] = Math.abs(s) < 0.004 ? 0 : s * Math.exp(-dt / 0.055)
        }
      }
      return shaped
    },
    shaped,
    attach() {
      if (attached || !target?.addEventListener) return input
      attached = true
      target.addEventListener('keydown', onDown); target.addEventListener('keyup', onUp)
      target.addEventListener('blur', input.releaseAll)
      globalThis.document?.addEventListener('visibilitychange', onHide)
      return input
    },
    detach() {
      if (!attached) return
      attached = false
      input.releaseAll()
      target.removeEventListener('keydown', onDown); target.removeEventListener('keyup', onUp)
      target.removeEventListener('blur', input.releaseAll)
      globalThis.document?.removeEventListener('visibilitychange', onHide)
    }
  }
  function onHide() { if (document.hidden) input.releaseAll() }
  function onDown(e) {
    // Leave browser and system shortcuts alone. macOS drops keyup while Cmd is held, so let everything go.
    if (e.ctrlKey || e.metaKey || e.altKey) { if (e.metaKey || e.altKey) input.releaseAll(); return }
    if (!enabled || e.defaultPrevented || typing(e.target) || !BY_CODE.has(e.code)) return
    e.preventDefault()                                    // no page scroll, no focus change, no quick-find
    if (!e.repeat) input.press(e.code)
  }
  function onUp(e) { input.release(e.code) }
  return input
}
