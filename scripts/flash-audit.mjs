// Flash audit: every CSS animation running on the page, its element's size, and how often it changes.
// For steps(1) animations a value changes only at keyframes; each property's change times are taken
// from the real keyframes, and the busiest one-second window is counted over two cycles. Brightness
// properties (opacity, filter, colours, shadows, clip-path) are counted apart from movement (transform).
// Usage: node scripts/flash-audit.mjs [baseUrl]   (writes the table that docs/FLASH.md is based on)
import { chromium } from 'playwright'

const base = process.argv[2] || 'http://localhost:4173/'
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
await page.goto(base, { waitUntil: 'networkidle' })
for (const id of ['xmox', 'wall', 'wiring']) await page.locator('#' + id).scrollIntoViewIfNeeded()
await page.waitForFunction(() => document.querySelectorAll('#tiles .tile').length > 100, null, { timeout: 60_000 })
for (const p of await page.locator('#vits .pow').all()) await p.scrollIntoViewIfNeeded()
await page.waitForTimeout(500)

const rows = await page.evaluate(() => {
  const BRIGHT = /^(opacity|filter|background|backgroundColor|boxShadow|color|textShadow|clipPath|visibility)$/
  const out = new Map()
  const label = (el, pseudo) => {
    const id = el.id ? '#' + el.id : ''
    const cls = el.classList.length ? '.' + [...el.classList].join('.') : ''
    return `${el.tagName.toLowerCase()}${id}${cls}${pseudo ?? ''}`
  }
  for (const a of document.getAnimations()) {
    if (!a.animationName || !a.effect) continue
    const t = a.effect.getTiming()
    const dur = Number(t.duration) / 1000
    const kfs = a.effect.getKeyframes()
    const stepped = /steps\(1/.test(kfs[0]?.easing ?? '') // per animation: the wordmark's colour drift is eased, its jitter stepped
    const props = {}
    for (const k of kfs) for (const [p, v] of Object.entries(k)) {
      if (['offset', 'computedOffset', 'easing', 'composite'].includes(p)) continue
      ;(props[p] ||= []).push({ at: k.computedOffset, v: String(v) })
    }
    const once = Number.isFinite(t.iterations) && t.iterations <= 1
    const changeTimes = (kind) => {
      const times = []
      for (const [p, list] of Object.entries(props)) {
        if ((kind === 'bright') !== BRIGHT.test(p)) continue
        list.sort((x, y) => x.at - y.at)
        for (let i = 1; i < list.length; i++) if (list[i].v !== list[i - 1].v) times.push(list[i].at * dur)
        if (!once && list.length && list[0].v !== list[list.length - 1].v) times.push(0) // wraps from 100% back to 0%
      }
      return [...new Set(times.map((x) => +x.toFixed(4)))].sort((x, y) => x - y)
    }
    const busiest = (times) => {
      if (!times.length) return 0
      const two = once ? times : [...times, ...times.map((x) => x + dur)] // a one-off animation doesn't repeat
      let best = 0
      for (const s of two) best = Math.max(best, two.filter((x) => x >= s && x < s + 1).length)
      return best
    }
    const el = a.effect.target, pseudo = a.effect.pseudoElement
    const r = el.getBoundingClientRect()
    const key = `${label(el, pseudo)}|${a.animationName}`
    const b = changeTimes('bright'), m = changeTimes('move')
    const prev = out.get(key)
    if (prev) { prev.count++; continue }
    out.set(key, {
      element: label(el, pseudo), animation: a.animationName, duration: dur, stepped,
      size: `${Math.round(r.width)}×${Math.round(r.height)}`, area: Math.round(r.width * r.height),
      brightChanges: b.length, brightPerSecond: stepped ? busiest(b) : (b.length ? 'smooth' : 0),
      moves: m.length, movesPerSecond: stepped ? busiest(m) : (m.length ? 'smooth' : 0),
      brightProps: Object.keys(props).filter((p) => BRIGHT.test(p)).join(' '), count: 1,
    })
  }
  return [...out.values()].sort((x, y) => y.area - x.area)
})
console.log('element | animation | size px | cycle s | brightness changes/cycle (busiest 1s) | moves/cycle (busiest 1s) | brightness props | instances')
for (const r of rows) console.log(`${r.element} | ${r.animation} | ${r.size} | ${r.duration} | ${r.brightChanges} (${r.brightPerSecond}) | ${r.moves} (${r.movesPerSecond}) | ${r.brightProps || '-'} | ${r.count}`)
await browser.close()
