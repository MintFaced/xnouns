// Bid and settle, signed by the visitor's own wallet. Loaded on the first BID or SETTLE.
import { BaseError, ContractFunctionRevertedError, createClient, custom, InsufficientFundsError, parseEther, parseEventLogs, UserRejectedRequestError } from 'viem'
import { getBalance, simulateContract, waitForTransactionReceipt, writeContract } from 'viem/actions'
import { mainnet } from 'viem/chains'
import { auctionAbi } from '../shared/abi'
import { AUCTION, etherscanTx } from '../shared/chain'
import { eth4, eth4Up, short } from '../shared/format'
import type { StateResponse } from '../shared/types'
import { isEnded, refreshState, resetBidInput } from './live'
import { say } from './term'
import { isRejection, switchToMainnet, type Session } from './wallet'

const err = { err: true }

// A bare client plus only the actions used, so the chunk carries a fraction of viem.
const clientFor = (s: Session) => createClient({ chain: mainnet, transport: custom(s.provider), account: s.account })

export async function bid(s: Session, raw: string) {
  const st = await refreshState({ hot: true })
  if (!st) return say('> FAILED. TRY AGAIN', err)
  if (isEnded(st)) return say('> AUCTION ENDED', err)
  const min = BigInt(st.minNextBid)
  let value: bigint
  try { value = parseEther(raw.trim().replace(',', '.') as `${number}`) } catch { return say(`> MIN ${eth4Up(min)} Ξ`, err) }
  if (value < min) return say(`> MIN ${eth4Up(min)} Ξ`, err)
  if (!(await switchToMainnet(s.provider))) return say('> SWITCH TO ETHEREUM', err)
  const c = clientFor(s)
  try {
    if (value > (await getBalance(c, { address: s.account }))) return say('> NOT ENOUGH ETH', err)
    const { request } = await simulateContract(c, {
      account: s.account, address: AUCTION, abi: auctionAbi, functionName: 'createBid', args: [BigInt(st.auction.tokenId)], value,
    })
    say('> SIGN IN YOUR WALLET')
    const hash = await writeContract(c, request)
    say(`> SENT ${short(hash, 2, 2)} ↗`, { href: etherscanTx(hash) })
    const rc = await waitForTransactionReceipt(c, { hash })
    if (rc.status !== 'success') throw new Error(`reverted in ${hash}`)
    resetBidInput()
    await refreshState({ hot: true })
    say(`> IN. TOP BID ${eth4(value)} Ξ`)
  } catch (e) {
    await explain(e, st)
  }
}

export async function settle(s: Session) {
  const st = await refreshState({ hot: true })
  if (!st) return say('> FAILED. TRY AGAIN', err)
  if (st.auction.settled || st.settings.paused || !isEnded(st)) return // the panel has already redrawn for the new state
  if (!(await switchToMainnet(s.provider))) return say('> SWITCH TO ETHEREUM', err)
  const c = clientFor(s)
  try {
    const { request } = await simulateContract(c, {
      account: s.account, address: AUCTION, abi: auctionAbi, functionName: 'settleCurrentAndCreateNewAuction',
    })
    say('> SIGN IN YOUR WALLET')
    const hash = await writeContract(c, request)
    say(`> SENT ${short(hash, 2, 2)} ↗`, { href: etherscanTx(hash) })
    const rc = await waitForTransactionReceipt(c, { hash })
    if (rc.status !== 'success') throw new Error(`reverted in ${hash}`)
    // Not always id + 1: founder tokens are minted on the way, so read the new auction's id from the receipt.
    const created = parseEventLogs({ abi: auctionAbi, logs: rc.logs, eventName: 'AuctionCreated' })[0]
    resetBidInput()
    const now = await refreshState({ hot: true })
    const next = created?.args.tokenId ?? (now ? BigInt(now.auction.tokenId) : BigInt(st.auction.tokenId) + 1n)
    say(`> SETTLED. XNOUN ${next} IS LIVE`)
  } catch (e) {
    await explain(e, st)
  }
}

/** Revert reasons and wallet errors, in the panel's words. */
async function explain(e: unknown, before: StateResponse) {
  const be = e instanceof BaseError ? e : null
  if ((be && be.walk((x) => x instanceof UserRejectedRequestError)) || isRejection(e)) return say('> REJECTED', err)
  const revert = be?.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null
  const name = revert?.data?.errorName
  if (name === 'MINIMUM_BID_NOT_MET' || name === 'RESERVE_PRICE_NOT_MET') {
    const now = await refreshState({ hot: true })
    return say(`> OUTBID. MIN NOW ${eth4Up((now ?? before).minNextBid)} Ξ`, err)
  }
  if (name === 'AUCTION_OVER') { await refreshState({ hot: true }); return say('> AUCTION ENDED', err) }
  if (name === 'AUCTION_SETTLED') {
    // Someone else settled first: the next XNoun is up either way.
    const now = await refreshState({ hot: true })
    if (now && now.auction.tokenId !== before.auction.tokenId) return say(`> SETTLED. XNOUN ${now.auction.tokenId} IS LIVE`)
    return say('> AUCTION ENDED', err)
  }
  if (be?.walk((x) => x instanceof InsufficientFundsError)) return say('> NOT ENOUGH ETH', err)
  console.error(e)
  say('> FAILED. TRY AGAIN', err)
}
