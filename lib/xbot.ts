// The @xnouns_ bot: one X thread per auction.
//   AuctionCreated → top-level post with the XNoun's art: "XNOUN 554 ⌐◨-◨ 0.008 Ξ TO OWN."
//   AuctionBid     → reply: "> 0.0088 Ξ · name.eth", plus " · +4M" when the bid extended the auction
//   AuctionSettled → reply: "> XNOUN 554 → name.eth · 0.0088 Ξ", or "> NO BIDS. BURNED."
// Each reply answers the thread's last post, so the thread reads top to bottom.
//
// Events arrive from the Alchemy webhook (api/x/webhook) and, as a fallback, from a log scan every
// 5 minutes (api/x/poll, called by GitHub Actions). Both go through run(), which works under one
// lock, in chain order, and posts each event at most once (xn:x:{txHash}:{logIndex}). The thread's
// root and last post are kept in xn:x:thread:{tokenId}. Founder mints emit no Auction House event,
// so they never reach the bot.
//
// A bid on an auction that has no thread yet (it started before the bot went live) opens the thread
// first. A settle with no thread is skipped: the auction is over, so there is nothing to open.
//
// No post ever carries a URL or a domain (X bills a post with a link at $0.20, against $0.015).
// An ENS name is used only when it is a single label + .eth, and every text passes linkFree().
//
// Posting is live only with X_POSTING=live on Production. Anything else is a dry run through the
// same code. On Production that is a shadow run: keys under xn:x:dry:, each would-be post kept in
// xn:x:dry:log (newest first, last 200). Previews, local runs and forks keep it in memory.
import { decodeEventLog, formatEther, type Log } from 'viem'
import { auctionAbi } from '../shared/abi.js'
import { AUCTION } from '../shared/chain.js'
import { short, ZERO } from '../shared/format.js'
import { tokenArt } from './art.js'
import { ensName } from './ens.js'
import { kv } from './redis.js'
import { forkMode, rpc, within } from './rpc.js'
import { createPost, uploadImage, XApiError } from './xapi.js'

// ---------- events ----------

export type AuctionEvent =
  | { name: 'AuctionCreated'; tx: string; logIndex: number; block: bigint; tokenId: bigint; startTime: bigint; endTime: bigint }
  | { name: 'AuctionBid'; tx: string; logIndex: number; block: bigint; tokenId: bigint; bidder: string; amount: bigint; extended: boolean; endTime: bigint }
  | { name: 'AuctionSettled'; tx: string; logIndex: number; block: bigint; tokenId: bigint; winner: string; amount: bigint }

export const BOT_EVENTS = auctionAbi.filter((x) => x.type === 'event' && ['AuctionCreated', 'AuctionBid', 'AuctionSettled'].includes(x.name))

/** One raw log (topics + data) to an event, or null for anything else the Auction House emits. */
export function decodeLog(l: { address?: string; topics: readonly string[]; data: string; tx: string; logIndex: number; block: bigint }): AuctionEvent | null {
  if (l.address && l.address.toLowerCase() !== AUCTION) return null
  try {
    const d = decodeEventLog({ abi: BOT_EVENTS, data: l.data as `0x${string}`, topics: l.topics as [`0x${string}`, ...`0x${string}`[]] })
    const base = { tx: l.tx.toLowerCase(), logIndex: l.logIndex, block: l.block }
    const a = d.args as Record<string, unknown>
    if (d.eventName === 'AuctionCreated') return { name: d.eventName, ...base, tokenId: a.tokenId as bigint, startTime: a.startTime as bigint, endTime: a.endTime as bigint }
    if (d.eventName === 'AuctionBid') return { name: d.eventName, ...base, tokenId: a.tokenId as bigint, bidder: (a.bidder as string).toLowerCase(), amount: a.amount as bigint, extended: a.extended as boolean, endTime: a.endTime as bigint }
    if (d.eventName === 'AuctionSettled') return { name: d.eventName, ...base, tokenId: a.tokenId as bigint, winner: (a.winner as string).toLowerCase(), amount: a.amount as bigint }
  } catch { /* another event */ }
  return null
}

export const fromViemLog = (l: Log) => decodeLog({ address: l.address, topics: l.topics, data: l.data, tx: l.transactionHash!, logIndex: l.logIndex!, block: l.blockNumber! })

// ---------- the words ----------

/** Wei to ETH as bid, up to 6 decimals (truncated past that), trailing zeros trimmed: 0.00968, 0.008, 1. */
export function eth(wei: bigint): string {
  const [whole, frac = ''] = formatEther(wei).split('.')
  const f = frac.slice(0, 6).replace(/0+$/, '')
  return f ? `${whole}.${f}` : whole
}

export interface Text { text: string; /** Used only if X refuses `text` as a duplicate of a recent post. */ alt?: string }

export const createdText = (id: bigint, reserve: bigint): Text => ({ text: `XNOUN ${id} ⌐◨-◨ ${eth(reserve)} Ξ TO OWN.` })

export function bidText(id: bigint, amount: bigint, who: string, extendedMin: number | null): Text {
  const text = `> ${eth(amount)} Ξ · ${who}${extendedMin ? ` · +${extendedMin}M` : ''}`
  return { text, alt: `${text} · XNOUN ${id}` }
}

export function settledText(id: bigint, winner: string | null, amount: bigint): Text {
  if (!winner) return { text: '> NO BIDS. BURNED.', alt: `> NO BIDS. XNOUN ${id} BURNED.` }
  return { text: `> XNOUN ${id} → ${winner} · ${eth(amount)} Ξ` }
}

/** "name.eth" when the reverse record is one label + .eth with nothing linkable in it, else 0x12…ab. */
export function who(address: string, ens: string | null): string {
  if (ens && /^[^\s.．。｡@＠#＃$/:\\]{1,32}\.eth$/u.test(ens)) return ens
  return short(address, 2, 2)
}

/** True when nothing in the text could become a link or a mention: no name.tld apart from a final ".eth", no "://", no "@". */
export function linkFree(text: string): boolean {
  const t = text.replace(/[.．。｡]eth(?![\p{L}\p{N}_-])/gu, '')
  return !/[\p{L}\p{N}_-][.．。｡]\p{L}/u.test(t) && !/:\/\/|[@＠]/u.test(t)
}

// ---------- state ----------


export interface Store {
  readonly kind: 'redis' | 'memory'
  get<T extends object | number>(k: string): Promise<T | null>
  set(k: string, v: object | number): Promise<void>
  del(k: string): Promise<void>
  /** Waits up to waitMs for the bot lock. Returns the release function, or null. */
  lock(waitMs: number): Promise<(() => Promise<void>) | null>
  /** Dry runs only: remember a would-be post. */
  record(p: DryPost): Promise<void>
}

const KEEP_S = 30 * 86_400
const LOCK_S = 120

function redisStore(prefix: string): Store {
  const r = kv()!
  return {
    kind: 'redis',
    get: (k) => r.get(prefix + k),
    set: async (k, v) => { await (typeof v === 'number' ? r.set(prefix + k, v) : r.set(prefix + k, v, { ex: KEEP_S })) },
    del: async (k) => { await r.del(prefix + k) },
    async lock(waitMs) {
      const token = Math.random().toString(36).slice(2)
      const end = Date.now() + waitMs
      for (;;) {
        if ((await r.set(prefix + 'lock', token, { nx: true, ex: LOCK_S })) === 'OK') {
          return async () => { await r.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", [prefix + 'lock'], [token]).catch(() => {}) }
        }
        if (Date.now() > end) return null
        await new Promise((res) => setTimeout(res, 500))
      }
    },
    async record(p) { await r.lpush(prefix + 'log', { ...p, at: new Date().toISOString() }); await r.ltrim(prefix + 'log', 0, 199) },
  }
}

// One per process: a fork test's dev server keeps it for the whole run.
const mem = { map: new Map<string, object | number>(), log: [] as DryPost[], chain: Promise.resolve() as Promise<unknown> }

function memoryStore(): Store {
  return {
    kind: 'memory',
    get: async <T,>(k: string) => (mem.map.get(k) as T) ?? null,
    set: async (k, v) => { mem.map.set(k, v) },
    del: async (k) => { mem.map.delete(k) },
    async lock() {
      let release!: () => void
      const prev = mem.chain
      mem.chain = new Promise<void>((res) => { release = res })
      await prev
      return async () => release()
    },
    async record(p) { mem.log.push(p) },
  }
}

export const resetMemory = () => { mem.map.clear(); mem.log.length = 0 }

/** Live posting needs all three: X_POSTING=live, Production, and not a fork. */
export const live = () => process.env.X_POSTING === 'live' && process.env.VERCEL_ENV === 'production' && !forkMode()

export function store(): Store {
  if (live()) {
    if (!kv()) throw new Error('live posting needs Redis, to post each event once')
    return redisStore('xn:x:')
  }
  // The shadow run on Production keeps its state in Redis; previews, local runs and forks keep it in memory.
  return kv() && process.env.VERCEL_ENV === 'production' && !forkMode() ? redisStore('xn:x:dry:') : memoryStore()
}

// ---------- posting ----------

export interface Image { url: string; bytes: Buffer; type: string }
export interface DryPost { id: string; text: string; replyTo: string | null; image: { url: string; type: string; size: number } | null; event: string }
interface Outgoing { text: Text; replyTo?: string; image?: Image | null; event: string }

let dryCount = 0

async function send(o: Outgoing, s: Store, mediaIds?: string[]): Promise<{ id: string; text: string }> {
  if (!live()) {
    const id = `dry-${Date.now().toString(36)}-${++dryCount}`
    await s.record({ id, text: o.text.text, replyTo: o.replyTo ?? null, image: o.image ? { url: o.image.url, type: o.image.type, size: o.image.bytes.length } : null, event: o.event })
    return { id, text: o.text.text }
  }
  try {
    return { id: await createPost({ text: o.text.text, mediaIds, replyTo: o.replyTo }), text: o.text.text }
  } catch (e) {
    if (!(e instanceof XApiError && e.duplicate && o.text.alt)) throw e
    return { id: await createPost({ text: o.text.alt, mediaIds, replyTo: o.replyTo }), text: o.text.alt }
  }
}

/** The XNoun's art from Blob (tokenArt copies it there the first time). Null: post without it. */
async function art(id: bigint): Promise<Image | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { image } = await within(tokenArt(id.toString()), 12_000)
      if (!image) return null
      const r = await fetch(image, { signal: AbortSignal.timeout(10_000), headers: { accept: 'image/webp,image/png,image/*' } })
      const type = (r.headers.get('content-type') || '').split(';')[0].trim()
      if (!r.ok || !/^image\/(jpeg|png|gif|webp)$/.test(type)) throw new Error(`art ${r.status} ${type}`)
      const bytes = Buffer.from(await r.arrayBuffer())
      if (bytes.length > 5 * 1024 * 1024) throw new Error(`art too big: ${bytes.length}B`)
      return { url: image, bytes, type }
    } catch (e) {
      console.error('x art', id, e)
    }
  }
  return null
}

/** Pre-flight for go-live: uploads the live auction's art the way a post would, and posts nothing. */
export async function checkUpload(): Promise<string> {
  const [id] = await rpc().readContract({ address: AUCTION, abi: auctionAbi, functionName: 'auction' })
  const image = await art(id)
  if (!image) return `no art for XNOUN ${id}`
  return `XNOUN ${id} art (${image.type}, ${image.bytes.length} B) uploaded as media ${await uploadImage(image.bytes)}`
}

const label = async (address: string) => who(address, await ensName(address))

const reserveAt = (block: bigint) => rpc().readContract({ address: AUCTION, abi: auctionAbi, functionName: 'reservePrice', blockNumber: block })

/** Minutes a bid added to the auction: its endTime against the one just before its block. */
async function addedMinutes(ev: Extract<AuctionEvent, { name: 'AuctionBid' }>): Promise<number> {
  try {
    const before = await rpc().readContract({ address: AUCTION, abi: auctionAbi, functionName: 'auction', blockNumber: ev.block - 1n })
    const added = Number(ev.endTime) - Number(before[4])
    if (added > 0) return Math.max(1, Math.round(added / 60))
  } catch (e) { console.error('x extension', e) }
  const buffer = await rpc().readContract({ address: AUCTION, abi: auctionAbi, functionName: 'timeBuffer' })
  return Math.max(1, Math.round(Number(buffer) / 60))
}

// ---------- the run ----------

interface Thread { root?: string; tip?: string; pending?: number }
export interface Step { event: string; posted?: { id: string; text: string; replyTo: string | null; image: string | null }; skipped?: string }
export interface RunReport { mode: 'live' | 'dry'; store: Store['kind']; steps: Step[]; error?: string; stoppedAt?: { block: string; tx: string; logIndex: number } }

const evKey = (ev: AuctionEvent) => `${ev.tx}:${ev.logIndex}`
const threadKey = (id: bigint) => `thread:${id}`
const describe = (ev: AuctionEvent) => `${ev.name} #${ev.tokenId} (block ${ev.block}, ${ev.tx.slice(0, 10)}…:${ev.logIndex})`

/**
 * Posts what the events call for, in chain order, each at most once. The caller holds the lock.
 * Stops at the first failure, so the next run (webhook retry or poll) picks up from that event.
 * A post whose X call never answered stays claimed and is not retried: better one missing than two.
 */
export async function run(events: AuctionEvent[], s: Store): Promise<RunReport> {
  const report: RunReport = { mode: live() ? 'live' : 'dry', store: s.kind, steps: [] }
  const sorted = [...events].sort((a, b) => Number(a.block - b.block) || a.logIndex - b.logIndex)
  for (const ev of sorted) {
    try {
      report.steps.push(...(await handle(ev, s)))
    } catch (e) {
      console.error('x run', describe(ev), e)
      report.error = `${describe(ev)}: ${e instanceof Error ? e.message : String(e)}`
      report.stoppedAt = { block: ev.block.toString(), tx: ev.tx, logIndex: ev.logIndex }
      break
    }
  }
  return report
}

async function handle(ev: AuctionEvent, s: Store): Promise<Step[]> {
  const key = evKey(ev)
  const event = describe(ev)
  if (await s.get(key)) return [{ event, skipped: 'already handled' }]
  const steps: Step[] = []

  if (ev.name === 'AuctionCreated') {
    if (await s.get<Thread>(threadKey(ev.tokenId))) {
      await s.set(key, { skip: 'thread already open' })
      return [{ event, skipped: 'thread already open' }]
    }
    steps.push(await openThread(ev.tokenId, ev.block, s, event, key))
    return steps
  }

  let thread = await s.get<Thread>(threadKey(ev.tokenId))
  if (!thread && ev.name === 'AuctionBid') {
    steps.push(await openThread(ev.tokenId, ev.block, s, `thread for ${event}`))
    thread = await s.get<Thread>(threadKey(ev.tokenId))
  }
  if (!thread?.tip) {
    const why = thread?.pending ? 'thread root never confirmed' : 'no thread for this auction'
    await s.set(key, { skip: why })
    return [...steps, { event, skipped: why }]
  }

  const text = ev.name === 'AuctionBid'
    ? bidText(ev.tokenId, ev.amount, await label(ev.bidder), ev.extended ? await addedMinutes(ev) : null)
    : settledText(ev.tokenId, ev.winner === ZERO ? null : await label(ev.winner), ev.amount)
  const posted = await claimAndSend(key, s, { text, replyTo: thread.tip, event })
  await s.set(threadKey(ev.tokenId), { root: thread.root!, tip: posted.id })
  steps.push({ event, posted: { ...posted, replyTo: thread.tip, image: null } })
  return steps
}

/** The top-level post for an auction. Its own claim is the thread key. */
async function openThread(id: bigint, block: bigint, s: Store, event: string, evKeyToo?: string): Promise<Step> {
  const [reserve, image] = await Promise.all([reserveAt(block), art(id)])
  const posted = await claimAndSend(threadKey(id), s, { text: createdText(id, reserve), image, event })
  await s.set(threadKey(id), { root: posted.id, tip: posted.id })
  if (evKeyToo) await s.set(evKeyToo, { post: posted.id })
  return { event, posted: { ...posted, replyTo: null, image: image?.url ?? null } }
}

/**
 * Claims `key` right before the X post call (the image is uploaded first: an upload alone posts
 * nothing). A failure X answered releases the claim, so a later run tries again.
 */
async function claimAndSend(key: string, s: Store, o: Outgoing) {
  for (const t of [o.text.text, o.text.alt]) if (t && !linkFree(t)) throw new Error(`refusing to post something linkable: ${t}`)
  const mediaIds = live() && o.image ? [await uploadImage(o.image.bytes)] : undefined
  await s.set(key, { pending: Date.now() })
  let posted
  try {
    posted = await send(o, s, mediaIds)
  } catch (e) {
    if (e instanceof XApiError || !live()) await s.del(key)
    throw e
  }
  if (!key.startsWith('thread:')) await s.set(key, { post: posted.id })
  return posted
}

// ---------- the fallback scan ----------

const CURSOR = 'cursor'
/** Further behind than this (about 12h), the scan skips ahead rather than post stale news. */
const MAX_BEHIND = 3_600

/**
 * Auction House events in [from, to], in chunks. The first chunk is 2,000 blocks; when the provider
 * refuses a range it usually says what would work (Alchemy's free tier: "up to a 10 block range ...
 * this block range should work: [0x.., 0x..]"), so the scan drops to that, or halves when it doesn't
 * say. The span it ends on is kept for the next scan in this instance. A rate limit waits and tries
 * the same chunk again rather than shrinking it.
 */
let learnedSpan = 2_000n
export async function scan(from: bigint, to: bigint, opts: { backoffMs?: number } = {}): Promise<AuctionEvent[]> {
  const out: AuctionEvent[] = []
  let span = learnedSpan
  let waits = 0
  for (let a = from; a <= to;) {
    const b = a + span - 1n < to ? a + span - 1n : to
    try {
      const logs = await rpc().getLogs({ address: AUCTION, events: BOT_EVENTS, fromBlock: a, toBlock: b, strict: true })
      for (const l of logs) { const ev = fromViemLog(l as unknown as Log); if (ev) out.push(ev) }
      a = b + 1n
      waits = 0
    } catch (e) {
      const said = String(e)
      if (rateLimited(said) && waits < 5) { waits++; await new Promise((r) => setTimeout(r, (opts.backoffMs ?? 1_000) * waits)); continue }
      const hint = spanHint(said)
      if (hint && hint < span) { span = hint; continue }
      if (span <= 1n) throw e
      span /= 2n
    }
  }
  learnedSpan = span
  return out
}

/** The block range a provider says it will answer, from its refusal. */
export function spanHint(said: string): bigint | null {
  const range = /range should work: \[(0x[0-9a-f]+),\s*(0x[0-9a-f]+)\]/i.exec(said)
  if (range) { const n = BigInt(range[2]) - BigInt(range[1]) + 1n; return n > 0n ? n : null }
  const upTo = /up to an? (\d+)[ -]block range/i.exec(said)
  return upTo ? BigInt(upTo[1]) : null
}

const rateLimited = (said: string) => /\b429\b|rate limit|too many requests|exceeded its compute units/i.test(said)

/** Tests only. */
export const resetScanSpan = () => { learnedSpan = 2_000n }

export interface PollReport extends Partial<RunReport> { from?: string; to?: string; initialised?: string; skippedAhead?: string; busy?: boolean }

/** The scan from the last cursor (or `from`) to the chain head. With no cursor yet, it starts at the head and posts nothing. */
export async function poll(opts: { from?: bigint } = {}): Promise<PollReport> {
  const s = store()
  const release = await s.lock(5_000)
  if (!release) return { busy: true }
  try {
    const head = await rpc().getBlockNumber({ cacheTime: 0 }) // viem caches the head for 4s otherwise
    const cursor = await s.get<number>(CURSOR)
    if (opts.from === undefined && cursor === null) {
      await s.set(CURSOR, Number(head))
      return { initialised: head.toString(), mode: live() ? 'live' : 'dry', store: s.kind }
    }
    let from = opts.from ?? BigInt(cursor!) + 1n
    const report: PollReport = {}
    if (head - from > BigInt(MAX_BEHIND)) { report.skippedAhead = `${from}-${head - BigInt(MAX_BEHIND) - 1n}`; from = head - BigInt(MAX_BEHIND) }
    if (from > head) return { ...report, from: from.toString(), to: head.toString(), mode: live() ? 'live' : 'dry', store: s.kind, steps: [] }
    const r = await run(await scan(from, head), s)
    await s.set(CURSOR, Number(r.stoppedAt ? BigInt(r.stoppedAt.block) - 1n : head))
    return { ...report, from: from.toString(), to: head.toString(), ...r }
  } finally {
    await release()
  }
}

/** Events handed over by the webhook. */
export async function fromWebhook(events: AuctionEvent[]): Promise<RunReport | { busy: true }> {
  const s = store()
  const release = await s.lock(25_000)
  if (!release) return { busy: true }
  try { return await run(events, s) } finally { await release() }
}

export const dryLog = () => [...mem.log]
