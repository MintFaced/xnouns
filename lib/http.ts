export function json(body: unknown, cache: string, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cache },
  })
}

/**
 * Error text that is safe to hand back: provider keys sit in RPC URLs (Alchemy's /v2/{key}),
 * and viem quotes the URL in its errors. The poll's answer ends up in public Actions logs.
 */
export const redact = (s: string): string =>
  s.replace(/(\/v\d\/)[A-Za-z0-9_-]{12,}/g, '$1[key]').replace(/([?&](?:api_?key|apikey|key|token)=)[^&\s"]+/gi, '$1[key]')
