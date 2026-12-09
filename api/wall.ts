import { json } from '../lib/http.js'
import { readWall } from '../lib/wall.js'

// ?b={block}: a client that just saw a new XNoun asks for a wall at least that fresh (and skips the CDN copy).
export async function GET(request: Request): Promise<Response> {
  const b = Number(new URL(request.url).searchParams.get('b'))
  try {
    const wall = await readWall(Number.isFinite(b) && b > 0 ? b : undefined)
    if (!wall) return json({ error: 'building' }, 'no-store', 503)
    return json(wall, 'public, s-maxage=30, stale-while-revalidate=120')
  } catch (e) {
    console.error('wall', e)
    return json({ error: 'unavailable' }, 'no-store', 503)
  }
}
