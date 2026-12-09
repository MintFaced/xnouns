// BID and SETTLE on the Auction House, through the shared transaction flow.
import { parseEther, parseEventLogs } from 'viem'
import { auctionAbi } from '../../shared/abi'
import { AUCTION } from '../../shared/chain'
import { eth4, eth4Up } from '../../shared/format'
import type { StateResponse } from '../../shared/types'
import { isEnded, refreshState, resetBidInput } from '../live'
import { say } from '../term'
import type { Session } from '../wallet'
import { err, runTx } from './run'

/** The Auction House's revert reasons, given the state the attempt started from. */
const auctionReverts = (before: StateResponse) => async (name: string): Promise<boolean> => {
  if (name === 'MINIMUM_BID_NOT_MET' || name === 'RESERVE_PRICE_NOT_MET') {
    const now = await refreshState({ hot: true })
    say(`> OUTBID. MIN NOW ${eth4Up((now ?? before).minNextBid)} Ξ`, err)
    return true
  }
  if (name === 'AUCTION_OVER') { await refreshState({ hot: true }); say('> AUCTION ENDED', err); return true }
  if (name === 'AUCTION_SETTLED') {
    // Someone else settled first: the next XNoun is up either way.
    const now = await refreshState({ hot: true })
    if (now && now.auction.tokenId !== before.auction.tokenId) say(`> SETTLED. XNOUN ${now.auction.tokenId} IS LIVE`)
    else say('> AUCTION ENDED', err)
    return true
  }
  return false
}

export async function bid(s: Session, raw: string) {
  const st = await refreshState({ hot: true })
  if (!st) return say('> FAILED. TRY AGAIN', err)
  if (isEnded(st)) return say('> AUCTION ENDED', err)
  const min = BigInt(st.minNextBid)
  let value: bigint
  try { value = parseEther(raw.trim().replace(',', '.') as `${number}`) } catch { return say(`> MIN ${eth4Up(min)} Ξ`, err) }
  if (value < min) return say(`> MIN ${eth4Up(min)} Ξ`, err)
  const rc = await runTx(s, { address: AUCTION, abi: auctionAbi, functionName: 'createBid', args: [BigInt(st.auction.tokenId)], value, onRevert: auctionReverts(st) })
  if (!rc) return
  resetBidInput()
  await refreshState({ hot: true })
  say(`> IN. TOP BID ${eth4(value)} Ξ`)
}

export async function settle(s: Session) {
  const st = await refreshState({ hot: true })
  if (!st) return say('> FAILED. TRY AGAIN', err)
  if (st.auction.settled || st.settings.paused || !isEnded(st)) return // the panel has already redrawn for the new state
  const rc = await runTx(s, { address: AUCTION, abi: auctionAbi, functionName: 'settleCurrentAndCreateNewAuction', onRevert: auctionReverts(st) })
  if (!rc) return
  // Not always id + 1: founder tokens are minted on the way, so read the new auction's id from the receipt.
  const created = parseEventLogs({ abi: auctionAbi, logs: rc.logs, eventName: 'AuctionCreated' })[0]
  resetBidInput()
  const now = await refreshState({ hot: true })
  say(`> SETTLED. XNOUN ${created?.args.tokenId ?? (now ? now.auction.tokenId : BigInt(st.auction.tokenId) + 1n)} IS LIVE`)
}
