// Reverse ENS (forward-verified by viem's universal resolver), cached 24h in Redis and 1h in memory.
import { ZERO } from '../shared/format.js'
import { kvGet, kvSet } from './redis.js'
import { rpc, within } from './rpc.js'

const DAY_S = 86_400
const MEM_MS = 3_600_000
const mem = new Map<string, { name: string | null; at: number }>()

/** fresh: skip both caches (the daily refresh). */
export async function ensName(address: string, opts: { fresh?: boolean } = {}): Promise<string | null> {
  const a = address.toLowerCase()
  if (a === ZERO) return null
  const key = `xn:ens:v1:${a}`
  if (!opts.fresh) {
    const m = mem.get(a)
    if (m && Date.now() - m.at < MEM_MS) return m.name
    const hit = await kvGet<{ n: string | null }>(key)
    if (hit) return keep(a, hit.n)
  }
  try {
    const name = (await within(rpc().getEnsName({ address: a as `0x${string}` }), 4_000)) ?? null
    await kvSet(key, { n: name }, DAY_S)
    return keep(a, name)
  } catch (e) {
    console.error('ens', a, e)
    return null
  }
}

function keep(a: string, name: string | null) {
  mem.set(a, { name, at: Date.now() })
  return name
}
