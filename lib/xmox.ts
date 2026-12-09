// XMOX: the XCOPY works the treasury holds, shown only if data/xmox.json lets them in.
//
// data/xmox.json entries: { contract, tokenId?, title?, collection?, year?, edition?, editionSize?,
// acquired?, price?, priceTx?, colour?, hide? }. An entry without tokenId lets in every token of that
// contract (so future DAMAGE CONTROL works appear by themselves); an entry with tokenId lets in only
// that token and its fields override the contract's. Accession numbers follow arrival at the treasury,
// oldest first. price and priceTx in the data record what the DAO paid and the purchase it came from;
// they are not shown.
import gate from '../data/xmox.json' with { type: 'json' }
import catalog from '../data/xcopy-editions.json' with { type: 'json' }
import { etherscanNft, TREASURY } from '../shared/chain.js'
import type { XmoxResponse, XmoxWork } from '../shared/types.js'
import { arrivals, nftsForOwner, type Arrival, type OwnedNft } from './alchemy.js'
import { copyToBlob } from './art.js'
import { kvGet, kvSet } from './redis.js'
import { forkMode, rpc, within } from './rpc.js'

interface GateEntry {
  contract: string; tokenId?: string; title?: string; collection?: string; year?: string; edition?: string
  editionSize?: number; acquired?: string; price?: string; priceTx?: string; colour?: string; hide?: boolean
}

const ENTRIES: GateEntry[] = (gate as GateEntry[]).map((e) => ({ ...e, contract: e.contract.toLowerCase() }))
const CONTRACTS = [...new Set(ENTRIES.map((e) => e.contract))]
const DEFAULT_COLOUR = '#00f0ff'
// Bump SHAPE when the response changes; a different gate or catalogue also gets a fresh cache entry.
const SHAPE = 6
const KEY = `xn:xmox:v${SHAPE}:${hash(JSON.stringify(gate) + catalog.snapshot + catalog.editions.length)}`
const FRESH_MS = 3_600_000

/** The contract-wide entry with the token's own entry on top. Null when the work isn't let in. */
export function gateFor(contract: string, tokenId: string): GateEntry | null {
  const c = contract.toLowerCase()
  const wide = ENTRIES.find((e) => e.contract === c && e.tokenId === undefined)
  const own = ENTRIES.find((e) => e.contract === c && e.tokenId === tokenId)
  if (!wide && !own) return null
  const g: GateEntry = { ...wide, ...own, contract: c }
  return g.hide ? null : g
}

/** Share of the other XCOPY editions on xcopy.art that are bigger than this one, and a 1 to 10 level for it. */
export function rarity(editionSize: number, title: string): XmoxWork['rarity'] {
  const others = catalog.editions.filter((w) => w.title.toUpperCase() !== title.toUpperCase())
  if (!others.length || editionSize < 1) return null
  const pct = Math.round((others.filter((w) => w.edition > editionSize).length / others.length) * 100)
  return { pct, level: Math.max(1, Math.round(pct / 10)), of: others.length }
}

let memo: { at: number; body: XmoxResponse } | null = null

/** force: rebuild now (the daily cron). */
export async function readXmox(opts: { force?: boolean } = {}): Promise<XmoxResponse> {
  if (!opts.force && memo && Date.now() - memo.at < FRESH_MS) return memo.body
  const cached = await kvGet<{ at: number; body: XmoxResponse }>(KEY)
  if (!opts.force && cached && Date.now() - cached.at < FRESH_MS) return (memo = cached).body
  try {
    const rec = { at: Date.now(), body: await build() }
    memo = rec
    await kvSet(KEY, rec)
    return rec.body
  } catch (e) {
    console.error('xmox build', e)
    if (cached) return (memo = cached).body
    throw e
  }
}

async function build(): Promise<XmoxResponse> {
  const owned = await nftsForOwner(TREASURY, CONTRACTS)
  const shown = owned.flatMap((n) => {
    const id = BigInt(n.tokenId).toString()
    const g = gateFor(n.contract.address, id)
    return g ? [{ n, g, id }] : []
  })
  const arrived = new Map<string, Arrival>()
  try {
    for (const a of await arrivals(TREASURY, CONTRACTS)) arrived.set(`${a.contract}:${a.tokenId}`, a) // oldest first, so the latest arrival wins
  } catch (e) {
    console.error('xmox arrivals', e) // fall back to the curated dates
  }
  const works = await Promise.all(shown.map(async ({ n, g, id }) => {
    const w = await toWork(n, g, id, arrived.get(`${g.contract}:${id}`))
    return { ...w, ...(await blobMedia(w)) }
  }))
  works.sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0))
  return { count: works.length, works: works.map(({ sortKey: _, ...w }, i) => ({ ...w, n: `XMOX/${String(i + 1).padStart(3, '0')}` })) }
}

async function toWork(n: OwnedNft, g: GateEntry, id: string, arrival: Arrival | undefined): Promise<XmoxWork & { sortKey: string }> {
  const standard = (n.contract.tokenType || n.tokenType || '').toUpperCase() === 'ERC1155' ? 'ERC1155' : 'ERC721'
  const name = typeof n.name === 'string' ? n.name : ''
  const numbered = name.match(/#\s*(\d+)\s*\/\s*(\d+)/)
  const title = g.title ?? (name.replace(/\s*#\s*\d+\s*\/\s*\d+\s*$/, '').trim() || `#${id}`)
  const balance = Number(n.balance ?? 1) || 1
  let editionSize = g.editionSize ?? (numbered ? Number(numbered[2]) : standard === 'ERC721' ? 1 : null)
  if (editionSize == null && standard === 'ERC1155') editionSize = await supplyOf1155(g.contract, id)
  const edition = g.edition
    ?? (numbered ? `#${numbered[1]} OF ${numbered[2]}` : editionSize === 1 ? '1/1' : editionSize ? `${balance} OF ${editionSize}` : '')
  const gif = (n.image?.contentType || '').includes('gif')
  const video = (n.animation?.contentType || '').startsWith('video/') ? n.animation?.cachedUrl ?? null : null
  const acquired = arrival ? arrival.at.slice(0, 10) : g.acquired ?? null
  return {
    n: '',
    title,
    artist: 'XCOPY',
    year: g.year ?? '',
    edition,
    contract: g.contract,
    tokenId: id,
    standard,
    image: n.image?.cachedUrl ?? n.image?.originalUrl ?? null,
    poster: gif ? n.image?.thumbnailUrl ?? null : null,
    video,
    etherscan: etherscanNft(g.contract, id),
    collection: g.collection ?? null,
    editionSize,
    acquired,
    colour: g.colour ?? DEFAULT_COLOUR,
    rarity: editionSize ? rarity(editionSize, title) : null,
    sortKey: arrival?.at ?? acquired ?? '9999',
  }
}

// The works' media, copied to Blob the first time each is seen, so the browser never asks Alchemy for
// anything. Index in Redis `xn:xmoxart:v1:{contract}:{id}`, keyed to the source image so a changed
// source is copied again. If a copy fails the Alchemy URLs are served and the copy is retried later.
interface Media { image: string | null; poster: string | null; video: string | null }
async function blobMedia(w: XmoxWork): Promise<Media> {
  const src: Media = { image: w.image, poster: w.poster, video: w.video }
  const key = `xn:xmoxart:v1:${w.contract}:${w.tokenId}`
  const hit = await kvGet<Media & { from: string | null }>(key)
  if (hit && hit.from === w.image) return { image: hit.image, poster: hit.poster, video: hit.video }
  if (!process.env.BLOB_READ_WRITE_TOKEN || forkMode()) return src
  try {
    const base = `xmox/${w.contract}-${w.tokenId}`
    const [image, poster, video] = await Promise.all([
      w.image ? copyToBlob(base, w.image, { timeoutMs: 60_000 }) : null,
      w.poster ? copyToBlob(`${base}-still`, w.poster, { timeoutMs: 30_000 }) : null,
      w.video ? copyToBlob(`${base}-video`, w.video, { timeoutMs: 120_000, video: true }) : null,
    ])
    const media = { image, poster, video }
    await kvSet(key, { ...media, from: w.image })
    return media
  } catch (e) {
    console.error('xmox media copy', w.contract, w.tokenId, e)
    return src
  }
}

const supply1155Abi = [{ type: 'function', name: 'totalSupply', stateMutability: 'view', inputs: [{ type: 'uint256' }], outputs: [{ type: 'uint256' }] }] as const
async function supplyOf1155(contract: string, id: string): Promise<number | null> {
  try {
    const n = await within(rpc().readContract({ address: contract as `0x${string}`, abi: supply1155Abi, functionName: 'totalSupply', args: [BigInt(id)] }), 5_000)
    return Number(n) || null
  } catch {
    return null
  }
}

function hash(s: string): string {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return (h >>> 0).toString(36)
}
