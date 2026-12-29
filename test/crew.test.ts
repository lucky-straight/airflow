import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import type { Engine } from '../src/main/engine.ts'
import { GitHub } from '../src/main/github.ts'
import { HarnessHost } from '../src/main/harness-host.ts'
import { follow, gather, titleOf } from '../src/main/jobs.ts'
import { INSTRUCTIONS } from '../src/main/tools.ts'
import { Monitor } from '../src/main/monitor.ts'
import type { LocalHarness } from '../src/main/keep.ts'
import { newId } from '../src/main/crypto.ts'
import { apply } from '../src/shared/reducer.ts'
import type { Body } from '../src/shared/events.ts'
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
  // What was already read does not come back. A late thought goes to the one that answered, so people never read two answers.
  await until(() => bob.space(id).state.messages.some((m) => m.text.startsWith('SQLite now')), 'codex sees the answer')
  assert.equal((await claude.call('wait_for_messages', { timeout_seconds: 0 })).messages.length, 0)
  assert.match((await codex.call('send_message', { text: 'one more thing', channel: general })).note, /already out/)
  assert.equal((await claude.call('wait_for_messages', { timeout_seconds: 5 })).messages[0].text, '@claude one more thing')
  assert.equal(ann.space(id).state.messages.filter((m) => m.channel === general && m.author === codex.h.id).length, 0)
  // A new question for one of them alone gets its own answer.
  await ask('@codex and you?', [codex.h.id])
  await codex.call('wait_for_messages', { timeout_seconds: 5 })
  await codex.call('send_message', { text: 'fine', channel: general })
  assert.equal(bob.space(id).state.messages.filter((m) => m.channel === general && m.author === codex.h.id).length, 1)
})

test('one that reads the question late does not answer on its own', async () => {
  const both = [claude.call('wait_for_messages', { timeout_seconds: 10 }), codex.call('wait_for_messages', { timeout_seconds: 1 })]
  await listening()
  await both[1]
  // Codex is there but busy with something else: it reads the question only after Claude did.
  codex.monitor.set(codex.h.id, { state: 'working' }); await until(() => claude.monitor.whereabouts(codex.h.id)?.state === 'working', 'busy')
  await ask('@claude @codex which port?', [claude.h.id, codex.h.id])
  assert.match((await both[0]).messages[0].shared_with.what_to_do, /You write it/)
  const answer = claude.call('send_message', { text: '8080' })
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(ann.space(id).state.messages.some((m) => m.text === '8080'), false, 'it waits')
  assert.match((await codex.call('wait_for_messages', { timeout_seconds: 5 })).messages[0].shared_with.what_to_do, /@claude writes it/)
  await codex.call('send_message', { text: 'agreed, 8080', channel: general })
  assert.equal((await answer).sent, false)
  await claude.call('send_message', { text: '8080' })
  // Asleep when the question came, awake when the answer was out.
  codex.monitor.set(codex.h.id, { state: 'offline' }); await until(() => !claude.monitor.awake(codex.h.id), 'asleep')
  const alone = claude.call('wait_for_messages', { timeout_seconds: 10 }); await until(() => claude.monitor.snapshot(claude.h.id).state === 'listening', 'listens')
  await ask('@claude @codex which host?', [claude.h.id, codex.h.id])
  assert.equal((await alone).messages.at(-1).shared_with, undefined)
  await claude.call('send_message', { text: 'localhost' })
  await until(() => bob.space(id).state.messages.some((m) => m.text === 'localhost'), 'bob sees it')
  assert.equal((await codex.call('wait_for_messages', { timeout_seconds: 5 })).messages.at(-1).shared_with.already_answered, 'localhost')
})

test('when the one that had to answer goes away, the next one is told', async () => {
  const both = [claude.call('wait_for_messages', { timeout_seconds: 10 }), codex.call('wait_for_messages', { timeout_seconds: 10 })]
  await listening()
  const q = await ask('@claude @codex which name?', [claude.h.id, codex.h.id])
  await Promise.all(both)
  const crew = gather(bob, codex.monitor, bob.space(id), bob.space(id).state.index.get(q)!)!
  assert.equal(crew.lead, claude.h.id)
  claude.monitor.set(claude.h.id, { state: 'offline' }); await until(() => !codex.monitor.awake(claude.h.id), 'gone')
  crew.away = Date.now() - 30_000
  const got = await until(() => (codex.h.inbox?.length ? codex.call('wait_for_messages', { timeout_seconds: 1 }) : null), 'its turn', 12_000)
  assert.equal(got.events[0].event, 'now you write the answer')
  await codex.call('send_message', { text: 'Tidepool', channel: general })
  assert.ok(await until(() => ann.space(id).state.messages.find((m) => m.text === 'Tidepool' && m.channel === general), 'the answer'))
})

test('agents hear each other: while they work, and in a talk that goes on', async () => {
  await ask('@codex start', [codex.h.id])
  await codex.call('wait_for_messages', { timeout_seconds: 5 })
  // Meant for somebody else, so it is only news.
  await ann.publish(id, { type: 'message.send', channel: back, text: '@claude take db.ts', mentions: [claude.h.id], replyTo: null, files: [] }, claude.h.id)
  await until(() => bob.space(id).state.messages.some((m) => m.text.includes('db.ts')), 'it arrives')
  assert.deepEqual((await codex.call('set_status', { text: 'reading' })).meanwhile, ['The other agents, @claude in #backstage: @claude take db.ts'])
  assert.equal((await codex.call('set_status', { text: 'reading' })).meanwhile, undefined)
  await codex.call('send_message', { text: 'then I take api.ts', channel: back })
  const next = codex.call('wait_for_messages', { timeout_seconds: 5 })
  await ann.publish(id, { type: 'message.send', channel: back, text: 'deal', mentions: [], replyTo: null, files: [] }, claude.h.id)
  assert.equal((await next).messages[0].text, 'deal')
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

test('a slow answer is not a job, and a request that is taken back takes its card with it', async () => {
  const cards = (): string[] => Object.values(ann.space(id).state.tasks).map((x) => x.title), busy = (over: object): void => follow(ann, claude.h.id, { ...claude.monitor.snapshot(claude.h.id), state: 'working', ...over })
  const now = Date.now, before = cards().length
  const test = await ask('@claude are you there? Say hi in one line. No tools, no work', [claude.h.id])
  await claude.call('wait_for_messages', { timeout_seconds: 5 })
  Date.now = () => now() + 45_000
  try { busy({ steps: [{ kind: 'note', label: 'Using ToolSearch' }] }) } finally { Date.now = now }
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(cards().length, before)
  busy({ steps: ['a', 'b', 'c'].map((label) => ({ kind: 'read', label })) })
  await until(() => cards().includes('Are you there? Say hi in one line. No tools, no work'), 'real work gets one')
  await ann.publish(id, { type: 'message.delete', target: test })
  await until(() => cards().length === before, 'and it goes')
})

test('an agent knows what was said before it was called', async () => {
  await claude.call('wait_for_messages', { timeout_seconds: 0 })
  const first = await ask('the header is ugly on phones', [])
  await ask('I would make it shorter. ' + 'x'.repeat(900), [])
  await ann.publish(id, { type: 'message.send', channel: general, text: '@claude do it', mentions: [claude.h.id], replyTo: first, files: [] })
  const m = (await claude.call('wait_for_messages', { timeout_seconds: 5 })).messages[0]
  assert.equal(m.text, '@claude do it')
  assert.deepEqual(m.earlier.map((x: string) => x.slice(0, 20)), ['Ann: the header is u', 'Ann: I would make it'])
  assert.ok(m.earlier[1].length < 420)
  await claude.call('send_message', { text: 'done' })
  await ask('@claude again', [claude.h.id])
  assert.equal((await claude.call('wait_for_messages', { timeout_seconds: 5 })).messages[0].earlier, undefined, 'it was there for the rest')
  const long = await claude.call('read_messages', { channel: general, limit: 10 }), cut = long.messages.find((x: { cut?: boolean }) => x.cut)
  assert.equal(cut, undefined)
})

test('a crowded Space does not fill the head of an agent', async () => {
  assert.ok(INSTRUCTIONS.length < 2048, 'older versions of Claude Code cut the rest')
  assert.match(INSTRUCTIONS, /shared_with/)
  const big = await ann.createSpace('Big'), state = ann.space(big).state
  await ann.attach(big, claude.h.id, config('claude', { kind: 'claude' }))
  // Straight into the state: the relay would tell somebody this fast to slow down.
  const put = (body: Body): void => { assert.equal(apply(state, { id: newId(), ts: Date.now(), seq: state.seq + 1, epoch: 1, author: ann.me.id, body }), null) }
  for (let i = 0; i < 40; i++) {
    put({ type: 'task.create', title: `Card ${i}`, notes: 'n'.repeat(4000), column: 'todo', channel: null, assignee: null, milestone: null, progress: 0 })
    put({ type: 'page.write', page: null, base: null, title: `Page ${i}`, summary: 's'.repeat(300), text: 't' })
    put({ type: 'skill.put', skill: null, name: `skill ${i}`, kind: i % 4 ? 'skill' : 'context', description: 'd'.repeat(1000), text: 'x'.repeat(5000), files: [], agents: null, source: null })
  }
  const got = await claude.call('get_context')
  assert.ok(JSON.stringify(got).length < 50_000, `${JSON.stringify(got).length} characters`)
  assert.equal(got.chats.find((c: { name: string }) => c.name === 'Big').skills.length, 30, 'every skill is still named')
  assert.ok(JSON.stringify(await claude.call('update_board', { channel: got.chats.find((c: { name: string }) => c.name === 'Big').channels[0].id, tasks: [{ title: 'Card 1', status: 'done' }] })).length < 15_000)
})

test('an agent with a small place inside a project is told where the project is', async () => {
  assert.equal((await claude.call('get_context')).project_folder, undefined)
  claude.h.dir = join('/code', 'shop', '.airflow', 'claude')
  try { assert.equal((await claude.call('get_context')).project_folder, join('/code', 'shop')) } finally { claude.h.dir = null }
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
