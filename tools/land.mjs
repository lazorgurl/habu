// Keyboard-only autoland to a full stop. BASE=http://localhost:5198 node tools/land.mjs [profile]   (starts 2.8 km out on the 32R glideslope)
import puppeteer from 'puppeteer-core'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
const [profile = 'land'] = process.argv.slice(2), wait = ms => new Promise(r => setTimeout(r, ms))
mkdirSync('.shots/fly', { recursive: true })
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, userDataDir: `${tmpdir()}/habu-shot-${profile}`,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--no-first-run', '--mute-audio'] })
const kill = c => { try { b.process()?.kill('SIGKILL') } catch {} process.exit(c) }
const t0 = Date.now()
setTimeout(() => { console.log('deadline'); kill(2) }, 110000)
const p = await b.newPage(); await p.setViewport({ width: 1600, height: 900 })
p.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 300)))
await p.goto(`${process.env.BASE ?? 'http://localhost:5199'}/index.html`, { waitUntil: 'domcontentloaded' })
await p.waitForFunction('window.__ready === true', { timeout: 60000 })
await p.evaluate(async () => {
  const all = __sim.airfields.spawns, a = all.find(x => x.id === 'groom-final'), z = all.find(x => x.id === 'groom-32R'), f = 0.72, el = z.altitude ?? z.elevation ?? 1360
  const m = (x, y) => x + (y - x) * f
  await __sim.begin({ ...a, id: 'near', lat: m(a.lat, z.lat), lon: m(a.lon, z.lon), altitude: m(a.altitude, el) }, { utc: a.utc, weather: a.weather })
})
const st = () => p.evaluate(() => { const s = __sim.state; return { keas: +s.keas.toFixed(1), agl: +s.agl.toFixed(1), gs: +s.groundSpeed.toFixed(2), chute: +s.chute.toFixed(2), gnd: s.onGround, crash: s.crashReason, ap: s.autopilot?.label ?? s.autopilot?.mode, obj: document.body.innerText.match(/Land and stop|Mission complete|Sortie complete/i)?.[0] } })
const log = async tag => console.log(((Date.now() - t0) / 1000).toFixed(0) + 's', tag, JSON.stringify(await st()))
await wait(2000); await p.keyboard.press('KeyU'); await log('start')
let s; do { await wait(500); s = await st() } while (!s.gnd && !s.crash)
await log('touchdown'); await p.keyboard.press('KeyP'); await p.keyboard.down('KeyB'); await wait(4000); await p.screenshot({ path: '.shots/fly/chute.png' }); await log('chute')
do { await wait(500); s = await st() } while (s.gs > 0.5 && !s.crash)
await log('stopped'); await wait(2500); await p.keyboard.up('KeyB'); await p.screenshot({ path: '.shots/fly/stop.png' }); await log('end'); kill(0)
