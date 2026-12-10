// OAuth 2.0 user context for @xnouns_. Apps made since December 2026 can't use OAuth 1.0a (X retires
// it for every app on 2027-03-31), so the bot holds a user token from a one-time PKCE sign-in
// (npm run x:auth), which leaves:
//   X_CLIENT_ID, X_CLIENT_SECRET   the app's OAuth 2.0 client (confidential: "Web App, Automated App or Bot")
//   X_TOKEN_KEY                    32 random bytes, base64, that seal the tokens (Sensitive, Vercel only)
//   xn:x:oauth (Redis)             { v }: the tokens sealed with AES-256-GCM
// An access token lasts about 2 hours. accessToken() refreshes it under a lock when it is within
// 2 minutes of expiry, and saves whatever refresh token X hands back, since X may replace it on every use.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { kv } from './redis.js'

export const SCOPES = 'tweet.read tweet.write users.read media offline.access'
const AUTHORIZE_URL = 'https://x.com/i/oauth2/authorize'
const TOKEN_URL = 'https://api.x.com/2/oauth2/token'
const KEY = 'xn:x:oauth'
const LOCK = 'xn:x:oauth:lock'
const EARLY_MS = 120_000

export interface Tokens { access: string; refresh: string; expiresAt: number; scope: string; user?: string }
export interface Client { id: string; secret: string }
export class XAuthError extends Error {}

// ---------- sealing ----------

function sealKey(b64 = process.env.X_TOKEN_KEY): Buffer {
  if (!b64) throw new XAuthError('X_TOKEN_KEY is not set: run npm run x:auth')
  const k = Buffer.from(b64, 'base64')
  if (k.length !== 32) throw new XAuthError('X_TOKEN_KEY must be 32 bytes, base64')
  return k
}

export const newSealKey = () => randomBytes(32).toString('base64')

export function seal(t: Tokens, b64?: string): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', sealKey(b64), iv)
  const ct = Buffer.concat([c.update(JSON.stringify(t), 'utf8'), c.final()])
  return [iv, c.getAuthTag(), ct].map((b) => b.toString('base64url')).join('.')
}

export function unseal(s: string, b64?: string): Tokens {
  const [iv, tag, ct] = s.split('.').map((p) => Buffer.from(p, 'base64url'))
  const d = createDecipheriv('aes-256-gcm', sealKey(b64), iv)
  d.setAuthTag(tag)
  return JSON.parse(Buffer.concat([d.update(ct), d.final()]).toString('utf8')) as Tokens
}

// ---------- the sign-in (npm run x:auth) ----------

export const pkceVerifier = () => randomBytes(32).toString('base64url')
export const pkceChallenge = (verifier: string) => createHash('sha256').update(verifier).digest('base64url')

export function authorizeUrl(clientId: string, redirectUri: string, state: string, verifier: string): string {
  const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri, scope: SCOPES, state, code_challenge: pkceChallenge(verifier), code_challenge_method: 'S256' })
  return `${AUTHORIZE_URL}?${q}`
}

/** The code is good for 30 seconds once X hands it over. */
export const exchangeCode = (c: Client, code: string, verifier: string, redirectUri: string) =>
  tokenCall(c, { grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier, client_id: c.id })

// ---------- the token endpoint ----------

function envClient(): Client {
  const id = process.env.X_CLIENT_ID, secret = process.env.X_CLIENT_SECRET
  if (!id || !secret) throw new XAuthError('X_CLIENT_ID and X_CLIENT_SECRET are not set: run npm run x:auth')
  return { id, secret }
}

async function tokenCall(c: Client, body: Record<string, string>): Promise<Tokens> {
  const r = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { authorization: 'Basic ' + Buffer.from(`${c.id}:${c.secret}`).toString('base64'), 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
    signal: AbortSignal.timeout(15_000),
  })
  const text = await r.text()
  if (!r.ok) throw new XAuthError(`X token endpoint ${r.status}: ${text.slice(0, 200)}`)
  const j = JSON.parse(text) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string }
  if (!j.access_token) throw new XAuthError('X token endpoint returned no access token')
  return { access: j.access_token, refresh: j.refresh_token ?? body.refresh_token ?? '', expiresAt: Date.now() + (j.expires_in ?? 7200) * 1000, scope: j.scope ?? '' }
}

// ---------- the bot's side ----------

export interface TokenBox {
  read(): Promise<string | null>
  write(sealed: string): Promise<void>
  lock(waitMs: number): Promise<(() => Promise<void>) | null>
}

export function redisBox(): TokenBox {
  const r = kv()
  if (!r) throw new XAuthError('no Redis: the X tokens live there')
  return {
    read: async () => (await r.get<{ v: string }>(KEY))?.v ?? null,
    write: async (v) => { await r.set(KEY, { v }) },
    async lock(waitMs) {
      const token = randomBytes(8).toString('hex')
      const end = Date.now() + waitMs
      for (;;) {
        if ((await r.set(LOCK, token, { nx: true, ex: 30 })) === 'OK') {
          return async () => { await r.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", [LOCK], [token]).catch(() => {}) }
        }
        if (Date.now() > end) return null
        await new Promise((res) => setTimeout(res, 300))
      }
    },
  }
}

let memo: Tokens | null = null
let boxOverride: TokenBox | null = null
/** Tests only: where the tokens live instead of Redis. */
export const useTokenBox = (b: TokenBox | null) => { boxOverride = b; memo = null }

/**
 * A live access token. `notThis`: X just refused that one (401), so refresh unless another
 * process already has. Refreshing happens under a lock, and the new tokens are saved before use.
 */
export async function accessToken(opts: { notThis?: string; box?: TokenBox; client?: Client } = {}): Promise<string> {
  const fresh = (t: Tokens | null): boolean => !!t && t.access !== opts.notThis && t.expiresAt - Date.now() > EARLY_MS
  if (memo && fresh(memo)) return memo.access
  const box = opts.box ?? boxOverride ?? redisBox()
  const read = async () => {
    const s = await box.read()
    if (!s) throw new XAuthError('no X sign-in stored: run npm run x:auth')
    return unseal(s)
  }
  const stored = await read()
  if (fresh(stored)) return (memo = stored).access
  const release = await box.lock(15_000)
  if (!release) throw new XAuthError('timed out waiting for another refresh of the X token')
  try {
    const again = await read()
    if (fresh(again)) return (memo = again).access
    if (!again.refresh) throw new XAuthError('no refresh token stored: run npm run x:auth')
    const client = opts.client ?? envClient()
    const next: Tokens = { ...(await tokenCall(client, { grant_type: 'refresh_token', refresh_token: again.refresh, client_id: client.id })), user: again.user }
    try {
      await box.write(seal(next))
    } catch (e) {
      // X may already have retired the old refresh token: losing this one means signing in again.
      console.error('x token: refreshed but could not save the new tokens', e)
      throw e
    }
    return (memo = next).access
  } finally {
    await release()
  }
}

/** For the pre-flight: who the stored sign-in is, what it may do, when the access token runs out. */
export async function tokenInfo(box: TokenBox = redisBox()): Promise<{ user?: string; scope: string; expiresAt: string } | null> {
  const s = await box.read()
  if (!s) return null
  const t = unseal(s)
  return { user: t.user, scope: t.scope, expiresAt: new Date(t.expiresAt).toISOString() }
}

export const forgetMemo = () => { memo = null }
