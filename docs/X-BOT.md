# The @xnouns_ bot

One X thread per auction, posted from the Auction House's events.

| Event | Post |
|---|---|
| AuctionCreated | new top-level post with the XNoun's art: `XNOUN 554 ⌐◨-◨ 0.008 Ξ TO OWN.` |
| AuctionBid | reply: `> 0.00968 Ξ · name.eth` (the exact amount, to 6 decimals), plus ` · +4M` when the bid extended the auction (minutes actually added) |
| AuctionSettled | reply: `> XNOUN 554 → name.eth · 0.0088 Ξ`, or `> NO BIDS. BURNED.` |

Each reply answers the thread's last post, so the thread reads top to bottom. Founder mints don't
emit an Auction House event, so the bot never sees them. A bid on an auction with no thread (one that
started before the bot went live) opens the thread first. A settle with no thread is skipped.

No post carries a URL or a domain: X bills a post with a link at $0.20, against $0.015. An ENS
name is shown only when it is one label + `.eth` (`name.eth`); anything else (`pay.app.eth`,
`nick.com`) shows as `0x12…ab`. Every text also passes `linkFree()` before it can be sent.

If X refuses a reply as a duplicate of a recent post (`> NO BIDS. BURNED.` will repeat), it is
sent once more with the XNoun's number: `> NO BIDS. XNOUN 554 BURNED.`,
`> 0.008 Ξ · name.eth · XNOUN 554`.

## How events arrive

- **Alchemy custom webhook** → `POST /api/x/webhook` (instant). Signed with the webhook's signing key.
- **GitHub Actions every 5 minutes** → `GET /api/x/poll` (`.github/workflows/x-poll.yml`), which
  scans the Auction House's logs since its last scan and posts whatever the webhook missed.

Both run under one Redis lock, in chain order. Each event is posted at most once, by the key
`xn:x:{txHash}:{logIndex}`. The key is claimed just before the post call: if X answers with an
error, the claim is released and the next run retries; if the call never answers (a timeout), the
claim stays and the event is not retried, so a thread may miss a line but never doubles one. A
failure stops the run at that event, so later events wait their turn.

| Key | Holds |
|---|---|
| `xn:x:{txHash}:{logIndex}` | `{ post }` once posted (or `{ skip }`, `{ pending }`), 30 days |
| `xn:x:thread:{tokenId}` | `{ root, tip }`: the top-level post and the thread's last post, 30 days |
| `xn:x:cursor` | the last block the 5-minute scan covered |
| `xn:x:lock` | the bot's lock (SET NX, 120s) |

With no cursor yet, the first scan starts at the chain head and posts nothing. A scan more than
3,600 blocks (about 12h) behind skips ahead rather than post stale news.

## Dry run and shadow mode

Posting is live only when **all** of these hold: `X_POSTING=live`, Production, not a fork.
Anything else is a dry run through the same code:

- On Production, a shadow run: the same keys under `xn:x:dry:`, and every would-be post kept in
  `xn:x:dry:log` (newest first, last 200). Switching to live starts clean: the live cursor doesn't
  exist yet, so nothing old is posted.
- On a preview, locally or on a fork, the state is in memory.

`npm run test:fork` replays F1–F4 on a mainnet fork, lets the next auction end unbid, and runs every
Auction House log since the fork through the scan and, separately, through signed webhook calls.
It prints the would-be thread to `tests/fork.log`. `npm run test:x` covers the signing, the words and
the guards without a network.

## Signing in (OAuth 2.0)

Apps made since December 2026 can't use OAuth 1.0a (X retires it for every app on 2027-03-31), so
the bot posts with an OAuth 2.0 user token. `npm run x:auth` (lib/xauth.ts) signs @xnouns_ in once
with PKCE, asking for scopes `tweet.read tweet.write users.read media offline.access`. An access
token lasts about 2 hours; the bot refreshes it under the lock `xn:x:oauth:lock` and saves the new
pair straight away, since X may retire a refresh token once it's used. If a refresh ever fails
(revoked, or a refresh token lost), posts stop with "sign-in" errors until `npm run x:auth` runs again.

## Environment (Vercel, Production)

| Name | What |
|---|---|
| `X_CLIENT_ID`, `X_CLIENT_SECRET` | the app's OAuth 2.0 client (type: Web App, Automated App or Bot), set by `npm run x:auth` (Sensitive) |
| `X_TOKEN_KEY` | 32 random bytes that seal the tokens; made by `npm run x:auth` and kept only in Vercel (Sensitive) |
| `X_POSTING` | `live` to post. Unset: shadow run |
| `X_POLL_SECRET` | the bearer secret for `/api/x/poll`; the same value is the GitHub secret `X_POLL_SECRET` (Sensitive) |
| `ALCHEMY_WEBHOOK_SIGNING_KEY` | the webhook's signing key from the Alchemy dashboard (Sensitive) |

The tokens themselves live in Redis at `xn:x:oauth`, sealed with AES-256-GCM under `X_TOKEN_KEY`, so
the Redis credentials alone can't post.

## The Alchemy webhook

Alchemy dashboard → Webhooks → Custom webhook, Ethereum Mainnet, URL
`https://xnouns.com/api/x/webhook`, query:

```graphql
{
  block {
    hash
    number
    logs(filter: { addresses: ["0x73924aa28f23256d994e20803a6c63d9dd056d7d"], topics: [] }) {
      index
      topics
      data
      account { address }
      transaction { hash }
    }
  }
}
```

The handler ignores the Auction House's other events and any other network.

## Going live

1. The X app: User authentication set to Read and write, type Web App, Automated App or Bot,
   Callback URI `https://xnouns.com`. Then `npm run x:auth` in a terminal, with the app's OAuth 2.0
   Client ID and Client Secret; @xnouns_ approves in a private window and the address X lands on
   is pasted back within 30 seconds.
2. `X_POLL_SECRET` in Vercel and as a GitHub Actions secret (one value, never printed).
3. The Alchemy webhook above; its signing key into `ALCHEMY_WEBHOOK_SIGNING_KEY`.
4. Deploy, then the pre-flight: `GET /api/x/poll?check=1` with the bearer secret returns the account
   the token posts as, its scopes, and uploads the live XNoun's art (media upload is not billed). Posts nothing.
   It costs one user read ($0.010). The secret lives in GitHub Actions, so run it from there:
   `gh workflow run x-poll.yml --ref main -f check=true`, then `gh run watch`.
5. Optionally let the shadow run cover one auction and read `xn:x:dry:log`.
6. `X_POSTING=live`, redeploy. The next event posts. Rollback: remove `X_POSTING`, redeploy.

Costs: one post per auction plus one per bid plus the settle, at $0.015 each.
