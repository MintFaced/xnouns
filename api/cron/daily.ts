// Daily (vercel.json crons). Needs Authorization: Bearer $CRON_SECRET, which Vercel Cron sends.
// Rebuilds the wall from the deploy block and logs any difference from the incremental snapshot,
// refreshes every ENS name, and rebuilds XMOX.
import { timingSafeEqual } from 'node:crypto'
import { json } from '../../lib/http.js'
import { buildFull, enrich, holderCount, load, save, withLock } from '../../lib/wall.js'
import { readXmox } from '../../lib/xmox.js'

function authorised(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  const got = request.headers.get('authorization') ?? ''
  if (!secret) return false
  const want = `Bearer ${secret}`
  return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want))
}

export async function GET(request: Request): Promise<Response> {
  if (!authorised(request)) return json({ error: 'unauthorised' }, 'no-store', 401)
  const report: Record<string, unknown> = {}
  const wall = await withLock(280, async () => {
    const prev = await load()
    const rebuilt = await buildFull(prev)
    const diff: string[] = []
    if (prev) {
      for (const id of new Set([...Object.keys(prev.owners), ...Object.keys(rebuilt.owners)])) {
        if (prev.owners[id] !== rebuilt.owners[id]) diff.push(`${id}: ${prev.owners[id] ?? 'none'} → ${rebuilt.owners[id] ?? 'none'}`)
      }
    }
    // The rebuild reaches a newer block, so transfers since prev.lastBlock show up here too.
    if (diff.length) console.log('wall drift', JSON.stringify({ prevBlock: prev?.lastBlock, block: rebuilt.lastBlock, diff }))
    await enrich(rebuilt, { art: 60, ens: 1_000, ms: 120_000, refreshEns: true })
    rebuilt.updatedAt = Date.now()
    await save(rebuilt)
    return { block: rebuilt.lastBlock, differences: diff.length, holders: holderCount(rebuilt) }
  })
  report.wall = wall ?? 'locked by a refresh; skipped'
  try { report.xmox = (await readXmox({ force: true })).count } catch (e) { report.xmox = String(e) }
  return json(report, 'no-store')
}
