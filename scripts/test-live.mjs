// P2 behaviour test. Fakes /api/state in the browser and checks: hot polling every 3s in the final
// minutes, a late bid that extends endTime, stale responses ignored, ENDED + SETTLE, back to 12s
// after the end, the pending auction tile, and the switch to a new token.
// Usage: npm run test:live -- [baseUrl] [screenshotDir]   (needs a running dev or preview server)

import { chromium } from 'playwright'
const base = process.argv[2] || 'http://localhost:4173/'
const shotDir = process.argv[3] || 'screenshots'
const live = await (await fetch(base + 'api/state')).json()
const now = () => Math.floor(Date.now() / 1000)
let block = 30_000_000
let mk = () => null
const reqs = []
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await page.route('**/api/state**', async (route) => {
  const u = new URL(route.request().url())
  reqs.push({ t: Date.now(), hot: u.searchParams.get('hot') === '1' })
  const s = structuredClone(live)
  s.serverTime = now(); s.block = String(++block)
  Object.assign(s, mk(s) || {})
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(s), headers: { age: '0' } })
})
const text = (id) => page.$eval('#' + id, (e) => e.textContent)
const vis = (id) => page.$eval('#' + id, (e) => !e.hidden && e.offsetParent !== null)
let failed = 0
const ok = (c, m) => { if (!c) failed++; console.log(c ? 'PASS' : 'FAIL', m) }

// A: final minutes, 120s left, one bid
mk = (s) => { s.auction.endTime = now() + 120; s.auction.settled = false; s.auction.highestBid = '9000000000000000'; s.auction.highestBidder = '0x1111111111111111111111111111111111111111'; s.minNextBid = '9900000000000000' }
await page.goto(base, { waitUntil: 'networkidle' })
await page.waitForTimeout(7500)
const a = reqs.filter((r) => r.t > reqs[0].t)
ok(a.length >= 2 && a.every((r) => r.hot), `A final minutes: ${a.length} polls after load in 7.5s, all hot=${a.every((r) => r.hot)}`)
const gaps = a.map((r, i) => (i ? r.t - a[i - 1].t : r.t - reqs[0].t))
ok(gaps.every((g) => g > 2500 && g < 4500), `A poll gaps ms: ${gaps.join(', ')}`)
const c1 = await text('clock')
ok(/^00:0[12]:\d\d$/.test(c1.replace(/[▓▒░]/g, '0')), `A clock ${c1}, top ${await text('top')}, chip ${await text('chip')}, bid input ${await page.$eval('#bid', (e) => e.value)}`)

// B: a late bid pushes endTime out to now+300
mk = (s) => { s.auction.endTime = now() + 300; s.auction.highestBid = '12000000000000000'; s.auction.highestBidder = '0x2222222222222222222222222222222222222222'; s.minNextBid = '13200000000000000' }
const tB = Date.now()
await page.waitForFunction(() => document.getElementById('top').textContent === '0.012 Ξ', null, { timeout: 5000 }).catch(() => {})
const c2 = await text('clock')
ok((await text('top')) === '0.012 Ξ' && /^00:0[45]:\d\d$/.test(c2.replace(/[▓▒░]/g, '0')), `B late bid shown after ${Date.now() - tB}ms: top ${await text('top')}, clock ${c2}, input ${await page.$eval('#bid', (e) => e.value)}`)

// C: out-of-order: an older block must not roll the panel back
const keep = mk
mk = (s) => { keep(s); s.block = String(block - 50); s.auction.highestBid = '1000000000000000' }
await page.waitForTimeout(3500)
ok((await text('top')) === '0.012 Ξ', `C stale block ignored: top still ${await text('top')}`)
mk = keep

// D: end passes, ENDED + SETTLE, hot fetch at the switch
mk = (s) => { s.auction.endTime = now() + 2; s.auction.highestBid = '12000000000000000'; s.auction.highestBidder = '0x2222222222222222222222222222222222222222' }
await page.waitForTimeout(3200)
const endAt = Date.now()
mk = (s) => { s.auction.endTime = Math.floor(endAt / 1000) - 1; s.auction.highestBid = '12000000000000000'; s.auction.highestBidder = '0x2222222222222222222222222222222222222222' }
await page.waitForTimeout(3500)
ok((await text('chip')) === 'ENDED' && (await vis('settlebtn')) && !(await vis('bidbtn')), `D ended: chip ${await text('chip')}, settle visible ${await vis('settlebtn')}, winner "${await text('winner')}", clock ${await text('clock')}`)

// E: long after the end, back to 12s polling
mk = (s) => { s.auction.endTime = now() - 600 }
await page.waitForTimeout(4000)
const n0 = reqs.length
await page.waitForTimeout(8000)
ok(reqs.length - n0 <= 1, `E 600s after end: ${reqs.length - n0} polls in 8s (expect 0 or 1), last hot=${reqs.at(-1).hot}`)

// F: pending tile at the end of the wall
const w = await page.evaluate(() => { const t = [...document.querySelectorAll('#tiles .tile')]; const last = t.at(-1); return { n: t.length, lastP: last.dataset.p, pending: document.querySelectorAll('#tiles .tile.pending').length } })
ok(w.pending === 1 && w.lastP === live.auction.tokenId, `F wall: ${w.n} tiles, pending tile last = #${w.lastP}`)
await page.hover('#tiles .tile.pending')
ok((await text('readout')).startsWith(`> AUCTION · XNOUN ${live.auction.tokenId}`), `F readout: ${await text('readout')}`)
await page.locator('#tiles').scrollIntoViewIfNeeded()
await page.screenshot({ path: shotDir + '/p2-wall-pending.png', clip: await page.$eval('#tiles', (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width - 420, y: r.y + window.scrollY + r.height - 90, width: 420, height: 90 } }), fullPage: true })

// G: settled -> pending tile goes, xn:newtoken fires wall refetch
let wallFetches = 0
page.on('request', (r) => { if (r.url().includes('/api/wall')) wallFetches++ })
mk = (s) => { s.auction.tokenId = String(Number(live.auction.tokenId) + 1); s.auction.endTime = now() + 29000; s.auction.highestBid = '0'; s.auction.highestBidder = '0x0000000000000000000000000000000000000000' }
await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
await page.waitForTimeout(13000)
const g = await page.evaluate(() => ({ lastP: [...document.querySelectorAll('#tiles .tile')].at(-1).dataset.p, tid: document.getElementById('tid').textContent, chip: document.getElementById('chip').textContent }))
ok(g.lastP === String(Number(live.auction.tokenId) + 1) && wallFetches >= 1, `G new token: panel XNOUN ${g.tid} ${g.chip}, pending tile #${g.lastP}, wall refetches ${wallFetches}`)
ok(errors.length === 0, `console errors: ${errors.length ? errors.join(' | ') : 'none'}`)
await browser.close()
if (failed) process.exit(1)
