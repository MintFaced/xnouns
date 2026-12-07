import { $ } from './dom'

/** The panel's terminal line. Errors are magenta. */
export function say(text: string, opts: { err?: boolean; href?: string; el?: string } = {}) {
  const el = $(opts.el ?? 'term')
  el.classList.toggle('err', !!opts.err)
  if (opts.href) {
    const a = document.createElement('a')
    a.href = opts.href
    a.target = '_blank'
    a.rel = 'noopener'
    a.textContent = text
    el.replaceChildren(a)
  } else el.textContent = text
}
