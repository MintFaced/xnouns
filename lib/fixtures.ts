// The wall still serves fixture JSON (shaped like the live response) until P4.
import wall from '../data/fixtures/wall.json' with { type: 'json' }
import type { WallResponse } from '../shared/types.js'

export const fixtureWall = (): WallResponse => wall as unknown as WallResponse
