// Wallet connection: EIP-6963 browser wallets (window.ethereum as a fallback) and WalletConnect,
// which is only downloaded when chosen. No viem here, so the first page load stays small: the
// transaction code (./tx) loads on the first bid or settle.
import { short } from '../shared/format'
import { $, h } from './dom'
import { say } from './term'

export interface Eip1193 {
  request(args: { method: string; params?: unknown }): Promise<unknown>
  on?(event: string, fn: (...args: never[]) => void): void
  removeListener?(event: string, fn: (...args: never[]) => void): void
  disconnect?(): Promise<void>
}
interface Announced { info: { uuid: string; name: string; icon: string; rdns: string }; provider: Eip1193 }
export interface Session { provider: Eip1193; account: `0x${string}`; kind: 'injected' | 'wc'; id: string }

const WC_ID = import.meta.env.VITE_WC_PROJECT_ID as string | undefined
const STORE = 'xn:wallet'
const announced = new Map<string, Announced>()
let session: Session | null = null
let opener: HTMLElement | null = null
let waiting: ((s: Session | null) => void) | null = null
let handingOff = false // our menu closes while WalletConnect's QR modal is up; that isn't a cancel

export const currentSession = () => session

export function initWalletMenu() {
  const overlay = $('wm'), menu = $('wmenu')
  $('wmx').addEventListener('click', () => closeMenu())
  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeMenu() })
  // Escape and the focus trap live on the menu element, not on document.
  menu.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeMenu(); return }
    if (e.key !== 'Tab') return
    const f = [...menu.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]')].filter((el) => !el.hidden && el.offsetParent !== null)
    if (!f.length) return
    const first = f[0], last = f[f.length - 1]
    if (e.shiftKey && (document.activeElement === first || document.activeElement === menu)) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
  })
  window.addEventListener('eip6963:announceProvider', (e) => {
    const d = (e as CustomEvent<Announced>).detail
    if (d?.info && d.provider) announced.set(d.info.rdns || d.info.uuid, d)
  })
  window.dispatchEvent(new Event('eip6963:requestProvider'))
  $('wchip').addEventListener('click', () => void disconnect())
  void reconnect()
}

/** The session, opening the menu first if there isn't one. Null if the visitor closes it. */
export function ensureWallet(): Promise<Session | null> {
  if (session) return Promise.resolve(session)
  return new Promise((resolve) => { waiting = resolve; openMenu() })
}

export function openMenu() {
  opener = document.activeElement as HTMLElement | null
  showMain()
  say('> CONNECT A WALLET', { el: 'wterm' })
  $('wm').hidden = false
  ;($('wlist').firstElementChild as HTMLElement | null)?.focus()
}

export function closeMenu(cancelled = true) {
  $('wm').hidden = true
  opener?.focus()
  if (cancelled && !handingOff) settle(null)
}

function settle(s: Session | null) {
  const w = waiting
  waiting = null
  w?.(s)
}

const option = (label: string, onClick: () => void, icon?: string) => {
  const b = h('button', { type: 'button', class: 'wopt' })
  if (icon) b.append(h('img', { src: icon, alt: '', width: '28', height: '28' }))
  b.append(label)
  b.addEventListener('click', onClick)
  return b
}

const injectedFallback = () => (window as unknown as { ethereum?: Eip1193 }).ethereum

function showMain() {
  const opts: HTMLElement[] = []
  if (announced.size || injectedFallback()) opts.push(option('> BROWSER WALLET', showBrowserWallets))
  if (WC_ID) opts.push(option('> WALLETCONNECT', () => void connectWalletConnect()))
  $('wlist').replaceChildren(...opts)
}

/** One wallet: connect straight away. Several: list each by its own name and icon. */
function showBrowserWallets() {
  const list = [...announced.values()]
  if (!list.length) { const p = injectedFallback(); if (p) void connect(p, 'injected', 'injected'); return }
  if (list.length === 1) return void connect(list[0].provider, 'injected', list[0].info.rdns || list[0].info.uuid)
  $('wlist').replaceChildren(...list.map((a) => option(`> ${a.info.name.toUpperCase()}`, () => void connect(a.provider, 'injected', a.info.rdns || a.info.uuid), a.info.icon)))
  ;($('wlist').firstElementChild as HTMLElement | null)?.focus()
}

async function walletConnectProvider(): Promise<Eip1193 & { session?: unknown; connect(): Promise<unknown> }> {
  const { EthereumProvider } = await import('@walletconnect/ethereum-provider')
  return (await EthereumProvider.init({
    projectId: WC_ID!,
    chains: [1],
    showQrModal: true,
    metadata: { name: 'XNOUNS', description: 'XNOUNS', url: location.origin, icons: [`${location.origin}/favicon.svg`] },
  })) as unknown as Eip1193 & { session?: unknown; connect(): Promise<unknown> }
}

async function connectWalletConnect() {
  handingOff = true
  closeMenu(false)
  try {
    const p = await walletConnectProvider()
    if (!p.session) await p.connect()
    handingOff = false
    if (!(await connect(p, 'wc', 'wc'))) settle(null)
  } catch (e) {
    handingOff = false
    console.error(e)
    say(isRejection(e) ? '> REJECTED' : '> FAILED. TRY AGAIN', { err: true })
    settle(null)
  }
}

/** Accounts, then Ethereum mainnet (asking the wallet to switch). Silent: no prompts, no messages. */
async function connect(p: Eip1193, kind: Session['kind'], id: string, silent = false): Promise<boolean> {
  const tell = (text: string) => { if (!silent) say(text, { err: true, el: $('wm').hidden ? 'term' : 'wterm' }) }
  try {
    const accounts = (await p.request({ method: silent ? 'eth_accounts' : 'eth_requestAccounts' })) as string[]
    if (!accounts?.length) { tell('> REJECTED'); return false }
    if (!silent && !(await switchToMainnet(p))) { tell('> SWITCH TO ETHEREUM'); return false }
    session = { provider: p, account: accounts[0].toLowerCase() as `0x${string}`, kind, id }
    try { localStorage.setItem(STORE, JSON.stringify({ kind, id })) } catch { /* private mode */ }
    p.on?.('accountsChanged', onAccounts as never)
    p.on?.('disconnect', onDisconnect as never)
    showChip()
    if (!$('wm').hidden) closeMenu(false)
    settle(session)
    return true
  } catch (e) {
    if (!silent) console.error(e)
    tell(isRejection(e) ? '> REJECTED' : '> FAILED. TRY AGAIN')
    return false
  }
}

export async function switchToMainnet(p: Eip1193): Promise<boolean> {
  try {
    if (Number(await p.request({ method: 'eth_chainId' })) === 1) return true
    await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x1' }] })
    return Number(await p.request({ method: 'eth_chainId' })) === 1
  } catch {
    return false
  }
}

function onAccounts(accounts: string[]) {
  if (!session) return
  if (!accounts?.length) return void forget()
  session.account = accounts[0].toLowerCase() as `0x${string}`
  showChip()
}
const onDisconnect = () => forget()

function showChip() {
  const chip = $('wchip')
  chip.textContent = session ? `${short(session.account, 2, 2)} ×` : ''
  chip.hidden = !session
}

async function disconnect() {
  const s = session
  forget()
  if (s?.kind === 'wc') await s.provider.disconnect?.().catch(() => {})
  else await s?.provider.request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] }).catch(() => {})
}

function forget() {
  session?.provider.removeListener?.('accountsChanged', onAccounts as never)
  session?.provider.removeListener?.('disconnect', onDisconnect as never)
  session = null
  try { localStorage.removeItem(STORE) } catch { /* private mode */ }
  showChip()
}

/** Back on a later visit: reconnect without a prompt if the wallet still allows this site. */
async function reconnect() {
  let saved: { kind: Session['kind']; id: string } | null = null
  try { saved = JSON.parse(localStorage.getItem(STORE) || 'null') } catch { /* ignore */ }
  if (!saved) return
  if (saved.kind === 'wc') {
    if (!WC_ID) return
    try { const p = await walletConnectProvider(); if (p.session) await connect(p, 'wc', 'wc', true) } catch (e) { console.error(e) }
    return
  }
  const deadline = Date.now() + 800 // wallets announce right after load
  while (!announced.has(saved.id) && saved.id !== 'injected' && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100))
  const p = announced.get(saved.id)?.provider ?? (saved.id === 'injected' ? injectedFallback() : undefined)
  if (p) await connect(p, 'injected', saved.id, true)
}

export function isRejection(e: unknown): boolean {
  const err = e as { code?: number; cause?: { code?: number }; name?: string; message?: string } | null
  return err?.code === 4001 || err?.cause?.code === 4001 || err?.name === 'UserRejectedRequestError' || /user rejected|rejected the request|denied/i.test(err?.message ?? '')
}
