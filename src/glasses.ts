// Banner separator: noggles glitching into the summer glasses on the 9s cycle.
const SVG = 'http://www.w3.org/2000/svg'

export function separator(): HTMLSpanElement {
  const span = document.createElement('span')
  span.className = 'gl'
  span.style.width = '58px'
  span.style.height = '28px'
  span.append(use('gn', '0 0 16 6', '#nog', true), use('gs', '0 0 1662 807', '#sum', false))
  return span
}

function use(cls: string, viewBox: string, href: string, crisp: boolean): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('class', cls)
  svg.setAttribute('viewBox', viewBox)
  if (crisp) svg.setAttribute('shape-rendering', 'crispEdges')
  const u = document.createElementNS(SVG, 'use')
  u.setAttribute('href', href)
  svg.append(u)
  return svg
}
