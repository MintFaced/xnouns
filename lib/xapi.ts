// X API v2 as @xnouns_, with OAuth 1.0a user context (X_API_KEY / X_API_SECRET for the app,
// X_ACCESS_TOKEN / X_ACCESS_SECRET for the account). Both endpoints take JSON bodies, which
// OAuth 1.0a leaves out of the signature: only the oauth_* fields and any query string are signed.
import { createHmac, randomBytes } from 'node:crypto'

const API = 'https://api.x.com/2'

export class XApiError extends Error {
  constructor(readonly status: number, readonly body: string) {
    super(`X API ${status}: ${body.slice(0, 300)}`)
  }
  /** X refuses the same text twice from one account within a while. */
  get duplicate() { return this.status === 403 && /duplicate/i.test(this.body) }
}

export interface XCreds { key: string; secret: string; token: string; tokenSecret: string }

export function xCreds(): XCreds {
  const c = { key: process.env.X_API_KEY, secret: process.env.X_API_SECRET, token: process.env.X_ACCESS_TOKEN, tokenSecret: process.env.X_ACCESS_SECRET }
  if (!c.key || !c.secret || !c.token || !c.tokenSecret) throw new Error('X keys are not set: X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_SECRET')
  return c as XCreds
}

/** RFC 3986 percent-encoding, as OAuth 1.0a wants it. */
const pct = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())

/** The Authorization header for one request. `extra` is for signed form fields (tests only: our bodies are JSON). */
export function oauthHeader(method: string, url: string, c: XCreds, fixed: { nonce?: string; timestamp?: string; extra?: Record<string, string> } = {}): string {
  const u = new URL(url)
  const oauth: Record<string, string> = {
    oauth_consumer_key: c.key,
    oauth_nonce: fixed.nonce ?? randomBytes(16).toString('hex'),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: fixed.timestamp ?? String(Math.floor(Date.now() / 1000)),
    oauth_token: c.token,
    oauth_version: '1.0',
  }
  const params = [...Object.entries(oauth), ...u.searchParams.entries(), ...Object.entries(fixed.extra ?? {})]
    .map(([k, v]) => `${pct(k)}=${pct(v)}`)
    .sort()
  const base = [method.toUpperCase(), pct(u.origin + u.pathname), pct(params.join('&'))].join('&')
  const signature = createHmac('sha1', `${pct(c.secret)}&${pct(c.tokenSecret)}`).update(base).digest('base64')
  return 'OAuth ' + Object.entries({ ...oauth, oauth_signature: signature }).map(([k, v]) => `${pct(k)}="${pct(v)}"`).join(', ')
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ json: T; headers: Headers }> {
  const url = `${API}${path}`
  const r = await fetch(url, {
    method,
    headers: { authorization: oauthHeader(method, url, xCreds()), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  })
  const text = await r.text()
  if (!r.ok) throw new XApiError(r.status, text)
  return { json: JSON.parse(text) as T, headers: r.headers }
}

/** One image (JPG, PNG, GIF or WEBP, up to 5 MB). Returns the media id for createPost. Media upload is not billed. */
export async function uploadImage(bytes: Buffer): Promise<string> {
  const { json } = await call<{ data?: { id?: string } }>('POST', '/media/upload', { media: bytes.toString('base64'), media_category: 'tweet_image' })
  if (!json.data?.id) throw new XApiError(200, `upload returned no media id: ${JSON.stringify(json).slice(0, 200)}`)
  return json.data.id
}

/** Creates a post and returns its id. */
export async function createPost(p: { text: string; mediaIds?: string[]; replyTo?: string }): Promise<string> {
  const body: Record<string, unknown> = { text: p.text }
  if (p.mediaIds?.length) body.media = { media_ids: p.mediaIds }
  if (p.replyTo) body.reply = { in_reply_to_tweet_id: p.replyTo }
  const { json } = await call<{ data?: { id?: string } }>('POST', '/tweets', body)
  if (!json.data?.id) throw new XApiError(200, `post returned no id: ${JSON.stringify(json).slice(0, 200)}`)
  return json.data.id
}

/** Which account the keys post as ($0.010, a user read). */
export async function whoAmI(): Promise<{ username: string; accessLevel: string | null }> {
  const { json, headers } = await call<{ data: { username: string } }>('GET', '/users/me')
  return { username: json.data.username, accessLevel: headers.get('x-access-level') }
}
