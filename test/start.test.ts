// What an agent starts from: a text of its owner, an old conversation, secrets. And the headings of the channels.
import assert from 'node:assert/strict'
import { exec } from 'node:child_process'
import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, test } from 'node:test'
import type { Machine } from '../src/main/connect.ts'
import { copyChat, settleModel, starter } from '../src/main/connect.ts'
import type { Engine } from '../src/main/engine.ts'
import { GitHub } from '../src/main/github.ts'
import { HarnessHost } from '../src/main/harness-host.ts'
import type { LocalHarness } from '../src/main/keep.ts'
import { Monitor } from '../src/main/monitor.ts'
import { classifyCommand } from '../src/main/policy.ts'
import { helper } from '../src/main/secrets.ts'
import { goOn, holder, lives, past } from '../src/main/sessions.ts'
import { bodySchema } from '../src/shared/events.ts'
import { config, say, team, tmp, until, world } from './helpers.ts'

const put = (file: string, text: string): string => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); return file }
const db = (file: string, sql: string): void => { mkdirSync(dirname(file), { recursive: true }); const d = new DatabaseSync(file); d.exec(sql); d.close() }
const machine = (platform: NodeJS.Platform = 'linux'): Machine => { const home = tmp(); return { home, platform, env: { PATH: '' }, data: join(home, 'data') } }
const line = (o: unknown): string => JSON.stringify(o) + '\n'

test('old conversations are found, with a title, a folder and a date', () => {
  const m = machine(), one = '11111111-2222-4333-8444-555555555555'
  const long = line({ type: 'user', cwd: '/code/shop', entrypoint: 'claude-vscode', message: { content: 'x "quoted" y' } }) + line({ type: 'ai-title', aiTitle: 'First guess', sessionId: one }) + line({ pad: 'x'.repeat(300_000) }) + line({ type: 'ai-title', aiTitle: 'Fix the "cart"', sessionId: one })
  put(join(m.home, '.claude/projects/-code-shop', one + '.jsonl'), long)
  put(join(m.home, '.claude/projects/-code-shop/empty.jsonl'), line({ type: 'mode' }))
  put(join(m.home, '.claude/projects/-code-shop/bad name.jsonl'), long)
  const [c, ...more] = past(m, 'claude-code')
  assert.deepEqual([c.id, c.title, c.dir, c.from, more.length], [one, 'Fix the "cart"', '/code/shop', 'VS Code', 0])
  assert.ok(lives(m, 'claude-code', one)); assert.ok(!lives(m, 'claude-code', 'gone'))
  put(join(m.home, '.codex/sessions/2026/12/01', `rollout-2026-12-01T10-00-00-${one}.jsonl`), line({ type: 'session_meta', payload: { id: one, cwd: '/code/api' } }) + line({ type: 'event_msg', payload: { type: 'user_message', message: 'Add a\nhealth check' } }))
  assert.deepEqual(past(m, 'codex').map((x) => [x.id, x.title, x.dir]), [[one, 'Add a health check', '/code/api']])
  db(join(m.home, '.local/share/opencode/opencode.db'), `CREATE TABLE session_v2 (id, parent_id, title, directory, time_updated, time_archived); INSERT INTO session_v2 VALUES ('ses_1', NULL, 'Old', '/a', 1, NULL), ('ses_2', NULL, 'New', '/b', 2, NULL), ('ses_3', 'ses_2', 'Helper', '/b', 3, NULL), ('ses_4', NULL, 'Put away', '/b', 4, 5)`)
  assert.deepEqual(past(m, 'opencode').map((x) => x.id), ['ses_2', 'ses_1'])
  db(join(m.home, '.local/share/goose/sessions/sessions.db'), `CREATE TABLE sessions (id, name, description, working_dir, updated_at, session_type, archived_at); CREATE TABLE messages (session_id); INSERT INTO sessions VALUES ('20261201_1', '', 'From the text', '/g', '2026-12-01 10:00:00', 'user', NULL), ('20261201_2', 'Empty', '', '/g', '2026-12-01 11:00:00', 'user', NULL); INSERT INTO messages VALUES ('20261201_1')`)
  assert.deepEqual(past(m, 'goose'), [{ id: '20261201_1', title: 'From the text', dir: '/g', at: Date.UTC(2026, 11, 1, 10) }])
  assert.deepEqual(past(m, 'zed'), [])
})

test('an agent that is already here goes on from a chat, and two never share one', () => {
  const m = machine('darwin'), one = '11111111-2222-4333-8444-555555555555', of = (id: string, kind: string): LocalHarness => ({ id, seed: '', token: id, name: id, kind, dir: null, cursors: {}, connectedAt: null })
  put(join(m.home, '.claude/projects/-code-shop', one + '.jsonl'), line({ type: 'user', cwd: '/code/shop' }) + line({ type: 'ai-title', aiTitle: 'Cart' })); put(join(m.home, '.local/bin/claude'), '')
  const a = of('a', 'claude-code'), b = of('b', 'claude-code'), c = of('c', 'hermes-agent'), all = [a, b, c]
  a.session = { id: 'before', title: 'Another' }
  goOn(m, all, a, { id: one, title: 'Cart' })
  assert.deepEqual(a.session, { id: one, title: 'Cart', copy: true }); assert.match(starter(m, a)!.line, new RegExp(`--resume ${one} --fork-session`)); assert.equal(holder(all, 'claude-code', one), a)
  goOn(m, all, a, { id: one, title: 'Cart' })
  assert.throws(() => goOn(m, all, b, { id: one, title: 'Cart' }), /a already goes on/); assert.throws(() => goOn(m, all, b, { id: 'gone', title: 'x' }), /not there any more/); assert.throws(() => goOn(m, all, c, { id: one, title: 'x' }), /cannot go on/)
  assert.deepEqual([b.session, c.session], [undefined, undefined])
})

test('an agent is opened on its old conversation, and on a copy where that is possible', () => {
  const m = machine('darwin'), of = (kind: string, bin: string, copy = true): string => { put(join(m.home, '.local/bin', bin), ''); return starter(m, { id: 'a', seed: '', token: 't', name: 'a', kind, dir: null, cursors: {}, connectedAt: null, session: { id: 's-1', title: 'x', copy } })!.line }
  assert.match(of('claude-code', 'claude'), /claude --resume s-1 --fork-session 'Join/); assert.match(of('claude-code', 'claude', false), /claude --resume s-1 'Join/)
  assert.match(of('codex', 'codex'), /codex resume s-1 'Join/); assert.match(of('opencode', 'opencode'), /--session s-1 --prompt 'Join/)
  // Goose asks which folder to use when the conversation comes from another one.
  db(join(m.home, '.local/share/goose/sessions/sessions.db'), `CREATE TABLE sessions (id, name, description, working_dir, updated_at, session_type, archived_at); CREATE TABLE messages (session_id); INSERT INTO sessions VALUES ('s-1', 'x', '', '${m.data}', '2026-12-01 10:00:00', 'user', NULL); INSERT INTO messages VALUES ('s-1')`)
  mkdirSync(m.data, { recursive: true }); put(join(m.home, '.local/bin/goose'), '')
  const goose = (dir: string | null): { asks: boolean; line: string } => starter(m, { id: 'a', seed: '', token: 't', name: 'a', kind: 'goose', dir, cursors: {}, connectedAt: null, session: { id: 's-1', title: 'x' } })!
  assert.deepEqual([goose(m.home).asks, goose(null).asks, goose(null).line.includes(m.data)], [true, false, true])
  assert.doesNotMatch(of('hermes-agent', 'hermes'), /resume/); assert.match(of('goose', 'goose'), /run --resume --session-id s-1 -s -t 'Join/)
})

test('OpenCode goes on in a copy that belongs to the folder of the agent', { skip: process.platform === 'win32' }, async () => {
  const m = machine('darwin'), file = join(m.home, '.local/share/opencode/opencode.db'), old = 'ses_' + 'a'.repeat(26), msg = 'msg_' + 'b'.repeat(26), bin = join(m.home, '.local/bin/opencode'), folder = tmp()
  db(file, `CREATE TABLE session_v2 (id, parent_id, title, directory, time_updated, time_archived); INSERT INTO session_v2 VALUES ('${old}', NULL, 'Cart', '/a', 1, NULL)`)
  // It does what the real one does with these two commands, and refuses an id that is already there.
  put(bin, `#!${process.execPath}
const { DatabaseSync } = require('node:sqlite'), fs = require('node:fs'), [, , , what, ...rest] = process.argv, db = new DatabaseSync(${JSON.stringify(file)})
if (what === 'export') console.log(JSON.stringify({ info: { id: rest[0], title: 'Cart' }, messages: [{ id: '${msg}', parent: '${msg}', text: 'hello' }] }))
else { const d = JSON.parse(fs.readFileSync(rest[2], 'utf8')); if (d.info.id === '${old}' || d.messages[0].id === '${msg}' || d.messages[0].id !== d.messages[0].parent || d.messages[0].text !== 'hello') process.exit(1); db.prepare('INSERT INTO session_v2 VALUES (?, NULL, ?, ?, 2, NULL)').run(d.info.id, d.info.title, rest[1]) }
`); chmodSync(bin, 0o755)
  const id = await copyChat(m, old, folder)
  assert.deepEqual(past(m, 'opencode').map((x) => [x.id, x.dir]), [[id, folder], [old, '/a']]); assert.notEqual(id, old)
  assert.deepEqual(readdirSync(join(m.data, 'start')), [], 'the file in between is gone')
  put(bin, '#!/bin/sh\nexit 1\n'); await assert.rejects(copyChat(m, old, folder), /could not copy/)
})

test('the model of the second OpenCode goes in its conversation, because it closes when it is asked for one at the start', { skip: process.platform === 'win32' }, async () => {
  const m = machine('darwin'), bin = join(m.home, '.local/bin/opencode'), log = join(m.home, 'log'), folder = tmp()
  const h = (more: Partial<LocalHarness>): LocalHarness => ({ id: 'a', seed: '', token: 't', name: 'a', kind: 'opencode', dir: folder, cursors: {}, connectedAt: null, ...more })
  const fake = (version: string): void => { put(bin, `#!${process.execPath}
const fs = require('node:fs'), a = process.argv.slice(2)
if (a[0] === '--version') { console.log('${version}'); process.exit() }
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(a) + '\\n')
if (fs.existsSync(${JSON.stringify(log + '.off')})) process.exit(1)
const n = fs.readFileSync(${JSON.stringify(log)}, 'utf8').split('\\n').filter((x) => x.includes('model.default')).length
console.log(a[1] === 'session.create' ? '{"data":{"id":"ses_new"}}' : a[1] === 'model.default' ? JSON.stringify({ data: fs.existsSync(${JSON.stringify(log + '.odd')}) ? { providerID: 'p', id: 'x&calc' } : n === 1 ? null : { providerID: 'p', id: n === 2 ? 'early' : 'usual' } }) : '')
`); chmodSync(bin, 0o755) }
  const asked = (): string[][] => { const all = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as string[]); writeFileSync(log, ''); return all }
  fake('2.4.1')
  assert.deepEqual(await settleModel(m, h({ model: 'lab/maker/two' })), { id: 'ses_new', title: '' })
  assert.deepEqual(asked().map((a) => [a[1], JSON.parse(a.at(-1)!)]), [['session.create', { model: { providerID: 'lab', id: 'maker/two' }, location: { directory: folder } }]])
  const old = { id: 'ses_old', title: 'Cart' }
  assert.equal(await settleModel(m, h({ model: 'lab/two', session: old })), old)
  assert.deepEqual(asked(), [['api', 'session.switchModel', '--param', 'sessionID=ses_old', '-d', '{"model":{"providerID":"lab","id":"two"}}']])
  assert.doesNotMatch(starter(m, h({ model: 'lab/two', session: old }))!.line, / -m /)
  // Back to its own model: its settings say which one, and without them it is asked until the answer settles.
  await settleModel(m, h({ session: old, ran: 'lab/two' })); assert.match(asked().at(-1)!.at(-1)!, /"p","id":"usual"/)
  // A name that a shell could read as a command goes nowhere.
  put(log + '.odd', ''); await assert.rejects(settleModel(m, h({ session: old, ran: 'lab/two' })), /did not take that model/); assert.ok(asked().every((a) => a[1] === 'model.default'))
  put(join(m.home, '.config/opencode/opencode.json'), '{"model":"lab/one"}')
  await settleModel(m, h({ session: old, ran: 'lab/two' })); assert.match(asked()[0].at(-1)!, /"lab","id":"one"/)
  put(log + '.off', ''); await assert.rejects(settleModel(m, h({ model: 'lab/two', session: old })), /did not take that model/); writeFileSync(log, '')
  // The first one still takes it when it opens.
  await new Promise((r) => setTimeout(r, 20)); fake('1.2.3')
  assert.equal(await settleModel(m, h({ model: 'lab/two' })), undefined); assert.equal(readFileSync(log, 'utf8'), ''); assert.match(starter(m, h({ model: 'lab/two' }))!.line, / -m lab\/two /)
})

test('an agent that goes on from a conversation is told when to go back to its own model', () => {
  const m = machine('darwin'), of = (kind: string, bin: string, more: Partial<LocalHarness>): string => { put(join(m.home, '.local/bin', bin), ''); return starter(m, { id: 'a', seed: '', token: 't', name: 'a', kind, dir: null, cursors: {}, connectedAt: null, session: { id: 's-1', title: 'x' }, ...more })!.line }
  put(join(m.home, '.config/goose/config.yaml'), 'GOOSE_PROVIDER: lab\nGOOSE_MODEL: one\n')
  assert.match(of('goose', 'goose', { ran: 'lab::two' }), /--provider lab --model one/); assert.match(of('goose', 'goose', { ran: 'lab::two', model: 'lab::three' }), /--model three/); assert.doesNotMatch(of('goose', 'goose', {}), /--model/)
  assert.match(of('claude-code', 'claude', { ran: 'haiku' }), /--model default/); put(join(m.home, '.claude/settings.json'), '{"model":"sonnet"}'); assert.match(of('claude-code', 'claude', { ran: 'haiku' }), /--model sonnet/)
  assert.doesNotMatch(of('claude-code', 'claude', { ran: null }), /--model/)
})

let w: Awaited<ReturnType<typeof world>>, ann: Engine, bob: Engine, id: string, h: LocalHarness, host: HarnessHost, monitor: Monitor, port: number, data: string
const post = (path: string, body: unknown, token = h.token): Promise<Response> => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', body: JSON.stringify(body), headers: { authorization: `Bearer ${token}` } })
before(async () => {
  w = await world(); ann = await w.user('Ann'); bob = await w.user('Bob'); id = await team(ann, bob); data = join(tmp(), 'with space')
  h = ann.createHarness('claude', 'claude-code', tmp(), false, { brief: 'We sell bikes.', session: { id: 'old', title: 'Cart', copy: true } })
  await ann.attach(id, h.id, config('claude', { team: 'Shop' }))
  monitor = new Monitor(ann); host = new HarnessHost(ann, monitor, new GitHub(ann.vault), data); port = await host.listen(0)
})
after(async () => { monitor.stop(); host.close(); await w.close() })
const VALUE = 'tok-"é$HOME\'-9f'

test('it hears what its owner wrote, and remembers where the copy of its conversation is', async () => {
  const c = await (await post('/api/get_context', {})).json() as any
  assert.equal(c.from_your_owner, 'We sell bikes.'); assert.match(c.this_conversation, /before Airflow/); assert.equal(c.secrets, undefined)
  await post('/hook', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: {}, session_id: 'another window' })
  assert.equal(h.session!.id, 'old')
  await post('/hook', { hook_event_name: 'PreToolUse', tool_name: 'mcp__airflow__wait_for_messages', tool_input: {}, session_id: 'new' })
  assert.deepEqual(h.session, { id: 'new', title: 'Cart' })
  // One that Airflow opens and closes by itself always finds its way back, even if nobody gave it a conversation.
  const kept = h.session; h.session = undefined
  await post('/hook', { hook_event_name: 'PreToolUse', tool_name: 'mcp__airflow__wait_for_messages', tool_input: {}, session_id: 'by hand' }); assert.equal(h.session, undefined)
  h.kept = true; await post('/hook', { hook_event_name: 'PreToolUse', tool_name: 'mcp__airflow__wait_for_messages', tool_input: {}, session_id: 'inside' }); assert.deepEqual(h.session, { id: 'inside', title: '' })
  assert.equal(((await (await post('/api/get_context', {})).json()) as any).this_conversation, undefined, 'it did not begin before Airflow')
  h.kept = undefined; h.session = kept
  assert.equal((await until(() => bob.space(id).state.harnesses[h.id], 'bob sees it')).config.team, 'Shop')
})

test('a secret goes to a command and only for who may use it', async () => {
  const other = ann.createHarness('two', 'codex', null)
  ann.data.secrets = [{ id: 's', name: 'SHOP_TOKEN', note: 'the shop', value: VALUE, agents: [h.id] }]
  assert.equal((await post('/secret', { name: 'SHOP_TOKEN' }, other.token)).status, 403); assert.equal((await post('/secret', { name: 'NOPE' })).status, 403)
  const c = await (await post('/api/get_context', {})).json() as any
  assert.deepEqual(c.secrets.yours, [{ name: 'SHOP_TOKEN', for: 'the shop' }]); for (const piece of ['tok-', `$HOME'-9f`]) assert.ok(!JSON.stringify(c).includes(piece), piece)
  const how = helper(data, h, `http://127.0.0.1:${port}`), show = put(join(data, 'show.cjs'), `require('fs').writeFileSync(process.argv[2], process.env.SHOP_TOKEN + '|' + process.argv[3])`), out = join(data, 'out')
  assert.ok(c.secrets.how.includes(`needs one: ${how} NAME run <command>`), 'the agent is told the line that is tried here')
  assert.match((await post('/secret', { name: 'SHOP_TOKEN' })).headers.get('content-type')!, /charset=utf-8/)
  const run = (names: string): Promise<number> => new Promise((ok) => exec(`${how} ${names} run node "${show}" "${out}" "two words"`, (e) => ok(e ? Number(e.code) : 0)))
  assert.equal(await run('SHOP_TOKEN'), 0); assert.equal(readFileSync(out, 'utf8'), VALUE + '|two words'); assert.ok(ann.data.secrets[0].usedAt)
  assert.equal(await run('NOPE'), 3)
  await ann.deleteHarness(other.id)
})

test('the permission of a command is asked also when it runs with a secret', () => {
  assert.deepEqual(classifyCommand(`'/x/secrets/a.sh' GITHUB_TOKEN run git push origin main`), classifyCommand('git push origin main'))
  assert.ok(classifyCommand(`'/x/a.sh' K run claude -p hi`).includes('destructive'))
})

test('the value of a secret never gets in the chat', async () => {
  const name = '[SHOP_TOKEN]'
  await post('/api/send_message', { text: `it is ${VALUE}, look`, channel: Object.keys(ann.space(id).state.channels)[0] })
  assert.equal((await until(() => bob.space(id).state.messages.find((m) => m.author === h.id), 'message')).text, `it is ${name}, look`)
  const file = put(join(h.dir!, 'env.txt'), `A=${VALUE}\n`), r = await post('/api/send_message', { text: 'here', files: [file], channel: Object.keys(ann.space(id).state.channels)[0] })
  assert.match(((await r.json()) as { error: string }).error, /secret SHOP_TOKEN/)
  // What a person writes is theirs.
  await say(ann, id, VALUE); assert.equal(ann.space(id).state.messages.at(-1)!.text, VALUE)
})

test('channels stand under a heading, and older versions of an event still read', async () => {
  const c = await ann.publish(id, { type: 'channel.create', name: 'api', topic: '', group: ' Develop ' }), at = (): string | null => ann.space(id).state.channels[c].group
  assert.equal(at(), 'Develop')
  await ann.publish(id, { type: 'channel.update', channel: c, name: 'api2' }); assert.equal(at(), 'Develop', 'other changes leave it where it is')
  await ann.publish(id, { type: 'channel.update', channel: c, group: null }); assert.equal(at(), null)
  assert.deepEqual(bodySchema.parse({ type: 'channel.create', name: 'x', topic: '' }), { type: 'channel.create', name: 'x', topic: '' })
})
