const WEI = 10n ** 18n
const STEP = 10n ** 14n // 0.0001 ETH

/** Wei to ETH with up to 4 decimals, truncated, trailing zeros trimmed. */
export function eth4(wei: bigint | string): string {
  const w = BigInt(wei)
  const whole = w / WEI
  const frac = (w % WEI) / STEP
  const f = frac.toString().padStart(4, '0').replace(/0+$/, '')
  return f ? `${whole}.${f}` : `${whole}`
}

/** Wei to ETH rounded up to 4 decimals, so the result is never below the input. */
export function eth4Up(wei: bigint | string): string {
  const w = BigInt(wei)
  const up = ((w + STEP - 1n) / STEP) * STEP
  return eth4(up)
}

/** 0x1234…abcd (lead hex chars after 0x, tail hex chars). */
export function short(addr: string, lead = 4, tail = 4): string {
  if (!/^0x[0-9a-fA-F]{40,64}$/.test(addr)) return addr
  return `${addr.slice(0, 2 + lead)}…${addr.slice(-tail)}`
}

export const ZERO = '0x0000000000000000000000000000000000000000'

/** Contract rule: reserve with no bids yet, else highest + highest * pct / 100 in integer maths. */
export function minNextBid(highestBid: bigint, highestBidder: string, reserve: bigint, pct: bigint): bigint {
  if (highestBidder.toLowerCase() === ZERO) return reserve
  return highestBid + (highestBid * pct) / 100n
}
