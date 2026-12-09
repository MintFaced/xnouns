import { applyFx, fxAllowed } from '../lib/fx.js'
import { json } from '../lib/http.js'
import { readState } from '../lib/state.js'

// ?hot=1 is for the final minutes and the moment before a bid or settle: 2s at the edge and
// no stale copies, so a late bid that pushes endTime out shows straight away.
const NORMAL = 'public, s-maxage=5, stale-while-revalidate=25'
const HOT = 'public, s-maxage=2'

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const fx = fxAllowed() ? url.searchParams.get('fx') : null
  try {
    const s = await readState()
    if (fx) return json(applyFx(s, fx), 'no-store')
    return json(s, url.searchParams.get('hot') === '1' ? HOT : NORMAL)
  } catch (e) {
    console.error('state', e)
    return json({ error: 'unavailable' }, 'no-store', 503)
  }
}
