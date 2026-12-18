// The fallback: GitHub Actions calls this every 5 minutes (.github/workflows/x-poll.yml) with
// Authorization: Bearer $X_POLL_SECRET. It scans the Auction House's logs since the last scan and
// posts whatever the webhook missed; anything the webhook already posted is skipped by its key.
//   ?from={block}  scan from that block instead of the cursor (catch-up, and the fork replay)
//   ?check=1       pre-flight: which account the keys post as, and an upload of the live XNoun's art (posts nothing)
//   ?reset=1       clears a dry run's in-memory state (fork replay only)
import { timingSafeEqual } from 'node:crypto'
import { json, redact } from '../../lib/http.js'
import { whoAmI } from '../../lib/xapi.js'
import { tokenInfo } from '../../lib/xauth.js'
import { checkUpload, dryLog, live, poll, resetMemory, store } from '../../lib/xbot.js'

function authorised(request: Request): boolean {
  const secret = process.env.X_POLL_SECRET
  const got = request.headers.get('authorization') ?? ''
  if (!secret) return false
  const want = `Bearer ${secret}`
  return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want))
}

export async function GET(request: Request): Promise<Response> {
  if (!authorised(request)) return json({ error: 'unauthorised' }, 'no-store', 401)
  const q = new URL(request.url).searchParams
  try {
    if (q.get('check') === '1') {
      const signIn = await tokenInfo()
      if (!signIn) return json({ error: 'no X sign-in stored: run npm run x:auth' }, 'no-store', 500)
      const account = '@' + (await whoAmI())
      const media = await checkUpload().catch((e) => String(e))
      return json({ account, scope: signIn.scope, media, posting: live() ? 'live' : 'dry' }, 'no-store')
    }
    if (q.get('reset') === '1') {
      if (store().kind !== 'memory') return json({ error: 'reset clears in-memory dry runs only' }, 'no-store', 400)
      resetMemory()
      return json({ reset: true }, 'no-store')
    }
    const from = q.get('from')
    const report = await poll(from && /^\d+$/.test(from) ? { from: BigInt(from) } : {})
    const safe = report.error ? { ...report, error: redact(report.error) } : report
    const body = store().kind === 'memory' ? { ...safe, dryLog: dryLog() } : safe
    return json(body, 'no-store', report.error ? 500 : 200)
  } catch (e) {
    console.error('x poll', e)
    return json({ error: redact(String(e)) }, 'no-store', 500)
  }
}
