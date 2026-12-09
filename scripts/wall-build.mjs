// Builds THE WALL snapshot from the deploy block and saves it to Redis (the same code /api/wall runs).
//   npm run wall:build                full rebuild, ENS for every holder, art for the newest 24 tokens
//   npm run wall:build -- --art       ...and copy every token's art to Blob (slow, once)
//   npm run wall:build -- --refresh   incremental refresh only (what a stale GET does)
// Needs an RPC that serves eth_getLogs over wide block ranges: ALCHEMY_API_KEY, or XN_RPC_URL
// (the public https://gateway.tenderly.co/public/mainnet works). Redis and Blob come from .env.local.
import { createServer } from 'vite'

const args = new Set(process.argv.slice(2))
const v = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' })
let code = 0
try {
  const w = await v.ssrLoadModule('/lib/wall.ts')
  const t0 = Date.now()
  if (args.has('--refresh')) {
    const r = await w.readWall(Number.MAX_SAFE_INTEGER)
    console.log(r ? `refreshed to block ${r.block}: ${r.supply} XNouns, ${r.holders} holders` : 'no snapshot yet: run a full build first')
  } else {
    const done = await w.withLock(1800, async () => {
      const prev = await w.load()
      const s = await w.buildFull(prev)
      console.log(`logs applied to block ${s.lastBlock} in ${((Date.now() - t0) / 1000).toFixed(0)}s`)
      await w.enrich(s, { art: args.has('--art') ? 1e6 : 24, ens: 1e6, ms: 1_800_000 })
      s.updatedAt = Date.now()
      await w.save(s)
      return s
    })
    if (!done) throw new Error('the wall lock is held (a refresh is running): try again in 30s')
    const r = w.toResponse(done)
    const newest = r.clusters.find((c) => c.newest)
    console.log(`saved: block ${r.block}, ${r.supply} XNouns, ${r.holders} holders, art for ${Object.keys(done.images).length}, ENS names ${Object.values(done.ens).filter(Boolean).length}/${Object.keys(done.ens).length}`)
    console.log(`newest holder: ${newest?.label} (${newest?.tokens.length} XNoun${newest?.tokens.length === 1 ? '' : 's'}, via auction ${newest?.viaAuction}); last settled: #${r.settled}`)
  }
  console.log(`took ${((Date.now() - t0) / 1000).toFixed(0)}s`)
} catch (e) {
  console.error(e)
  code = 1
} finally {
  await v.close()
  process.exit(code)
}
