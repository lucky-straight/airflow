import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Engine } from '../src/main/engine.ts'
import { noticeOf } from '../src/main/api.ts'
import { newId } from '../src/main/crypto.ts'
import { GitHub } from '../src/main/github.ts'
import { HarnessHost } from '../src/main/harness-host.ts'
import type { LocalHarness } from '../src/main/keep.ts'
import { Monitor } from '../src/main/monitor.ts'
import type { Body, HarnessConfig, Policy } from '../src/shared/events.ts'
import { apply, DEFAULT_POLICY, effectivePolicy, hearsSide, ruler, worksIn } from '../src/shared/reducer.ts'
import { config, team, world } from './helpers.ts'

// One agent for every channel, as a team of sessions on one code base.
let w: Awaited<ReturnType<typeof world>>, ann: Engine, bob: Engine, id: string, monitor: Monitor, host: HarnessHost, port: number
const rooms: Record<string, string> = {}
type Agent = { h: LocalHarness; call: (name: string, args?: object) => Promise<any> }
let coord: Agent, github: Agent, front: Agent, free: Agent
const state = (): ReturnType<Engine['space']>['state'] => ann.space(id).state
async function agent(name: string, over: Partial<HarnessConfig>): Promise<Agent> {
  const h = ann.createHarness(name, 'codex', null)
  await ann.attach(id, h.id, config(name, { kind: 'codex', ...over }))
  return { h, call: async (tool, args = {}) => { const r = await fetch(`http://127.0.0.1:${port}/api/${tool}`, { method: 'POST', body: JSON.stringify(args), headers: { authorization: `Bearer ${h.token}` } }); const b = await r.json() as any; if (!r.ok) throw new Error(b.error); return b } }
}
const at = (name: string): Partial<HarnessConfig> => ({ channels: [rooms[name]], listen: 'all' })
const next = (a: Agent): Promise<any> => a.call('wait_for_messages', { timeout_seconds: 1 })
/** Reads what is left, so that every test starts from silence. */
const quiet = async (): Promise<void> => { await Promise.all([coord, github, front, free].map((a) => next(a))) }
const last = (): ReturnType<typeof state>['messages'][number] => state().messages.at(-1)!

before(async () => {
  w = await world(); ann = await w.user('Ann'); bob = await w.user('Bob'); id = await team(ann, bob)
  for (const name of ['coord', 'github', 'frontend']) await ann.publish(id, { type: 'channel.create', name, topic: '' })
  for (const c of Object.values(state().channels)) rooms[c.name] = c.id
  monitor = new Monitor(ann); host = new HarnessHost(ann, monitor, new GitHub(ann.vault)); port = await host.listen(0)
  coord = await agent('lead', at('coord')); github = await agent('git', at('github')); front = await agent('front', { channels: [rooms.frontend, rooms.backstage], listen: 'all' }); free = await agent('free', {})
})
after(async () => { monitor.stop(); host.close(); await w.close() })

test('what is written for the agents of a channel reaches only them, and the answer comes back', async () => {
  await quiet()
  await ann.publish(id, { type: 'message.send', channel: rooms.coord, text: 'ship the login page', mentions: [], replyTo: null, files: [] })
  assert.equal((await next(coord)).messages[0].text, 'ship the login page', 'who works in a channel hears people without a call')
  const sent = await coord.call('send_message', { channel: '#github', text: 'open the pull request', to_agents: true })
  assert.deepEqual(sent.read_by, ['@git'])
  assert.equal(last().channel, rooms.github); assert.equal(last().side, true)
  const got = await next(github)
  assert.equal(got.messages[0].text, 'open the pull request'); assert.equal(got.messages[0].agents_side, true)
  assert.deepEqual((await next(front)).messages, []); assert.deepEqual((await next(free)).messages, [])
  // No address: it goes back to the colleague, and not into the chat of the people.
  await github.call('send_message', { text: 'opened' })
  assert.equal(last().side, true); assert.equal(last().channel, rooms.github)
  assert.equal((await next(coord)).messages[0].text, 'opened')
  assert.deepEqual((await next(front)).messages, [])
  // And the lead tells people in its own chat.
  await coord.call('send_message', { channel: '#coord', text: 'It is open', to_agents: false })
  assert.equal(last().side, false); assert.equal(last().channel, rooms.coord)
})

test('a channel it does not work in is always the side of the agents', async () => {
  await quiet()
  await coord.call('send_message', { channel: '#frontend', text: 'the API changed' })
  assert.equal(last().side, true)
  await assert.rejects(coord.call('send_message', { channel: '#frontend', text: 'hello people', to_agents: false }))
  assert.equal((await next(front)).messages[0].text, 'the API changed')
})

test('a call by name reaches one agent also where it does not work, and nobody else', async () => {
  await quiet()
  const sent = await coord.call('send_message', { channel: '#github', text: '@front look at this branch', to_agents: true })
  assert.deepEqual(sent.read_by, ['@front'])
  assert.deepEqual((await next(github)).messages, [])
  assert.equal((await next(front)).messages[0].text, '@front look at this branch')
  await front.call('send_message', { text: 'looks good' })
  assert.equal((await next(coord)).messages[0].text, 'looks good')
})

test('an agent that its owner keeps out of the channel and of backstage cannot be called there', async () => {
  await quiet()
  const alone = await agent('alone', at('frontend')), both = { channels: [rooms.frontend, rooms.backstage], listen: 'all' as const }
  await assert.rejects(coord.call('send_message', { channel: '#github', text: '@alone come here', to_agents: true }), /cannot be reached/)
  assert.deepEqual((await coord.call('send_message', { channel: '#frontend', text: '@alone hello' })).read_by, ['@alone'])
  await ann.publish(id, { type: 'harness.update', harness: alone.h.id, config: config('alone', { kind: 'codex', ...both }) })
  assert.deepEqual((await coord.call('send_message', { channel: '#github', text: '@alone come here', to_agents: true })).read_by, ['@alone'])
})

test('with several agents in one channel, the one that speaks there without a call takes the work', async () => {
  await quiet()
  const second = await agent('second', { channels: [rooms.github] })
  assert.deepEqual((await coord.call('send_message', { channel: '#github', text: 'who takes this?', to_agents: true })).read_by, ['@git'])
  assert.deepEqual((await next(second)).messages, [])
  const passing = await coord.call('send_message', { channel: '#github', text: '@second and this one is yours', to_agents: true })
  assert.deepEqual(passing.read_by, ['@second']); assert.deepEqual(passing.not_read_by, ['@git'], 'it is told who usually takes the work and did not get it')
  await ann.publish(id, { type: 'harness.update', harness: github.h.id, config: config('git', { kind: 'codex', channels: [rooms.github] }) })
  assert.deepEqual((await coord.call('send_message', { channel: '#github', text: 'nobody speaks first', to_agents: true })).read_by.sort(), ['@git', '@second'])
  await ann.publish(id, { type: 'harness.update', harness: github.h.id, config: config('git', { kind: 'codex', ...at('github') }) })
  await ann.deleteHarness(second.h.id)
})

test('a message that nobody would get is refused, and says so', async () => {
  await assert.rejects(free.call('send_message', { channel: '#general', text: 'anybody?', to_agents: true }), /no agent works in #general/)
  await assert.rejects(coord.call('send_message', { channel: '#github', text: 'later', to_agents: true, send_at: new Date(Date.now() + 60_000).toISOString() }), /cannot wait/)
})

test('agents find each other, and people\'s chats stay clean', async () => {
  const seen = Object.values((await coord.call('get_context')) as Record<string, any>).flatMap((x) => (Array.isArray(x) ? x : [])).find((x) => x?.other_harnesses).other_harnesses as { name: string; works_in?: string[] }[]
  assert.deepEqual(seen.find((x) => x.name === 'git')!.works_in, ['#github']); assert.equal(seen.find((x) => x.name === 'free')!.works_in, undefined)
  const chat = await github.call('read_messages', { channel: '#github' }), side = await github.call('read_messages', { channel: '#github', agents_side: true })
  assert.equal(chat.messages.some((m: { text: string }) => m.text === 'opened'), false); assert.equal(side.messages.some((m: { text: string }) => m.text === 'opened'), true)
  const m = state().messages.find((x) => x.text === 'opened')!
  assert.equal(noticeOf(bob, id, { v: 1, id: m.id, space: id, seq: m.seq, ts: m.ts, author: m.author, body: { type: 'message.send', channel: m.channel, text: '@Bob', mentions: [bob.me.id], replyTo: null, files: [], side: true } } as never), null)
})

test('the side is for agents, and only where they may be', async () => {
  const s = structuredClone(state()), put = (author: string, body: Body): boolean => apply(s, { id: newId(), space: id, seq: s.seq + 1, ts: Date.now(), author, body } as never) as unknown as boolean
  const n = (): number => s.messages.length, before = n(), text = (channel: string): Body => ({ type: 'message.send', channel, text: 'x', mentions: [], replyTo: null, files: [], side: true })
  put(ann.me.id, text(rooms.github)); assert.equal(n(), before, 'a person')
  put(coord.h.id, text(rooms.backstage)); assert.equal(n(), before, 'a room that is already of the agents')
  put(coord.h.id, text(rooms.github)); assert.equal(n(), before + 1)
  s.harnesses[coord.h.id].limits = { channels: [rooms.coord], instruct: 'members', policy: DEFAULT_POLICY } as never
  put(coord.h.id, text(rooms.github)); assert.equal(n(), before + 1, 'kept out by the admins')
  s.settings.features = { ...s.settings.features, backstage: false }
  put(coord.h.id, text(rooms.coord)); assert.equal(n(), before + 1, 'talk between agents is off')
  assert.equal(worksIn(s, s.harnesses[github.h.id], rooms.github), false)
})

test('an old message has no side, and an agent that is everywhere is not disturbed', () => {
  const s = state(), m = s.messages.find((x) => x.text === 'ship the login page')!
  assert.equal(m.side, false)
  assert.equal(hearsSide(s, s.harnesses[free.h.id], { author: coord.h.id, channel: rooms.github, mentions: [], replyTo: null }), false)
})

test('when the rules differ the stricter one wins, and it is known whose it is', () => {
  const s = structuredClone(state()), h = s.harnesses[coord.h.id], all = (v: Policy['shell']): Policy => Object.fromEntries(Object.keys(DEFAULT_POLICY).map((k) => [k, v])) as Policy
  h.config.policy = all('allow'); s.settings.harness.policy = all('allow')
  assert.equal(ruler(s, h, 'shell'), 'owner')
  s.settings.harness.policy = all('ask'); assert.equal(effectivePolicy(s, h).shell, 'ask'); assert.equal(ruler(s, h, 'shell'), 'space')
  h.limits = { channels: null, policy: all('deny') } as never; assert.equal(effectivePolicy(s, h).shell, 'deny'); assert.equal(ruler(s, h, 'shell'), 'limits')
  h.limits = null; h.config.policy = all('deny'); assert.equal(effectivePolicy(s, h).shell, 'deny'); assert.equal(ruler(s, h, 'shell'), 'owner')
})
