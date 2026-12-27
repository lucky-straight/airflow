import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import type { Engine } from '../src/main/engine.ts'
import { GitHub } from '../src/main/github.ts'
import { HarnessHost } from '../src/main/harness-host.ts'
import { titleOf } from '../src/main/jobs.ts'
import { Monitor } from '../src/main/monitor.ts'
import type { LocalHarness } from '../src/main/vault.ts'
import { config, team, until, world } from './helpers.ts'

let w: Awaited<ReturnType<typeof world>>, ann: Engine, bob: Engine, id: string, general: string, back: string
type Agent = { h: LocalHarness; monitor: Monitor; host: HarnessHost; call: (name: string, args?: object) => Promise<any> }
let claude: Agent, codex: Agent
async function agent(e: Engine, name: string): Promise<Agent> {
  const h = e.createHarness(name, name, null)
  await e.attach(id, h.id, config(name, { kind: name, instruct: 'members' }))
  const monitor = new Monitor(e), host = new HarnessHost(e, monitor, new GitHub(e.vault)), port = await host.listen(0)
  return { h, monitor, host, call: async (tool, args = {}) => { const r = await fetch(`http://127.0.0.1:${port}/api/${tool}`, { method: 'POST', body: JSON.stringify(args), headers: { authorization: `Bearer ${h.token}` } }); const b = await r.json() as any; if (!r.ok) throw new Error(b.error); return b } }
}
const ask = (text: string, mentions: string[]): Promise<string> => ann.publish(id, { type: 'message.send', channel: general, text, mentions, replyTo: null, files: [] })
const listening = (): Promise<unknown> => until(() => claude.monitor.snapshot(claude.h.id).state === 'listening' && codex.monitor.snapshot(codex.h.id).state === 'listening' && claude.monitor.awake(codex.h.id) && codex.monitor.awake(claude.h.id), 'both listen')

before(async () => {
  w = await world(); ann = await w.user('Ann'); bob = await w.user('Bob'); id = await team(ann, bob)
  const rooms = Object.values(ann.space(id).state.channels); general = rooms.find((c) => !c.agents)!.id; back = rooms.find((c) => c.agents)!.id
  claude = await agent(ann, 'claude'); codex = await agent(bob, 'codex')
  await until(() => ann.space(id).state.harnesses[codex.h.id] && bob.space(id).state.harnesses[claude.h.id], 'both agents')
})
after(async () => { for (const a of [claude, codex]) { a.monitor.stop(); a.host.close() } await w.close() })

test('two agents asked at once talk backstage and give one answer', async () => {
  const both = [claude.call('wait_for_messages', { timeout_seconds: 10 }), codex.call('wait_for_messages', { timeout_seconds: 10 })]
  await listening()
  await ask('@claude @codex which database?', [claude.h.id, codex.h.id])
  const [a, b] = await Promise.all(both)
  assert.match(a.messages[0].shared_with.what_to_do, /You write it/)
  assert.match(b.messages[0].shared_with.what_to_do, /@claude writes it/)
  // The first one is in a hurry: it waits for the other, and reads what it said before anything goes out.
  const early = claude.call('send_message', { text: 'Postgres' })
  const part = await codex.call('send_message', { text: 'SQLite is enough' })
  assert.match(part.note, /answers for all/)
  const held = await early
  assert.equal(held.sent, false)
  assert.equal(held.from_the_others[0].text, '@claude SQLite is enough')
  assert.equal(held.from_the_others[0].channel, back)
  await claude.call('send_message', { text: 'SQLite now, Postgres later' })
  const said = ann.space(id).state.messages.filter((m) => m.channel === general && m.author !== ann.me.id)
  assert.equal(said.length, 1)
  assert.deepEqual([said[0].author, said[0].with], [claude.h.id, [codex.h.id]])
  // The job is over, so everybody speaks for themselves, and what was already read does not come back.
  await until(() => bob.space(id).state.messages.some((m) => m.text.startsWith('SQLite now')), 'codex sees the answer')
  await codex.call('send_message', { text: 'one more thing', channel: general })
  assert.equal(ann.space(id).state.messages.length >= 4, true)
  assert.equal((await claude.call('wait_for_messages', { timeout_seconds: 0 })).messages.length, 0)
})

test('a long job shows up on the board and closes by itself, a short one leaves no trace', async () => {
  await ask('@claude hi', [claude.h.id])
  await claude.call('wait_for_messages', { timeout_seconds: 5 })
  await claude.call('send_message', { text: 'hi' })
  await claude.call('wait_for_messages', { timeout_seconds: 0 })
  const cards = (): { title: string; column: string }[] => Object.values(ann.space(id).state.tasks)
  assert.equal(cards().length, 0)
  await ask('@claude please fix the login page', [claude.h.id])
  await claude.call('wait_for_messages', { timeout_seconds: 5 })
  for (const text of ['reading', 'fixing', 'testing']) await claude.call('set_status', { text })
  const card = await until(() => cards()[0], 'a card')
  assert.deepEqual([card.title, card.column], ['Please fix the login page', 'doing'])
  await claude.call('send_message', { text: 'fixed' })
  await claude.call('wait_for_messages', { timeout_seconds: 0 })
  await until(() => cards()[0].column === 'done', 'closed')
})

test('wiki and skills reach the agents they are for', async () => {
  const file = await ann.upload(id, 'check.sh', 'text/plain', Buffer.from('echo ok'))
  await ann.publish(id, { type: 'skill.put', skill: null, name: 'release', kind: 'skill', description: 'How we ship', text: 'Run check.sh', files: [{ path: 'scripts/check.sh', file }], agents: [claude.h.id], source: null })
  await ann.publish(id, { type: 'skill.put', skill: null, name: 'tone', kind: 'context', description: '', text: 'Be kind', files: [], agents: null, source: null })
  await ask('@claude go', [claude.h.id])
  const got = await claude.call('wait_for_messages', { timeout_seconds: 5 })
  assert.deepEqual(got.changed_here[0].skills, [{ name: 'release', use_it_for: 'How we ship' }])
  assert.equal(got.changed_here[0].always_keep_in_mind[0].text, 'Be kind')
  const skill = await claude.call('use_skill', { name: 'Release' })
  assert.equal(readFileSync(join(skill.folder, 'scripts/check.sh'), 'utf8'), 'echo ok')
  await until(() => Object.keys(bob.space(id).state.skills).length === 2, 'bob has them')
  await assert.rejects(codex.call('use_skill', { name: 'release' }), /no skill/)
  const { version } = await claude.call('write_wiki', { title: 'Database', text: 'SQLite. See [[Release]]', summary: 'What we use' })
  await assert.rejects(claude.call('write_wiki', { title: 'Database', text: 'x', summary: '' }), /already there/)
  await claude.call('write_wiki', { title: 'Database', text: 'SQLite, for now', summary: 'What we use', version })
  assert.equal((await claude.call('read_wiki', { query: 'for now' })).pages[0].title, 'Database')
  await assert.rejects(ann.publish(id, { type: 'skill.put', skill: null, name: 'x', kind: 'skill', description: '', text: '', files: [{ path: '../x', file }], agents: null, source: null }))
})

test('the title of a card is the request, without names and signs', () => {
  assert.equal(titleOf(ann.space(id).state, '@claude, **fix** the `login`\nplease'), 'Fix the login please')
})
