// Upstash Redis, from whichever pair of env vars the Vercel integration created.
// Returns null when neither is set, so every caller must cope without it.
// On a fork (XN_FORK=1) it is read-only: a fork can start from the real snapshot but never writes back.
import { Redis } from '@upstash/redis'
import { forkMode } from './rpc.js'

let redis: Redis | null | undefined

export function kv(): Redis | null {
  if (redis !== undefined) return redis
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN
  redis = url && token ? new Redis({ url, token, automaticDeserialization: true }) : null
  return redis
}

/** GET that treats a missing store or a failed call as a miss. */
export async function kvGet<T>(key: string): Promise<T | null> {
  try {
    return (await kv()?.get<T>(key)) ?? null
  } catch (e) {
    console.error('kv get', key, e)
    return null
  }
}

export async function kvSet(key: string, value: unknown, exSeconds?: number): Promise<void> {
  if (forkMode()) return
  try {
    const r = kv()
    if (!r) return
    if (exSeconds) await r.set(key, value, { ex: exSeconds })
    else await r.set(key, value)
  } catch (e) {
    console.error('kv set', key, e)
  }
}
