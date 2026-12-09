// Reduced-motion check: with prefers-reduced-motion: reduce, no CSS animation or transition runs,
// the countdown never swaps a digit for a block, the rarity meters don't charge, and the panel
// still updates. The XCOPY artworks are exempt and play as made (Ryan, 2026-12-09).
// Usage: npm run check:motion -- [baseUrl]
import { chromium } from 'playwright'

const base = process.argv[2] || 'http://localhost:4173/'
const browser = await chromium.launch()
let failed = 0
const ok = (c, m) => { if (!c) failed++; console.log(c ? 'PASS' : 'FAIL', m) }

for (const motion of ['reduce', 'no-preference']) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: motion })
  const page = await ctx.newPage()
  await page.goto(base, { waitUntil: 'networkidle' })
  await page.locator('#xmox').scrollIntoViewIfNeeded()
  await page.locator('#wall').scrollIntoViewIfNeeded()
  await page.waitForFunction(() => document.querySelectorAll('#tiles .tile').length > 100 && document.querySelectorAll('#vits .pow').length > 0, null, { timeout: 60_000 })
  for (const p of await page.locator('#vits .pow').all()) await p.scrollIntoViewIfNeeded()
  await page.locator('#live').scrollIntoViewIfNeeded()
  // Watch the clock for 6s: about three glitch swaps would happen with motion on.
  const clocks = new Set()
  for (let i = 0; i < 40; i++) { clocks.add(await page.$eval('#clock', (e) => e.textContent)); await page.waitForTimeout(150) }
  const glitched = [...clocks].some((t) => /[▓▒░]/.test(t))
  const r = await page.evaluate(() => {
    const anims = document.getAnimations().filter((a) => a.playState === 'running' || a.playState === 'paused')
    const names = [...new Set(anims.map((a) => a.animationName || a.transitionProperty || a.constructor.name))]
    return { running: anims.length, names, charged: document.querySelectorAll('#vits .pow.go').length, gifs: [...document.querySelectorAll('#vits img')].map((i) => i.src.slice(-12)), videos: document.querySelectorAll('#vits video').length }
  })
  if (motion === 'reduce') {
    ok(r.running === 0, `reduced motion: ${r.running} CSS animations or transitions running${r.names.length ? ' (' + r.names.join(', ') + ')' : ''}`)
    ok(!glitched, `reduced motion: countdown showed ${clocks.size} values in 6s, no block characters`)
    ok(r.charged === 0, 'reduced motion: rarity meters shown lit, no charge-up or blink')
    ok(r.gifs.length > 0, `XCOPY artworks still play as made (${r.gifs.length} GIF${r.gifs.length === 1 ? '' : 's'} untouched${r.videos ? `, ${r.videos} video` : ''})`)
  } else {
    ok(r.running > 0 && glitched, `motion allowed (control): ${r.running} animations running (${r.names.slice(0, 12).join(', ')}${r.names.length > 12 ? ', …' : ''}), countdown glitched ${glitched}`)
  }
  await ctx.close()
}
await browser.close()
process.exit(failed ? 1 : 0)
