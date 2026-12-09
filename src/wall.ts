import type { StateResponse, WallResponse } from '../shared/types'
import { DAO_URL } from '../shared/chain'
import { $, api, fillNumbers, h, whenNear } from './dom'

const P = ['#ff2bd6', '#00f0ff', '#ffe600', '#39ff14', '#ff2a2a', '#7b5cff', '#ff8a00', '#f2f2f2']
const NOUN_URL = `${DAO_URL}/`

let wall: WallResponse | null = null
/** The XNoun on auction. It sits in the Auction House, so it has no holder yet: an outline tile at the end. */
let pending: { id: string; image: string | null } | null = null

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
      // The newest holder's tiles ring, and so does the XNoun that just settled, wherever its holder sits.
      if (c.newest || id === w.settled) { t.style.boxShadow = '0 0 0 3px #00f0ff'; t.style.animation = 'fresh 1.6s steps(1) infinite' }
      t.dataset.c = String(ci)
      t.dataset.t = id
      frag.append(t)
    }
    list.append(h('li', {}, `${c.label} · ${count(c.tokens.length)}`))
  })
  $('tiles').replaceChildren(frag)
  $('holderlist').replaceChildren(list)
  placePending()
}

/** Keeps tiles equal to supply. Once the token settles and the wall refetch lands, its holder's tile replaces this one. */
function placePending() {
  const tiles = $('tiles')
  let el = tiles.querySelector<HTMLElement>('.tile.pending')
  const owned = !pending || !wall || wall.clusters.some((c) => c.tokens.includes(pending!.id))
  if (owned) return el?.remove()
  if (!el) {
    el = document.createElement('div')
    el.className = 'tile pending'
  }
  el.dataset.p = pending!.id
  if (tiles.lastElementChild !== el) tiles.append(el)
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

function showPending(id: string) {
  const kids: (Node | string)[] = [h('span', {}, `> AUCTION · XNOUN ${id}`)]
  if (pending?.image) {
    const im = new Image(40, 40)
    im.alt = ''
    im.decoding = 'async'
    im.src = pending.image
    kids.push(im)
  }
  kids.push(h('a', { href: '#live' }, `#${id} ↗`))
  $('readout').replaceChildren(...kids)
}

export function initWall() {
  const tiles = $('tiles')
  const pick = (e: Event) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('.tile')
    if (t?.dataset.c) show(Number(t.dataset.c), t.dataset.t!)
    else if (t?.dataset.p) showPending(t.dataset.p)
  }
  tiles.addEventListener('pointerover', pick)
  tiles.addEventListener('click', pick)
  window.addEventListener('xn:newtoken', (e) => void loadWall(String((e as CustomEvent).detail)))
  window.addEventListener('xn:state', (e) => {
    const a = (e as CustomEvent<StateResponse>).detail.auction
    pending = a.settled ? null : { id: a.tokenId, image: a.image }
    placePending()
  })
  // The wall is far below the fold: fetch it when it's near, not alongside the hero.
  whenNear($('wall'), () => void loadWall())
}
