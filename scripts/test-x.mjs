// Unit checks for the X bot: OAuth 2.0 (PKCE, sealing, refresh, the 401 retry, against a stand-in X),
// the exact words, the ENS and link guards, and log decoding. No network. The fork replay (npm run test:fork) runs the rest.
// Usage: npm run test:x
import { createServer } from 'vite'
import { encodeAbiParameters, encodeEventTopics, parseAbi } from 'viem'

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
const x = await vite.ssrLoadModule('/lib/xbot.ts')
const api = await vite.ssrLoadModule('/lib/xapi.ts')
const auth = await vite.ssrLoadModule('/lib/xauth.ts')
let failures = 0
const check = (ok, what) => { if (!ok) failures++; console.log(`  ${ok ? 'PASS' : 'FAIL'} ${what}`) }
const eq = (got, want, what) => check(got === want, `${what}: ${JSON.stringify(got)}${got === want ? '' : ` (want ${JSON.stringify(want)})`}`)

console.log('OAuth 2.0')
// RFC 7636 appendix B.
eq(auth.pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', 'PKCE S256 challenge (RFC 7636 example)')
const au = new URL(auth.authorizeUrl('cid', 'https://xnouns.com', 'st', 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'))
check(au.origin + au.pathname === 'https://x.com/i/oauth2/authorize' && au.searchParams.get('code_challenge_method') === 'S256' && au.searchParams.get('scope') === 'tweet.read tweet.write users.read media offline.access' && au.searchParams.get('redirect_uri') === 'https://xnouns.com', `authorize link asks for: ${au.searchParams.get('scope')}`)
process.env.X_TOKEN_KEY = auth.newSealKey()
process.env.X_CLIENT_ID = 'cid'; process.env.X_CLIENT_SECRET = 'csecret'
const sample = { access: 'A1', refresh: 'R1', expiresAt: Date.now() + 3_600_000, scope: 'tweet.write media', user: 'xnouns_' }
eq(JSON.stringify(auth.unseal(auth.seal(sample))), JSON.stringify(sample), 'tokens seal and unseal')
check((() => { try { auth.unseal(auth.seal(sample), auth.newSealKey()); return false } catch { return true } })(), 'another key cannot unseal them')

// Token refresh against a stand-in X.
const realFetch = globalThis.fetch
const calls = []
let tokenReply = { access_token: 'A2', refresh_token: 'R2', expires_in: 7200, scope: 'tweet.write media' }
let postReplies = []
globalThis.fetch = async (url, init = {}) => {
  calls.push({ url: String(url), init })
  if (String(url).endsWith('/2/oauth2/token')) return new Response(JSON.stringify(tokenReply), { status: 200 })
  if (String(url).endsWith('/2/tweets')) { const [status, body] = postReplies.shift() ?? [201, { data: { id: '1866000000000000001' } }]; return new Response(JSON.stringify(body), { status }) }
  throw new Error('unexpected fetch ' + url)
}
const box = { sealed: auth.seal(sample), read: async () => box.sealed, write: async (v) => { box.sealed = v }, lock: async () => async () => {} }
auth.useTokenBox(box)
eq(await auth.accessToken(), 'A1', 'a token with an hour left is used as is')
check(calls.length === 0, 'no call to X for it')
box.sealed = auth.seal({ ...sample, expiresAt: Date.now() + 60_000 })
auth.forgetMemo()
eq(await auth.accessToken(), 'A2', 'a token a minute from expiry is refreshed')
const tc = calls.at(-1)
const form = new URLSearchParams(tc.init.body)
check(tc.init.headers.authorization === 'Basic ' + Buffer.from('cid:csecret').toString('base64') && form.get('grant_type') === 'refresh_token' && form.get('refresh_token') === 'R1', 'refresh: Basic client auth, grant_type=refresh_token, the stored refresh token')
const saved = auth.unseal(box.sealed)
check(saved.access === 'A2' && saved.refresh === 'R2' && saved.user === 'xnouns_', 'the new access and refresh tokens are saved, sealed (X may retire R1)')
tokenReply = { access_token: 'A3', expires_in: 7200, scope: 'tweet.write media' }
eq(await auth.accessToken({ notThis: 'A2' }), 'A3', 'a token X refused is replaced')
eq(auth.unseal(box.sealed).refresh, 'R2', 'a refresh with no new refresh token keeps the old one')
calls.length = 0
postReplies = [[401, { title: 'Unauthorized' }]]
tokenReply = { access_token: 'A4', refresh_token: 'R4', expires_in: 7200, scope: 'tweet.write media' }
eq(await api.createPost({ text: 'XNOUN 1 ⌐◨-◨ 0.008 Ξ TO OWN.' }), '1866000000000000001', 'a post refused with 401 refreshes once and goes through')
check(calls.map((c) => c.url.split('/2/')[1]).join(',') === 'tweets,oauth2/token,tweets' && calls[2].init.headers.authorization === 'Bearer A4', `calls: ${calls.map((c) => c.url.split('/2/')[1]).join(' → ')}, retried with the new token`)
postReplies = [[403, { detail: 'You are not allowed to create a Tweet with duplicate content.' }]]
check(await api.createPost({ text: 'x' }).then(() => false, (e) => e.duplicate === true), 'a duplicate-content 403 is recognised')
globalThis.fetch = realFetch
auth.useTokenBox(null)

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

console.log('fallback scan')
// A stand-in RPC with Alchemy's free-tier rule: eth_getLogs answers 10 blocks at a time and says so,
// and one call is rate limited. No network.
const { createServer: httpServer } = await import('node:http')
const http = await vite.ssrLoadModule('/lib/http.ts')
const rpcCalls = []
let limitOnce = true
const stand = httpServer((req, res) => {
  let raw = ''
  req.on('data', (c) => { raw += c })
  req.on('end', () => {
    const one = (q) => {
      if (q.method === 'eth_chainId') return { jsonrpc: '2.0', id: q.id, result: '0x1' }
      if (q.method !== 'eth_getLogs') return { jsonrpc: '2.0', id: q.id, error: { code: -32601, message: 'no ' + q.method } }
      const f = BigInt(q.params[0].fromBlock), t = BigInt(q.params[0].toBlock)
      rpcCalls.push([f, t])
      if (t - f + 1n > 10n) return { jsonrpc: '2.0', id: q.id, error: { code: -32600, message: `Under the Free tier plan, you can make eth_getLogs requests with up to a 10 block range. Based on your parameters, this block range should work: [0x${f.toString(16)}, 0x${(f + 9n).toString(16)}]. Upgrade to PAYG for expanded block range.` } }
      const logs = f <= 105n && 105n <= t ? [{ address: bidLog.address, data: bidLog.data, topics: bidLog.topics, blockNumber: '0x69', blockHash: '0x' + '11'.repeat(32), transactionHash: '0x' + 'ab'.repeat(32), transactionIndex: '0x0', logIndex: '0x7', removed: false }] : []
      return { jsonrpc: '2.0', id: q.id, result: logs }
    }
    const q = JSON.parse(raw)
    const first = Array.isArray(q) ? q[0] : q
    if (first.method === 'eth_getLogs' && limitOnce && rpcCalls.length === 2) {
      limitOnce = false
      res.writeHead(429, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ jsonrpc: '2.0', id: first.id, error: { code: 429, message: 'Your app has exceeded its compute units per second capacity.' } }))
    }
    const out = Array.isArray(q) ? q.map(one) : one(q)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(out))
  })
})
await new Promise((r) => stand.listen(0, '127.0.0.1', r))
process.env.XN_RPC_URL = `http://127.0.0.1:${stand.address().port}/v2/AbCdEfGhIjKlMnOpQrSt`
x.resetScanSpan()
const found = await x.scan(100n, 139n, { backoffMs: 10 })
const okRanges = rpcCalls.filter(([f, t]) => t - f + 1n <= 10n)
check(found.length === 1 && found[0].name === 'AuctionBid' && found[0].tokenId === 554n, `found the bid in blocks 100-139 (${found.length} event)`)
check(rpcCalls[0][1] - rpcCalls[0][0] + 1n === 40n && okRanges.every(([f, t]) => t - f + 1n === 10n), `dropped from 40 blocks to the 10 the provider allows (${rpcCalls.length} calls)`)
check(!limitOnce && okRanges.length === 4 && new Set(okRanges.map(([f]) => f)).size === 4, 'a rate-limited chunk waited and went again, nothing skipped')
rpcCalls.length = 0
await x.scan(140n, 169n, { backoffMs: 10 })
check(rpcCalls.length === 3 && rpcCalls.every(([f, t]) => t - f + 1n === 10n), `the next scan starts at 10 blocks (${rpcCalls.length} calls, none refused)`)
eq(String(x.spanHint('Under the Free tier plan, you can make eth_getLogs requests with up to a 10 block range.')), '10', 'range read from "up to a 10 block range"')
eq(x.spanHint('query returned more than 10000 results'), null, 'no range in a result-count refusal: halve instead')
stand.close()
const leaked = 'Status: 400\nURL: https://eth-mainnet.g.alchemy.com/v2/AbCdEfGhIjKlMnOpQrSt\nRequest body: {}'
check(!http.redact(leaked).includes('AbCdEfGhIjKlMnOpQrSt') && http.redact(leaked).includes('/v2/[key]'), `an RPC key is redacted: ${JSON.stringify(http.redact(leaked).split('\n')[1])}`)
eq(http.redact('https://api.example.com/x?apikey=SECRET123&y=1'), 'https://api.example.com/x?apikey=[key]&y=1', 'an apikey query is redacted')

console.log(failures ? `${failures} FAILED` : 'ALL PASSED')
await vite.close()
process.exit(failures ? 1 : 0)
