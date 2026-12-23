// Regression views in the live app, one browser. node tools/views.mjs <profile> <name|spawnId or lat,lon,alt,hdg,speed|utc or -> ...
import puppeteer from 'puppeteer-core'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
const [profile, ...views] = process.argv.slice(2), wait = ms => new Promise(r => setTimeout(r, ms))
mkdirSync('.shots/views', { recursive: true })
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, userDataDir: `${tmpdir()}/habu-shot-${profile}`,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--no-first-run', '--mute-audio'] })
const kill = c => { try { b.process()?.kill('SIGKILL') } catch {} process.exit(c) }
setTimeout(() => { console.log(profile, 'deadline'); kill(2) }, 80000)
const p = await b.newPage(); await p.setViewport({ width: 1600, height: 900 })
const seen = new Set()
p.on('console', m => { const t = m.text(); if (m.type() === 'error' && !seen.has(t)) { seen.add(t); console.log('[error]', t.slice(0, 500)) } })
p.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 300)))
await p.goto(`${process.env.BASE ?? 'http://localhost:5199'}/index.html`, { waitUntil: 'domcontentloaded' })
await p.waitForFunction('window.__ready === true', { timeout: 60000 })
for (const v of views) {
  const [name, where, utc] = v.split('|')
  await p.evaluate(async (where, utc) => {
    const S = __sim, n = where.split(',').map(Number)
    const s = n.length > 3 ? { id: 'v', name: 'v', lat: n[0], lon: n[1], altitude: n[2], heading: n[3], speed: n[4], onGround: false, gear: false } : S.airfields.spawns.find(x => x.id === where)
    await S.begin(s, { utc: utc && utc !== '-' ? utc : undefined, weather: n.length > 3 ? 'clear' : undefined })
  }, where, utc)
  await wait(6000)
  console.log(name.padEnd(10), JSON.stringify(await p.evaluate(() => ({ agl: Math.round(__sim.state.agl), crash: __sim.state.crashReason, ...__sim.frameStats(), pend: __sim.globe.stats.pending, behind: __sim.globe.stats.behind }))))
  await p.screenshot({ path: `.shots/views/${name}.png` })
}
kill(0)
