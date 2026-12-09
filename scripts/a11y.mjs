// Accessibility pass with axe-core at 1440 and 390, in the states a first load doesn't show:
// wallet menu open, contracts toggle open, X-ray on. Usage: npm run a11y -- [baseUrl]
import { chromium } from 'playwright'
import { AxeBuilder } from '@axe-core/playwright'

const base = process.argv[2] || 'http://localhost:4173/'
const browser = await chromium.launch()
let total = 0
for (const [w, h] of [[1440, 900], [390, 844]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } })
  const page = await ctx.newPage()
  await page.goto(base, { waitUntil: 'networkidle' })
  await page.locator('#wall').scrollIntoViewIfNeeded()
  await page.waitForFunction(() => document.querySelectorAll('#tiles .tile').length > 100 && document.querySelectorAll('#vits .vit').length > 0, null, { timeout: 60_000 })
  const states = {
    'first load': async () => {},
    'contracts open': async () => { await page.click('#wiring > summary') },
    'X-ray on': async () => { await page.click('#xbtn') },
    'wallet menu open': async () => { await page.click('#xbtn'); await page.locator('#live').scrollIntoViewIfNeeded(); await page.click(await page.locator('#settlebtn').isVisible() ? '#settlebtn' : '#bidbtn'); await page.waitForSelector('#wm:not([hidden])') },
  }
  for (const [name, setup] of Object.entries(states)) {
    await setup()
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze()
    total += r.violations.length
    console.log(`${w}px · ${name}: ${r.violations.length ? r.violations.length + ' violation(s)' : 'no violations'} (${r.passes.length} rules pass)`)
    for (const v of r.violations) console.log(`   ${v.impact} ${v.id}: ${v.help} · ${v.nodes.length} node(s) e.g. ${v.nodes[0].target.join(' ')}`)
  }
  await ctx.close()
}
await browser.close()
process.exit(total ? 1 : 0)
