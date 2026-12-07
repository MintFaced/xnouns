import { fixtureWall } from '../lib/fixtures.js'
import { json } from '../lib/http.js'

export function GET(): Response {
  return json(fixtureWall(), 'public, s-maxage=30, stale-while-revalidate=120')
}
