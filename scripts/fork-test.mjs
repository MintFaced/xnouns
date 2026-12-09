// P3 fork tests (directive section 9): drives the real page against an anvil mainnet fork, with a
// stand-in EIP-6963 wallet that forwards to anvil (--auto-impersonate, so no keys anywhere).
//   S0  settle the ended auction if there is one (an unbid XNoun is burned)
//   F1  account A bids the minimum: AuctionBid
//   F2  account B bids 1 wei under the new minimum from a stale panel: MINIMUM_BID_NOT_MET, "> OUTBID…"
//   F3  a bid inside timeBuffer pushes endTime out, and the countdown follows
//   F4  past endTime: ENDED + SETTLE, then settle: AuctionSettled, Transfer to the winner, AuctionCreated
// The fork URL comes from FORK_RPC_URL, else ALCHEMY_API_KEY (env or .env files), else a public RPC. anvil gets it as the alias "mainnet" from a throwaway foundry.toml that reads it from an env var,
// so it never appears in output or in the process list. Transcript: tests/fork.log.
// Usage: npm run test:fork
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { chromium } from 'playwright'
import { createPublicClient, http, parseAbi, parseEventLogs, formatEther, parseEther, ContractFunctionRevertedError, BaseError } from 'viem'
import { mainnet } from 'viem/chains'

const AUCTION = '0x73924aa28f23256d994e20803a6c63d9dd056d7d', TOKEN = '0x2969eca285c9acd0b7eedebe7714c4d913700794'
const A = '0xa11ce00000000000000000000000000000000001', B = '0xb0b0000000000000000000000000000000000002'
const ANVIL = 'http://127.0.0.1:8545', PORT = 5180, APP = `http://localhost:${PORT}/`
const abi = parseAbi([
  'function auction() view returns (uint256 tokenId, uint256 highestBid, address highestBidder, uint40 startTime, uint40 endTime, bool settled)',
  'function minBidIncrement() view returns (uint256)', 'function reservePrice() view returns (uint256)', 'function timeBuffer() view returns (uint256)',
  'function createBid(uint256) payable', 'function ownerOf(uint256) view returns (address)',
  'event AuctionBid(uint256 tokenId, address bidder, uint256 amount, bool extended, uint256 endTime)',
  'event AuctionSettled(uint256 tokenId, address winner, uint256 amount)',
  'event AuctionCreated(uint256 tokenId, uint256 startTime, uint256 endTime)',
  'event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)',
  'error AUCTION_OVER()', 'error AUCTION_SETTLED()', 'error MINIMUM_BID_NOT_MET()', 'error RESERVE_PRICE_NOT_MET()', 'error INVALID_TOKEN_ID()', 'error AUCTION_ACTIVE()',
])

const log = []
const line = (s = '') => { log.push(s); console.log(s) }
let failures = 0
const check = (ok, what) => { if (!ok) failures++; line(`  ${ok ? 'PASS' : 'FAIL'} ${what}`) }

function forkUrl() {
  if (process.env.FORK_RPC_URL) return { url: process.env.FORK_RPC_URL, source: 'FORK_RPC_URL' }
  let key = process.env.ALCHEMY_API_KEY
  for (const f of ['.env.development.local', '.env.local']) {
    if (key || !existsSync(f)) continue
    key = readFileSync(f, 'utf8').match(/^ALCHEMY_API_KEY\s*=\s*["']?([^"'\s]+)/m)?.[1]
  }
  if (key && key !== 'demo') return { url: `https://eth-mainnet.g.alchemy.com/v2/${key}`, source: 'Alchemy (ALCHEMY_API_KEY)' }
  // A fork only needs state at its starting block, and a run takes minutes, so a fast full node will do.
  return { url: 'https://ethereum-rpc.publicnode.com', source: 'public RPC (publicnode)' }
}

const procs = []
// Each server runs in its own process group, so the whole group (npx and its vite child too) is killed.
// Output is discarded: anvil's banner would show the fork endpoint.
function start(cmd, args, env, cwd) {
  const p = spawn(cmd, args, { env: { ...process.env, ...env }, cwd, stdio: 'ignore', detached: true })
  procs.push(p)
  return p
}
const stopAll = () => { for (const p of procs.splice(0)) { try { process.kill(-p.pid, 'SIGKILL') } catch { /* gone */ } } }
const portFree = (port) => fetch(`http://127.0.0.1:${port}/`).then(() => false, () => true)
process.on('exit', stopAll)
const until = async (fn, ms, what) => { const end = Date.now() + ms; for (;;) { try { const v = await fn(); if (v) return v } catch { /* not yet */ } if (Date.now() > end) throw new Error(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 300)) } }

const rpc = async (method, params = []) => {
  const r = await fetch(ANVIL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  const j = await r.json(); if (j.error) throw new Error(`${method}: ${j.error.message}`); return j.result
}
const chain = createPublicClient({ chain: mainnet, transport: http(ANVIL, { timeout: 60_000 }) })
const readAuction = async () => { const [tokenId, highestBid, highestBidder, startTime, endTime, settled] = await chain.readContract({ address: AUCTION, abi, functionName: 'auction' }); return { tokenId, highestBid, highestBidder, startTime: Number(startTime), endTime: Number(endTime), settled } }
const chainNow = async () => Number((await chain.getBlock()).timestamp)
const travelTo = async (ts) => { await rpc('evm_setNextBlockTimestamp', [ts]); await rpc('evm_mine') }
const events = async (hash) => parseEventLogs({ abi, logs: (await chain.getTransactionReceipt({ hash })).logs }).map((e) => `${e.eventName}(${Object.entries(e.args).map(([k, v]) => `${k}=${typeof v === 'bigint' && k === 'amount' ? formatEther(v) + 'Ξ' : v}`).join(', ')})`)

// The stand-in wallet, injected before the page loads.
const WALLET = () => {
  let id = 0
  const on = {}
  const call = async (method, params) => {
    const r = await fetch('http://127.0.0.1:8545', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params: params ?? [] }) })
    const j = await r.json()
    if (j.error) { const e = new Error(j.error.message); e.code = j.error.code; e.data = j.error.data; throw e }
    return j.result
  }
  const provider = {
    async request({ method, params }) {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return window.__account ? [window.__account] : []
      if (method === 'wallet_switchEthereumChain' || method === 'wallet_revokePermissions') return null
      return call(method, params)
    },
    on(ev, fn) { (on[ev] ||= []).push(fn) },
    removeListener(ev, fn) { on[ev] = (on[ev] || []).filter((f) => f !== fn) },
  }
  window.__emit = (ev, arg) => (on[ev] || []).forEach((f) => f(arg))
  const info = { uuid: 'fork-wallet', name: 'Fork Wallet', icon: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"%3E%3Crect width="1" height="1" fill="%2339ff14"/%3E%3C/svg%3E', rdns: 'test.fork' }
  const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) }))
  window.addEventListener('eip6963:requestProvider', announce)
  announce()
}

async function main() {
  const { url, source } = forkUrl()
  line(`XNOUNS fork tests · ${new Date().toISOString()}`)
  line(`fork source: ${source}`)
  for (const port of [8545, PORT]) if (!(await portFree(port))) throw new Error(`port ${port} is in use: stop whatever is on it first`)
  const anvilBin = existsSync(`${homedir()}/.foundry/bin/anvil`) ? `${homedir()}/.foundry/bin/anvil` : 'anvil'
  const cfg = mkdtempSync(join(tmpdir(), 'xnouns-fork-'))
  writeFileSync(join(cfg, 'foundry.toml'), '[profile.default]\n\n[rpc_endpoints]\nmainnet = "${XN_FORK_URL}"\n')
  start(anvilBin, ['--fork-url', 'mainnet', '--silent', '--port', '8545', '--block-time', '1', '--auto-impersonate', '--retries', '10', '--timeout', '60000'], { XN_FORK_URL: url }, cfg)
  await until(() => rpc('eth_chainId'), 60_000, 'anvil')
  line(`anvil fork at block ${Number(await rpc('eth_blockNumber'))}, chain ${Number(await rpc('eth_chainId'))}`)
  start('npx', ['vite', '--port', String(PORT), '--strictPort'], { XN_RPC_URL: ANVIL, XN_FORK: '1', ALCHEMY_API_KEY: '' })
  await until(async () => (await fetch(APP)).ok, 60_000, 'dev server')
  for (const a of [A, B]) await rpc('anvil_setBalance', [a, '0x' + parseEther('10').toString(16)])
  line(`accounts: A ${A}, B ${B} (10 Ξ each, impersonated)`)

  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.addInitScript(WALLET)
  const term = () => page.$eval('#term', (e) => e.textContent)
  // Every line the panel's terminal shows, in order, so the transcript has the whole conversation.
  // The SENT line's link carries the hash; it is replaced by the final message, so catch it as it appears.
  let lastHash = null
  await page.exposeFunction('__termLine', (t, href) => {
    if (!t) return
    line(`    term: ${t}`)
    if (href?.includes('/tx/')) lastHash = href.split('/tx/')[1]
  })
  await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    const el = document.getElementById('term')
    new MutationObserver(() => window.__termLine(el.textContent, el.querySelector('a')?.href ?? null)).observe(el, { childList: true, characterData: true, subtree: true })
  }))
  const FINAL = /^> (IN\.|SETTLED|OUTBID|MIN |AUCTION ENDED|NOT ENOUGH|REJECTED|FAILED|SWITCH)/
  // Clicks clear the line first (the app does), so wait for the next final message after the click.
  const act = async (selector) => {
    await page.$eval('#term', (e) => { e.textContent = '' })
    lastHash = null
    await page.click(selector)
    await connectIfAsked()
    await page.waitForFunction((src) => new RegExp(src).test(document.getElementById('term').textContent), FINAL.source, { timeout: 120_000 })
    return term()
  }
  const sentHash = () => lastHash
  const setAccount = (a) => page.evaluate((x) => { window.__account = x; window.__emit('accountsChanged', [x]) }, a)
  const connectIfAsked = async () => { const opt = page.locator('#wlist .wopt').first(); if (await opt.isVisible({ timeout: 4000 }).catch(() => false)) { await opt.click(); const w = page.locator('#wlist .wopt', { hasText: 'FORK WALLET' }); if (await w.isVisible({ timeout: 1500 }).catch(() => false)) await w.click() } }

  await page.goto(APP, { waitUntil: 'domcontentloaded' })
  await page.evaluate((a) => { window.__account = a }, A)
  await page.waitForFunction(() => document.getElementById('tid').textContent !== '', null, { timeout: 120_000 })

  // S0: an ended, unsettled auction is settled first (as on mainnet today).
  let au = await readAuction()
  if (!au.settled && (await chainNow()) >= au.endTime) {
    line('')
    line(`S0 settle the ended auction XNOUN ${au.tokenId} (top bid ${formatEther(au.highestBid)} Ξ)`)
    check(await page.locator('#settlebtn').isVisible(), `panel shows ${await page.$eval('#chip', (e) => e.textContent)} and SETTLE`)
    const t = await act('#settlebtn')
    const h = await sentHash()
    const ev = h ? await events(h) : []
    for (const e of ev) line(`  tx ${h.slice(0, 10)}…: ${e}`)
    const now = await readAuction()
    const created = ev.find((e) => e.startsWith('AuctionCreated'))?.match(/tokenId=(\d+)/)?.[1]
    check(t === `> SETTLED. XNOUN ${now.tokenId} IS LIVE` && created === String(now.tokenId), `panel says XNOUN ${now.tokenId}, AuctionCreated says ${created}${now.tokenId !== au.tokenId + 1n ? ' (founder tokens minted in between)' : ''}`)
    if (au.highestBidder === '0x0000000000000000000000000000000000000000') {
      const burned = await chain.readContract({ address: TOKEN, abi, functionName: 'ownerOf', args: [au.tokenId] }).then(() => false).catch(() => true)
      check(burned, `unbid XNOUN ${au.tokenId} was burned (ownerOf reverts)`)
    }
  }

  // F1: A bids the minimum.
  au = await readAuction()
  await page.waitForFunction((id) => document.getElementById('tid').textContent === id, String(au.tokenId), { timeout: 30_000 })
  const before = await page.evaluate(() => fetch('/api/state?hot=1').then((r) => r.json()))
  line('')
  line(`F1 A bids the minimum on XNOUN ${au.tokenId}`)
  const input = page.locator('#bid')
  line(`  panel: top ${await page.$eval('#top', (e) => e.textContent)}, input prefilled ${await input.inputValue()} Ξ, chip ${await page.$eval('#chip', (e) => e.textContent)}`)
  let t = await act('#bidbtn')
  let h = await sentHash()
  if (h) for (const e of await events(h)) line(`  tx ${h.slice(0, 10)}…: ${e}`)
  au = await readAuction()
  check(/^> IN\. TOP BID [\d.]+ Ξ$/.test(t) && au.highestBidder.toLowerCase() === A, `AuctionBid from A; chip shows ${await page.$eval('#wchip', (e) => e.textContent)}`)
  const minAfterF1 = au.highestBid + (au.highestBid * (await chain.readContract({ address: AUCTION, abi, functionName: 'minBidIncrement' }))) / 100n

  // F2: B, 1 wei under the new minimum, from a panel still showing the old state.
  line('')
  line(`F2 B bids 1 wei under the new minimum (${formatEther(minAfterF1)} Ξ) from a stale panel`)
  try {
    await chain.simulateContract({ account: B, address: AUCTION, abi, functionName: 'createBid', args: [au.tokenId], value: minAfterF1 - 1n })
    check(false, 'contract accepted a bid under the minimum')
  } catch (e) {
    const r = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null
    check(r?.data?.errorName === 'MINIMUM_BID_NOT_MET', `contract reverts with ${r?.data?.errorName ?? e.shortMessage}`)
  }
  await setAccount(B)
  let staleOnce = true
  await page.route('**/api/state?*hot=1*', async (route) => { // the fetch right before the bid; background polls pass
    if (!staleOnce) return route.continue()
    staleOnce = false
    const live = await (await route.fetch()).json()
    await route.fulfill({ json: { ...before, block: live.block, serverTime: live.serverTime } }) // looks fresh, carries the pre-F1 auction
  })
  await input.fill(formatEther(minAfterF1 - 1n))
  line(`  typed ${await input.inputValue()} Ξ`)
  t = await act('#bidbtn')
  await page.unroute('**/api/state?*hot=1*')
  check(t === `> OUTBID. MIN NOW ${formatEther(minAfterF1).replace(/(\.\d{4})\d+$/, '$1')} Ξ` || /^> OUTBID\. MIN NOW [\d.]+ Ξ$/.test(t), 'mapped to > OUTBID. MIN NOW …')

  // F3: inside timeBuffer, a bid pushes endTime out.
  au = await readAuction()
  const buffer = Number(await chain.readContract({ address: AUCTION, abi, functionName: 'timeBuffer' }))
  line('')
  line(`F3 B bids 60s before the end (timeBuffer ${buffer}s)`)
  await travelTo(au.endTime - 60)
  // The panel picks up the jump on its next poll (12s, then every 3s in the final minutes).
  await page.waitForFunction(() => /^00:0[01]:/.test(document.getElementById('clock').textContent.replace(/[▓▒░]/g, '0')), null, { timeout: 20_000 }).catch(() => {})
  line(`  panel before: clock ${await page.$eval('#clock', (e) => e.textContent)}, chip ${await page.$eval('#chip', (e) => e.textContent)}`)
  await input.fill(formatEther(minAfterF1))
  t = await act('#bidbtn')
  h = await sentHash()
  let extended = null
  if (h) for (const e of await events(h)) { line(`  tx ${h.slice(0, 10)}…: ${e}`); if (e.startsWith('AuctionBid')) extended = e }
  const au3 = await readAuction()
  check(/extended=true/.test(extended ?? '') && au3.endTime > au.endTime, `endTime moved from ${au.endTime} to ${au3.endTime} (+${au3.endTime - au.endTime}s)`)
  await page.waitForTimeout(4000)
  const clock = (await page.$eval('#clock', (e) => e.textContent)).replace(/[▓▒░]/g, '0')
  const [hh, mm, ss] = clock.split(':').map(Number)
  const shown = hh * 3600 + mm * 60 + ss, actual = au3.endTime - (await chainNow())
  check(Math.abs(shown - actual) <= 3, `countdown follows: shows ${clock}, chain says ${actual}s left`)

  // F4: past the end, settle.
  line('')
  line(`F4 past endTime, then settle`)
  await travelTo(au3.endTime + 5)
  await page.waitForFunction(() => document.getElementById('chip').textContent === 'ENDED' && !document.getElementById('settlebtn').hidden, null, { timeout: 30_000 }).catch(() => {})
  check(await page.locator('#settlebtn').isVisible(), `panel: ${await page.$eval('#chip', (e) => e.textContent)}, "${await page.$eval('#winner', (e) => e.textContent)}", SETTLE shown`)
  t = await act('#settlebtn')
  h = await sentHash()
  const ev4 = h ? await events(h) : []
  for (const e of ev4) line(`  tx ${h.slice(0, 10)}…: ${e}`)
  const au4 = await readAuction()
  check(ev4.some((e) => e.startsWith(`AuctionSettled(tokenId=${au3.tokenId}, winner=`) && e.toLowerCase().includes(B)), 'AuctionSettled to B')
  check(ev4.some((e) => e.startsWith('Transfer(') && e.toLowerCase().includes(`to=${B}`) && e.includes(`tokenId=${au3.tokenId}`)), `Transfer of XNOUN ${au3.tokenId} to B`)
  check(ev4.some((e) => e.startsWith(`AuctionCreated(tokenId=${au4.tokenId}`)), `AuctionCreated for XNOUN ${au4.tokenId}`)
  check(t === `> SETTLED. XNOUN ${au4.tokenId} IS LIVE` && au4.tokenId > au3.tokenId, `panel moved to XNOUN ${au4.tokenId}`)
  line('  F4 step 3 (wall indexer against the fork, new holder appended with NEWEST · JUST SETTLED) runs in P4, when the indexer exists.')

  line('')
  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
  line(failures ? `${failures} FAILED` : 'ALL PASSED')
  await browser.close()
}

try {
  await main()
} catch (e) {
  failures++
  line(`ERROR ${e?.stack || e}`)
} finally {
  mkdirSync('tests', { recursive: true })
  writeFileSync('tests/fork.log', log.join('\n') + '\n')
  stopAll()
  process.exit(failures ? 1 : 0)
}
