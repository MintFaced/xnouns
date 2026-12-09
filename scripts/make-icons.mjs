// One-off: renders public/og.png (1200x630), public/favicon.svg and public/apple-touch-icon.png.
//   OG: Ryan's original summer glasses (public/art/summer-glasses.svg) in black on #ffe600, XNOUNS in
//   Londrina Solid 900 underneath. Icons: the traced glasses on a yellow square.
// Londrina Solid Black is fetched once from Google's font repository (OFL); resvg needs a TTF.
// Usage: npm run icons   (commit the outputs)
import { Resvg } from '@resvg/resvg-js'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const YELLOW = '#ffe600', INK = '#050505'
const FONT_URL = 'https://github.com/google/fonts/raw/main/ofl/londrinasolid/LondrinaSolid-Black.ttf'

const fontDir = mkdtempSync(join(tmpdir(), 'xnouns-font-'))
const fontPath = join(fontDir, 'LondrinaSolid-Black.ttf')
const res = await fetch(FONT_URL)
if (!res.ok) throw new Error(`font ${res.status}`)
writeFileSync(fontPath, Buffer.from(await res.arrayBuffer()))

// The original glasses: find where the drawing actually sits, so it can be centred by its ink.
const original = readFileSync('public/art/summer-glasses.svg', 'utf8')
const probe = new Resvg(original, { fitTo: { mode: 'original' } })
const box = probe.getBBox() // in the SVG's user units
if (!box) throw new Error('no bbox for the glasses')
const inner = original.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')

// 1200x630: glasses 760 wide, XNOUNS below, the pair centred vertically.
const W = 1200, H = 630, GW = 760, GH = Math.round((GW * box.height) / box.width), TEXT = 150, GAP = 26
const top = Math.round((H - (GH + GAP + TEXT * 0.78)) / 2)
const og = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<rect width="${W}" height="${H}" fill="${YELLOW}"/>
<svg x="${(W - GW) / 2}" y="${top}" width="${GW}" height="${GH}" viewBox="${box.x} ${box.y} ${box.width} ${box.height}">${inner}</svg>
<text x="${W / 2}" y="${top + GH + GAP + TEXT * 0.78}" text-anchor="middle" font-family="Londrina Solid" font-weight="900" font-size="${TEXT}" letter-spacing="4" fill="${INK}">XNOUNS</text>
</svg>`
const ogPng = new Resvg(og, { font: { fontFiles: [fontPath], loadSystemFonts: false, defaultFontFamily: 'Londrina Solid' }, fitTo: { mode: 'original' } }).render().asPng()
writeFileSync('public/og.png', ogPng)

// Favicon: the traced glasses (black frame, white X eyes) across a yellow square.
const trace = readFileSync('src/art/summer-glasses.trace.svg', 'utf8').replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')
const S = 64, FW = 58, FH = (FW * 807) / 1662
const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}"><rect width="${S}" height="${S}" fill="${YELLOW}"/><svg x="${(S - FW) / 2}" y="${((S - FH) / 2).toFixed(2)}" width="${FW}" height="${FH.toFixed(2)}" viewBox="0 0 1662 807">${trace}</svg></svg>\n`
writeFileSync('public/favicon.svg', favicon)
writeFileSync('public/apple-touch-icon.png', new Resvg(favicon, { fitTo: { mode: 'width', value: 180 } }).render().asPng())

console.log(`og.png ${ogPng.length} bytes (glasses bbox ${Math.round(box.width)}x${Math.round(box.height)} at ${GW}x${GH}), favicon.svg ${favicon.length} bytes, apple-touch-icon.png 180x180`)
