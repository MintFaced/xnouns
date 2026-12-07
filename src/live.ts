import type { StateResponse } from '../shared/types'
import { FALLBACK } from '../shared/chain'
import { eth4, eth4Up, short, ZERO } from '../shared/format'
import { $, fillNumbers, reducedMotion } from './dom'
import { renderNoun } from './noun'
import { openMenu } from './wallet'

let st: StateResponse | null = null
let skewMs = 0
let lastPrefill = ''
let wasEnded: boolean | null = null
let glitchAt = -1

const nowMs = () => Date.now() + skewMs

export async function refreshState(): Promise<StateResponse | null> {
  try {
    const t0 = Date.now()
    const r = await fetch(stateUrl(), { headers: { accept: 'application/json' } })
    if (!r.ok) throw new Error(`state ${r.status}`)
    const s = (await r.json()) as StateResponse
    const t1 = Date.now()
    // A CDN copy can be up to s-maxage + swr old: add its Age before estimating skew.
    const age = Number(r.headers.get('age') || 0)
    const est = (s.serverTime + age) * 1000 - (t0 + t1) / 2
    skewMs = Math.abs(est) > 1500 ? est : 0
    const prev = st
    st = s
    render()
    if (prev && prev.auction.tokenId !== s.auction.tokenId) window.dispatchEvent(new CustomEvent('xn:newtoken', { detail: s.block }))
    return s
  } catch (e) {
    console.error(e)
    if (!st) fillNumbers({ reserve: eth4(FALLBACK.reserve), supply: String(FALLBACK.supply), holders: String(FALLBACK.holders) })
    return null
  }
}

function stateUrl() {
  const u = new URL('/api/state', location.origin)
  const fx = new URLSearchParams(location.search).get('fx')
  if (fx) u.searchParams.set('fx', fx)
  return u
}

export const getState = () => st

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
  renderPhase()
}

function renderPhase() {
  if (!st) return
  const s = st, a = s.auction
  const ended = nowMs() >= a.endTime * 1000 || a.settled
  const chip = $('chip')
  const label = s.settings.paused ? 'PAUSED' : ended ? 'ENDED' : '● LIVE'
  if (chip.textContent !== label) chip.textContent = label
  chip.classList.toggle('blink', label === '● LIVE')
  $('bidbox').hidden = ended
  $('settlebox').hidden = !ended
  const noBids = a.highestBidder.toLowerCase() === ZERO
  $('winner').textContent = noBids ? 'NO BIDS' : `XNOUN ${a.tokenId} → ${a.highestBidderLabel || short(a.highestBidder)}`
  $('settlebtn').hidden = !(ended && !a.settled && !s.settings.paused)
  if (wasEnded === false && ended) void refreshState()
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

export function startLive() {
  $('bidbtn').addEventListener('click', () => openMenu())
  $('settlebtn').addEventListener('click', () => openMenu())
  void refreshState()
  setInterval(tickClock, 250)
  scheduleGlitch()
  setInterval(() => { if (!document.hidden) void refreshState() }, 12_000)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refreshState() })
}

