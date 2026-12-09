// API shapes shared by /api and the client. Big numbers travel as decimal strings.
export interface StateResponse {
  serverTime: number
  block: string
  auction: {
    tokenId: string
    highestBid: string
    highestBidder: string
    highestBidderLabel: string | null
    startTime: number
    endTime: number
    settled: boolean
    image: string | null
    /** Same render without the background layer, for the ghost layers. Null when the image has no layers. */
    ghost: string | null
  }
  settings: {
    reservePrice: string
    minBidIncrementPct: string
    timeBuffer: string
    duration: string
    paused: boolean
  }
  minNextBid: string
  supply: number
  holders: number
}

export interface WallCluster {
  address: string
  label: string
  tokens: string[]
  images: Record<string, string>
  newest: boolean
  viaAuction: boolean
}

export interface WallResponse {
  supply: number
  holders: number
  clusters: WallCluster[]
  updatedAt: number
  block: string
}

export interface XmoxWork {
  n: string
  title: string
  artist: 'XCOPY'
  year: string
  /** "1 OF 126", "#7 OF 33", "1/1". */
  edition: string
  contract: string
  tokenId: string
  standard: 'ERC721' | 'ERC1155'
  image: string | null
  /** Small static frame shown behind the image while a big GIF loads. */
  poster: string | null
  video: string | null
  etherscan: string
  width?: number
  height?: number
  collection: string | null
  editionSize: number | null
  /** When it reached the treasury, YYYY-MM-DD. */
  acquired: string | null
  /** What the DAO paid, in ETH. */
  price: string | null
  /** The artwork's own colour, for its rarity bar. */
  colour: string
  /** pct: share of other XCOPY editions that are bigger. level: 1 to 10. of: how many it was compared with. */
  rarity: { pct: number; level: number; of: number } | null
  /** Its place among the editions of its own collection (only for collections with 3 or more), 1 = rarest. */
  rank: { rank: number; of: number; collection: string } | null
}

export interface XmoxResponse {
  count: number
  works: XmoxWork[]
}
