// One-time sign-in that lets @xnouns_ authorise your X app (OAuth 2.0 with PKCE), then stores what
// the bot needs. Nothing secret is printed.
//   1. asks for the app's OAuth 2.0 Client ID and Client Secret (typed input hidden)
//   2. prints an authorise link: open it in a private window signed in as @xnouns_, approve
//   3. X sends that window to xnouns.com: copy the page's address; the script reads it off the clipboard
//      (or take a paste) and swaps the code at once, inside its 30-second life
//   4. checks which account it is ($0.010, one user read), then saves X_CLIENT_ID, X_CLIENT_SECRET and
//      a new X_TOKEN_KEY to Vercel (Production, Sensitive) and the sealed tokens to Redis (xn:x:oauth)
// Usage (in your own terminal, it reads what you type):
//   npm run x:auth                                  signs in @xnouns_, callback https://xnouns.com
//   npm run x:auth -- other_handle https://...      another handle or callback URL
import { execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const expected = (process.argv[2] ?? 'xnouns_').replace(/^@/, '').toLowerCase()
const redirectUri = process.argv[3] ?? 'https://xnouns.com'

function ask(question, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    if (hidden) rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(question) }
    rl.question(question, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a.trim()) })
  })
}

/**
 * The redirect address, from whichever comes first: the clipboard (polled with pbpaste, so copying
 * the address bar is enough) or a paste at the prompt. Only an address carrying this sign-in's state counts.
 */
function redirectAddress(state) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    let done = false
    const finish = (v, how) => {
      if (done) return
      done = true
      clearInterval(timer)
      rl.close()
      if (how) process.stdout.write(`\n   (${how})\n`)
      resolve(v.trim())
    }
    const timer = setInterval(() => {
      execFile('pbpaste', { timeout: 2000 }, (err, out) => {
        if (!err && out.includes(`state=${state}`) && /[?&](code|error)=/.test(out)) finish(out, 'got it from the clipboard')
      })
    }, 250)
    rl.question('Waiting for the address (copy it, or paste it here): ', (a) => finish(a))
  })
}

function toVercel(name, value) {
  return new Promise((resolve, reject) => {
    const p = spawn('vercel', ['env', 'add', name, 'production', '--sensitive', '--force', '--cwd', ROOT], { stdio: ['pipe', 'ignore', 'pipe'] })
    let err = ''
    p.stderr.on('data', (d) => { err += d })
    p.on('error', reject)
    p.on('close', (code) => code === 0 ? resolve() : reject(new Error(`vercel env add ${name} failed (${code}): ${err.trim().split('\n').slice(-3).join(' ')}`)))
    p.stdin.end(value)
  })
}

const vite = await createServer({ root: ROOT, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
try {
  const auth = await vite.ssrLoadModule('/lib/xauth.ts')
  const { kv } = await vite.ssrLoadModule('/lib/redis.ts')
  if (!kv()) throw new Error('no Redis credentials in .env.local (run `vercel env pull .env.local` first)')

  console.log(`Sign-in for @${expected}. Callback ${redirectUri} (it must match the app's Callback URI exactly).`)
  console.log('Typed values are hidden and never printed.\n')
  const client = { id: await ask('OAuth 2.0 Client ID: ', true), secret: await ask('OAuth 2.0 Client Secret: ', true) }
  if (!client.id || !client.secret) throw new Error('both the Client ID and the Client Secret are needed')

  const state = randomBytes(16).toString('hex')
  const verifier = auth.pkceVerifier()
  console.log(`\n1. Open this link in a private window, signed in as @${expected}, and click Authorize app:\n\n   ${auth.authorizeUrl(client.id, redirectUri, state, verifier)}\n`)
  console.log('2. X then opens xnouns.com. Copy that page\'s whole address (click the address bar, Cmd-C).')
  console.log('   This script picks it up from the clipboard by itself: the code in it lasts 30 seconds.\n')
  const pasted = await redirectAddress(state)
  let code = pasted
  if (/^https?:\/\//.test(pasted)) {
    const q = new URL(pasted).searchParams
    if (q.get('error')) throw new Error(`X said: ${q.get('error')} ${q.get('error_description') ?? ''}`)
    if (q.get('state') !== state) throw new Error('that address is from a different sign-in (state does not match): run it again')
    code = q.get('code') ?? ''
  }
  if (!code) throw new Error('no code in what was pasted')

  const tokens = await auth.exchangeCode(client, code, verifier, redirectUri)
  const me = await fetch('https://api.x.com/2/users/me', { headers: { authorization: `Bearer ${tokens.access}` } }).then((r) => r.json())
  const user = me?.data?.username
  if (!user) throw new Error(`signed in, but X would not say who: ${JSON.stringify(me).slice(0, 200)}`)
  console.log(`\nSigned in as @${user}. Granted: ${tokens.scope}. Refresh token: ${tokens.refresh ? 'yes' : 'NO'}.`)
  if (!tokens.refresh) throw new Error('X gave no refresh token (offline.access missing), so the bot would stop after 2 hours. Nothing saved.')
  for (const need of ['tweet.write', 'media']) if (!tokens.scope.split(' ').some((s) => s === need || (need === 'media' && s === 'media.write'))) throw new Error(`the sign-in lacks ${need}: check the app is Read and write. Nothing saved.`)
  if (user.toLowerCase() !== expected) {
    const go = await ask(`That is not @${expected}. Save it anyway? (y/N) `)
    if (!/^y/i.test(go)) { console.log('Nothing saved. Run it again and sign in as the right account.'); process.exitCode = 1 }
  }

  if (!process.exitCode) {
    const sealKey = auth.newSealKey()
    for (const [name, value] of Object.entries({ X_CLIENT_ID: client.id, X_CLIENT_SECRET: client.secret, X_TOKEN_KEY: sealKey })) {
      await toVercel(name, value)
      console.log(`  saved ${name} (Vercel, Production, Sensitive)`)
    }
    await kv().set('xn:x:oauth', { v: auth.seal({ ...tokens, user }, sealKey) })
    console.log('  saved the tokens, sealed, to Redis (xn:x:oauth)')
    console.log(`\nDone. The bot signs as @${user}; X_TOKEN_KEY only takes effect on the next deploy. Nothing posts until X_POSTING=live.`)
  }
} catch (e) {
  console.error(`\n${e.message}`)
  process.exitCode = 1
} finally {
  await vite.close()
}
