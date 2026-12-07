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
  edition: string
  contract: string
  tokenId: string
  standard: 'ERC721' | 'ERC1155'
  image: string | null
  video: string | null
  etherscan: string
  width?: number
  height?: number
}

export interface XmoxResponse {
  count: number
  works: XmoxWork[]
}
