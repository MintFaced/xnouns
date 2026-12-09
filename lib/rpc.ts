// Server-side chain client. The Alchemy URL is built here and never leaves the server.
// XN_RPC_URL overrides it for local work (a public RPC, or an anvil fork in P3). Leave it unset on Vercel.
// XN_FORK=1 marks an anvil fork: time comes from the chain, and nothing is written to Redis or Blob.
import { createPublicClient, http, type PublicClient } from 'viem'
import { mainnet } from 'viem/chains'

export const forkMode = () => process.env.XN_FORK === '1'

let client: PublicClient | null = null

function rpcUrl(): string {
  const override = process.env.XN_RPC_URL
  if (override) return override
  const key = process.env.ALCHEMY_API_KEY
  if (!key) throw new Error('ALCHEMY_API_KEY is not set')
  return `https://eth-mainnet.g.alchemy.com/v2/${key}`
}

export function rpc(): PublicClient {
  client ??= createPublicClient({ chain: mainnet, transport: http(rpcUrl(), { timeout: 8_000, retryCount: 1 }) }) as PublicClient
  return client
}

/** Rejects after ms, so one slow lookup can't hold the whole response. */
export function within<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`timeout ${ms}ms`)), ms))])
}
