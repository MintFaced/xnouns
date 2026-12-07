// P1: the wallet menu shell. Connecting, bidding and settling arrive in P3.
import { $, h } from './dom'

let opener: HTMLElement | null = null

export function initWalletMenu() {
  const overlay = $('wm'), menu = $('wmenu')
  $('wmx').addEventListener('click', closeMenu)
  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeMenu() })
  // Escape and the focus trap live on the menu element, not on document.
  menu.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeMenu(); return }
    if (e.key !== 'Tab') return
    const f = [...menu.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]')].filter((el) => !el.hidden && el.offsetParent !== null)
    if (!f.length) return
    const first = f[0], last = f[f.length - 1]
    if (e.shiftKey && (document.activeElement === first || document.activeElement === menu)) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
  })
}

export function openMenu() {
  opener = document.activeElement as HTMLElement | null
  $('wlist').replaceChildren(
    h('button', { type: 'button', class: 'wopt' }, '> BROWSER WALLET'),
    h('button', { type: 'button', class: 'wopt' }, '> WALLETCONNECT'),
  )
  $('wterm').textContent = ''
  $('wm').hidden = false
  ;($('wlist').firstElementChild as HTMLElement).focus()
}

export function closeMenu() {
  $('wm').hidden = true
  opener?.focus()
}
