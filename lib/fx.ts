// Off production only: ?fx=ended | paused | nobids (comma separated) bends the live state so
// the other panel states can be reviewed on a preview without waiting for the chain.
import type { StateResponse } from '../shared/types.js'
import { ZERO } from '../shared/format.js'

export const fxAllowed = () => process.env.VERCEL_ENV !== 'production'

export function applyFx(s: StateResponse, fxParam: string): StateResponse {
  const fx = new Set(fxParam.split(','))
  const dur = Number(s.settings.duration)
  if (fx.has('ended')) { s.auction.endTime = s.serverTime - 42; s.auction.startTime = s.auction.endTime - dur }
  if (fx.has('paused')) s.settings.paused = true
  if (fx.has('nobids')) {
    s.auction.highestBid = '0'
    s.auction.highestBidder = ZERO
    s.auction.highestBidderLabel = null
    s.minNextBid = s.settings.reservePrice
  }
  return s
}
