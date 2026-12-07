// Writes data/fixtures/*.json for the P1 static port. Run: node scripts/make-fixtures.mjs
// state.json is a real mainnet snapshot (block 26577376). wall.json and xmox.json are
// synthetic, generated with the prototype's own seeded RNG so cluster sizes and the
// vitrine stripes match the approved canvas. Addresses in wall.json are made up,
// except the treasury.
import { writeFileSync } from 'node:fs'
import { keccak256, toHex } from 'viem'

const TREASURY = '0x8e2e23364745003ccf8a99d17661c2790e8d6748'
const R = 'https://nouns.build/api/renderer/stack-images?contractAddress=0x8404010b9f9423b952ae74c0e51459ff18a049d2&tokenId=549'
const L = (p) => '&images=ipfs%3a%2f%2fbafybeiee6nlphylqmempvpxhfvmfc2avmtqfejwqokkceraepam4mn4swe%2f' + p
const LAYERS = ['4_bodies%2fbody-yellow.png', '3_accessories%2faccessory-matrix-white.png', '1_heads%2fhead-skilift.png', '2_glasses%2fglasses-square-pink.png']
const IMG = R + L('0_backgrounds%2fbg-dark.png') + LAYERS.map(L).join('')
const GHOST = R + LAYERS.map(L).join('')

// Prototype RNG and build(), ported as is.
const rng = (seed) => { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 } }
const r = rng(549), N = 24, P = ['#ff2bd6', '#00f0ff', '#ffe600', '#39ff14', '#ff2a2a', '#7b5cff', '#ff8a00', '#f2f2f2']
for (let y = 0; y < N; y++) for (let x0 = 0; x0 < N; x0++) {
  const x = (y === 5 || y === 17) ? (x0 + N - 2) % N : x0
  if (y >= 3 && y <= 12 && x >= 5 && x <= 18) r()
}
const HOLDERS = 146, SUPPLY = 488, TILES = SUPPLY - 1 // one token sits in the Auction House
const sizes = []; let left = TILES
for (let h = 0; h < HOLDERS; h++) { const rest = HOLDERS - h - 1; const n = h === HOLDERS - 1 ? left : Math.max(1, Math.min(left - rest, Math.round(1 + Math.pow(r(), 3) * 14))); sizes.push(n); left -= n }
const works = [1, 2, 3, 4, 5, 6].map((i) => {
  const a = P[Math.floor(r() * 8)], b = P[Math.floor(r() * 8)], s = 3 + Math.floor(r() * 9), vertical = r() >= .5
  const p = s * 2 + 2
  const band = (o, w, c) => vertical ? `<rect x="${o}" width="${w}" height="${p}" fill="${c}"/>` : `<rect y="${p - o - w}" height="${w}" width="${p}" fill="${c}"/>`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300"><defs><pattern id="p" width="${p}" height="${p}" patternUnits="userSpaceOnUse"><rect width="${p}" height="${p}" fill="#050505"/>${band(0, s, a)}${band(s * 2, 2, b)}</pattern></defs><rect width="300" height="300" fill="url(#p)"/></svg>`
  return { n: 'XMOX/00' + i, title: '[TITLE]', artist: 'XCOPY', year: '[YEAR]', edition: '[EDITION]', contract: '[CONTRACT]', tokenId: '[ID]', standard: 'ERC721', image: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'), video: null, etherscan: 'https://etherscan.io/address/0x2969eca285c9acd0b7eedebe7714c4d913700794', width: 300, height: 300 }
})

// Token ids 0..548 with 62 burned, assigned so clusters come out in first-received order.
const r2 = rng(2969)
const ids = []; const burned = new Set()
while (burned.size < 549 - TILES) burned.add(Math.floor(r2() * 549))
for (let i = 0; i < 549; i++) if (!burned.has(i)) ids.push(i)
const bag = sizes.flatMap((n, h) => Array(n).fill(h))
for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(r2() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]] }
const relabel = new Map(); for (const h of bag) if (!relabel.has(h)) relabel.set(h, relabel.size)
const addr = (h) => h === 2 ? TREASURY : '0x' + keccak256(toHex('xnouns-fixture-' + h)).slice(-40)
const clusters = Array.from({ length: HOLDERS }, (_, h) => ({ address: addr(h), label: '', tokens: [], images: {}, newest: h === HOLDERS - 1, viaAuction: true }))
bag.forEach((h, i) => { const c = clusters[relabel.get(h)]; c.tokens.push(String(ids[i])); c.images[ids[i]] = IMG })
for (const c of clusters) c.label = c.address === TREASURY ? 'TREASURY' : c.address.slice(0, 6) + '…' + c.address.slice(-4)

const state = {
  serverTime: 1796634945, block: '26577376',
  auction: { tokenId: '549', highestBid: '8000000000000000', highestBidder: '0xdBa7Da449C3C6e3c2c67C7D30673d1ee82491c80', highestBidderLabel: null, startTime: 1796627627, endTime: 1796656915, settled: false, image: IMG, ghost: GHOST },
  settings: { reservePrice: '8000000000000000', minBidIncrementPct: '10', timeBuffer: '300', duration: '29288', paused: false },
  minNextBid: '8800000000000000', supply: SUPPLY, holders: HOLDERS,
}
const wall = { supply: SUPPLY, holders: HOLDERS, clusters, updatedAt: 1796634945000, block: '26577376' }
const xmox = { count: works.length, works }
for (const [n, v] of Object.entries({ state, wall, xmox })) writeFileSync(`data/fixtures/${n}.json`, JSON.stringify(v, null, 1) + '\n')
console.log('fixtures:', clusters.length, 'clusters,', clusters.reduce((s, c) => s + c.tokens.length, 0), 'tiles,', works.length, 'works')
