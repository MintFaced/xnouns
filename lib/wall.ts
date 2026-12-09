// THE WALL: every XNoun, grouped by holder, from the token's Transfer logs.
//
// Snapshot in Redis `xn:wall:v1`. Built once from XN_DEPLOY_BLOCK, then refreshed on any request
// that finds it more than 60s old (or older than the block a client asks for with ?b=), under the
// lock `xn:wall:lock` (SET NX, 30s): new logs, then art and ENS for what's new. Without the lock the
// snapshot is served as it is. The daily cron rebuilds it from scratch and logs any difference.
import { parseAbiItem } from 'viem'
import { AUCTION, TOKEN, TREASURY } from '../shared/chain.js'
import { short, ZERO } from '../shared/format.js'
import type { WallCluster, WallResponse } from '../shared/types.js'
import { tokenArt } from './art.js'
import { ensName } from './ens.js'
import { kv, kvGet, kvSet } from './redis.js'
import { forkMode, rpc } from './rpc.js'

// The token proxy has no code at block 15973319 and has code at 15973320 (2022-11-15 05:22:59 UTC):
// found by binary search on eth_getCode against an archive node. The whole DAO deployed in that block.
export const XN_DEPLOY_BLOCK = 15_973_320

const KEY = 'xn:wall:v1'
const LOCK = 'xn:wall:lock'
const HOLDERS = 'xn:holders'
const STALE_MS = 60_000
const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)')

export interface First {
  block: number
  logIndex: number
  /** Their first XNoun came from an auction settle. */
  viaAuction: boolean
  /** Their first XNoun was minted straight to them: a founder allocation. Never "newest". */
  viaMint: boolean
}

export interface Snapshot {
  lastBlock: number
  /** tokenId → owner, lowercase. Burned tokens are removed. */
  owners: Record<string, string>
  /** address → when it first received any XNoun. */
  first: Record<string, First>
  /** The last token to leave the Auction House, i.e. the last settle with a winner. */
  settled: string | null
  /** tokenId → Blob URL of its image. */
  images: Record<string, string>
  /** address → ENS name (null: none). */
  ens: Record<string, string | null>
  ensAt: number
  updatedAt: number
}

interface TransferLog { blockNumber: number; logIndex: number; from: string; to: string; tokenId: string }

// ---------- logs ----------

/** Transfer logs in [from, to], in block chunks: 50k to start, halved on an error (range limits). */
export async function transfers(from: number, to: number): Promise<TransferLog[]> {
  const out: TransferLog[] = []
  let span = 50_000
  for (let a = from; a <= to;) {
    const b = Math.min(a + span - 1, to)
    try {
      const logs = await rpc().getLogs({ address: TOKEN, event: TRANSFER, fromBlock: BigInt(a), toBlock: BigInt(b) })
      for (const l of logs) out.push({ blockNumber: Number(l.blockNumber), logIndex: l.logIndex, from: l.args.from!.toLowerCase(), to: l.args.to!.toLowerCase(), tokenId: l.args.tokenId!.toString() })
      a = b + 1
    } catch (e) {
      if (span <= 100) throw e
      span = Math.floor(span / 2)
    }
  }
  return out.sort((x, y) => x.blockNumber - y.blockNumber || x.logIndex - y.logIndex)
}

export function apply(s: Snapshot, logs: TransferLog[]) {
  for (const l of logs) {
    if (l.to === ZERO) delete s.owners[l.tokenId]
    else s.owners[l.tokenId] = l.to
    if (l.to !== ZERO && !s.first[l.to]) s.first[l.to] = { block: l.blockNumber, logIndex: l.logIndex, viaAuction: l.from === AUCTION, viaMint: l.from === ZERO }
    if (l.from === AUCTION && l.to !== ZERO) s.settled = l.tokenId
  }
}

const empty = (): Snapshot => ({ lastBlock: XN_DEPLOY_BLOCK - 1, owners: {}, first: {}, settled: null, images: {}, ens: {}, ensAt: 0, updatedAt: 0 })

/** From scratch. Art and ENS already known are carried over from `prev`. */
export async function buildFull(prev?: Snapshot | null): Promise<Snapshot> {
  const s = empty()
  const latest = Number(await rpc().getBlockNumber())
  apply(s, await transfers(XN_DEPLOY_BLOCK, latest))
  s.lastBlock = latest
  if (prev) { s.images = { ...prev.images }; s.ens = { ...prev.ens }; s.ensAt = prev.ensAt }
  return s
}

// ---------- art and ENS, a little at a time ----------

/** Copies art for tokens that have none yet (newest first) and names addresses not looked up yet, within a time budget. */
export async function enrich(s: Snapshot, opts: { art?: number; ens?: number; ms?: number; refreshEns?: boolean } = {}) {
  const deadline = Date.now() + (opts.ms ?? 8_000)
  const ids = Object.keys(s.owners).filter((id) => !s.images[id]).sort((a, b) => Number(b) - Number(a)).slice(0, opts.art ?? 12)
  const holders = [...new Set(Object.values(s.owners))].filter((a) => a !== AUCTION)
  const addrs = (opts.refreshEns ? holders : holders.filter((a) => !(a in s.ens))).slice(0, opts.ens ?? 25)
  await pool(ids, 4, deadline, async (id) => {
    const art = await tokenArt(id)
    // Keep only Blob copies, so a renderer URL never sticks; on a fork there is no Blob.
    if (art.image && (art.image.includes('.blob.vercel-storage.com/') || forkMode())) s.images[id] = art.image
  })
  await pool(addrs, 5, deadline, async (a) => { s.ens[a] = await ensName(a, { fresh: opts.refreshEns }) })
  if (opts.refreshEns) s.ensAt = Date.now()
}

async function pool<T>(items: T[], n: number, deadline: number, fn: (x: T) => Promise<void>) {
  let i = 0
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length && Date.now() < deadline) {
      const x = items[i++]
      try { await fn(x) } catch (e) { console.error('wall enrich', x, e) }
    }
  }))
}

// ---------- storage and locking ----------

let memo: Snapshot | null = null

export async function load(): Promise<Snapshot | null> {
  if (memo && Date.now() - memo.updatedAt < STALE_MS) return memo
  const s = await kvGet<Snapshot>(KEY)
  if (s && (!memo || s.updatedAt >= memo.updatedAt)) memo = s
  return memo
}

export async function save(s: Snapshot) {
  memo = s
  await kvSet(KEY, s)
  await kvSet(HOLDERS, holderCount(s))
}

/** SET NX with expiry. True when there is no Redis to share (one process) or on a fork. */
async function lock(seconds: number): Promise<string | null> {
  const r = kv()
  const token = Math.random().toString(36).slice(2)
  if (!r || forkMode()) return token
  try { return (await r.set(LOCK, token, { nx: true, ex: seconds })) === 'OK' ? token : null } catch { return null }
}

async function unlock(token: string) {
  const r = kv()
  if (!r || forkMode()) return
  try { await r.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", [LOCK], [token]) } catch { /* expires anyway */ }
}

/** Runs fn under the lock; null if someone else holds it. */
export async function withLock<T>(seconds: number, fn: () => Promise<T>): Promise<T | null> {
  const token = await lock(seconds)
  if (!token) return null
  try { return await fn() } finally { await unlock(token) }
}

// ---------- the request path ----------

/** The wall, refreshed first when older than 60s or older than block `bust`. */
export async function readWall(bust?: number): Promise<WallResponse | null> {
  let s = await load()
  if (!s) {
    // First ever: build from the deploy block (slow, once). Anyone arriving meanwhile gets nothing yet.
    s = await withLock(300, async () => { const b = await buildFull(); await enrich(b, { art: 24, ens: 60, ms: 20_000 }); b.updatedAt = Date.now(); await save(b); return b })
    if (!s) return null
  }
  if (Date.now() - s.updatedAt > STALE_MS || (bust !== undefined && bust > s.lastBlock)) {
    // A failed refresh (RPC hiccup) still serves the last good snapshot.
    const fresh = await withLock(30, () => refresh(s!)).catch((e) => { console.error('wall refresh', e); return null })
    if (fresh) s = fresh
  }
  return toResponse(s)
}

async function refresh(prev: Snapshot): Promise<Snapshot> {
  const s: Snapshot = structuredClone(prev)
  const latest = Number(await rpc().getBlockNumber())
  if (latest > s.lastBlock) { apply(s, await transfers(s.lastBlock + 1, latest)); s.lastBlock = latest }
  await enrich(s)
  s.updatedAt = Date.now()
  await save(s)
  return s
}

// ---------- the response ----------

export const holderCount = (s: Snapshot) => new Set(Object.values(s.owners).filter((a) => a !== AUCTION)).size

export function toResponse(s: Snapshot): WallResponse {
  const byHolder = new Map<string, string[]>()
  for (const [id, owner] of Object.entries(s.owners)) {
    if (owner === AUCTION) continue // the XNoun on auction has no holder yet
    const list = byHolder.get(owner)
    if (list) list.push(id)
    else byHolder.set(owner, [id])
  }
  const order = [...byHolder.keys()].sort((a, b) => {
    const fa = s.first[a], fb = s.first[b]
    return (fa?.block ?? 0) - (fb?.block ?? 0) || (fa?.logIndex ?? 0) - (fb?.logIndex ?? 0)
  })
  // Newest: the most recent first-time holder whose first XNoun wasn't a founder mint.
  let newest: string | null = null
  for (let i = order.length - 1; i >= 0; i--) if (!s.first[order[i]]?.viaMint) { newest = order[i]; break }
  const clusters: WallCluster[] = order.map((address) => {
    const tokens = byHolder.get(address)!.sort((a, b) => Number(a) - Number(b))
    const images: Record<string, string> = {}
    for (const id of tokens) if (s.images[id]) images[id] = s.images[id]
    return {
      address,
      label: address === TREASURY ? 'TREASURY' : s.ens[address] || short(address),
      tokens,
      images,
      newest: address === newest,
      viaAuction: !!s.first[address]?.viaAuction,
    }
  })
  return {
    supply: Object.keys(s.owners).length,
    holders: clusters.length,
    clusters,
    settled: s.settled,
    updatedAt: s.updatedAt,
    block: String(s.lastBlock),
  }
}
