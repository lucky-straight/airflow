// Names and passwords, so that somebody can open their identity on another device.
// The relay never sees the password or the identity: it keeps the identity in a box that only the password opens,
// and a proof that the device asking for the box knows that password. Both are made on the device, see docs/security.md.
import { createHmac, randomBytes, randomInt } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import { fail, ident, RelayError, same, sha, str, type Client, type Msg } from './common.ts'

export interface GitHubApp { id: string; secret: string; /** Only tests change these. */ web?: string; api?: string }
interface Row { user: string; name: string | null; salt: string | null; cost: string | null; proof: string | null; box: string | null; github: string | null; login: string | null }
/** Somebody on their way through GitHub, and then perhaps waiting for one of their devices to let them in. */
interface Ticket { id: string; secret: string; code: string; confirm: string; at: number; github: { id: string; login: string } | null; sure: boolean; ask: string | null; answer: string | null; /** It started in the web app, and goes back there. */ web: boolean }

const NAME = /^[a-z0-9][a-z0-9._-]{2,31}$/
const TEN = 10 * 60_000
export const nameOf = (v: unknown): string => { const n = str(v, 80, 'name').trim().toLowerCase(); return NAME.test(n) ? n : fail('names have 3 to 32 letters, numbers, dots or dashes') }

export function accounts(o: {
  db: DatabaseSync; meta: (key: string, make: () => string) => string; tx: <T>(fn: () => T) => T; origin: string; /** Where the web app is. */ app?: string; github?: GitHubApp; toUser: (user: string, m: unknown) => void
}): { ops: Record<string, (c: Client, m: Msg) => unknown>; http: (req: IncomingMessage, res: ServerResponse, url: URL, ip: string) => Promise<boolean>; of: (user: string) => { name: string | null; github: string | null }; /** Devices that are still waiting for a yes of this person. */ asks: (user: string) => unknown[]; stop: () => void } {
  const { db } = o
  db.exec(`CREATE TABLE IF NOT EXISTS accounts(user TEXT PRIMARY KEY, name TEXT UNIQUE, salt TEXT, cost TEXT, proof TEXT, box TEXT, github TEXT UNIQUE, login TEXT) STRICT`)
  const byUser = db.prepare('SELECT * FROM accounts WHERE user = ?'), byName = db.prepare('SELECT * FROM accounts WHERE name = ?'), byGithub = db.prepare('SELECT * FROM accounts WHERE github = ?')
  const secret = o.meta('names', () => randomBytes(32).toString('base64url'))
  const tickets = new Map<string, Ticket>(), tries = new Map<string, { n: number; until: number }>()
  /** Counts something, and says no when it happens too often. */
  const slow = (key: string, max: number, ms = TEN): void => {
    const now = Date.now(), t = tries.get(key)
    if (!t || t.until < now) { tries.set(key, { n: 1, until: now + ms }); return }
    if (++t.n > max) fail('too many tries. Wait a few minutes')
  }
  const sweep = setInterval(() => {
    const now = Date.now()
    for (const [k, t] of tries) if (t.until < now) tries.delete(k)
    for (const [k, t] of tickets) if (now - t.at > TEN) tickets.delete(k)
  }, 60_000)
  sweep.unref()
  const of = (user: string): { name: string | null; github: string | null } => { const r = byUser.get(user) as Row | undefined; return { name: r?.name ?? null, github: r?.login ?? null } }
  const ticket = (m: Msg): Ticket => { const t = tickets.get(str(m.id, 64, 'ticket')); return t && Date.now() - t.at < TEN && same(t.secret, str(m.secret, 64, 'ticket')) ? t : fail('this sign-in is over. Start again') }

  const release = (r: Row): void => { db.prepare(r.name ? 'UPDATE accounts SET github = NULL, login = NULL WHERE user = ?' : 'DELETE FROM accounts WHERE user = ?').run(r.user) }
  const ops: Record<string, (c: Client, m: Msg) => unknown> = {
    'account.set': (c, m) => {
      const name = nameOf(m.name), other = byName.get(name) as Row | undefined
      slow('set|' + c.user, 20)
      if (other && other.user !== c.user) fail('that name is taken')
      db.prepare(`INSERT INTO accounts(user, name, salt, cost, proof, box) VALUES(?, ?, ?, ?, ?, ?) ON CONFLICT(user) DO UPDATE SET name = excluded.name, salt = excluded.salt, cost = excluded.cost, proof = excluded.proof, box = excluded.box`)
        .run(c.user, name, ident(m.salt, 'salt'), str(m.cost, 60, 'cost'), sha(str(m.proof, 64, 'proof')), str(m.box, 2000, 'box'))
      o.toUser(c.user, { t: 'account', ...of(c.user) })
      return of(c.user)
    },
    'account.github': (c, m) => {
      if (m.off === true) {
        const mine = byUser.get(c.user) as Row | undefined
        if (mine) release(mine)
      } else {
        const t = ticket(m), g = t.sure && t.github ? t.github : fail('GitHub has not said yes yet'), other = byGithub.get(g.id) as Row | undefined
        if (other && other.user !== c.user && m.move !== true) fail('this GitHub account already opens another Airflow')
        o.tx(() => {
          // Whoever comes back from GitHub has shown that the account is theirs, so they may also say which Airflow it opens.
          if (other && other.user !== c.user) release(other)
          db.prepare('INSERT INTO accounts(user, github, login) VALUES(?, ?, ?) ON CONFLICT(user) DO UPDATE SET github = excluded.github, login = excluded.login').run(c.user, g.id, g.login)
        })
        if (other && other.user !== c.user) o.toUser(other.user, { t: 'account', ...of(other.user) })
        tickets.delete(m.id as string)
      }
      o.toUser(c.user, { t: 'account', ...of(c.user) })
      return of(c.user)
    },
    // One of your devices says yes to a new one, and hands it the identity in a box made for it alone.
    'account.answer': (c, m) => {
      const t = tickets.get(str(m.ask, 64, 'request'))
      if (!t?.ask || !t.github || (byGithub.get(t.github.id) as Row | undefined)?.user !== c.user) return fail('that request is over')
      t.answer = m.sealed === null ? 'no' : str(m.sealed, 2000, 'box')
      o.toUser(c.user, { t: 'asked', ask: m.ask })
      return {}
    }
  }

  const json = (res: ServerResponse, body: unknown): boolean => { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body)); return true }
  const page = (res: ServerResponse, title: string, body: string, code = 200): boolean => {
    res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'" })
    res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:#f4f3f0;color:#1f1e1c}main{max-width:380px;padding:24px;text-align:center}h1{font-size:24px;margin:0 0 8px}b{display:block;font-size:32px;letter-spacing:.12em;margin:18px 0}button{font:inherit;font-weight:600;padding:12px 22px;border:0;border-radius:10px;background:#c94f08;color:#fff;cursor:pointer}p{color:#55534e;margin:0 0 16px}@media(prefers-color-scheme:dark){body{background:#1b1b1a;color:#f0efec}p{color:#bab8b2}}</style><main><h1>${title}</h1>${body}</main></html>`)
    return true
  }
  async function body(req: IncomingMessage): Promise<string> {
    let text = ''
    for await (const p of req) { text += String(p); if (text.length > 10_000) fail('too much') }
    return text
  }
  const gh = o.github && { web: 'https://github.com', api: 'https://api.github.com', ...o.github }

  async function http(req: IncomingMessage, res: ServerResponse, url: URL, ip: string): Promise<boolean> {
    const path = url.pathname
    if (path === '/github/back' && req.method === 'GET') {
      const t = tickets.get(url.searchParams.get('state') ?? ''), code = url.searchParams.get('code')
      const home = (end: string): boolean => { res.writeHead(302, { location: `${o.app}/#github/${t!.id}/${end}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end(); return true }
      if (t?.web && !t.github && !code) return home('no')
      if (!gh || !t || t.github || !code) return page(res, 'That did not work', '<p>Go back to Airflow and start again.</p>', 400)
      const got = (await (await fetch(`${gh.web}/login/oauth/access_token`, { method: 'POST', signal: AbortSignal.timeout(15_000), headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify({ client_id: gh.id, client_secret: gh.secret, code, redirect_uri: `${o.origin}/github/back` }) })).json()) as { access_token?: string }
      const who = got.access_token ? ((await (await fetch(`${gh.api}/user`, { signal: AbortSignal.timeout(15_000), headers: { authorization: `Bearer ${got.access_token}`, 'user-agent': 'airflow-relay' } })).json()) as { id?: number; login?: string }) : {}
      if (!who.id || !/^[A-Za-z0-9-]{1,39}$/.test(who.login ?? '')) return t.web ? home('no') : page(res, 'That did not work', '<p>GitHub did not confirm who you are. Go back to Airflow and start again.</p>', 400)
      t.github = { id: String(who.id), login: who.login! }
      // Back to the web app, with a word that only this browser gets. It counts together with the secret that the app kept,
      // so a sign-in that somebody else started, and that you were tricked into approving, stays closed for them.
      if (t.web) return home(t.confirm)
      // Somebody could send you their own sign-in link. The code shows whether it was you who started.
      return page(res, `Hello, ${who.login}`, `<p>Is this the code you see in Airflow?</p><b>${t.code}</b><form method="post" action="/github/yes"><input type="hidden" name="state" value="${t.id}"><input type="hidden" name="confirm" value="${t.confirm}"><button>Yes, that is me</button></form><p style="margin-top:18px">If you did not start this from Airflow, close this page.</p>`)
    }
    if (req.method !== 'POST') return false
    if (path === '/github/yes') {
      const f = new URLSearchParams(await body(req)), t = tickets.get(f.get('state') ?? '')
      if (!t?.github || !same(t.confirm, f.get('confirm') ?? '')) return page(res, 'That did not work', '<p>Go back to Airflow and start again.</p>', 400)
      t.sure = true
      return page(res, 'You are in', '<p>Go back to Airflow. You can close this page.</p>')
    }
    if (!path.startsWith('/account/')) return false
    const what = path.slice(9)
    let m: Msg
    try { m = JSON.parse(await body(req)) as Msg; if (!m || typeof m !== 'object') throw new Error() } catch (e) { if (e instanceof RelayError) throw e; return fail('bad request') }
    if (what === 'salt') {
      slow('salt|' + ip, 60)
      const name = nameOf(m.name), r = byName.get(name) as Row | undefined
      // A name that nobody has gets an answer that looks the same.
      return json(res, r ? { salt: r.salt, cost: r.cost } : { salt: createHmac('sha256', secret).update(name).digest('base64url').slice(0, 22), cost: 'argon2id:65536:2:1' })
    }
    if (what === 'open') {
      const name = nameOf(m.name)
      slow('open|' + ip, 30); slow('open|' + name, 30, 60 * 60_000)
      const r = byName.get(name) as Row | undefined
      if (!same(r?.proof ?? sha('nobody'), sha(str(m.proof, 64, 'proof'))) || !r) return fail('wrong name or password')
      tries.delete('open|' + name)
      return json(res, { box: r.box, user: r.user })
    }
    if (what === 'free') { slow('free|' + ip, 120); return json(res, { free: !byName.get(nameOf(m.name)) }) }
    if (what === 'github') {
      if (m.look === true) return json(res, { on: !!gh })
      if (!gh) return fail('signing in with GitHub is not set up on this relay')
      slow('github|' + ip, 20)
      const id = randomBytes(24).toString('base64url'), t: Ticket = { id, secret: randomBytes(32).toString('base64url'), code: String(randomInt(1000, 10_000)) + '-' + String(randomInt(1000, 10_000)), confirm: randomBytes(24).toString('base64url'), at: Date.now(), github: null, sure: false, ask: null, answer: null, web: m.web === true && !!o.app }
      tickets.set(id, t)
      return json(res, { id, secret: t.secret, code: t.code, direct: t.web, url: `${gh.web}/login/oauth/authorize?${new URLSearchParams({ client_id: gh.id, redirect_uri: `${o.origin}/github/back`, state: id, scope: '' })}` })
    }
    if (what === 'github/look') {
      const t = ticket(m)
      if (t.web && t.github && !t.sure && typeof m.confirm === 'string' && same(t.confirm, m.confirm)) t.sure = true
      const r = t.sure && t.github ? (byGithub.get(t.github.id) as Row | undefined) : undefined
      return json(res, { sure: t.sure, login: t.sure ? t.github!.login : null, user: r?.user ?? null, answer: t.answer })
    }
    if (what === 'github/ask') {
      const t = ticket(m), r = t.sure && t.github ? (byGithub.get(t.github.id) as Row | undefined) : undefined
      if (!r) return fail('there is no account for this GitHub user yet')
      t.ask = ident(m.boxKey, 'box key'); t.answer = null
      o.toUser(r.user, { t: 'ask', ask: m.id, boxKey: t.ask })
      return json(res, {})
    }
    return false
  }
  const asks = (user: string): unknown[] => { const g = (byUser.get(user) as Row | undefined)?.github; return g ? [...tickets].filter(([, t]) => t.ask && !t.answer && t.github?.id === g && Date.now() - t.at < TEN).map(([id, t]) => ({ t: 'ask', ask: id, boxKey: t.ask })) : [] }
  return { ops, http, of, asks, stop: () => clearInterval(sweep) }
}
