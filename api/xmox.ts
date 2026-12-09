import { json } from '../lib/http.js'
import { readXmox } from '../lib/xmox.js'

export async function GET(): Promise<Response> {
  try {
    return json(await readXmox(), 'public, s-maxage=3600, stale-while-revalidate=86400')
  } catch (e) {
    console.error('xmox', e)
    return json({ error: 'unavailable' }, 'no-store', 503)
  }
}
