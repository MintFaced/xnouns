// The wall and XMOX still serve fixture JSON (shaped like the live responses) until P4 and P5.
import wall from '../data/fixtures/wall.json' with { type: 'json' }
import xmox from '../data/fixtures/xmox.json' with { type: 'json' }
import type { WallResponse, XmoxResponse } from '../shared/types.js'

export const fixtureWall = (): WallResponse => wall as unknown as WallResponse
export const fixtureXmox = (): XmoxResponse => xmox as unknown as XmoxResponse
