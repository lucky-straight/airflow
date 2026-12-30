import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { Agenda, nextOf, notesFile, setTimer } from '../src/main/agenda.ts'
import type { Engine } from '../src/main/engine.ts'
import { eager } from '../src/main/connect.ts'
import { GitHub } from '../src/main/github.ts'
import { HarnessHost } from '../src/main/harness-host.ts'
import { Monitor } from '../src/main/monitor.ts'
import type { LocalHarness } from '../src/main/keep.ts'
import { channelOf, config, say, team, tmp, until, world } from './helpers.ts'

let w: Awaited<ReturnType<typeof world>>, ann: Engine, id: string, h: LocalHarness, monitor: Monitor, host: HarnessHost, port: number
const folder = tmp(), MIN = 60_000
const call = async (tool: string, args: object = {}): Promise<any> => { const r = await fetch(`http://127.0.0.1:${port}/api/${tool}`, { method: 'POST', body: JSON.stringify(args), headers: { authorization: `Bearer ${h.token}` } }); const b = await r.json() as any; if (!r.ok) throw new Error(b.error); return b }
const quiet = { waiting: () => false, state: () => 'listening', open: () => {} }

before(async () => {
  w = await world(); ann = await w.user('Ann'); id = await team(ann)
  h = ann.createHarness('claude', 'claude-code', null); await ann.attach(id, h.id, config('claude'))
  monitor = new Monitor(ann); host = new HarnessHost(ann, monitor, new GitHub(ann.vault), folder); port = await host.listen(0)
})
after(async () => { monitor.stop(); host.close(); await w.close() })

test('when a timer goes off next', () => {
  const at = (s: string): number => new Date(s).getTime(), t0 = at('2026-12-28T10:00:00')
  assert.equal(nextOf({ next: t0 }, t0), null)
  // Missed ones do not pile up, and the rhythm stays the same.
  assert.equal(nextOf({ next: t0, every: 30 }, t0 + 95 * MIN), t0 + 120 * MIN)
  assert.equal(nextOf({ next: 0, daily: '09:00' }, t0), at('2026-12-29T09:00:00'))
  assert.equal(nextOf({ next: 0, daily: '11:30' }, t0), at('2026-12-28T11:30:00'))
  assert.equal(nextOf({ next: 0, daily: '09:00', days: [5] }, t0), at('2027-01-01T09:00:00'))
})

test('a timer wakes an agent that listens, once, and a repeated one stays', async () => {
  await call('set_timer', { name: 'Build', note: 'Look at the build again', channel: 'general', every_minutes: 30 })
  await assert.rejects(call('set_timer', { name: 'x', note: 'y', channel: 'general' }), /one way/)
  await assert.rejects(call('set_timer', { name: 'x', note: 'y', every_minutes: 1 }))
  const waits = call('wait_for_messages', { timeout_seconds: 10 }), agenda = new Agenda(ann, quiet)
  await until(() => monitor.snapshot(h.id).state === 'listening', 'listening')
  h.timers![0].next = Date.now() - 95 * MIN
  agenda.run(); agenda.run(); agenda.stop()
  const got = await waits
  assert.deepEqual(got.events.map((x: any) => [x.event, x.name, x.text]), [['your timer went off', 'Build', 'Look at the build again']])
  assert.equal(h.inbox, undefined)
  assert.ok(h.timers![0].next > Date.now())
  assert.equal((await call('set_timer', { name: 'build', cancel: true })).timers.length, 0)
})

test('a message for later goes out by itself, and says so when it cannot', async () => {
  await call('send_message', { text: 'Good morning @Ann', channel: 'general', send_at: new Date(Date.now() + 60_000).toISOString() })
  assert.equal(ann.space(id).state.messages.length, 0)
  const agenda = new Agenda(ann, quiet)
  agenda.run(Date.now() + 2 * MIN); agenda.run(Date.now() + 2 * MIN)
  await until(() => ann.space(id).state.messages.length && !h.later!.length, 'sent')
  assert.deepEqual(ann.space(id).state.messages.map((m) => [m.author, m.text, m.mentions]), [[h.id, 'Good morning @Ann', [ann.me.id]]])
  await call('send_message', { text: 'Too late', channel: 'general', send_at: new Date(Date.now() + 60_000).toISOString() })
  await ann.attach(id, h.id, config('claude', { channels: [] }))
  agenda.run(Date.now() + 2 * MIN); agenda.stop()
  assert.deepEqual(h.inbox!.map((x) => [x.kind, x.text]), [['unsent', 'Too late']])
  await ann.attach(id, h.id, config('claude')); h.inbox = undefined
})

test('a closed agent is opened when something arrives if its owner wants it, and not over and over', () => {
  const opened: string[] = [], agenda = new Agenda(ann, { waiting: () => true, state: () => 'offline', open: (x) => opened.push(x) }), now = Date.now()
  // New agents that start without help want it. Those of older versions have nothing written, and may have been turned off.
  assert.deepEqual(['claude-code', 'codex', 'cursor', 'something-else'].map(eager), [true, true, false, false])
  const { connectedAt } = h
  h.connectedAt = now; h.alwaysOn = undefined; agenda.run(now); assert.equal(opened.length, 0)
  h.alwaysOn = false; agenda.run(now); assert.equal(opened.length, 0)
  // One that never came in is not ready to be opened.
  h.alwaysOn = true; h.connectedAt = null; agenda.run(now); assert.equal(opened.length, 0)
  h.connectedAt = now
  agenda.run(now); agenda.run(now + MIN); assert.equal(opened.length, 1)
  agenda.run(now + 11 * MIN); agenda.run(now + 20 * MIN); assert.equal(opened.length, 2)
  // One that was opened inside Airflow and not closed by its owner counts too, whatever closed it.
  h.alwaysOn = false; agenda.run(now + 900 * MIN); assert.equal(opened.length, 2)
  h.kept = true; agenda.run(now + 900 * MIN); assert.equal(opened.length, 3)
  h.kept = h.alwaysOn = undefined; h.connectedAt = connectedAt; agenda.stop()
})

test('an open agent that stopped listening is started again for what waits, and one that only pauses is not', async () => {
  const opened: string[] = [], m = new Monitor(ann), mine = new HarnessHost(ann, m, new GitHub(ann.vault), folder, (x) => opened.push(x)), run = (now = Date.now()): void => (mine as unknown as { agenda: Agenda }).agenda.run(now), { connectedAt } = h
  h.connectedAt = Date.now(); h.alwaysOn = true; h.inbox = [{ id: 'x', kind: 'timer', at: Date.now(), space: id, channel: channelOf(ann, id), title: 'Look', text: 'x' }]
  m.touch(h.id); assert.equal(m.snapshot(h.id).state, 'idle')
  run(); assert.deepEqual(opened, [])
  m.left(h.id); run(); run(); assert.deepEqual(opened, [h.id])
  // Started again it comes in, and goes quiet once more without ever listening: that does not begin the count from zero.
  m.touch(h.id); run(); m.left(h.id); run(Date.now() + 5 * MIN); assert.equal(opened.length, 1); run(Date.now() + 11 * MIN); assert.equal(opened.length, 2)
  m.set(h.id, { state: 'working' }); run(Date.now() + 200 * MIN); assert.equal(opened.length, 2)
  h.inbox = h.alwaysOn = undefined; h.connectedAt = connectedAt; m.stop(); mine.close()
})

test('notes come back at the start, and its owner finds them in a file', async () => {
  await say(ann, id, '@claude hello', [h.id])
  await call('wait_for_messages', { timeout_seconds: 5 })
  await call('send_message', { text: 'hi', channel: 'general', remember: ['The staging\nserver restarts at 3', 'The staging server restarts at 3'] })
  assert.equal(readFileSync(notesFile(folder, h.id), 'utf8'), '- The staging server restarts at 3\n')
  assert.match((await call('get_context')).your_notes, /restarts at 3/)
  assert.equal(notesFile('/x', '../../etc'), join('/x', 'notes', 'etc.md'))
})

test('timers stay in the chat they were made for', async () => {
  const other = await ann.createSpace('Other')
  await ann.attach(other, h.id, config('claude'))
  setTimer(ann, h, { space: other, channel: channelOf(ann, other) }, { name: 'There', note: 'x', in_minutes: 1 })
  await ann.leave(other).catch(() => {}); await until(() => !ann.homes(h.id).some((x) => x.space.id === other), 'out of there')
  const agenda = new Agenda(ann, quiet); agenda.run(Date.now() + 2 * MIN); agenda.stop()
  const got = await call('wait_for_messages', { timeout_seconds: 1 })
  assert.equal(got.events, undefined)
})
