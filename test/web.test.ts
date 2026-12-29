import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { test } from 'node:test'
import * as node from '../src/main/crypto.ts'
import * as web from '../src/web/crypto.ts'
import { askDevices, answerDevice, logIn, lookGitHub, setPassword, shortCode, startGitHub, takeAnswer } from '../src/main/account.ts'
import { placeIn } from '../src/web/place.ts'
import { Drawer } from '../src/web/shelf.ts'
import { startRelay } from '../relay/server.ts'
import { Engine } from '../src/main/engine.ts'
import { Files } from '../src/main/log.ts'
import { Vault } from '../src/main/vault.ts'
import { freePort, plain, tmp, until, world } from './helpers.ts'

test('the browser and the computer open what the other one closes', async () => {
  for (const n of [0, 1, 2, 3, 31, 32, 33, 1000]) { const b = new Uint8Array(n).map((_, i) => i * 7); assert.equal(web.b64(b), node.b64(b)); assert.deepEqual([...web.unb64(node.b64(b))], [...b]) }
  const seed = node.newKey(), a = node.identity(seed), b = web.identity(seed), ctx = 'x|y'
  assert.deepEqual([a.id, a.boxKey, a.sign('ciao è')], [b.id, b.boxKey, b.sign('ciao è')])
  for (const [from, to] of [[node, web], [web, node]] as const) {
    const me = from === node ? a : b, other = to === node ? a : b
    assert.equal(other.open(from.seal(me.boxKey, 'secret', ctx), ctx), 'secret'); assert.equal(other.unlock(me.lock('mine', ctx), ctx), 'mine')
    const key = from.newKey(), body = { type: 'member.leave' }, data = from.sealEvent(key, me, 'space', 1, { id: from.newId(), ts: 1, body })
    assert.deepEqual(to.openEvent(key, 'space', 1, 3, data).body, body)
    assert.throws(() => to.openEvent(key, 'space', 2, 3, data)); assert.throws(() => to.openEvent(key, 'other', 1, 3, data))
    assert.equal(to.checkBoxKey(me.id, me.boxKey, from.signBoxKey(me)), true); assert.equal(to.verify(me.id, 'b', me.sign('a')), false)
    assert.equal(to.inviteKeys(key).proof, from.inviteKeys(key).proof); assert.equal(to.keyHash(key), from.keyHash(key)); assert.equal(to.safetyNumber(a.id, key), from.safetyNumber(a.id, key))
  }
})
test('many events at once: the good ones open, a forged one does not', async () => {
  const key = node.newKey(), a = node.identity(node.newKey()), list = Array.from({ length: 50 }, (_, i) => ({ epoch: 1, data: node.sealEvent(key, a, 's', 1, { id: node.newId(), ts: i + 1, body: { type: 'member.leave' } }) }))
  const forged = node.encrypt(node.unb64(key), JSON.stringify({ a: a.id, s: a.sign('else'), b: '{}' }), 'airflow/event/v1|s|1'); list.push({ epoch: 1, data: forged })
  await web.prepare('s', list, [key])
  assert.deepEqual(list.slice(0, 50).map((e, i) => web.openEvent(key, 's', 1, i, e.data).ts), Array.from({ length: 50 }, (_, i) => i + 1))
  assert.throws(() => web.openEvent(key, 's', 1, 51, forged), /signature/)
})
test('a name and a password open the same identity elsewhere, and the relay learns neither', async () => {
  const w = await world()
  try {
    const a = await w.user('Ann'), b = await w.user('Bob'), http = a.relay.httpUrl
    await assert.rejects(setPassword(a, 'ann', 'short'), /10 characters/)
    await setPassword(a, ' Ann ', 'correct horse battery'); await until(() => a.data.account?.name === 'ann', 'told')
    assert.equal(await logIn(http, 'ANN', 'correct horse battery'), a.data.seed)
    await assert.rejects(logIn(http, 'ann', 'correct horse batterx'), /wrong name or password/); await assert.rejects(logIn(http, 'nobody', 'correct horse battery'), /wrong name or password/)
    await assert.rejects(setPassword(b, 'ann', 'another long one'), /taken/)
    await setPassword(a, 'ann', 'a brand new password'); await assert.rejects(logIn(http, 'ann', 'correct horse battery'), /wrong/); assert.equal(await logIn(http, 'ann', 'a brand new password'), a.data.seed)
    // Everything goes, and the name is free again.
    const home = [...a.spaces.keys()][0]; assert.ok(home)
    await a.relay.request('erase', {}); await setPassword(b, 'ann', 'another long one')
  } finally { await w.close() }
})
test('through GitHub: one of your devices lets the new one in', async () => {
  const gh = createServer((q, r) => { r.setHeader('content-type', 'application/json'); r.end(q.url!.startsWith('/login') ? '{"access_token":"t"}' : '{"id":42,"login":"octo"}') }).listen(0, '127.0.0.1'); await new Promise((r) => gh.once('listening', r))
  const base = `http://127.0.0.1:${(gh.address() as AddressInfo).port}`, relay = await startRelay({ port: 0, dataDir: tmp(), origin: 'ws://x', github: { id: 'i', secret: 's', web: base, api: base } }), http = `http://127.0.0.1:${relay.port}`
  const v = new Vault(tmp(), plain); v.create({ seed: node.newKey(), name: 'Ann', avatar: null, relay: `ws://127.0.0.1:${relay.port}` })
  const relay2 = v.data!.relay, e = new Engine(v, new Files(tmp()))
  // The address that is signed has to be the one of the relay.
  Object.assign(e.relay, { url: relay2 }); await relay.close()
  const again = await startRelay({ port: relay.port, dataDir: tmp(), origin: relay2, github: { id: 'i', secret: 's', web: base, api: base } })
  try {
    e.start(); await until(() => e.relay.status === 'online', 'online')
    const through = async (): Promise<Awaited<ReturnType<typeof startGitHub>>> => {
      const t = await startGitHub(http), page = await (await fetch(`${http}/github/back?state=${t.id}&code=c`)).text()
      assert.ok(page.includes(t.code)); assert.equal((await lookGitHub(http, t)).sure, false, 'not before the person confirms the code')
      const field = (n: string): string => page.match(new RegExp(`name="${n}" value="([^"]+)"`))![1]
      await fetch(`${http}/github/yes`, { method: 'POST', body: new URLSearchParams({ state: field('state'), confirm: field('confirm') }) }); return t
    }
    const first = await through(); assert.deepEqual(await lookGitHub(http, first), { sure: true, login: 'octo', user: null, answer: null })
    await e.relay.request('account.github', { id: first.id, secret: first.secret }); await until(() => e.data.account?.github === 'octo', 'linked')
    const t = await through(), seen = await lookGitHub(http, t), mine = node.newKey(); assert.equal(seen.user, e.me.id)
    const v3 = new Vault(tmp(), plain); v3.create({ seed: e.data.seed, name: 'Ann', avatar: null, relay: relay2 }); const other = new Engine(v3, new Files(tmp()))
    const asked = new Promise<{ ask: string; boxKey: string }>((r) => e.once('ask', r)), code = await askDevices(http, t, mine), q = await asked
    // A device that was off hears the same question when it comes back, and that it was answered elsewhere.
    const late = new Promise<{ ask: string }>((r) => other.once('ask', r)), over = new Promise<string>((r) => other.once('asked', r)); other.start(); assert.equal((await late).ask, q.ask)
    assert.equal(shortCode(q.boxKey), code); await answerDevice(e, q.ask, q.boxKey, true); assert.equal(await over, q.ask); other.stop()
    assert.equal(takeAnswer(t, mine, (await lookGitHub(http, t)).answer!, seen.user!), e.data.seed)
    await assert.rejects(lookGitHub(http, { ...t, secret: 'x'.repeat(43) }), /over/)
  } finally { e.stop(); await again.close(); gh.close() }
})
test('GitHub in the web app: back without a code, and one account moves from an Airflow to another', async () => {
  const gh = createServer((q, r) => { r.setHeader('content-type', 'application/json'); r.end(q.url!.startsWith('/login') ? '{"access_token":"t"}' : '{"id":42,"login":"octo"}') }).listen(0, '127.0.0.1'); await new Promise((r) => gh.once('listening', r))
  const base = `http://127.0.0.1:${(gh.address() as AddressInfo).port}`, port = await freePort(), origin = `ws://127.0.0.1:${port}`, http = `http://127.0.0.1:${port}`
  const relay = await startRelay({ port, dataDir: tmp(), origin, app: 'https://app.test', github: { id: 'i', secret: 's', web: base, api: base } })
  const person = async (name: string): Promise<Engine> => { const v = new Vault(tmp(), plain); v.create({ seed: node.newKey(), name, avatar: null, relay: origin }); const e = new Engine(v, new Files(tmp())); e.start(); await until(() => e.relay.status === 'online', name); return e }
  const ann = await person('Ann'), bob = await person('Bob')
  try {
    const through = async (): Promise<Awaited<ReturnType<typeof startGitHub>>> => {
      const t = await startGitHub(http, true), r = await fetch(`${http}/github/back?state=${t.id}&code=c`, { redirect: 'manual' }), [, id, confirm] = r.headers.get('location')!.match(/^https:\/\/app\.test\/#github\/([\w-]+)\/([\w-]+)$/)!
      assert.deepEqual([r.status, t.direct, id], [302, true, t.id])
      // The secret alone is not enough: whoever started the sign-in must also be the one that GitHub sent back.
      assert.equal((await lookGitHub(http, t)).sure, false); assert.equal((await lookGitHub(http, { ...t, confirm: 'x'.repeat(32) })).sure, false)
      assert.equal((await lookGitHub(http, { ...t, confirm })).sure, true); return t
    }
    const no = await startGitHub(http, true); assert.equal((await fetch(`${http}/github/back?state=${no.id}&error=access_denied`, { redirect: 'manual' })).headers.get('location'), `https://app.test/#github/${no.id}/no`)
    const a = await through(); await ann.relay.request('account.github', { id: a.id, secret: a.secret }); await until(() => ann.data.account?.github === 'octo', 'linked')
    const b = await through(), link = { id: b.id, secret: b.secret }
    await assert.rejects(bob.relay.request('account.github', link), /already opens another/); assert.equal(ann.data.account?.github, 'octo', 'nothing moves without a yes')
    await bob.relay.request('account.github', { ...link, move: true })
    await until(() => bob.data.account?.github === 'octo' && !ann.data.account?.github, 'moved, and both know it')
    assert.equal((await lookGitHub(http, await through())).user, bob.me.id, 'from now on it opens Bob\'s')
  } finally { ann.stop(); bob.stop(); await relay.close(); gh.close() }
})
test('the relay starts as a program of its own', async () => {
  const port = await freePort(), dir = tmp(), p = spawn(process.execPath, [join(import.meta.dirname, '../relay/server.ts')], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dir }, stdio: 'ignore' })
  try {
    let ok = false
    for (const end = Date.now() + 15_000; !ok && Date.now() < end; await new Promise((r) => setTimeout(r, 100))) ok = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.ok, () => false)
    assert.ok(ok)
  } finally { const over = new Promise((r) => p.once('exit', r)); p.kill(); await over; rmSync(dir, { recursive: true, force: true }) }
})
/** As much of the database of a browser as the drawer uses. `blind` counts the times that a stored key cannot be read, like on a phone that is locked. */
function shelfOf(kept: Map<string, unknown>, blind = { n: 0 }): void {
  const answer = (result: unknown): object => { const r: { result: unknown; onsuccess?: () => void } = { result }; setImmediate(() => r.onsuccess?.()); return r }
  const store = {
    get: (k: string) => { const v = kept.get(k); return answer(v instanceof CryptoKey && blind.n-- > 0 ? null : v) }, count: (k: string) => answer(kept.has(k) ? 1 : 0),
    put: (v: unknown, k: string) => { kept.set(k, v); return answer(k) }, getAll: () => answer([])
  }
  Object.assign(globalThis, { indexedDB: { open: () => answer({ transaction: () => ({ objectStore: () => store }) }) }, IDBKeyRange: { bound: () => null } })
}
test('the browser keeps you signed in, also when Safari cannot read its key for a while', async () => {
  const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator')!, be = (userAgent: string): void => { Object.defineProperty(globalThis, 'navigator', { value: { userAgent }, configurable: true }) }
  const CHROME = 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36', PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
  const kept = new Map<string, unknown>(), blind = { n: 0 }, me = { seed: 's', name: 'Ann', avatar: null, relay: 'ws://x' }
  try {
    shelfOf(kept, blind); be(CHROME)
    const first = await Drawer.open(); assert.equal(first.data, null); first.create(me); await first.settled()
    assert.ok(kept.get('lock') instanceof CryptoKey, 'a key that nobody can take out')
    assert.equal((await Drawer.open()).data?.name, 'Ann')
    const lock = kept.get('lock'); blind.n = 2
    be(PHONE); assert.equal((await Drawer.open()).data?.name, 'Ann', 'it waits for the key instead of making another one')
    assert.notEqual(kept.get('lock'), lock); assert.ok(kept.get('lock') instanceof Uint8Array, 'and next time there is nothing that cannot be read')
    blind.n = 99; const again = await Drawer.open(); assert.equal(again.data?.name, 'Ann'); again.data!.name = 'Anna'; again.save(); await again.settled()
    assert.equal((await Drawer.open()).data?.name, 'Anna')
  } finally { Object.defineProperty(globalThis, 'navigator', real) }
})
test('the address of a notice opens only a channel that the person has', () => {
  const [space, other, channel, said] = Array.from({ length: 4 }, () => node.newId()), base = { ts: 1, author: 'a', seq: 1, epoch: 1 }
  const spaces = [
    { id: space, error: null, waiting: [], events: [{ ...base, id: channel, body: { type: 'channel.create' as const, name: 'general', topic: '' } }, { ...base, id: said, body: { type: 'member.leave' as const } }] },
    { id: other, error: null, waiting: [], events: [] }
  ]
  assert.deepEqual(placeIn(`#show/${space}/${channel}`, spaces), { space, channel })
  for (const hash of ['', '#show/', `#show/${space}`, `#show/__proto__/x`, `#show/${space}/__proto__`, `#show/${other}/${channel}`, `#show/${node.newId()}/${channel}`, `#show/${space}/${said}`, `#join/${space}/${channel}`]) assert.equal(placeIn(hash, spaces), null, hash)
})
