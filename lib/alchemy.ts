// Alchemy's enhanced APIs (NFT API v3, getAssetTransfers). Server only. The key sits in the URL,
// so errors are logged without it.
const NET = 'https://eth-mainnet.g.alchemy.com'

function key(): string {
  const k = process.env.ALCHEMY_API_KEY
  if (!k) throw new Error('ALCHEMY_API_KEY is not set')
  return k
}

export interface OwnedNft {
  contract: { address: string; name?: string; tokenType?: string }
  tokenId: string
  tokenType?: string
  name?: string
  balance?: string
  image?: { cachedUrl?: string | null; thumbnailUrl?: string | null; pngUrl?: string | null; contentType?: string | null; originalUrl?: string | null }
  animation?: { cachedUrl?: string | null; contentType?: string | null; originalUrl?: string | null }
  raw?: { metadata?: Record<string, unknown> }
}

/** Every NFT the owner holds in the given contracts, all pages. */
export async function nftsForOwner(owner: string, contracts: string[]): Promise<OwnedNft[]> {
  const out: OwnedNft[] = []
  let pageKey: string | undefined
  for (let page = 0; page < 20; page++) {
    const q = new URLSearchParams({ owner, withMetadata: 'true', pageSize: '100' })
    for (const c of contracts) q.append('contractAddresses[]', c)
    if (pageKey) q.set('pageKey', pageKey)
    const r = await fetch(`${NET}/nft/v3/${key()}/getNFTsForOwner?${q}`, { signal: AbortSignal.timeout(15_000) })
    if (!r.ok) throw new Error(`getNFTsForOwner ${r.status}`)
    const j = (await r.json()) as { ownedNfts: OwnedNft[]; pageKey?: string }
    out.push(...j.ownedNfts)
    if (!(pageKey = j.pageKey)) break
  }
  return out
}

export interface Arrival { contract: string; tokenId: string; at: string; hash: string }

/** ERC-721 and ERC-1155 transfers into `to` from the given contracts, oldest first. */
export async function arrivals(to: string, contracts: string[]): Promise<Arrival[]> {
  const r = await fetch(`${NET}/v2/${key()}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'alchemy_getAssetTransfers',
      params: [{ fromBlock: '0x0', toBlock: 'latest', toAddress: to, contractAddresses: contracts, category: ['erc721', 'erc1155'], withMetadata: true, order: 'asc', maxCount: '0x3e8' }],
    }),
  })
  if (!r.ok) throw new Error(`getAssetTransfers ${r.status}`)
  const j = (await r.json()) as { error?: { message: string }; result?: { transfers: Transfer[] } }
  if (!j.result) throw new Error(`getAssetTransfers: ${j.error?.message ?? 'no result'}`)
  return j.result.transfers.flatMap((t) => {
    const ids = t.erc1155Metadata?.map((m) => m.tokenId) ?? [t.tokenId ?? t.erc721TokenId].filter((x): x is string => !!x)
    return ids.map((id) => ({ contract: t.rawContract.address.toLowerCase(), tokenId: BigInt(id).toString(), at: t.metadata.blockTimestamp, hash: t.hash }))
  })
}

interface Transfer {
  hash: string
  tokenId?: string | null
  erc721TokenId?: string | null
  erc1155Metadata?: { tokenId: string; value: string }[] | null
  rawContract: { address: string }
  metadata: { blockTimestamp: string }
}
