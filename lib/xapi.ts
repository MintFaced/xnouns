// X API v2 as @xnouns_, with an OAuth 2.0 user token (lib/xauth.ts). Both write endpoints take JSON.
import { accessToken } from './xauth.js'

const API = 'https://api.x.com/2'

export class XApiError extends Error {
  constructor(readonly status: number, readonly body: string) {
    super(`X API ${status}: ${body.slice(0, 300)}`)
  }
  /** X refuses the same text twice from one account within a while. */
  get duplicate() { return this.status === 403 && /duplicate/i.test(this.body) }
}

/** A bearer token, or an XApiError: a sign-in problem means nothing was posted, so the event is retried later. */
const bearer = (notThis?: string) => accessToken({ notThis }).catch((e) => { throw new XApiError(401, `sign-in: ${e instanceof Error ? e.message : String(e)}`) })

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let token = await bearer()
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    })
    const text = await r.text()
    // A refused token posted nothing: refresh once and go again.
    if (r.status === 401 && attempt === 0) { token = await bearer(token); continue }
    if (!r.ok) throw new XApiError(r.status, text)
    return JSON.parse(text) as T
  }
}

/** One image (JPG, PNG, GIF or WEBP, up to 5 MB). Returns the media id for createPost. Media upload is not billed. */
export async function uploadImage(bytes: Buffer): Promise<string> {
  const j = await call<{ data?: { id?: string } }>('POST', '/media/upload', { media: bytes.toString('base64'), media_category: 'tweet_image' })
  if (!j.data?.id) throw new XApiError(200, `upload returned no media id: ${JSON.stringify(j).slice(0, 200)}`)
  return j.data.id
}

/** Creates a post and returns its id. */
export async function createPost(p: { text: string; mediaIds?: string[]; replyTo?: string }): Promise<string> {
  const body: Record<string, unknown> = { text: p.text }
  if (p.mediaIds?.length) body.media = { media_ids: p.mediaIds }
  if (p.replyTo) body.reply = { in_reply_to_tweet_id: p.replyTo }
  const j = await call<{ data?: { id?: string } }>('POST', '/tweets', body)
  if (!j.data?.id) throw new XApiError(200, `post returned no id: ${JSON.stringify(j).slice(0, 200)}`)
  return j.data.id
}

/** Which account the token posts as ($0.010, a user read). */
export async function whoAmI(): Promise<string> {
  const j = await call<{ data: { username: string } }>('GET', '/users/me')
  return j.data.username
}
