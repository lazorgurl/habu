// Keyboard-only flight test in the real app. node tools/fly.mjs <script.json-ish via argv> ; steps: "KeyW:2000" hold, "+KeyW" down, "-KeyW" up, "wait:1000", "shot:name", "log"
import puppeteer from 'puppeteer-core'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
const [query, profile, ...steps] = process.argv.slice(2)
mkdirSync('.shots/fly', { recursive: true })
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, userDataDir: `${tmpdir()}/habu-shot-${profile}`,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--no-first-run', '--mute-audio', '--window-size=1600,900'] })
const deadline = setTimeout(() => { console.log('[fly] 75 s deadline hit'); try { b.process()?.kill('SIGKILL') } catch {} ; process.exit(2) }, +(process.env.LIMIT ?? 75000))
const wait = ms => new Promise(r => setTimeout(r, ms))
try {
  const p = await b.newPage(); await p.setViewport({ width: 1600, height: 900 })
  const seen = new Set()
  p.on('console', m => { if (['error', 'warn'].includes(m.type()) && !seen.has(m.text())) { seen.add(m.text()); console.log(`[${m.type()}]`, m.text().slice(0, 700)) } })
  p.on('pageerror', e => console.log('[pageerror]', String(e.stack ?? e).slice(0, 700)))
  await p.goto(`${process.env.BASE ?? 'http://localhost:5199'}/index.html${query}`, { waitUntil: 'domcontentloaded' })
  await p.waitForFunction('window.__ready === true', { timeout: 60000 })
  const log = async () => console.log(JSON.stringify(await p.evaluate(() => { const s = __sim.state, r = x => Math.round(x * 100) / 100; return { alt_ft: r(s.altitude * 3.28084), agl: r(s.agl), keas: r(s.keas), mach: r(s.mach), pitch: r(s.pitch), bank: r(s.bank), hdg: r(s.heading), vs: r(s.verticalSpeed), aoa: r(s.alpha), g: r(s.gLoad), thr: r(s.throttle), brn: r(s.engines[0].burner), gear: r(s.gear), gnd: s.onGround, crash: s.crashReason, warp: s.timeScale, ap: s.autopilot.enabled && s.autopilot.mode, warn: s.warnings, fps: __sim.frameStats() } })))
  for (const s of steps) {
    if (s === 'log') await log()
    else if (s.startsWith('wait:')) await wait(+s.slice(5))
    else if (s.startsWith('shot:')) await p.screenshot({ path: `.shots/fly/${s.slice(5)}.png` })
    else if (s[0] === '+') await p.keyboard.down(s.slice(1))
    else if (s[0] === '-') await p.keyboard.up(s.slice(1))
    else { const [k, ms = 80] = s.split(':'); await p.keyboard.down(k); await wait(+ms); await p.keyboard.up(k); await wait(60) }
  }
} finally {
  // close() can hang on a busy GPU: give it 3 s, then kill only our own browser
  await Promise.race([b.close().catch(() => {}), wait(3000)])
  try { b.process()?.kill('SIGKILL') } catch {}
  process.exit(0)
}
