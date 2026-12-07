import { $ } from './dom'
import { separator } from './glasses'

// Items with live numbers carry [data-n] spans so they update in place without restarting the scroll.
const ITEMS: (string | [string, string, string])[] = [
  'XNNS', ['', 'supply', ' XNOUNS'], ['', 'holders', ' HOLDERS'], ['RESERVE ', 'reserve', ' Ξ'], 'XMOX OPEN', 'CC0', 'COPYRIGHT IS FOR THE UNTOKENIZED',
]

export function buildBanner() {
  const mq = $('mq')
  for (let pass = 0; pass < 2; pass++) {
    for (const it of ITEMS) {
      const tk = document.createElement('span')
      tk.className = 'tk'
      const label = document.createElement('span')
      if (typeof it === 'string') label.textContent = it
      else {
        const n = document.createElement('span')
        n.dataset.n = it[1]
        label.append(it[0], n, it[2])
      }
      tk.append(label, separator())
      mq.append(tk)
    }
  }
}
