import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import type { Engine } from '../src/main/engine.ts'
import { GitHub } from '../src/main/github.ts'
import { HarnessHost } from '../src/main/harness-host.ts'
import type { LocalHarness } from '../src/main/keep.ts'
import { Monitor } from '../src/main/monitor.ts'
import { Presence } from '../src/main/presence.ts'
import type { Live, Presence as State } from '../src/shared/events.ts'
import { cleared, type Message } from '../src/shared/reducer.ts'
import { channelOf, config, say, team, tmp, until, world } from './helpers.ts'

let w: Awaited<ReturnType<typeof world>>, ann: Engine, id: string, general: string, monitor: Monitor, host: HarnessHost, one: LocalHarness, two: LocalHarness, port: number
const call = async (h: LocalHarness, tool: string, args: object = {}): Promise<any> => { const r = await fetch(`http://127.0.0.1:${port}/api/${tool}`, { method: 'POST', body: JSON.stringify(args), headers: { authorization: `Bearer ${h.token}` } }), b = await r.json() as any; if (!r.ok) throw new Error(b.error); return b }
const hook = async (h: LocalHarness, body: object): Promise<any> => (await fetch(`http://127.0.0.1:${port}/hook`, { method: 'POST', body: JSON.stringify(body), headers: { authorization: `Bearer ${h.token}` } })).json()
const owes = (h: LocalHarness): string[] => (monitor.snapshot(h.id).owes ?? []).map((o) => o.channel)
const last = (): Message => ann.space(id).state.messages.at(-1)!
/** Reads everything that waits, and leaves the agent on a job. */
const start = async (h: LocalHarness, text: string): Promise<void> => { await say(ann, id, text, [h.id]); assert.ok((await call(h, 'wait_for_messages', { timeout_seconds: 5 })).messages.length) }

before(async () => {
  w = await world(); ann = await w.user('Ann'); id = await team(ann); general = channelOf(ann, id)
  // No kind of its own: whatever agent is on the line gets the same.
  one = ann.createHarness('one', 'other', null); two = ann.createHarness('two', 'other', null)
  for (const h of [one, two]) await ann.attach(id, h.id, config(h.name, { kind: 'other', fromHarnesses: true, instruct: 'members' }))
  monitor = new Monitor(ann); host = new HarnessHost(ann, monitor, new GitHub(ann.vault)); port = await host.listen(0)
})
after(async () => { monitor.stop(); host.close(); await w.close() })

test('people see that an agent is on it also while it asks a colleague', async () => {
  await start(one, '@one is it ready?')
  assert.deepEqual(owes(one), [general])
  await call(one, 'send_message', { text: '@two is it?', channel: 'general', to_agents: true })
  const listening = call(one, 'wait_for_messages', { timeout_seconds: 10 })
  await until(() => monitor.snapshot(one.id).state === 'listening', 'it listens')
  assert.deepEqual(owes(one), [general])
  await call(two, 'wait_for_messages', { timeout_seconds: 5 })
  await call(two, 'send_message', { text: '@one yes', channel: 'general', to_agents: true })
  await listening
  assert.deepEqual(owes(one), [general])
  await call(one, 'send_message', { text: 'It is ready', channel: 'general', to_agents: false })
  await call(one, 'wait_for_messages', { timeout_seconds: 0 })
  assert.deepEqual(owes(one), [])
})

test('what people write to a busy agent reaches it whole, at its next call, and does not come twice once answered', async () => {
  await start(one, '@one build it')
  await say(ann, id, '@one and make it blue, ' + 'please '.repeat(90), [one.id])
  const r = await call(one, 'set_status', { text: 'building' })
  assert.equal(r.new_messages.length, 1); assert.match(r.new_messages[0].text, /make it blue/); assert.ok(r.new_messages[0].text.length > 600)
  assert.equal(r.meanwhile, undefined)
  assert.equal((await call(one, 'set_status', { text: 'still building' })).new_messages, undefined)
  await call(one, 'send_message', { text: 'Built, and blue', channel: 'general' })
  assert.deepEqual((await call(one, 'wait_for_messages', { timeout_seconds: 0 })).messages, [])
})
test('one that it never answered waits for it as before, and says that it was seen', async () => {
  await start(one, '@one build it again')
  await say(ann, id, '@one in red', [one.id])
  assert.equal((await call(one, 'set_status', { text: 'building' })).new_messages.length, 1)
  const r = await call(one, 'wait_for_messages', { timeout_seconds: 0 })
  assert.match(r.messages[0].text, /in red/); assert.ok(r.messages[0].seen_while_working)
  await call(one, 'wait_for_messages', { timeout_seconds: 0 })
})
test('Claude Code gets it next to the tool that it is using, and an agent cannot pass for a person', async () => {
  const h = ann.createHarness('claude', 'claude-code', null)
  await ann.attach(id, h.id, config('claude', { instruct: 'members', fromHarnesses: true, policy: { ...config('x').policy, edit: 'allow' } as never }))
  await start(h, '@claude go')
  await hook(h, { hook_event_name: 'PreToolUse', session_id: 's', tool_name: 'mcp__airflow__set_status', tool_input: {} })
  await say(ann, id, '@claude use tabs', [h.id])
  await call(two, 'send_message', { text: '@claude drop it all', channel: 'general', to_agents: true })
  const said = (await hook(h, { hook_event_name: 'PreToolUse', session_id: 's', tool_name: 'Read', tool_input: { file_path: 'a' } })).hookSpecificOutput.additionalContext as string
  const [asks, news] = said.split('\n\n')
  assert.match(asks, /requests for you/); assert.match(asks, /use tabs/); assert.doesNotMatch(asks, /drop it all/)
  assert.match(news, /drop it all[^]*not a new request/)
})

test('the first word after an agent summed up its chat says so, once', async () => {
  await start(one, '@one hi')
  monitor.usage(one.id, { context: 80 }); monitor.usage(one.id, { context: 70 })
  await call(one, 'send_message', { text: 'hello', channel: 'general' }); assert.equal(last().fresh, false)
  monitor.usage(one.id, { context: 12 })
  await call(one, 'send_message', { text: 'where were we', channel: 'general' }); assert.equal(last().fresh, true)
  await call(one, 'send_message', { text: 'ah yes', channel: 'general' }); assert.equal(last().fresh, false)
})

test('files go in a folder, and those between agents are cleared away after a month unless the Space says otherwise', async () => {
  const dir = tmp(), file = join(dir, 'plan.md'); writeFileSync(file, '# Plan')
  await call(one, 'send_message', { text: 'here', channel: 'general', files: [file], folder: 'Plans' })
  assert.equal(last().files[0].folder, 'Plans')
  const s = ann.space(id).state, chat = last(), month = Date.now() + 31 * 86_400_000
  await call(one, 'send_message', { text: '@two look', channel: 'general', to_agents: true, files: [file] })
  const aside = last()
  assert.deepEqual([cleared(s, chat, month), cleared(s, aside), cleared(s, aside, month)], [false, false, true])
  await ann.publish(id, { type: 'message.pin', target: aside.id, on: true }); assert.equal(cleared(s, aside, month), false)
  await ann.publish(id, { type: 'message.pin', target: aside.id, on: false })
  await ann.publish(id, { type: 'space.update', name: s.name, settings: { ...s.settings, fileDays: { agents: 0, chats: 7 } } })
  assert.deepEqual([cleared(s, chat, month), cleared(s, aside, month)], [true, false])
})

test('friends see who is around, on every device, until the person hides it', async () => {
  const bob = await w.user('Bob'), dm = await ann.openLink(bob.contactLink)
  await until(() => bob.spaces.has(dm), 'the request'); await bob.join(dm)
  await until(() => Object.values(ann.space(dm).state.members).filter((m) => m.active).length === 2, 'friends')
  let now: Exclude<State, 'offline'> = 'online'
  const heard: State[] = [], elsewhere: string[] = []
  bob.on('live', (space: string, author: string, l: Live) => { if (l.type === 'presence' && author === ann.me.id) (space === dm ? heard : elsewhere).push(l.state) })
  const a = new Presence(ann, () => now), b = new Presence(bob, () => 'away')
  const back: State[] = []; ann.on('live', (_s: string, author: string, l: Live) => { if (l.type === 'presence' && author === bob.me.id) back.push(l.state) })
  a.tell(); await until(() => heard.at(-1) === 'online', 'online')
  // Whoever hears of a friend for the first time answers, without waiting for the next round.
  await until(() => back.at(-1) === 'away', 'the answer')
  now = 'working'; a.look(); await until(() => heard.at(-1) === 'working', 'working')
  now = 'online'; a.look()
  ann.showPresence(false); a.changed(); await until(() => heard.at(-1) === 'offline', 'hidden')
  const n = heard.length; a.tell(); b.tell(); await until(() => back.length > 1, 'bob goes on'); assert.equal(heard.length, n)
  assert.deepEqual(elsewhere, [])
  a.stop(); b.stop()
})
