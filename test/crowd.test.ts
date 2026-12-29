import assert from 'node:assert/strict'
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { busyUnder, Crowd, REST, seatsFor } from '../src/main/crowd.ts'
import { answers, replay, Terminals } from '../src/main/terminal.ts'
import { tmp, until } from './helpers.ts'

const GB = 1024 ** 3, never = new AbortController().signal
/** A computer with a few seats. Agents are in as soon as they are told to go, and free for as long as the test says. */
function house(seats: number, doors = 9): { crowd: Crowd; inside: Set<string>; free: Map<string, number>; busy: Set<string>; closed: string[]; hard: { now: 0 | 1 | 2 }; open: (id: string, signal?: AbortSignal) => Promise<void>; waited: string[] } {
  const inside = new Set<string>(), free = new Map<string, number>(), busy = new Set<string>(), closed: string[] = [], hard = { now: 0 as 0 | 1 | 2 }, waited: string[] = []
  const crowd = new Crowd({ seats, doors, inside: () => [...inside], free: (id) => free.get(id) ?? null, busy: async (id) => busy.has(id), close: async (id) => { inside.delete(id); closed.push(id) }, strain: async () => hard.now }, 1e9)
  const open = async (id: string, signal = never): Promise<void> => { await crowd.turn(id, signal, () => waited.push(id)); if (!signal.aborted) inside.add(id) }
  return { crowd, inside, free, busy, closed, hard, open, waited }
}

test('the number of seats follows the computer', () => {
  assert.deepEqual([seatsFor(4 * GB, 4), seatsFor(8 * GB, 8), seatsFor(16 * GB, 10), seatsFor(16 * GB, 4), seatsFor(256 * GB, 64)], [3, 8, 24, 12, 60])
})
test('agents open a few at a time, in the order they were asked for', async () => {
  const h = house(9, 2), all = ['a', 'b', 'c', 'd'].map((x) => h.open(x))
  await Promise.all(all.slice(0, 2))
  await h.crowd.look()
  assert.deepEqual([[...h.inside], h.crowd.waits('c'), h.crowd.waits('d')], [['a', 'b'], true, true])
  assert.deepEqual(h.waited, ['c', 'd'], 'only those that wait are told so')
  h.crowd.settled('b'); await all[2]
  assert.deepEqual([[...h.inside], h.crowd.waits('d')], [['a', 'b', 'c'], true])
  h.crowd.settled('a'); await all[3]
})
test('when it is full, the one that has been free the longest makes room, and one with work never does', async () => {
  const h = house(2); await h.open('a'); await h.open('b'); h.crowd.settled('a'); h.crowd.settled('b')
  const c = h.open('c'); await h.crowd.look()
  assert.deepEqual([h.closed, h.crowd.waits('c')], [[], true], 'both work, so it waits')
  h.free.set('a', REST.wanted + 1); h.free.set('b', REST.wanted + 9000); h.busy.add('b')
  await h.crowd.look(); await c
  assert.deepEqual([h.closed, [...h.inside]], [['a'], ['b', 'c']], 'b has a server running')
})
test('those with nothing to do close after a while, sooner when the memory is tight', async () => {
  const h = house(9); for (const x of ['a', 'b']) { await h.open(x); h.crowd.settled(x) }
  h.free.set('a', REST.tight + 1); await h.crowd.look(); assert.deepEqual(h.closed, [])
  h.hard.now = 1; await h.crowd.look(); assert.deepEqual(h.closed, ['a'])
  h.hard.now = 0; h.free.set('b', REST.calm + 1); await h.crowd.look(); assert.deepEqual(h.closed, ['a', 'b'])
})
test('a computer that is out of breath takes nobody new, but it never stays empty', async () => {
  const h = house(9); h.hard.now = 2
  await h.open('a'); h.crowd.settled('a')
  const gone = new AbortController(), b = h.open('b', gone.signal); await h.crowd.look()
  assert.ok(h.crowd.waits('b'))
  gone.abort(); await b
  assert.deepEqual([h.crowd.waits('b'), [...h.inside]], [false, ['a']], 'nobody wants it any more')
})
test('what an agent started later counts as work, its own helpers do not', () => {
  const p = (pid: number, up: number, age: number, name = 'x'): { pid: number; up: number; age: number; name: string } => ({ pid, up, age, name }), base = [p(1, 0, 9000), p(10, 1, 3000), p(11, 10, 3000), p(12, 11, 2990)]
  assert.equal(busyUnder([...base, p(20, 1, 5)], 10), false, 'somebody else\'s program')
  assert.equal(busyUnder([...base, p(13, 11, 60, '/usr/bin/caffeinate')], 10), false)
  assert.equal(busyUnder([...base, p(14, 12, 600, 'node')], 10), true)
  assert.equal(busyUnder(base, 99), true, 'not knowing counts as busy')
})

test('a terminal that nobody looks at still answers, and what is shown later asks nothing again', () => {
  assert.equal(answers('hi\x1b[6n'), '\x1b[1;1R'); assert.equal(answers('\x1b[c\x1b[5n'), '\x1b[?62;22c\x1b[0n'); assert.equal(answers('\x1b[31mred\x1b[0m'), '')
  assert.equal(replay('a\x1b[6nb\x1b]11;?\x07c'), 'abc')
  assert.equal(replay('31m' + '\x1b[1mx' + 'y'.repeat(100_000)).slice(0, 5), '\x1b[1mx', 'it never starts in the middle of a sequence')
})
test('an agent runs without a window, is watched only when somebody looks, and outlives the window', { skip: process.platform !== 'darwin', timeout: 30_000 }, async (t) => {
  const said: string[] = [], terms = new Terminals((id, d) => said.push(`${id} ${d === null ? 'closed' : d}`)), dir = tmp(), file = join(dir, "it's me.command")
  writeFileSync(file, '#!/bin/sh\necho first; ps -o nice= -p $$; while read x; do echo "got $x"; done\n'); chmodSync(file, 0o755)
  let over = 0
  /** A look at the screen that is over at once. */
  const seen = (): string => { const x = terms.watch('h1')!.tail; terms.leave('h1'); return x }
  t.after(() => terms.end('h1'))
  terms.host('h1', file, () => { over++ })
  assert.throws(() => terms.host('h1', file, () => {}), /open already/)
  await until(() => /first\s+\d+\s/.test(seen()), 'its first words')
  assert.ok(Number(seen().match(/first\s+(\d+)/)![1]) >= 10, 'the person at the computer comes first')
  terms.write('agent:h1', 'one\r'); await until(() => seen().includes('got one'), 'the answer')
  assert.deepEqual(said, [], 'nobody was looking')
  terms.watch('h1'); terms.write('agent:h1', 'two\r'); await until(() => said.join('').includes('got two'), 'it is on the screen')
  terms.stop(); assert.deepEqual([terms.hosted(), terms.about('h1')!.watched], [['h1'], false], 'the window closed, the agent did not')
  await terms.end('h1'); await until(() => over === 1, 'the end')
  assert.deepEqual([terms.hosted(), terms.hosts('h1')], [[], false])
})
