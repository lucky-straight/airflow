// Wakes up the browser of somebody who is not looking. The notice is empty: the push services of Apple, Google,
// Mozilla and Microsoft learn that something arrived for a browser, not what or from whom.
import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Client } from './common.ts'

/** The only places we ever call. An address comes from a browser, so it could be anything. */
const SERVICES = /^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)\//
const b64 = (v: unknown): string => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url')

export function pusher(db: DatabaseSync, meta: (key: string, make: () => string) => string, contact: string): { key: string; add: (user: string, endpoint: string) => void; drop: (user: string, endpoint: string) => void; wake: (users: string[], clients: Map<string, Set<Client>>) => void } {
  db.exec('CREATE TABLE IF NOT EXISTS push(endpoint TEXT PRIMARY KEY, user TEXT NOT NULL) STRICT; CREATE INDEX IF NOT EXISTS push_user ON push(user);')
  const jwk = JSON.parse(meta('vapid', () => JSON.stringify(generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' })))) as { x: string; y: string }
  const secret = createPrivateKey({ key: jwk as never, format: 'jwk' })
  const key = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url')
  const find = db.prepare('SELECT endpoint FROM push WHERE user = ?'), forget = db.prepare('DELETE FROM push WHERE endpoint = ?')
  const last = new Map<string, number>()
  const call = async (endpoint: string): Promise<void> => {
    const text = `${b64({ typ: 'JWT', alg: 'ES256' })}.${b64({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contact })}`
    const jwt = `${text}.${sign('sha256', Buffer.from(text), { key: secret, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
    const r = await fetch(endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000), headers: { ttl: '86400', urgency: 'high', topic: 'airflow', authorization: `vapid t=${jwt}, k=${key}` } })
    if (r.status === 404 || r.status === 410) forget.run(endpoint)
    await r.body?.cancel()
  }
  return {
    key,
    add: (user, endpoint) => {
      if (!SERVICES.test(endpoint)) return
      db.prepare('INSERT INTO push VALUES(?, ?) ON CONFLICT DO UPDATE SET user = excluded.user').run(endpoint, user)
      // Old browsers of the same person make room.
      db.prepare('DELETE FROM push WHERE user = ? AND rowid NOT IN (SELECT rowid FROM push WHERE user = ? ORDER BY rowid DESC LIMIT 10)').run(user, user)
    },
    drop: (user, endpoint) => { db.prepare('DELETE FROM push WHERE endpoint = ? AND user = ?').run(endpoint, user) },
    wake: (users, clients) => {
      const now = Date.now()
      if (last.size > 10_000) for (const [k, at] of last) if (now - at > 5000) last.delete(k)
      for (const user of users) for (const { endpoint } of find.all(user) as { endpoint: string }[]) {
        // Whoever has the page open hears it from the page.
        if (now - (last.get(endpoint) ?? 0) < 5000 || [...(clients.get(user) ?? [])].some((c) => c.push === endpoint)) continue
        last.set(endpoint, now)
        void call(endpoint).catch(() => {})
      }
    }
  }
}
