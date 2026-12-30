import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { Engine } from '../src/main/engine.ts'
import { Files } from '../src/main/log.ts'
import { Vault } from '../src/main/vault.ts'
import { arranged, calledBy, DEFAULT_POLICY, DEFAULT_SETTINGS, effectivePolicy, inChannel, inOrder, levelIn, mayIn, mayInstruct, placeOf, readersOf } from '../src/shared/reducer.ts'
import { skillSource } from '../src/shared/source.ts'
import { findMentions } from '../src/shared/mentions.ts'
import { readSkill, repoName, untar } from '../src/main/skills.ts'
import { config, plain, say, team, until, world } from './helpers.ts'

let w: Awaited<ReturnType<typeof world>>
before(async () => { w = await world() })
after(() => w.close())
const write = (e: Engine, id: string, channel: string, text: string, author?: string): Promise<string> => e.publish(id, { type: 'message.send', channel, text, mentions: [], replyTo: null, files: [] }, author)
const texts = (e: Engine, id: string, channel: string): string[] => e.space(id).state.messages.filter((m) => m.channel === channel).map((m) => m.text)

test('a locked channel: its name is there, its messages cannot be opened, and keys follow the people', async () => {
  const [ann, bob, cat] = [await w.user('Ann'), await w.user('Bob'), await w.user('Cat')]
  const id = await team(ann, bob, cat), room = await ann.publish(id, { type: 'channel.create', name: 'money', topic: '' })
  await until(() => bob.space(id).state.channels[room] && cat.space(id).state.channels[room], 'the channel')
  await assert.rejects(bob.setAccess(id, room, { everyone: 'none', people: {} }), /not allowed/)
  await ann.setAccess(id, room, { everyone: 'none', people: { [bob.me.id]: 'write' } })
  await until(() => bob.space(id).rooms.get(room), 'bob has the key')
  await write(bob, id, room, 'salaries')
  const secret = await write(ann, id, room, 'the budget')
  await ann.publish(id, { type: 'message.edit', target: secret, text: 'the new budget' })
  await until(() => texts(bob, id, room).includes('the new budget'), 'bob reads')
  await until(() => cat.space(id).seq === ann.space(id).seq, 'cat is up to date')
  assert.equal(cat.space(id).state.channels[room].name, 'money')
  assert.equal(levelIn(cat.space(id).state, cat.me.id, room), 'none')
  assert.deepEqual([texts(cat, id, room), cat.space(id).rooms.size], [[], 0])
  await assert.rejects(write(cat, id, room, 'let me in'), /not allowed/)
  // The content did reach her computer, closed: she has it as a sealed event and no way to open it.
  assert.ok(!readFileSync(join((cat.vault as Vault).dir, 'spaces', id + '.jsonl'), 'utf8').includes('budget'))
  // She is let in to read: what was written before opens too, but she still cannot write.
  await ann.setAccess(id, room, { everyone: 'none', people: { [bob.me.id]: 'write', [cat.me.id]: 'read' } })
  await until(() => texts(cat, id, room).includes('the new budget'), 'cat reads the past')
  assert.deepEqual(texts(cat, id, room), texts(ann, id, room))
  await assert.rejects(write(cat, id, room, 'hi'), /not allowed/)
  // Bob is out: new keys, and nothing new for him.
  await ann.setAccess(id, room, { everyone: 'none', people: { [cat.me.id]: 'read' } })
  assert.equal(ann.space(id).state.channels[room].n, 2)
  await write(ann, id, room, 'after bob')
  await until(() => texts(cat, id, room).includes('after bob'), 'cat goes on')
  assert.ok(!texts(bob, id, room).includes('after bob') && bob.space(id).rooms.get(room)!.length === 1)
  // Everything opens again after a restart.
  const again = new Engine(new Vault((cat.vault as Vault).dir, plain), new Files((cat.vault as Vault).dir))
  assert.deepEqual(texts(again, id, room), texts(ann, id, room))
  // Open for everybody: the past opens for bob as well.
  await ann.setAccess(id, room, null)
  await until(() => texts(bob, id, room).includes('after bob'), 'bob is back')
  // Whoever joins later gets the keys from an admin, without anybody asking.
  const dan = await w.user('Dan')
  await dan.openLink(await ann.createInvite(id, 1, 1))
  await until(() => texts(dan, id, room).includes('after bob'), 'dan reads')
})

test('one person can have more or less than the role', async () => {
  const [ann, bob] = [await w.user('Ann'), await w.user('Bob')]
  const id = await team(ann, bob)
  await assert.rejects(bob.publish(id, { type: 'member.perms', user: bob.me.id, perms: { invite: true } }), /not allowed/)
  await assert.rejects(bob.publish(id, { type: 'channel.create', name: 'x', topic: '' }), /not allowed/)
  await ann.publish(id, { type: 'member.perms', user: bob.me.id, perms: { createChannels: true, addHarness: false } })
  await until(() => bob.space(id).state.members[bob.me.id].perms.createChannels, 'the exception')
  await bob.publish(id, { type: 'channel.create', name: 'x', topic: '' })
  const h = bob.createHarness('codex', 'codex', null)
  await assert.rejects(bob.attach(id, h.id, config('codex')), /not allowed/)
})

test('who may write: the Space says it, a channel can say otherwise, and a person can be an exception', async () => {
  const [ann, bob, cat] = [await w.user('Ann'), await w.user('Bob'), await w.user('Cat')]
  const id = await team(ann, bob, cat), general = Object.keys(ann.space(id).state.channels)[0], side = await ann.publish(id, { type: 'channel.create', name: 'side', topic: '' })
  const s = ann.space(id).state, level = (e: Engine, c: string): string => levelIn(s, e.me.id, c), same = (): Promise<unknown> => until(() => [bob, cat].every((e) => e.space(id).seq === ann.space(id).seq), 'same page')
  await ann.publish(id, { type: 'space.update', settings: { ...s.settings, write: 'moderator' } }); await same()
  assert.deepEqual([level(ann, general), level(bob, general), level(bob, side)], ['write', 'read', 'read'])
  await assert.rejects(write(bob, id, general, 'hi'), /not allowed/)
  await assert.rejects(bob.publish(id, { type: 'channel.update', channel: side, rules: { write: 'guest' } }), /not allowed/)
  // One channel is open anyway, and one person may write everywhere.
  await ann.publish(id, { type: 'channel.update', channel: side, rules: { write: 'member' } })
  await ann.publish(id, { type: 'member.perms', user: cat.me.id, perms: {}, write: true }); await same()
  await write(bob, id, side, 'hi'); await write(cat, id, general, 'hi')
  // Silenced: read only, also what was already written, and its agents with it.
  const said = await write(cat, id, side, 'one more'), h = cat.createHarness('codex', 'codex', null); await cat.attach(id, h.id, config('codex'))
  await ann.publish(id, { type: 'member.perms', user: cat.me.id, perms: {}, write: false }); await same()
  assert.deepEqual([level(cat, general), level(cat, side)], ['read', 'read'])
  await assert.rejects(write(cat, id, side, 'hey'), /not allowed/); await assert.rejects(write(cat, id, side, 'hey', h.id), /not allowed/)
  await assert.rejects(cat.publish(id, { type: 'message.edit', target: said, text: 'changed' }), /not allowed/)
  // A name on the list of the channel is the last word.
  await ann.setAccess(id, side, { everyone: 'write', people: { [cat.me.id]: 'write' } }); await same()
  await write(cat, id, side, 'back')
})
test('a channel says who calls the agents, reacts, sends files and starts polls', async () => {
  const [ann, bob] = [await w.user('Ann'), await w.user('Bob')]
  const id = await team(ann, bob), room = Object.keys(ann.space(id).state.channels)[0], other = await ann.publish(id, { type: 'channel.create', name: 'other', topic: '' })
  const h = ann.createHarness('codex', 'codex', null), mine = bob.createHarness('mine', 'codex', null)
  await until(() => bob.space(id).state.channels[other], 'other'); await ann.attach(id, h.id, config('codex', { instruct: 'members' })); await bob.attach(id, mine.id, config('mine'))
  const said = await write(ann, id, room, 'hello')
  const file = await bob.upload(id, 'x.txt', 'text/plain', new Uint8Array([1])), poll = (channel: string) => ({ type: 'poll.create' as const, channel, question: 'x', options: ['a', 'b'], detail: '', capability: null, approval: false })
  const send = (channel: string): Promise<string> => bob.publish(id, { type: 'message.send', channel, text: '', mentions: [], replyTo: null, files: [file] })
  await ann.publish(id, { type: 'channel.update', channel: room, rules: { agents: 'admin', react: 'admin', files: 'admin', polls: 'admin' } })
  await until(() => bob.space(id).seq === ann.space(id).seq, 'the rules')
  const s = bob.space(id).state, [x, y] = [s.harnesses[h.id], s.harnesses[mine.id]]
  assert.deepEqual([mayInstruct(s, x, bob.me.id, room), mayInstruct(s, x, bob.me.id, other), mayInstruct(s, x, ann.me.id, room), mayInstruct(s, y, bob.me.id, room)], [false, true, true, true])
  assert.deepEqual([mayIn(s, bob.me.id, room, 'react'), mayIn(s, bob.me.id, other, 'react')], [false, true])
  await assert.rejects(bob.publish(id, { type: 'message.react', target: said, emoji: '🚀' }), /not allowed/)
  await assert.rejects(send(room), /not allowed/); await assert.rejects(bob.publish(id, poll(room)), /not allowed/)
  await write(bob, id, room, 'words are fine'); await send(other); await bob.publish(id, poll(other))
  // Files that are not allowed are left out of a poll. The poll itself is there for everybody, as in the versions that do not know about its files.
  await ann.publish(id, { type: 'channel.update', channel: room, rules: { files: 'admin' } }); await until(() => bob.space(id).seq === ann.space(id).seq, 'the new rules')
  const [bare, full] = [await bob.publish(id, { ...poll(room), files: [file] }), await bob.publish(id, { ...poll(other), files: [file] })]
  await until(() => ann.space(id).state.index.get(full), 'the polls')
  assert.deepEqual([bare, full].map((x) => ann.space(id).state.index.get(x)!.files.length), [0, 1])
})

test('a message is for the agents it names or answers, and otherwise for those that listen to everything', async () => {
  const ann = await w.user('Ann'), bob = await w.user('Bob'), id = await team(ann, bob), room = Object.keys(ann.space(id).state.channels)[0], [x, y, z] = ['x', 'y', 'z'].map((n) => ann.createHarness(n, 'codex', null))
  await ann.attach(id, x.id, config('x')); await ann.attach(id, y.id, config('y', { listen: 'all' })); await ann.attach(id, z.id, config('z', { channels: [] }))
  const send = async (by: Engine, mentions: string[], replyTo: string | null = null, as?: string): Promise<string> => by.publish(id, { type: 'message.send', channel: room, text: 'hey', mentions, replyTo, files: [] }, as)
  const said = await send(ann, [], null, x.id), ids = [await send(ann, [x.id]), await send(ann, [], said), await send(ann, []), await send(ann, [x.id, z.id], null), said]
  await until(() => bob.space(id).seq === ann.space(id).seq, 'all of it'); ids.push(await send(bob, [x.id, y.id])); await until(() => ann.space(id).state.index.get(ids[5]), 'Bob')
  const s = ann.space(id).state, who = (m: string): string[][] => { const c = calledBy(s, s.index.get(m)!); return [c.direct, c.others].map((l) => l.map((h) => h.config.name)) }
  // Z is not in the channel, an agent calls nobody this way, and Bob may not instruct them.
  assert.deepEqual(ids.map(who), [[['x'], []], [['x'], ['y']], [[], ['y']], [['x'], []], [[], []], [[], []]])
})

test('who read a message is told only where the Space wants it, and only from then on', async () => {
  const [ann, bob] = [await w.user('Ann'), await w.user('Bob')], id = await team(ann, bob), general = Object.keys(ann.space(id).state.channels)[0]
  const both = (what: string): Promise<unknown> => until(() => ann.space(id).state.seq === bob.space(id).state.seq, what), look = (m: string): ReturnType<typeof readersOf> => readersOf(ann.space(id).state, ann.space(id).state.index.get(m)!), turn = (receipts: boolean): Promise<string> => ann.publish(id, { type: 'space.update', settings: { ...ann.space(id).state.settings, receipts } })
  const old = await write(ann, id, general, 'before'); await both('before')
  await assert.rejects(bob.publish(id, { type: 'message.read', target: old }), /not allowed/); assert.equal(look(old), null)
  await assert.rejects(bob.publish(id, { type: 'space.update', settings: { ...DEFAULT_SETTINGS, receipts: true } }), /not allowed/)
  await turn(true); const one = await write(ann, id, general, 'one'), two = await write(ann, id, general, 'two'); await both('two')
  assert.deepEqual([look(old), look(one)], [null, { read: [], not: [bob.me.id] }])
  // Marked in a list is not read. On the screen it is, once for both messages.
  bob.markRead(id, general); bob.markRead(id, general, true); bob.markRead(id, general, true)
  await until(() => look(two)?.read.length, 'read')
  assert.deepEqual([look(one)!.read[0].id, look(one)!.not], [bob.me.id, []]); assert.ok(Math.abs(look(one)!.read[0].at - Date.now()) < 60_000)
  assert.equal(ann.space(id).events.filter((e) => e.body.type === 'message.read').length, 1)
  await assert.rejects(bob.publish(id, { type: 'message.read', target: one }), /read already/)
  // An agent does not count as somebody who reads.
  const h = bob.createHarness('codex', 'codex', null); await bob.attach(id, h.id, config('codex')); await assert.rejects(bob.publish(id, { type: 'message.read', target: two }, h.id), /not allowed/)
  await turn(false); assert.equal(look(two), null); await turn(true); assert.equal(look(two), null)
})

test('admins limit an agent, its owner cannot undo it', async () => {
  const [ann, bob] = [await w.user('Ann'), await w.user('Bob')]
  const id = await team(ann, bob), general = Object.keys(ann.space(id).state.channels)[0], side = await ann.publish(id, { type: 'channel.create', name: 'side', topic: '' })
  const h = bob.createHarness('codex', 'codex', null)
  await until(() => bob.space(id).state.channels[side], 'side')
  await bob.attach(id, h.id, config('codex', { instruct: 'members' }))
  await until(() => ann.space(id).state.harnesses[h.id], 'codex')
  await assert.rejects(bob.publish(id, { type: 'harness.limits', harness: h.id, limits: null }), /not allowed/)
  await ann.publish(id, { type: 'harness.limits', harness: h.id, limits: { instruct: 'admins', channels: [side], policy: { ...DEFAULT_POLICY, network: 'deny' } } })
  await bob.attach(id, h.id, config('codex', { instruct: 'members', channels: null }))
  await until(() => ann.space(id).state.seq === bob.space(id).state.seq, 'same page')
  const s = ann.space(id).state, x = s.harnesses[h.id]
  assert.deepEqual([inChannel(s, x, general), inChannel(s, x, side)], [false, true])
  assert.equal(effectivePolicy(s, x).network, 'deny')
  assert.ok(mayInstruct(s, x, ann.me.id) && mayInstruct(s, x, bob.me.id))
  await assert.rejects(write(bob, id, general, 'hello', h.id), /not allowed/)
  await write(bob, id, side, 'hello', h.id)
  assert.deepEqual(findMentions(s, '@tutti come va?', side), [h.id])
  assert.deepEqual(findMentions(s, '@tutti come va?', general), [])
})

test('parts of a Space can be off', async () => {
  const ann = await w.user('Ann')
  const id = await ann.createSpace('Quiet', { name: 'Quiet', avatar: null, channels: [{ name: 'general', topic: '' }], backstage: { name: 'backstage', topic: '' }, settings: { ...DEFAULT_SETTINGS, features: { backstage: false, board: false, files: false, polls: false, wiki: false } } })
  const s = ann.space(id).state, channel = Object.keys(s.channels)[0]
  assert.equal(Object.values(s.channels).filter((c) => c.agents).length, 0)
  await assert.rejects(ann.publish(id, { type: 'task.create', title: 'x', notes: '', column: 'todo', channel: null, assignee: null, milestone: null, progress: 0 }), /not allowed/)
  await assert.rejects(ann.publish(id, { type: 'poll.create', channel, question: 'x', options: ['a', 'b'], detail: '', capability: null, approval: false }), /not allowed/)
  await assert.rejects(ann.publish(id, { type: 'page.write', page: null, base: null, title: 'x', summary: '', text: '' }), /not allowed/)
  await say(ann, id, 'still a chat')
})

test('wiki: versions, no lost changes, one page per title', async () => {
  const [ann, bob] = [await w.user('Ann'), await w.user('Bob')]
  const id = await team(ann, bob), page = (title: string, text: string, page: string | null = null, base: string | null = null) => ({ type: 'page.write' as const, page, base, title, summary: '', text })
  const first = await ann.publish(id, page('Release', 'one'))
  await assert.rejects(ann.publish(id, page('release', 'two')), /already a page/)
  await until(() => bob.space(id).state.pages[first], 'the page')
  const second = await bob.publish(id, page('Release', 'two', first, first))
  await until(() => ann.space(id).state.pages[first].rev === second, 'the new version')
  await assert.rejects(ann.publish(id, page('Release', 'three', first, first)), /in the meantime/)
  assert.deepEqual([ann.space(id).state.pages[first].text, ann.space(id).state.pages[first].past[0].text], ['two', 'one'])
})

test('channels stand where somebody put them, for everybody', async () => {
  const [ann, bob] = [await w.user('Ann'), await w.user('Bob')], id = await team(ann, bob), names = (e: Engine): string[] => inOrder(e.space(id).state).filter((c) => !c.agents).map((c) => c.name)
  for (const name of ['one', 'two']) await ann.publish(id, { type: 'channel.create', name, topic: '' })
  const s = ann.space(id).state, by = (n: string) => Object.values(s.channels).find((c) => c.name === n)!, before = names(ann)
  assert.deepEqual(before.slice(-2), ['one', 'two'])
  await assert.rejects(bob.publish(id, { type: 'channel.update', channel: by('two').id, place: -1 }), /not allowed/)
  await ann.publish(id, { type: 'channel.update', channel: by('two').id, place: (placeOf(s, by('one')) + placeOf(s, by(before[0]!))) / 2 - 100 })
  await until(() => names(bob)[0] === 'two', 'the new order'); assert.deepEqual(names(bob), ['two', ...before.filter((n) => n !== 'two')])
  assert.equal(by('two').topic, '', 'moving changes nothing else')
})
test('a skill from whatever people paste', () => {
  const of = (x: string): string[] => { const { repo, want } = skillSource(x); return [repo, want] }
  assert.deepEqual(of('a/b'), ['a/b', '']); assert.deepEqual(of(' https://github.com/a/b.git '), ['a/b', ''])
  assert.deepEqual(of('https://github.com/a/b/tree/main/skills/pdf%20forms'), ['a/b', 'pdf forms']); assert.deepEqual(of('github.com/a/b/blob/main/skills/pdf/SKILL.md?plain=1'), ['a/b', 'pdf'])
  assert.deepEqual(of('npx skillfish add a/b find-skills'), ['a/b', 'find-skills']); assert.deepEqual(of('npx -y skills add https://github.com/a/b --skill pdf'), ['a/b', 'pdf'])
  assert.throws(() => of('https://mcpmarket.com/tools/skills/pdf'), /only in a browser/); for (const x of ['', 'npx skills add', 'https://evil.example/a/b']) assert.throws(() => of(x), /owner\/name/)
})
test('skills: the head of a SKILL.md, addresses, and archives that try to get out', () => {
  assert.deepEqual(readSkill('---\nname: my skill!\ndescription: >\n  Two\n  lines\n---\n\n# Do it\n', 'x'), { name: 'my skill-', description: 'Two lines', text: '# Do it' })
  assert.equal(readSkill('no head', 'folder').name, 'folder')
  assert.equal(repoName('https://github.com/a/b/tree/main/skills'), 'a/b')
  assert.throws(() => repoName('nope'), /owner\/name/)
  const entry = (name: string, body: string, kind = '0'): Buffer => { const h = Buffer.alloc(512); h.write(name); h.write(body.length.toString(8).padStart(11, '0'), 124); h.write(kind, 156); return Buffer.concat([h, Buffer.from(body), Buffer.alloc((512 - (body.length % 512)) % 512)]) }
  const tar = Buffer.concat([entry('repo/a/SKILL.md', 'hello'), entry('repo/../../evil', 'x'), entry('repo/link', '', '2'), Buffer.alloc(1024)])
  assert.deepEqual([...untar(tar)].map(([p, b]) => [p, b.toString()]), [['a/SKILL.md', 'hello']])
})
test('the sections of a Space go where the admins put them, and new ones find a place', async () => {
  assert.deepEqual(arranged(['channels', 'g:x', 'agents', 'people']), ['channels', 'g:x', 'agents', 'people'])
  assert.deepEqual(arranged(['channels', 'g:x', 'agents', 'people'], ['people', 'gone', 'agents', 'people', 'channels']), ['people', 'agents', 'channels', 'g:x'])
  assert.deepEqual(arranged(['channels', 'agents'], ['agents']), ['channels', 'agents'], 'the first one has nobody to follow')
  const w = await world()
  try {
    const [ann, bob] = [await w.user('Ann'), await w.user('Bob')], id = await team(ann, bob), sections = ['people', 'channels']
    await assert.rejects(bob.publish(id, { type: 'space.update', settings: { ...bob.space(id).state.settings, sections } }), /not allowed/)
    await ann.publish(id, { type: 'space.update', settings: { ...ann.space(id).state.settings, sections } })
    await until(() => bob.space(id).state.settings.sections?.[0] === 'people', 'the same order for everybody')
  } finally { await w.close() }
})
test('an admin gives orders to an agent only when its owner says so, and then at once', async () => {
  const [ann, bob] = [await w.user('Ann'), await w.user('Bob')]
  const id = await team(ann, bob), general = Object.keys(ann.space(id).state.channels)[0], h = ann.createHarness('coord', 'codex', null)
  await ann.publish(id, { type: 'member.role', user: bob.me.id, role: 'admin' })
  await ann.attach(id, h.id, config('coord', { instruct: 'owner', listen: 'all', channels: [general] }))
  await until(() => bob.space(id).state.harnesses[h.id], 'coord')
  const may = (): boolean => { const s = bob.space(id).state; return mayInstruct(s, s.harnesses[h.id], bob.me.id, general) }
  assert.equal(may(), false)
  // Nobody can open the agent of somebody else, not even an admin.
  await assert.rejects(bob.publish(id, { type: 'harness.update', harness: h.id, config: config('coord', { instruct: 'admins', channels: [general] }) }), /not allowed/)
  await ann.publish(id, { type: 'harness.update', harness: h.id, config: { ...ann.space(id).state.harnesses[h.id].config, instruct: 'admins' } })
  await until(may, 'the new rule')
})
