import type { WallResponse } from '../shared/types'
import { $, api, fillNumbers, h } from './dom'

const P = ['#ff2bd6', '#00f0ff', '#ffe600', '#39ff14', '#ff2a2a', '#7b5cff', '#ff8a00', '#f2f2f2']
const NOUN_URL = 'https://nouns.build/dao/ethereum/0x2969eca285c9acd0b7eedebe7714c4d913700794/'

let wall: WallResponse | null = null

export const colorOf = (addr: string) => P[parseInt(addr.slice(-8), 16) % P.length]

export async function loadWall(bust?: string) {
  try {
    wall = await api<WallResponse>('/api/wall', bust ? { b: bust } : {})
    render(wall)
  } catch (e) {
    console.error(e)
  }
}

function render(w: WallResponse) {
  fillNumbers({ supply: String(w.supply), holders: String(w.holders) })
  const frag = document.createDocumentFragment()
  const list = document.createDocumentFragment()
  w.clusters.forEach((c, ci) => {
    const bg = colorOf(c.address)
    for (const id of c.tokens) {
      const t = document.createElement('div')
      t.className = 'tile'
      t.style.background = bg
      if (c.newest) { t.style.boxShadow = '0 0 0 3px #00f0ff'; t.style.animation = 'fresh 1.6s steps(1) infinite' }
      t.dataset.c = String(ci)
      t.dataset.t = id
      frag.append(t)
    }
    list.append(h('li', {}, `${c.label} · ${count(c.tokens.length)}`))
  })
  $('tiles').replaceChildren(frag)
  $('holderlist').replaceChildren(list)
}

const count = (n: number) => `${n} XNOUN${n === 1 ? '' : 'S'}`

function show(ci: number, id: string) {
  if (!wall) return
  const c = wall.clusters[ci]
  if (!c) return
  let line = `> HOLDER ${ci + 1}/${wall.clusters.length} · ${c.label} · ${count(c.tokens.length)}`
  if (c.newest) line += c.viaAuction ? ' · NEWEST · JUST SETTLED' : ' · NEWEST'
  const kids: (Node | string)[] = [h('span', {}, line)]
  const src = c.images[id]
  if (src) {
    const im = new Image(40, 40)
    im.alt = ''
    im.decoding = 'async'
    im.src = src
    kids.push(im)
  }
  kids.push(h('a', { href: NOUN_URL + id, target: '_blank', rel: 'noopener' }, `#${id} ↗`))
  $('readout').replaceChildren(...kids)
}

export function initWall() {
  const tiles = $('tiles')
  const pick = (e: Event) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('.tile')
    if (t?.dataset.c) show(Number(t.dataset.c), t.dataset.t!)
  }
  tiles.addEventListener('pointerover', pick)
  tiles.addEventListener('click', pick)
  window.addEventListener('xn:newtoken', (e) => void loadWall(String((e as CustomEvent).detail)))
  void loadWall()
}
