import { fixtureXmox } from '../lib/fixtures.js'
import { json } from '../lib/http.js'

export function GET(): Response {
  return json(fixtureXmox(), 'public, s-maxage=3600')
}
