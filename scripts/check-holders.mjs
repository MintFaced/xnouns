// npm run check:holders: ownerOf for every token id from 0 to the current auction id, read at the
// snapshot's own block (burned ids revert and are skipped), diffed against THE WALL snapshot in Redis.
// Exits non-zero on any mismatch. Needs archive state: ALCHEMY_API_KEY, or XN_ARCHIVE_RPC (default
// the public https://eth.drpc.org).
import { createServer } from 'vite'
import { createPublicClient, http, parseAbi } from 'viem'
import { mainnet } from 'viem/chains'

const NOUNS_BUILD_FIGURE = 146 // what nouns.build showed when the directive was written
const v = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' })
let code = 0
try {
  const w = await v.ssrLoadModule('/lib/wall.ts')
  const { AUCTION, TREASURY, TOKEN } = await v.ssrLoadModule('/shared/chain.ts')
  const s = await w.load()
  if (!s) throw new Error('no snapshot in Redis: run npm run wall:build first')
  const key = process.env.ALCHEMY_API_KEY
  const url = key && key !== 'demo' ? `https://eth-mainnet.g.alchemy.com/v2/${key}` : process.env.XN_ARCHIVE_RPC || 'https://eth.drpc.org'
  const c = createPublicClient({ chain: mainnet, transport: http(url, { timeout: 60_000, retryCount: 3 }) })
  const abi = parseAbi(['function ownerOf(uint256) view returns (address)', 'function auction() view returns (uint256, uint256, address, uint40, uint40, bool)'])
  const blockNumber = BigInt(s.lastBlock)
  const [auctionId] = await c.readContract({ address: AUCTION, abi, functionName: 'auction', blockNumber })
  const ids = Array.from({ length: Number(auctionId) + 1 }, (_, i) => BigInt(i))
  const chain = {}
  for (let i = 0; i < ids.length; i += 150) {
    const batch = ids.slice(i, i + 150)
    const res = await c.multicall({ contracts: batch.map((id) => ({ address: TOKEN, abi, functionName: 'ownerOf', args: [id] })), allowFailure: true, blockNumber })
    batch.forEach((id, j) => { if (res[j].status === 'success') chain[String(id)] = res[j].result.toLowerCase() })
  }
  const mismatches = []
  for (const id of ids.map(String)) if ((chain[id] ?? null) !== (s.owners[id] ?? null)) mismatches.push(`#${id}: chain ${chain[id] ?? 'burned'}, snapshot ${s.owners[id] ?? 'none'}`)
  const holders = new Set(Object.values(chain).filter((a) => a !== AUCTION))
  const ours = w.holderCount(s)
  const treasuryCount = Object.values(chain).filter((a) => a === TREASURY).length
  const onAuction = Object.entries(chain).filter(([, a]) => a === AUCTION).map(([id]) => '#' + id)
  console.log(`block ${s.lastBlock}: ids 0..${auctionId}, ${Object.keys(chain).length} exist, ${ids.length - Object.keys(chain).length} burned`)
  console.log(`ownerOf vs snapshot: ${mismatches.length ? mismatches.length + ' MISMATCHES' : 'every owner matches'}`)
  mismatches.slice(0, 20).forEach((m) => console.log('  ' + m))
  console.log(`holders: ${ours} (snapshot) · ${holders.size} (ownerOf) · ${NOUNS_BUILD_FIGURE} (nouns.build, per the directive)`)
  console.log(`  counted: the treasury as one holder (it holds ${treasuryCount}); not counted: the Auction House (holds ${onAuction.join(', ') || 'none'})`)
  if (ours !== NOUNS_BUILD_FIGURE) console.log(`  differs from nouns.build by ${ours - NOUNS_BUILD_FIGURE}: holders can change after the directive was written; compare with the live figure on nouns.build`)
  if (mismatches.length || ours !== holders.size) code = 1
} catch (e) {
  console.error(e)
  code = 1
} finally {
  await v.close()
  process.exit(code)
}
