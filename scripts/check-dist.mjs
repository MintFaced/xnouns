// Fails the build if the Alchemy key, or any Alchemy RPC URL, reached dist/.
// Reads ALCHEMY_API_KEY from the environment or .env.local and never prints it.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'

let key = process.env.ALCHEMY_API_KEY || ''
for (const f of ['.env.local', '.env.development.local', '.env.production.local']) {
  if (key || !existsSync(f)) continue
  const m = readFileSync(f, 'utf8').match(/^ALCHEMY_API_KEY\s*=\s*["']?([^"'\s]+)/m)
  if (m) key = m[1]
}
const needles = ['alchemy.com/v2/']
if (key.length >= 8) needles.push(key.slice(0, 8))

const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p] })
const hits = []
for (const f of walk('dist')) {
  const text = readFileSync(f).toString('latin1')
  needles.forEach((n, i) => { if (text.includes(n)) hits.push(`${f}: ${i === 0 ? 'alchemy.com/v2/' : 'ALCHEMY_API_KEY prefix'}`) })
}
if (hits.length) { console.error('check-dist FAILED\n' + hits.join('\n')); process.exit(1) }
console.log(`check-dist ok (${key.length >= 8 ? 'key prefix and ' : 'no key in env, so only '}alchemy.com/v2/ checked)`)
