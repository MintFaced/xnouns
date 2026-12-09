import { $ } from './dom'

const SVG = 'http://www.w3.org/2000/svg'
let current = ''

/**
 * The live XNoun: the real image plus two jittering ghost layers (magenta, cyan, screen blend).
 * With a layered render, the ghosts are the silhouette (the same render minus its background layer)
 * tinted flat, sandwiched between the full image and the silhouette, as in the prototype.
 * Without one, the ghosts are luminance tints of the full image laid over it.
 */
export function renderNoun(image: string | null, ghost: string | null, tokenId: string) {
  const key = `${image}|${ghost}`
  if (key === current) return
  current = key
  const box = $('noun')
  if (!image) return box.replaceChildren()
  const base = img(image, ghost ? '' : `XNOUN ${tokenId}`)
  base.fetchPriority = 'high'
  base.decoding = 'auto' // the largest paint on phones: don't ask for it to be decoded off to the side
  if (ghost) box.replaceChildren(base, tint(ghost, 'tm', 'gr'), tint(ghost, 'tc', 'gb'), img(ghost, `XNOUN ${tokenId}`))
  else box.replaceChildren(base, tint(image, 'lm', 'gr'), tint(image, 'lc', 'gb'))
}

function img(src: string, alt: string): HTMLImageElement {
  const i = new Image(336, 336)
  i.decoding = 'async'
  i.alt = alt
  if (!alt) i.setAttribute('aria-hidden', 'true')
  i.src = src
  return i
}

function tint(src: string, filter: string, cls: string): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('class', cls)
  svg.setAttribute('viewBox', '0 0 1 1')
  svg.setAttribute('aria-hidden', 'true')
  const im = document.createElementNS(SVG, 'image')
  im.setAttribute('href', src)
  im.setAttribute('width', '1')
  im.setAttribute('height', '1')
  im.setAttribute('filter', `url(#${filter})`)
  svg.append(im)
  return svg
}
