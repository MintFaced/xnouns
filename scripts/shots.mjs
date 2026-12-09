// Full-page screenshots at 1440 and 390 wide, plus overflow and console checks.
// Usage: node scripts/shots.mjs [baseUrl] [outDir] [query] [tag]
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

const base = process.argv[2] || 'http://localhost:4173/'
const out = process.argv[3] || 'screenshots'
const q = process.argv[4] || ''
const tag = process.argv[5] || 'p1'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
for (const [name, width, height] of [['1440', 1440, 900], ['390', 390, 844]]) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, isMobile: width < 500, hasTouch: width < 500 })
  const page = await ctx.newPage()
  const errors = []
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', (e) => errors.push(String(e)))
  const fontReqs = []
  page.on('request', (r) => { if (/fonts\.(googleapis|gstatic)\.com|alchemy\.com/.test(r.url())) fontReqs.push(r.url()) })
  await page.goto(base + q, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(1500)
  const ov = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
  const file = `${out}/${tag}-${name}${q ? '-' + q.replace(/\W+/g, '') : ''}.png`
  await page.screenshot({ path: file, fullPage: true })
  console.log(file, `scrollWidth=${ov.sw} clientWidth=${ov.cw}`, ov.sw > ov.cw ? 'HORIZONTAL OVERFLOW' : 'no overflow', errors.length ? 'ERRORS: ' + errors.join(' | ') : 'no console errors', fontReqs.length ? 'BANNED REQUESTS: ' + fontReqs.join(' ') : '')
  await ctx.close()
}
await browser.close()
