// Alchemy custom webhook on the Auction House's logs (query in docs/X-BOT.md). Alchemy signs the
// raw body: X-Alchemy-Signature = hex HMAC-SHA256 with the webhook's signing key, which lives in
// ALCHEMY_WEBHOOK_SIGNING_KEY. A 503 (the bot is busy past 25s, or a post failed) makes Alchemy
// retry; the 5-minute scan would catch it anyway.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { json, redact } from '../../lib/http.js'
import { decodeLog, fromWebhook, type AuctionEvent } from '../../lib/xbot.js'

interface AlchemyLog { index: number; topics: string[]; data: string; account?: { address: string }; transaction: { hash: string } }
interface AlchemyBody { event?: { network?: string; data?: { block?: { number: number | string; logs?: AlchemyLog[] } } } }

function signed(raw: string, got: string | null): boolean {
  const key = process.env.ALCHEMY_WEBHOOK_SIGNING_KEY
  if (!key || !got) return false
  const want = createHmac('sha256', key).update(raw, 'utf8').digest('hex')
  return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want))
}

export async function POST(request: Request): Promise<Response> {
  const raw = await request.text()
  if (!signed(raw, request.headers.get('x-alchemy-signature'))) return json({ error: 'bad signature' }, 'no-store', 401)
  let body: AlchemyBody
  try { body = JSON.parse(raw) } catch { return json({ error: 'bad json' }, 'no-store', 400) }
  const network = body.event?.network
  if (network && network !== 'ETH_MAINNET') return json({ ignored: network }, 'no-store')
  const block = body.event?.data?.block
  const events: AuctionEvent[] = []
  for (const l of block?.logs ?? []) {
    const ev = decodeLog({ address: l.account?.address, topics: l.topics, data: l.data, tx: l.transaction.hash, logIndex: l.index, block: BigInt(block!.number) })
    if (ev) events.push(ev)
  }
  if (!events.length) return json({ events: 0 }, 'no-store')
  try {
    const r = await fromWebhook(events)
    if ('busy' in r) return json(r, 'no-store', 503)
    return json(r.error ? { ...r, error: redact(r.error) } : r, 'no-store', r.error ? 503 : 200)
  } catch (e) {
    console.error('x webhook', e)
    return json({ error: redact(String(e)) }, 'no-store', 503)
  }
}
