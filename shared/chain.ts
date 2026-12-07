// Ethereum mainnet addresses for the XNouns Nouns Builder DAO.
export const TOKEN = '0x2969eca285c9acd0b7eedebe7714c4d913700794' as const // XNouns (XNNS), also the XMOX wallet
export const AUCTION = '0x73924aa28f23256d994e20803a6c63d9dd056d7d' as const
export const GOVERNOR = '0xc00d0a3d1c16d957f278fa8cccb8b69b763f6a2a' as const
export const TREASURY = '0x8e2e23364745003ccf8a99d17661c2790e8d6748' as const
export const METADATA = '0x8404010b9f9423b952ae74c0e51459ff18a049d2' as const

export const WIRES = [
  { k: 'NFT', a: TOKEN },
  { k: 'AUCTION HOUSE', a: AUCTION },
  { k: 'GOVERNOR', a: GOVERNOR },
  { k: 'TREASURY', a: TREASURY },
  { k: 'METADATA', a: METADATA },
] as const

export const DAO_URL = `https://nouns.build/dao/ethereum/${TOKEN}`
export const etherscanAddress = (a: string) => `https://etherscan.io/address/${a}`
export const etherscanTx = (h: string) => `https://etherscan.io/tx/${h}`
export const etherscanNft = (c: string, id: string) => `https://etherscan.io/nft/${c}/${id}`

// Fallbacks only. Shown when a read fails, never in place of a read.
export const FALLBACK = { reserve: '8000000000000000', supply: 488, holders: 146 } as const
