import type { XmoxResponse, XmoxWork } from '../shared/types'
import { short } from '../shared/format'
import { $, api, h, reducedMotion, whenNear } from './dom'

export function initXmox() {
  whenNear($('xmox'), () => void loadXmox())
}

async function loadXmox() {
  try {
    const x = await api<XmoxResponse>('/api/xmox')
    const vits = $('vits')
    vits.style.setProperty('--n', String(Math.max(1, x.works.length)))
    vits.replaceChildren(...x.works.map(vitrine))
  } catch (e) {
    console.error(e)
  }
}

let io: IntersectionObserver | null = null
function lazyVideo(v: HTMLVideoElement) {
  io ??= new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue
      const el = en.target as HTMLVideoElement
      io!.unobserve(el)
      el.src = el.dataset.src!
      void el.play().catch(() => {})
    }
  }, { rootMargin: '300px' })
  io.observe(v)
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
/** 2023-03-14 → 14 MAR 2023 */
const day = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}` }
const dots = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ')

function vitrine(w: XmoxWork): HTMLElement {
  const sig = h('div', { class: 'sig' })
  // A big GIF takes a while: its small still frame holds the space until it plays.
  if (w.poster) sig.style.backgroundImage = `url("${w.poster}")`
  const wd = String(w.width ?? 600), ht = String(w.height ?? 600)
  // The artworks play as XCOPY made them, reduced motion or not (Ryan, 2026-12-09).
  if (w.video) {
    const v = h('video', { muted: '', loop: '', playsinline: '', autoplay: '', preload: 'none', width: wd, height: ht })
    v.muted = true
    if (w.image) v.poster = w.image
    v.dataset.src = w.video
    sig.append(v)
    lazyVideo(v)
  } else if (w.image) {
    sig.append(h('img', { src: w.image, alt: w.title, loading: 'lazy', decoding: 'async', width: wd, height: ht }))
  }
  const contract = /^0x[0-9a-f]{40}$/i.test(w.contract) ? short(w.contract) : w.contract
  const vit = h('div', { class: 'vit' }, sig,
    h('div', { class: 'plaque' },
      h('div', { class: 'pl-t' }, `${w.n} · ${w.title.toUpperCase()}`),
      h('div', {}, dots('XCOPY', w.collection, w.year)),
      h('div', {}, w.edition),
      w.acquired ? h('div', {}, `ACQUIRED ${day(w.acquired)}`) : '',
      h('a', { class: 'pl-c', href: w.etherscan, target: '_blank', rel: 'noopener' }, `${contract} #${w.tokenId}`),
    ),
  )
  vit.style.setProperty('--c', w.colour)
  if (w.rarity) vit.append(powerBar(w.rarity))
  return vit
}

/** Arcade power meter: 10 stepped segments in the work's colour, lit up to its rarity level. */
function powerBar(r: NonNullable<XmoxWork['rarity']>): HTMLElement {
  const segs = h('div', { class: 'segs', 'aria-hidden': 'true' })
  for (let i = 0; i < 10; i++) {
    const s = h('span', { class: i < r.level ? 'seg on' : 'seg' })
    s.style.setProperty('--i', String(i))
    if (i === r.level - 1) s.classList.add('top')
    segs.append(s)
  }
  const bar = h('div', { class: 'pow' },
    h('div', { class: 'pow-row' }, segs, h('span', { class: 'pow-lv' }, `LV ${r.level}`)),
    h('p', { class: 'pow-t' }, `RARER THAN ${r.pct}% OF XCOPY EDITIONS`),
  )
  chargeWhenSeen(bar)
  return bar
}

let seen: IntersectionObserver | null = null
function chargeWhenSeen(el: HTMLElement) {
  if (reducedMotion()) return
  seen ??= new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting) { en.target.classList.add('go'); seen!.unobserve(en.target) }
  }, { threshold: 0.6 })
  seen.observe(el)
}
