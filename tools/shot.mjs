// GPU screenshot + console capture. node tools/shot.mjs <url> <out.png> [--wait ms] [--eval js] [--w 1600 --h 900] [--profile name] [--keys "KeyW:2000,KeyG"]
// Page may set window.__ready = true; we wait for it (max --timeout ms, default 45000), then --wait ms, then --eval (awaited; result printed), then keys, then screenshot.
import puppeteer from 'puppeteer-core'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { tmpdir } from 'node:os'
const [url, out, ...rest] = process.argv.slice(2)
const o = { wait: 1500, w: 1600, h: 900, timeout: 45000, profile: 'default' }
for (let i = 0; i < rest.length; i += 2) o[rest[i].slice(2)] = rest[i + 1]
mkdirSync(dirname(out), { recursive: true })
const b = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true,
  userDataDir: `${tmpdir()}/habu-shot-${o.profile}`,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--no-first-run', '--mute-audio', `--window-size=${o.w},${o.h}`]
})
try {
  const p = await b.newPage()
  await p.setViewport({ width: +o.w, height: +o.h, deviceScaleFactor: 1 })
  const seen = new Map()
  const log = t => { const n = (seen.get(t) ?? 0) + 1; seen.set(t, n); if (n < 3) console.log(t.slice(0, 1500)) }
  p.on('console', m => log(`[${m.type()}] ${m.text()}`))
  p.on('pageerror', e => log(`[pageerror] ${e.stack ?? e}`))
  p.on('requestfailed', r => log(`[requestfailed] ${r.url()} ${r.failure()?.errorText}`))
  await p.goto(url, { waitUntil: 'domcontentloaded' })
  await p.waitForFunction('window.__ready === true', { timeout: +o.timeout }).catch(() => console.log('[shot] __ready not set in time'))
  await new Promise(r => setTimeout(r, +o.wait))
  if (o.eval) console.log('[eval]', JSON.stringify(await p.evaluate(`(async()=>{${o.eval}})()`)))
  for (const k of (o.keys ?? '').split(',').filter(Boolean)) {
    const [code, ms = 80] = k.split(':'); await p.keyboard.down(code); await new Promise(r => setTimeout(r, +ms)); await p.keyboard.up(code)
  }
  if (o.after) { await new Promise(r => setTimeout(r, +o.after)) }
  if (o.eval2) console.log('[eval2]', JSON.stringify(await p.evaluate(`(async()=>{${o.eval2}})()`)))
  await p.screenshot({ path: out })
  console.log('[shot] wrote', out)
} finally { await b.close() }
