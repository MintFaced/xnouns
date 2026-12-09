import type { StateResponse } from '../shared/types'
import { FALLBACK } from '../shared/chain'
import { eth4, eth4Up, short, ZERO } from '../shared/format'
import { $, fillNumbers, reducedMotion } from './dom'
import { renderNoun } from './noun'
import { say } from './term'
import { ensureWallet } from './wallet'

let st: StateResponse | null = null
let skewMs = 0
let lastPrefill = ''
let wasEnded: boolean | null = null
let glitchAt = -1

const nowMs = () => Date.now() + skewMs

let seq = 0
let lastFetch = 0
let fetching = false

/**
 * Fetch /api/state. hot: the 2s, no-stale copy, for the final minutes and right before a bid or
 * settle. Responses that arrive out of order, or from an older block, are dropped.
 */
export async function refreshState(opts: { hot?: boolean } = {}): Promise<StateResponse | null> {
  const mine = ++seq
  lastFetch = Date.now()
  fetching = true
  try {
    const t0 = Date.now()
    const r = await fetch(stateUrl(opts.hot), { headers: { accept: 'application/json' } })
    if (!r.ok) throw new Error(`state ${r.status}`)
    const s = (await r.json()) as StateResponse
    const t1 = Date.now()
    if (st && (mine < seq || BigInt(s.block) < BigInt(st.block))) return st
    // A CDN copy can be up to s-maxage + swr old: add its Age before estimating skew.
    const age = Number(r.headers.get('age') || 0)
    const est = (s.serverTime + age) * 1000 - (t0 + t1) / 2
    skewMs = Math.abs(est) > 1500 ? est : 0
    const prev = st
    st = s
    render()
    if (prev && prev.auction.tokenId !== s.auction.tokenId) window.dispatchEvent(new CustomEvent('xn:newtoken', { detail: s.block }))
    window.dispatchEvent(new CustomEvent('xn:state', { detail: s }))
    return s
  } catch (e) {
    console.error(e)
    if (!st) fillNumbers({ reserve: eth4(FALLBACK.reserve), supply: String(FALLBACK.supply), holders: String(FALLBACK.holders) })
    return null
  } finally {
    if (mine === seq) fetching = false
  }
}

function stateUrl(hot = false) {
  const u = new URL('/api/state', location.origin)
  const fx = new URLSearchParams(location.search).get('fx')
  if (fx) u.searchParams.set('fx', fx)
  if (hot) u.searchParams.set('hot', '1')
  return u
}

/** The last 5 minutes, and the first 30s after the end (a bid mined just before endTime can still extend it). */
function inFinalMinutes() {
  if (!st || st.auction.settled) return false
  const left = st.auction.endTime * 1000 - nowMs()
  return left <= 300_000 && left > -30_000
}

export const getState = () => st

/** Past endTime (by the corrected clock), or already settled. */
export const isEnded = (s: StateResponse) => nowMs() >= s.auction.endTime * 1000 || s.auction.settled

/** After our own transaction: let the input take the new minimum again. */
export function resetBidInput() {
  $<HTMLInputElement>('bid').value = ''
  lastPrefill = ''
}

let busy = false
/** BID and SETTLE: connect if needed, then hand over to the transaction code (loaded on first use). */
async function act(kind: 'bid' | 'settle') {
  if (busy) return
  busy = true
  const btns = [$<HTMLButtonElement>('bidbtn'), $<HTMLButtonElement>('settlebtn')]
  btns.forEach((b) => (b.disabled = true))
  say('') // a new attempt starts with a clean line
  try {
    const s = await ensureWallet()
    if (!s) return
    const tx = await import('./tx/auction')
    if (kind === 'bid') await tx.bid(s, $<HTMLInputElement>('bid').value)
    else await tx.settle(s)
  } catch (e) {
    console.error(e)
    say('> FAILED. TRY AGAIN', { err: true })
  } finally {
    busy = false
    btns.forEach((b) => (b.disabled = false))
  }
}

function render() {
  if (!st) return
  const s = st, a = s.auction
  fillNumbers({ reserve: eth4(s.settings.reservePrice), supply: String(s.supply), holders: String(s.holders) })
  $('tid').textContent = a.tokenId
  renderNoun(a.image, a.ghost, a.tokenId)
  const noBids = a.highestBidder.toLowerCase() === ZERO
  $('top').textContent = noBids ? 'NO BIDS' : `${eth4(a.highestBid)} Ξ`
  $('who').textContent = noBids ? '' : a.highestBidderLabel || short(a.highestBidder)
  const input = $<HTMLInputElement>('bid')
  if (input.value === '' || input.value === lastPrefill) input.value = lastPrefill = eth4Up(s.minNextBid)
  tickClock()
}

function renderPhase() {
  if (!st) return
  const s = st, a = s.auction
  const ended = isEnded(s)
  const chip = $('chip')
  const label = s.settings.paused ? 'PAUSED' : ended ? 'ENDED' : '● LIVE'
  if (chip.textContent !== label) chip.textContent = label
  chip.classList.toggle('blink', label === '● LIVE')
  $('bidbox').hidden = ended
  $('settlebox').hidden = !ended
  const noBids = a.highestBidder.toLowerCase() === ZERO
  $('winner').textContent = noBids ? 'NO BIDS' : `XNOUN ${a.tokenId} → ${a.highestBidderLabel || short(a.highestBidder)}`
  $('settlebtn').hidden = !(ended && !a.settled && !s.settings.paused)
  if (wasEnded === false && ended) void refreshState({ hot: true })
  wasEnded = ended
}

function tickClock() {
  if (!st) return
  const left = Math.max(0, Math.ceil((st.auction.endTime * 1000 - nowMs()) / 1000))
  const hh = Math.floor(left / 3600), mm = Math.floor((left % 3600) / 60), ss = left % 60
  const chars = [...`${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`]
  if (glitchAt >= 0 && glitchAt < chars.length && chars[glitchAt] !== ':') chars[glitchAt] = '▓▒░'[glitchAt % 3]
  const text = chars.join('')
  const clock = $('clock')
  if (clock.textContent !== text) clock.textContent = text
  renderPhase()
}

/** About every 2s one random digit shows a block character for 150ms. Off with reduced motion. */
function scheduleGlitch() {
  setTimeout(() => {
    if (!reducedMotion() && !document.hidden) {
      const digits = [0, 1, 3, 4, 6, 7]
      glitchAt = digits[Math.floor(Math.random() * digits.length)]
      tickClock()
      setTimeout(() => { glitchAt = -1; tickClock() }, 150)
    }
    scheduleGlitch()
  }, 1700 + Math.random() * 600)
}

/** Checked twice a second: a poll is due 12s after the last fetch, or 3s in the final minutes (hot). */
function maybePoll() {
  if (document.hidden || fetching) return
  const hot = inFinalMinutes()
  if (Date.now() - lastFetch >= (hot ? 3_000 : 12_000)) void refreshState({ hot })
}

export function startLive() {
  $('bidbtn').addEventListener('click', () => void act('bid'))
  $('settlebtn').addEventListener('click', () => void act('settle'))
  $('bid').addEventListener('keydown', (e) => { if (e.key === 'Enter') void act('bid') })
  void refreshState()
  setInterval(tickClock, 250)
  scheduleGlitch()
  setInterval(maybePoll, 500)
  // Coming back to the tab refreshes at once, unless a fetch has just run (one fires as the page opens).
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !fetching && Date.now() - lastFetch > 3_000) void refreshState({ hot: inFinalMinutes() }) })
}
