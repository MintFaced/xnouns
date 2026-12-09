// ABIs for the parts of the deployed contracts the site uses.
// Checked on 2026-12-09 against the live implementations behind the proxies (EIP-1967 slot):
//   Auction House impl 0x2661fe1a882abfd28ae0c2769a90f327850397c6 (Nouns Builder v1.1.0)
//   Token impl         0xe6322201ced0a4d6595968411285a39ccf9d5989
// Every function selector, event topic and custom error below is present in that bytecode.
// v1.1.0 has no createBidWithReferral / referralRewardsBPS and no AUCTION_NOT_STARTED error.
export const auctionAbi = [
  {
    type: 'function', name: 'auction', stateMutability: 'view', inputs: [],
    outputs: [
      { name: 'tokenId', type: 'uint256' },
      { name: 'highestBid', type: 'uint256' },
      { name: 'highestBidder', type: 'address' },
      { name: 'startTime', type: 'uint40' },
      { name: 'endTime', type: 'uint40' },
      { name: 'settled', type: 'bool' },
    ],
  },
  { type: 'function', name: 'reservePrice', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'minBidIncrement', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'timeBuffer', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'duration', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'paused', stateMutability: 'view', inputs: [], outputs: [{ type: 'bool' }] },
  { type: 'function', name: 'createBid', stateMutability: 'payable', inputs: [{ name: 'tokenId', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'settleCurrentAndCreateNewAuction', stateMutability: 'nonpayable', inputs: [], outputs: [] },
  { type: 'error', name: 'AUCTION_OVER', inputs: [] },
  { type: 'error', name: 'AUCTION_SETTLED', inputs: [] },
  { type: 'error', name: 'AUCTION_ACTIVE', inputs: [] },
  { type: 'error', name: 'INVALID_TOKEN_ID', inputs: [] },
  { type: 'error', name: 'RESERVE_PRICE_NOT_MET', inputs: [] },
  { type: 'error', name: 'MINIMUM_BID_NOT_MET', inputs: [] },
  {
    type: 'event', name: 'AuctionBid', anonymous: false,
    inputs: [
      { name: 'tokenId', type: 'uint256', indexed: false },
      { name: 'bidder', type: 'address', indexed: false },
      { name: 'amount', type: 'uint256', indexed: false },
      { name: 'extended', type: 'bool', indexed: false },
      { name: 'endTime', type: 'uint256', indexed: false },
    ],
  },
  {
    type: 'event', name: 'AuctionSettled', anonymous: false,
    inputs: [
      { name: 'tokenId', type: 'uint256', indexed: false },
      { name: 'winner', type: 'address', indexed: false },
      { name: 'amount', type: 'uint256', indexed: false },
    ],
  },
  {
    type: 'event', name: 'AuctionCreated', anonymous: false,
    inputs: [
      { name: 'tokenId', type: 'uint256', indexed: false },
      { name: 'startTime', type: 'uint256', indexed: false },
      { name: 'endTime', type: 'uint256', indexed: false },
    ],
  },
] as const

export const tokenAbi = [
  { type: 'function', name: 'totalSupply', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'ownerOf', stateMutability: 'view', inputs: [{ name: 'tokenId', type: 'uint256' }], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'tokenURI', stateMutability: 'view', inputs: [{ name: 'tokenId', type: 'uint256' }], outputs: [{ type: 'string' }] },
] as const
