// An XNoun's image and its ghost cut-out, copied to Vercel Blob the first time we see the token.
// The art never changes, so nouns.build (whose renderer stands in for Zora's dead one) is
// needed once per token. Index in Redis `xn:tok:v1:{id}`: { src, blob }. While the copy hasn't
// happened yet (no Blob token, or the renderer failed), the renderer URLs are served instead
// and the copy is retried after a minute.
import { put } from '@vercel/blob'
import { tokenAbi } from '../shared/abi.js'
import { TOKEN } from '../shared/chain.js'
import { kvGet, kvSet } from './redis.js'
import { forkMode, rpc, within } from './rpc.js'

export interface Art { image: string | null; ghost: string | null }
interface Stored { src: Art; blob: Art | null }

const NONE: Art = { image: null, ghost: null }
const RETRY_MS = 60_000
const mem = new Map<string, { art: Art; final: boolean; at: number }>()
const inflight = new Map<string, Promise<Art>>()

/** Blob URLs once copied, else the source URLs. Throws only if tokenURI can't be read. */
export function tokenArt(tokenId: string): Promise<Art> {
  const m = mem.get(tokenId)
  if (m && (m.final || Date.now() - m.at < RETRY_MS)) return Promise.resolve(m.art)
  let p = inflight.get(tokenId)
  if (!p) {
    p = load(tokenId).finally(() => inflight.delete(tokenId))
    inflight.set(tokenId, p)
  }
  return p
}

/** Whatever this instance already knows about a token, without waiting on the network. */
export const knownArt = (tokenId: string): Art => mem.get(tokenId)?.art ?? NONE

async function load(id: string): Promise<Art> {
  const key = `xn:tok:v1:${id}`
  const stored = await kvGet<Stored>(key)
  if (stored?.blob) return remember(id, stored.blob, true)
  const src = stored?.src ?? (await readSrc(id))
  mem.set(id, { art: src, final: false, at: Date.now() })
  const blob = await toBlob(id, src).catch((e) => { console.error('blob copy', id, e); return null })
  if (blob || !stored) await kvSet(key, { src, blob } satisfies Stored)
  return remember(id, blob ?? src, !!blob)
}

function remember(id: string, art: Art, final: boolean): Art {
  mem.set(id, { art, final, at: Date.now() })
  return art
}

async function readSrc(id: string): Promise<Art> {
  const uri = await within(rpc().readContract({ address: TOKEN, abi: tokenAbi, functionName: 'tokenURI', args: [BigInt(id)] }), 6_000)
  const meta = await readJson(uri)
  const raw = meta && typeof meta.image === 'string' ? meta.image : null
  const image = raw ? fixImageUrl(raw) : null
  return { image, ghost: image ? ghostOf(image) : null }
}

async function readJson(uri: string): Promise<Record<string, unknown> | null> {
  try {
    if (uri.startsWith('data:')) return JSON.parse(decodeDataUri(uri).bytes.toString('utf8'))
    const r = await fetch(fixImageUrl(uri), { signal: AbortSignal.timeout(6_000) })
    return r.ok ? ((await r.json()) as Record<string, unknown>) : null
  } catch (e) {
    console.error('tokenURI json', e)
    return null
  }
}

/** Zora's renderer is gone (404); nouns.build serves the same query. ipfs:// goes through a gateway. */
export function fixImageUrl(u: string): string {
  if (u.startsWith('ipfs://')) return 'https://ipfs.io/ipfs/' + u.slice(7).replace(/^ipfs\//, '')
  return u.replace(/^https:\/\/api\.zora\.co\/renderer\/stack-images/, 'https://nouns.build/api/renderer/stack-images')
}

/** The same layered render without its background layer: a transparent silhouette. */
export function ghostOf(u: string): string | null {
  if (!u.includes('/renderer/stack-images?')) return null
  const [base, query] = u.split('?')
  const parts = query.split('&')
  const kept = parts.filter((p) => !(p.startsWith('images=') && /0_backgrounds/i.test(p)))
  return kept.length < parts.length && kept.some((p) => p.startsWith('images=')) ? `${base}?${kept.join('&')}` : null
}

async function toBlob(id: string, src: Art): Promise<Art | null> {
  if (!process.env.BLOB_READ_WRITE_TOKEN || !src.image || forkMode()) return null
  const [image, ghost] = await Promise.all([
    copy(`xnoun/${id}`, src.image),
    src.ghost ? copy(`xnoun/${id}-ghost`, src.ghost) : Promise.resolve(null),
  ])
  return { image, ghost }
}

const copy = (base: string, url: string) => copyToBlob(base, url)

/**
 * Downloads an image (or video) once and stores it in Vercel Blob at `${base}.${ext}`, publicly
 * cached for a year. Returns the Blob URL. Used for XNoun art and for the XMOX works.
 */
export async function copyToBlob(base: string, url: string, opts: { timeoutMs?: number; video?: boolean } = {}): Promise<string> {
  const { bytes, type } = await download(url, opts.timeoutMs ?? 8_000, opts.video ?? false)
  const ext = ({ 'image/svg+xml': 'svg', 'image/jpeg': 'jpg', 'video/quicktime': 'mov' } as Record<string, string>)[type] ?? type.split('/')[1]
  const r = await put(`${base}.${ext}`, bytes, {
    access: 'public', contentType: type, addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 31_536_000,
  })
  return r.url
}

async function download(url: string, timeoutMs: number, video: boolean): Promise<{ bytes: Buffer; type: string }> {
  const { bytes, type } = url.startsWith('data:')
    ? decodeDataUri(url)
    : await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: video ? 'video/*,image/*' : 'image/webp,image/png,image/*' } }).then(async (r) => {
      if (!r.ok) throw new Error(`download ${r.status}`)
      return { bytes: Buffer.from(await r.arrayBuffer()), type: (r.headers.get('content-type') || '').split(';')[0].trim() }
    })
  if (!(video ? /^(image|video)\/[\w.+-]+$/ : /^image\/[\w.+-]+$/).test(type)) throw new Error(`not ${video ? 'media' : 'an image'}: ${type}`)
  if (bytes.length < 64) throw new Error(`file too small: ${bytes.length}B`)
  return { bytes, type }
}

function decodeDataUri(u: string): { bytes: Buffer; type: string } {
  const comma = u.indexOf(',')
  const head = u.slice(5, comma), body = u.slice(comma + 1)
  const b64 = /;base64$/i.test(head)
  return { type: head.split(';')[0] || 'text/plain', bytes: b64 ? Buffer.from(body, 'base64') : Buffer.from(decodeURIComponent(body), 'utf8') }
}
