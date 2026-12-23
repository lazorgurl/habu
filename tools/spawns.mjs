// Loads a slice of the spawn list in the live app and reports state 2.5 s after each start. node tools/spawns.mjs <from> <to>
import puppeteer from 'puppeteer-core'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
const [from, to] = process.argv.slice(2).map(Number), wait = ms => new Promise(r => setTimeout(r, ms))
mkdirSync('.shots/spawns', { recursive: true })
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, userDataDir: `${tmpdir()}/habu-shot-spawns${from}`,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--no-first-run', '--mute-audio'] })
const kill = c => { try { b.process()?.kill('SIGKILL') } catch {} process.exit(c) }
setTimeout(() => { console.log('deadline'); kill(2) }, 100000)
const p = await b.newPage(); await p.setViewport({ width: 1280, height: 720 })
p.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 300)))
await p.goto('http://localhost:5199/index.html', { waitUntil: 'domcontentloaded' })
await p.waitForFunction('window.__ready === true', { timeout: 60000 })
for (let i = from; i < to; i++) {
  const id = await p.evaluate(async i => { const S = __sim, s = S.airfields.spawns[i]; if (!s) return null; await S.begin(s); return s.id }, i)
  if (!id) break
  await wait(2500)
  console.log(id.padEnd(12), JSON.stringify(await p.evaluate(() => { const s = __sim.state, r = x => +x.toFixed(1); return { alt_ft: Math.round(s.altitude * 3.28084), agl: Math.round(s.agl), keas: r(s.keas), mach: r(s.mach), pitch: r(s.pitch), vs: r(s.verticalSpeed), gnd: s.onGround, crash: s.crashReason, warn: s.warnings.join('/') } })))
  await p.screenshot({ path: `.shots/spawns/${id}.jpg`, type: 'jpeg', quality: 80 })
}
kill(0)
