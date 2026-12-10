// Unit checks for the X bot: OAuth 1.0a signing (X's published example), the exact words, the
// ENS and link guards, and log decoding. No network. The fork replay (npm run test:fork) runs the rest.
// Usage: npm run test:x
import { createServer } from 'vite'
import { encodeAbiParameters, encodeEventTopics, parseAbi } from 'viem'

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
const x = await vite.ssrLoadModule('/lib/xbot.ts')
const api = await vite.ssrLoadModule('/lib/xapi.ts')
let failures = 0
const check = (ok, what) => { if (!ok) failures++; console.log(`  ${ok ? 'PASS' : 'FAIL'} ${what}`) }
const eq = (got, want, what) => check(got === want, `${what}: ${JSON.stringify(got)}${got === want ? '' : ` (want ${JSON.stringify(want)})`}`)

console.log('OAuth 1.0a')
// The worked example from X's "Creating a signature" page.
const header = api.oauthHeader('POST', 'https://api.twitter.com/1.1/statuses/update.json?include_entities=true', {
  key: 'xvz1evFS4wEEPTGEFPHBog', secret: 'kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw',
  token: '370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb', tokenSecret: 'LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE',
}, { nonce: 'kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg', timestamp: '1318622958', extra: { status: 'Hello Ladies + Gentlemen, a signed OAuth request!' } })
eq(header.match(/oauth_signature="([^"]+)"/)?.[1], encodeURIComponent('hCtSmYh+iHYCEqBWrE7C7hYmtUk='), 'signature matches X\'s example')

console.log('words')
const A = '0x1234567890abcdef1234567890abcdef123456ab'
eq(x.createdText(554n, 8_000_000_000_000_000n).text, 'XNOUN 554 ⌐◨-◨ 0.008 Ξ TO OWN.', 'AuctionCreated')
eq(x.bidText(554n, 8_800_000_000_000_000n, 'name.eth', null).text, '> 0.0088 Ξ · name.eth', 'AuctionBid')
eq(x.bidText(554n, 8_800_000_000_000_000n, x.who(A, null), 4).text, '> 0.0088 Ξ · 0x12…ab · +4M', 'AuctionBid, extended')
eq(x.settledText(554n, 'name.eth', 8_800_000_000_000_000n).text, '> XNOUN 554 → name.eth · 0.0088 Ξ', 'AuctionSettled')
eq(x.settledText(554n, null, 0n).text, '> NO BIDS. BURNED.', 'AuctionSettled, no bids')
eq(x.settledText(554n, null, 0n).alt, '> NO BIDS. XNOUN 554 BURNED.', 'its stand-in if X calls it a duplicate')
eq(x.bidText(554n, 8_000_000_000_000_000n, 'name.eth', null).alt, '> 0.008 Ξ · name.eth · XNOUN 554', 'a bid\'s stand-in')
eq(x.bidText(554n, 9_680_000_000_000_000n, 'name.eth', null).text, '> 0.00968 Ξ · name.eth', 'a bid shows its exact amount')
for (const [wei, want] of [[10_648_000_000_000_000n, '0.010648'], [11_712_800_000_000_000n, '0.011712'], [10n ** 18n, '1'], [1_250_000_000_000_000_000n, '1.25'], [8_799_999_999_999_999n, '0.008799']]) eq(x.eth(wei), want, `${wei} wei`)

console.log('names and links')
eq(x.who(A, 'vitalik.eth'), 'vitalik.eth', 'one label + .eth is used')
eq(x.who(A, '🦇🔊.eth'), '🦇🔊.eth', 'emoji names are fine')
for (const n of ['pay.app.eth', 'x.com', 'x.com.eth', '@jack.eth', 'a/b.eth', 'averyveryveryveryveryverylongname1.eth', 'nick．com.eth']) eq(x.who(A, n), '0x12…ab', `"${n}" falls back`)
eq(x.who(A, null), '0x12…ab', 'no name: 0x12…ab')
for (const t of ['XNOUN 554 ⌐◨-◨ 0.008 Ξ TO OWN.', '> 0.0088 Ξ · vitalik.eth · +5M', '> XNOUN 554 → 0x12…ab · 1.25 Ξ', '> NO BIDS. BURNED.']) check(x.linkFree(t), `link-free: ${t}`)
for (const t of ['> 0.1 Ξ · xnouns.com', '> 0.1 Ξ · pay.app.eth', 'see https://x', '> hi @jack', 'XNOUNS.WTF']) check(!x.linkFree(t), `refused: ${t}`)

console.log('log decoding')
const abi = parseAbi(['event AuctionBid(uint256 tokenId, address bidder, uint256 amount, bool extended, uint256 endTime)', 'event Paused(address user)'])
const bidLog = { address: '0x73924aa28f23256d994e20803a6c63d9dd056d7d', topics: encodeEventTopics({ abi, eventName: 'AuctionBid' }), data: encodeAbiParameters([{ type: 'uint256' }, { type: 'address' }, { type: 'uint256' }, { type: 'bool' }, { type: 'uint256' }], [554n, A, 9n * 10n ** 15n, true, 1796902903n]), tx: '0xABC', logIndex: 7, block: 100n }
const ev = x.decodeLog(bidLog)
check(ev?.name === 'AuctionBid' && ev.tokenId === 554n && ev.bidder === A && ev.extended && ev.tx === '0xabc' && ev.logIndex === 7, `AuctionBid decoded: #${ev?.tokenId}, ${ev?.bidder}, extended ${ev?.extended}`)
check(x.decodeLog({ ...bidLog, address: '0x0000000000000000000000000000000000000001' }) === null, 'another contract\'s log is ignored')
check(x.decodeLog({ ...bidLog, topics: encodeEventTopics({ abi, eventName: 'Paused' }), data: encodeAbiParameters([{ type: 'address' }], [A]) }) === null, 'other Auction House events are ignored')

console.log(failures ? `${failures} FAILED` : 'ALL PASSED')
await vite.close()
process.exit(failures ? 1 : 0)
