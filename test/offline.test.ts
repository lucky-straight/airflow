import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import { test } from 'node:test'
import { newKey } from '../src/main/crypto.ts'
import { Engine } from '../src/main/engine.ts'
import { Files } from '../src/main/log.ts'
import { bellSchema, hushed, joinMarks, noMarks } from '../src/shared/bell.ts'
import { Vault } from '../src/main/vault.ts'
import { channelOf, plain, say, team, tmp, until, world } from './helpers.ts'

const texts = (e: Engine, id: string): string[] => e.space(id).state.messages.map((m) => m.text)
const alone = (dir: string, port: number, more = {}): Engine => { const v = new Vault(dir, plain); if (!v.data) v.create({ seed: newKey(), name: 'Ann', avatar: null, relay: `ws://127.0.0.1:${port}`, fresh: true, ...more }); return new Engine(v, new Files(dir)) }

test('a new person has a place at once, without any server, and it moves to the relay with its history and files', async () => {
  const w = await world(), dir = tmp()
  try {
    let a = alone(dir, w.port, { cloud: false }); a.start()
    const home = await until(() => [...a.spaces.values()].find((s) => Object.keys(s.state.channels).length === 2), 'home')
    assert.equal(home.local, true)
    for (let i = 0; i < 30; i++) await say(a, home.id, 'note ' + i)
    const ref = await a.upload(home.id, 'x.txt', 'text/plain', new TextEncoder().encode('kept'))
    assert.equal(new TextDecoder().decode(await a.download(ref)), 'kept')
    await assert.rejects(a.createInvite(home.id, 1, 1), /only on your computer/)
    a.stop(); a = alone(dir, w.port); a.start(); assert.equal(texts(a, home.id).length, 30, 'it is still there after a restart')
    // The person signs in.
    a.data.cloud = true; a.relay.connect()
    await until(() => !a.space(home.id).local && !a.data.spaces[home.id].files?.length, 'moved')
    await say(a, home.id, 'from the relay')
    // Another device of the same person finds everything.
    const dir2 = tmp(), v2 = new Vault(dir2, plain); v2.create({ seed: a.data.seed, name: '', avatar: null, relay: a.data.relay })
    const phone = new Engine(v2, new Files(dir2)); phone.start()
    await until(() => phone.spaces.get(home.id)?.state.messages.length === 31, 'on the phone')
    assert.deepEqual(texts(phone, home.id), texts(a, home.id)); assert.equal(new TextDecoder().decode(await phone.download(ref)), 'kept')
    assert.equal(phone.spaces.size, 1, 'and no second home')
    // The order of the Spaces follows the person.
    a.orderSpaces(['b', home.id]); await until(() => phone.data.order?.[0] === 'b', 'the order'); assert.deepEqual(phone.data.order, ['b', home.id])
    const bob = await w.user('Bob'); await bob.openLink(await a.createInvite(home.id, 1, 1)); assert.equal(texts(bob, home.id).at(-1), 'from the relay')
    a.stop(); phone.stop(); setTimeout(() => rmSync(dir2, { recursive: true }), 50)
  } finally { await w.close(); rmSync(dir, { recursive: true, force: true }) }
})

test('what is written without a connection is shown at once, waits, and lands once after what others wrote', async () => {
  const w = await world()
  try {
    const dir = tmp(), a = await w.user('Ann', dir), b = await w.user('Bob'), id = await team(a, b)
    await say(a, id, 'one'); await until(() => texts(b, id).length === 1, 'one')
    b.stop()
    const marks: number[] = []; b.on('waiting', (_, ids: string[]) => marks.push(ids.length))
    const later = await say(b, id, 'from the train'); await say(b, id, 'still on the train')
    assert.deepEqual(texts(b, id), ['one', 'from the train', 'still on the train'])
    await b.publish(id, { type: 'message.react', target: later, emoji: '🚀' })
    await assert.rejects(b.publish(id, { type: 'member.leave' }), /offline/)
    await say(a, id, 'meanwhile')
    b.relay.connect()
    const want = ['one', 'meanwhile', 'from the train', 'still on the train']
    await until(() => !b.space(id).pending.length && texts(a, id).length === 4 && !!a.space(id).state.index.get(later)?.reactions['🚀'], 'sent')
    assert.deepEqual([texts(a, id), texts(b, id)], [want, want])
    assert.deepEqual(b.space(id).state.messages.map((m) => m.seq), a.space(id).state.messages.map((m) => m.seq), 'the same places for everybody')
    assert.equal(Math.max(...marks), 3, 'each one has its mark'); assert.equal(marks.at(-1), 0, 'and loses it')
    assert.deepEqual(a.space(id).state.index.get(later)!.reactions, { '🚀': [b.me.id] })
  } finally { await w.close() }
})

test('unsent messages survive a restart, and one that is not allowed any more goes away', async () => {
  const w = await world()
  try {
    const dir = tmp(), a = await w.user('Ann'), b = await w.user('Bob', dir), id = await team(a, b)
    b.stop(); await say(b, id, 'kept')
    const again = await w.user('Bob', dir)
    await until(() => texts(a, id).includes('kept'), 'sent after a restart')
    again.stop(); await say(again, id, 'too late')
    const extra = await a.publish(id, { type: 'channel.create', name: 'other', topic: '' }); assert.ok(extra)
    await a.publish(id, { type: 'channel.update', channel: channelOf(a, id), archived: true })
    again.relay.connect()
    await until(() => !again.space(id).pending.length, 'given up')
    assert.deepEqual([texts(a, id), texts(again, id)], [['kept'], ['kept']])
  } finally { await w.close() }
})

test('devices of one person share what they read, their name, and can talk to each other', async () => {
  const w = await world()
  try {
    const a = await w.user('Ann'), dir = tmp(), v = new Vault(dir, plain); v.create({ seed: a.data.seed, name: '', avatar: null, relay: a.data.relay }); const phone = await w.user('', dir)
    const b = await w.user('Bob'), id = await team(a, b); await say(b, id, 'hi'); await until(() => phone.spaces.get(id)?.state.messages.length, 'phone')
    const ch = channelOf(a, id); a.markRead(id, ch); await until(() => phone.data.spaces[id].read[ch] === a.space(id).state.seq, 'read there too')
    await a.updateProfile('Anna', null); await until(() => phone.data.name === 'Anna', 'name')
    const heard = new Promise((r) => phone.once('self', r)); assert.equal(await a.tell({ hello: 1 }), 1); assert.deepEqual(await heard, { hello: 1 })
    assert.equal(await b.tell('nobody'), 0)
  } finally { await w.close() }
})
test('a new device starts from what was read elsewhere, and the bell is the same everywhere', async () => {
  const w = await world()
  try {
    const a = await w.user('Ann'), b = await w.user('Bob'), id = await team(a, b); await say(b, id, 'hi'); await until(() => a.space(id).state.messages.length, 'the message')
    const ch = channelOf(a, id), seq = a.space(id).state.seq; a.markRead(id, ch); a.noteBell({ seen: { [id]: seq }, hush: { [id]: [[seq, seq]] } }); await new Promise((r) => setTimeout(r, 700))
    // It hears what was read together with the list of its Spaces, before it has opened any of them.
    const dir = tmp(), v = new Vault(dir, plain); v.create({ seed: a.data.seed, name: '', avatar: null, relay: a.data.relay }); const web = await w.user('', dir)
    await until(() => web.spaces.get(id)?.state.messages.length, 'the web'); assert.equal(web.data.spaces[id].read[ch], seq); assert.equal(web.data.bell?.seen[id], seq)
    // Both say something at the same time, and nothing gets lost.
    web.noteBell({ hush: { [id]: [[seq + 1, seq + 3]] } }); a.noteBell({ done: { [id]: 4 }, seen: { [id]: seq + 9 } })
    await until(() => [a, web].every((e) => e.data.bell?.done[id] === 4 && e.data.bell.hush[id].length === 1 && e.data.bell.hush[id][0][1] === seq + 3 && e.data.bell.seen[id] === seq + 9), 'the same on both')
  } finally { await w.close() }
})
test('marks of the bell join in any order, and stay small', () => {
  const m = joinMarks(joinMarks(noMarks(), { hush: { s: [[5, 6], [9, 9]] } }), { hush: { s: [[7, 8]] } })
  assert.deepEqual(m.hush.s, [[5, 9]]); assert.deepEqual([4, 5, 9, 10].map((n) => hushed(m, 's', n)), [false, true, true, false]); assert.equal(hushed(m, 'other', 5), false)
  const many = joinMarks(noMarks(), { hush: { s: Array.from({ length: 300 }, (_, i): [number, number] => [i * 3, i * 3]) } }).hush.s
  assert.equal(many.length, 100); assert.equal(many.at(-1)![0], 897)
  assert.ok(!bellSchema.safeParse({ hush: { s: [['x', 1]] } }).success)
})
