// Everything /api/state returns, read in one multicall (plus cached tokenURI art and ENS).
import { auctionAbi, tokenAbi } from '../shared/abi.js'
import { AUCTION, FALLBACK, TOKEN } from '../shared/chain.js'
import { minNextBid } from '../shared/format.js'
import type { StateResponse } from '../shared/types.js'
import { knownArt, tokenArt } from './art.js'
import { ensName } from './ens.js'
import { kvGet } from './redis.js'
import { forkMode, rpc, within } from './rpc.js'

// Multicall3's own getBlockNumber rides in the same call, so the block matches the reads.
const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11' as const
const mc3Abi = [
  { type: 'function', name: 'getBlockNumber', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'getCurrentBlockTimestamp', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
] as const

export async function readState(): Promise<StateResponse> {
  const [block, blockTime, auction, reserve, incPct, timeBuffer, duration, paused, supply] = await rpc().multicall({
    allowFailure: false,
    contracts: [
      { address: MULTICALL3, abi: mc3Abi, functionName: 'getBlockNumber' },
      { address: MULTICALL3, abi: mc3Abi, functionName: 'getCurrentBlockTimestamp' },
      { address: AUCTION, abi: auctionAbi, functionName: 'auction' },
      { address: AUCTION, abi: auctionAbi, functionName: 'reservePrice' },
      { address: AUCTION, abi: auctionAbi, functionName: 'minBidIncrement' },
      { address: AUCTION, abi: auctionAbi, functionName: 'timeBuffer' },
      { address: AUCTION, abi: auctionAbi, functionName: 'duration' },
      { address: AUCTION, abi: auctionAbi, functionName: 'paused' },
      { address: TOKEN, abi: tokenAbi, functionName: 'totalSupply' },
    ],
  })
  const [tokenId, highestBid, highestBidder, startTime, endTime, settled] = auction
  const id = tokenId.toString()
  const [art, label, holders] = await Promise.all([
    // A new token's first request copies its art to Blob; don't let that hold the response long.
    within(tokenArt(id), 9_000).catch((e) => { console.error('art', id, e); return knownArt(id) }),
    ensName(highestBidder),
    holderCount(),
  ])
  return {
    // On a fork that has been time-travelled, the chain's clock is the one the auction runs on.
    serverTime: forkMode() ? Number(blockTime) : Math.floor(Date.now() / 1000),
    block: block.toString(),
    auction: {
      tokenId: id,
      highestBid: highestBid.toString(),
      highestBidder,
      highestBidderLabel: label,
      startTime: Number(startTime),
      endTime: Number(endTime),
      settled,
      image: art.image,
      ghost: art.ghost,
    },
    settings: {
      reservePrice: reserve.toString(),
      minBidIncrementPct: incPct.toString(),
      timeBuffer: timeBuffer.toString(),
      duration: duration.toString(),
      paused,
    },
    minNextBid: minNextBid(highestBid, highestBidder, reserve, incPct).toString(),
    supply: Number(supply),
    holders,
  }
}

// The wall snapshot (P4) writes `xn:holders` whenever it saves. Until then this is the fallback.
let holdersMemo: { n: number; at: number } | null = null
async function holderCount(): Promise<number> {
  if (holdersMemo && Date.now() - holdersMemo.at < 30_000) return holdersMemo.n
  const n = await kvGet<number>('xn:holders')
  if (typeof n !== 'number') return FALLBACK.holders
  holdersMemo = { n, at: Date.now() }
  return n
}
