// P1 only: the API serves fixture JSON shaped exactly like the live responses.
// ?fx=ended | paused | nobids (comma separated) previews the other panel states.
import state from '../data/fixtures/state.json' with { type: 'json' }
import wall from '../data/fixtures/wall.json' with { type: 'json' }
import xmox from '../data/fixtures/xmox.json' with { type: 'json' }
import type { StateResponse, WallResponse, XmoxResponse } from '../shared/types.js'
import { ZERO } from '../shared/format.js'

export function fixtureState(url: URL): StateResponse {
  const fx = new Set((url.searchParams.get('fx') || '').split(','))
  const s: StateResponse = structuredClone(state) as unknown as StateResponse
  const now = Math.floor(Date.now() / 1000)
  const dur = Number(s.settings.duration)
  // Keep the snapshot's countdown running: loop the remaining time over one auction duration.
  const remaining = (((s.auction.endTime - s.serverTime) % dur) + dur - (now - s.serverTime) % dur) % dur
  s.serverTime = now
  s.auction.endTime = now + (remaining || dur)
  s.auction.startTime = s.auction.endTime - dur
  if (fx.has('ended')) { s.auction.endTime = now - 42; s.auction.startTime = s.auction.endTime - dur }
  if (fx.has('paused')) s.settings.paused = true
  if (fx.has('nobids')) { s.auction.highestBid = '0'; s.auction.highestBidder = ZERO; s.auction.highestBidderLabel = null; s.minNextBid = s.settings.reservePrice }
  return s
}

export const fixtureWall = (): WallResponse => wall as unknown as WallResponse
export const fixtureXmox = (): XmoxResponse => xmox as unknown as XmoxResponse
