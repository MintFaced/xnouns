import { fixtureState } from '../lib/fixtures.js'
import { json } from '../lib/http.js'

export function GET(request: Request): Response {
  return json(fixtureState(new URL(request.url)), 'public, s-maxage=5, stale-while-revalidate=25')
}
