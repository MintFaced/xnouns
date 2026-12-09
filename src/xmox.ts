import type { XmoxResponse, XmoxWork } from '../shared/types'
import { short } from '../shared/format'
import { $, api, h, reducedMotion } from './dom'

export async function initXmox() {
  try {
    const x = await api<XmoxResponse>('/api/xmox')
    const vits = $('vits')
    vits.style.setProperty('--n', String(Math.max(1, x.works.length)))
    vits.replaceChildren(...x.works.map(vitrine))
    $('xmoxn').textContent = `${x.count} WORKS. NONE FOR SALE. NONE LEAVING.`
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

function vitrine(w: XmoxWork): HTMLElement {
  const sig = h('div', { class: 'sig' })
  const wd = String(w.width ?? 600), ht = String(w.height ?? 600)
  if (w.video && !reducedMotion()) {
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
  return h('div', { class: 'vit' }, sig,
    h('div', { class: 'plaque' },
      h('div', { class: 'pl-t' }, `${w.n} · ${w.title.toUpperCase()}`),
      h('div', {}, `XCOPY · ${w.year} · ${w.edition}`),
      h('a', { class: 'pl-c', href: w.etherscan, target: '_blank', rel: 'noopener' }, `${contract} #${w.tokenId}`),
    ),
  )
}
