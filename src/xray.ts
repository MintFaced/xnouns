import { $ } from './dom'

export function initXray() {
  const btn = $('xbtn'), root = $('xr'), iykyk = $('iykyk')
  btn.addEventListener('click', () => {
    const on = !root.classList.contains('xray')
    root.classList.toggle('xray', on)
    btn.setAttribute('aria-pressed', String(on))
    iykyk.hidden = !on
  })
}
