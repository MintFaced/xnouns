export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  el.append(...kids)
  return el
}

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Fills every [data-n=key] span. */
export function fillNumbers(n: Partial<Record<'supply' | 'holders' | 'reserve', string>>) {
  for (const [k, v] of Object.entries(n)) {
    if (v == null) continue
    document.querySelectorAll<HTMLElement>(`[data-n="${k}"]`).forEach((el) => { if (el.textContent !== v) el.textContent = v })
  }
}

/** Fetch JSON from our own /api, passing the fixture switch through in P1. */
export async function api<T>(path: string, extra: Record<string, string> = {}): Promise<T> {
  const u = new URL(path, location.origin)
  const fx = new URLSearchParams(location.search).get('fx')
  if (fx) u.searchParams.set('fx', fx)
  for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, v)
  const r = await fetch(u, { headers: { accept: 'application/json' } })
  if (!r.ok) throw new Error(`${path} ${r.status}`)
  return r.json() as Promise<T>
}
