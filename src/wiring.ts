import { $, reducedMotion } from './dom'

/** Arriving with #wiring (or following a link to it) opens the contracts toggle and brings it into view. */
export function initWiring() {
  const d = $<HTMLDetailsElement>('wiring')
  const open = () => {
    if (location.hash !== '#wiring') return
    d.open = true
    requestAnimationFrame(() => d.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' }))
  }
  open()
  window.addEventListener('hashchange', open)
}
