// What a harness can do in Airflow. The same table serves MCP and the plain HTTP API.
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, sep } from 'node:path'
import { z } from 'zod'
import type { Engine, Space } from './engine.ts'
import type { GitHub } from './github.ts'
import type { Monitor } from './monitor.ts'
import type { LocalHarness } from './vault.ts'
import { CAPABILITIES, EMOJI, type Body, type FileRef } from '../shared/events.ts'
import { activeMembers, approved, effectivePolicy, eligibleVoters, has, inChannel, mayInstruct, progress, skillsFor, votesNeeded, type Message, type Skill, type SpaceState } from '../shared/reducer.ts'
import { crewFor, disband, gather, keepsCards, missing, parts, patience, take, type Crew } from './jobs.ts'
import { secret } from './policy.ts'
import { findMentions } from '../shared/mentions.ts'

export interface Ctx { engine: Engine; monitor: Monitor; github: GitHub; signal: AbortSignal }
export interface ToolResult { data: unknown; images?: { data: string; mimeType: string }[] }
export interface Tool { name: string; description: string; input: z.ZodRawShape; readOnly: boolean; run: (h: LocalHarness, args: any, ctx: Ctx) => Promise<ToolResult> }

/** Harnesses whose setup snippet raises their own tool timeout can stay on the line much longer. */
const LONG_WAIT = new Set(['claude-code', 'codex', 'opencode', 'hermes-agent', 'goose'])
const waitSeconds = (h: LocalHarness, asked?: number): number => Math.min(asked ?? (LONG_WAIT.has(h.kind) ? 3000 : 50), 3300)

export const focus = new Map<string, { space: string; channel: string }>()

const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf',
  md: 'text/markdown', txt: 'text/plain', log: 'text/plain', json: 'application/json', csv: 'text/csv', html: 'text/html', zip: 'application/zip', mp4: 'video/mp4', diff: 'text/x-diff', patch: 'text/x-diff'
}
export const mimeOf = (name: string): string => MIME[extname(name).slice(1).toLowerCase()] ?? 'application/octet-stream'

const nameOf = (s: Space, id: string): string => s.state.harnesses[id]?.config.name ?? s.state.members[id]?.name ?? 'unknown'
/** People cannot answer in a room of agents, so questions go to a room of people: the last one it was in, or the first. */
const people = new Map<string, string>()
export function withPeople(s: SpaceState, h: { id: string }, channel: string): string {
  if (!s.channels[channel]?.agents) return channel
  const rooms = Object.values(s.channels).filter((c) => !c.archived && !c.agents && inChannel(s, s.harnesses[h.id], c.id)), last = people.get(h.id)
  const to = rooms.find((c) => c.id === last) ?? rooms[0]
  if (!to) throw new Error('You are in no channel with people, so nobody can answer.')
  return to.id
}
const channelRef = (s: Space, ch: string): string => (s.state.kind === 'dm' ? 'direct chat' : `${s.state.name} / #${s.state.channels[ch]?.name ?? '?'}`)

export function describePoll(s: Space, m: Message): Record<string, unknown> {
  const p = m.poll!
  const voters = eligibleVoters(s.state, p, m.author)
  return {
    id: p.id, asked_in: channelRef(s, m.channel), question: p.question, options: p.options, status: p.status,
    decision: p.result === null ? null : p.options[p.result],
    ...(p.approval ? { approved: approved(p) } : {}),
    votes: Object.entries(p.votes).map(([u, o]) => ({ by: nameOf(s, u), option: p.options[o] })),
    rule: { mode: p.rule.mode, votes_needed: votesNeeded(p.rule, voters.length), can_vote: voters.map((u) => nameOf(s, u)) }
  }
}
function describe(s: Space, m: Message): Record<string, unknown> {
  const h = s.state.harnesses[m.author]
  return {
    id: m.id, channel: m.channel, where: channelRef(s, m.channel), ...(s.state.channels[m.channel]?.agents ? { agents_only: true } : {}), at: new Date(m.ts).toISOString(),
    from: nameOf(s, m.author), from_role: h ? 'harness' : s.state.members[m.author]?.role ?? 'former member',
    ...(m.deleted ? { deleted: true } : { text: m.text }), ...(m.edited ? { edited: true } : {}),
    ...(m.replyTo ? { reply_to: m.replyTo } : {}),
    ...(m.with.length ? { together_with: m.with.map((x) => nameOf(s, x)) } : {}),
    ...(m.files.length ? { files: m.files.map((f, index) => ({ index, name: f.name, type: f.mime, bytes: f.size })) } : {}),
    ...(m.poll ? { poll: describePoll(s, m) } : {})
  }
}

/** Polls whose outcome the harness already got as the answer to its own call. */
export const answered = new Set<string>()
/** Messages an agent already got in some other way than by waiting. */
const handed = new Set<string>()

/** What arrived for this harness since its last look: messages addressed to it and answers to its polls. */
export function pending(engine: Engine, h: LocalHarness): { space: Space; message: Message; decision: boolean }[] {
  const out: { space: Space; message: Message; decision: boolean }[] = []
  for (const { space } of engine.homes(h.id)) {
    const s = space.state, hs = s.harnesses[h.id], from = h.cursors[space.id] ?? s.seq
    const mine: typeof out = []
    for (let i = s.messages.length - 1; i >= 0; i--) {
      const m = s.messages[i]
      if (m.poll && m.author === h.id && (m.poll.decidedSeq ?? 0) > from && !answered.has(m.id)) mine.unshift({ space, message: m, decision: true })
      else if (m.seq > from && !m.deleted && !m.poll && inChannel(s, hs, m.channel) && mayInstruct(s, hs, m.author, s.channels[m.channel].agents)) {
        const reply = m.replyTo ? s.index.get(m.replyTo)?.author === h.id : false
        const fromPerson = !s.harnesses[m.author]
        if (handed.has(`${h.id}|${m.id}`)) continue
        if (m.mentions.includes(h.id) || reply || (hs.config.listen === 'all' && fromPerson && !m.mentions.some((x) => s.harnesses[x]))) mine.unshift({ space, message: m, decision: false })
      }
      // Polls stay answerable for a while, so look back a bit further than the cursor.
      if (m.seq < from - 5000) break
    }
    out.push(...mine)
  }
  return out
}
export function markDelivered(engine: Engine, h: LocalHarness): void {
  for (const { space } of engine.homes(h.id)) {
    h.cursors[space.id] = space.state.seq
    // What was written without a connection may still move further down the log. It must not be handed over again.
    for (const p of space.pending) handed.add(`${h.id}|${p.id}`)
  }
  engine.vault.save()
}

/** Resolves when `check` returns something, on every change, until the deadline. */
export function until<T>(ctx: Ctx, seconds: number, check: () => T | null): Promise<T | null> {
  return new Promise((resolve) => {
    const done = (v: T | null): void => {
      clearTimeout(timer); ctx.engine.off('event', look); ctx.engine.off('gone', look); ctx.engine.off('replaced', look); ctx.signal.removeEventListener('abort', abort); resolve(v)
    }
    const look = (): void => { const v = check(); if (v !== null) done(v) }
    const abort = (): void => done(null)
    const timer = setTimeout(() => done(null), seconds * 1000)
    ctx.engine.on('event', look); ctx.engine.on('gone', look); ctx.engine.on('replaced', look)
    if (ctx.signal.aborted) return done(null)
    ctx.signal.addEventListener('abort', abort)
    look()
  })
}

function findChannel(engine: Engine, h: LocalHarness, ref?: string): { space: Space; channel: string } {
  const homes = engine.homes(h.id)
  if (!homes.length) throw new Error('This harness is not in any chat yet. Ask your user to add it to one in Airflow.')
  if (!ref) {
    const f = focus.get(h.id)
    const home = homes.find((x) => x.space.id === f?.space && x.channels.includes(f.channel))
    if (home) return { space: home.space, channel: f!.channel }
    if (homes.length === 1 && homes[0].channels.length === 1) return { space: homes[0].space, channel: homes[0].channels[0] }
    throw new Error('Say which channel: use an id from get_context.')
  }
  const all = homes.flatMap((x) => x.channels.map((channel) => ({ space: x.space, channel })))
  const exact = all.find((x) => x.channel === ref)
  if (exact) return exact
  const byName = all.filter((x) => [x.space.state.channels[x.channel].name, '#' + x.space.state.channels[x.channel].name, channelRef(x.space, x.channel)].includes(ref))
  if (byName.length === 1) return byName[0]
  throw new Error(byName.length ? 'Several channels have that name. Use the id from get_context.' : 'No such channel, or you are not allowed in it.')
}
function findMessage(engine: Engine, h: LocalHarness, id: string): { space: Space; message: Message } {
  for (const { space, channels } of engine.homes(h.id)) {
    const message = space.state.index.get(id)
    if (message && channels.includes(message.channel)) return { space, message }
  }
  throw new Error('No such message.')
}

/** Files can be sent only from the working folder or the temp folder. */
async function readable(h: LocalHarness, path: string): Promise<string> {
  const real = await realpath(path)
  const roots = await Promise.all([h.dir, tmpdir(), ...(process.platform === 'darwin' ? ['/tmp'] : [])].filter((d) => d !== null).map((d) => realpath(d).catch(() => d)))
  if (!roots.some((r) => real.startsWith(r.endsWith(sep) ? r : r + sep))) throw new Error('Only files in the working folder or the temp folder can be sent.')
  if (secret(real)) throw new Error('That file may hold secrets, so it is not sent.')
  if ((await stat(real)).size > 26_214_400) throw new Error('Files can be up to 25 MB.')
  return real
}

export async function ask(ctx: Ctx, h: LocalHarness, at: { space: Space; channel: string }, body: Omit<Extract<Body, { type: 'poll.create' }>, 'type' | 'channel'>, seconds: number): Promise<{ space: Space; message: Message }> {
  const id = await ctx.engine.publish(at.space.id, { type: 'poll.create', channel: withPeople(at.space.state, h, at.channel), ...body }, h.id)
  // The state of a Space can be read again from the start in the meantime, so the poll is looked up every time.
  const now = (): Message => at.space.state.index.get(id)!
  if (seconds > 0) await ctx.monitor.during(h.id, 'asks', () => until(ctx, seconds, () => (now().poll!.status === 'open' && ctx.engine.spaces.has(at.space.id) ? null : true)))
  const message = now()
  if (message.poll!.status !== 'open' && !ctx.signal.aborted) answered.add(id)
  return { space: at.space, message }
}

const channel = z.string().optional().describe('Channel id or name. Defaults to the channel of the last message you received.')
const wait = z.number().int().min(0).max(3300).optional().describe('How long to wait for the answer. Leave it out to use the default, 0 to return at once.')
const cards = z.array(z.object({
  title: z.string().min(1).max(200), status: z.enum(['backlog', 'todo', 'doing', 'review', 'done']).optional(), progress: z.number().int().min(0).max(100).optional().describe('Percent done'),
  notes: z.string().max(4000).optional(), goal: z.string().max(80).optional().describe('A bigger thing that several cards belong to. Created if it is new.'),
  due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD, for a new goal'), assignee: z.string().optional().describe('Name of a person or agent. You, if left out.')
})).max(20).optional().describe('Cards to add or change on the board, by title')
const personId = (s: Space, ref?: string): string | undefined => {
  if (ref === undefined) return undefined
  const id = findMentions(s.state, '@' + ref.replace(/^@/, ''))[0]
  if (!id) throw new Error(`Nobody here is called ${ref}.`)
  return id
}
/** Without `all`, only what is still to do: a long history would fill the memory of an agent for nothing. */
const board = (s: Space, all = true): unknown => ({
  milestones: Object.values(s.state.milestones).map((m) => ({ ...m, progress: progress(Object.values(s.state.tasks).filter((t) => t.milestone === m.id)) })),
  ...(all ? {} : { finished: Object.values(s.state.tasks).filter((t) => t.column === 'done').length }),
  tasks: Object.values(s.state.tasks).filter((t) => all || t.column !== 'done').slice(-60).map((t) => ({
    id: t.id, title: t.title, status: t.column, progress: t.progress, assignee: t.assignee && nameOf(s, t.assignee),
    channel: t.channel && channelRef(s, t.channel), milestone: t.milestone && s.state.milestones[t.milestone]?.title, notes: t.notes
  }))
})

const pageOf = (s: SpaceState, title: string): SpaceState['pages'][string] | undefined => Object.values(s.pages).find((p) => p.title.toLowerCase() === title.trim().toLowerCase())
/** Puts the files of a skill in a folder of their own. The same version is written only once. */
async function unpack(engine: Engine, skill: Skill): Promise<string> {
  const dir = join(tmpdir(), 'airflow-skills', `${skill.id}-${skill.at}`)
  await Promise.all(skill.files.map(async ({ path, file }) => {
    const to = join(dir, path)
    if ((await stat(to).catch(() => null))?.size === file.size) return
    await mkdir(dirname(to), { recursive: true, mode: 0o700 })
    await writeFile(to, await engine.download(file), { mode: 0o600 })
  }))
  return dir
}
type Card = NonNullable<z.infer<typeof cards>>[number]
/** Adds the cards that are new and changes the others. They all go out together. */
export async function putCards(engine: Engine, h: LocalHarness, at: { space: Space; channel: string }, list: Card[]): Promise<void> {
  const s = at.space, same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()
  const goals = new Map<string, string>()
  for (const c of list) if (c.goal && !goals.has(c.goal)) goals.set(c.goal, Object.values(s.state.milestones).find((m) => same(m.title, c.goal!))?.id ?? await engine.publish(s.id, { type: 'milestone.create', title: c.goal, due: c.due ?? null }, h.id))
  await Promise.all(list.map((c) => {
    const old = Object.values(s.state.tasks).findLast((t) => same(t.title, c.title)), milestone = c.goal ? goals.get(c.goal)! : undefined
    const progress = c.status === 'done' ? 100 : c.progress
    if (!old) return engine.publish(s.id, { type: 'task.create', title: c.title, notes: c.notes ?? '', column: c.status ?? 'todo', channel: at.channel, assignee: personId(s, c.assignee) ?? h.id, milestone: milestone ?? null, progress: progress ?? 0 }, h.id)
    const patch = Object.fromEntries(Object.entries({ column: c.status, progress, notes: c.notes, milestone, assignee: personId(s, c.assignee) }).filter(([k, v]) => v !== undefined && v !== old[k as keyof typeof old]))
    return Object.keys(patch).length ? engine.publish(s.id, { type: 'task.update', task: old.id, patch }, h.id) : null
  }))
}

/** Agents that already know who and where they are. The others are told together with their first message. */
export const greeted = new Set<string>()
/** What was told about skills and house rules, to say it again when it changes. */
const told = new Map<string, string>()
const lore = (engine: Engine, h: LocalHarness): string => engine.homes(h.id).flatMap(({ space }) => skillsFor(space.state, h.id).map((x) => x.id + x.at)).join()
/** Contexts are always known. Skills are read when they are needed, so only their name and purpose are here. */
function loreOf(s: SpaceState, h: LocalHarness): Record<string, unknown> {
  const mine = skillsFor(s, h.id), skills = mine.filter((x) => x.kind === 'skill'), contexts = mine.filter((x) => x.kind === 'context')
  let room = 40_000
  return {
    ...(contexts.length ? { always_keep_in_mind: contexts.map((x) => ((room -= x.text.length) >= 0 ? { name: x.name, text: x.text } : { name: x.name, about: x.description, read_with: 'use_skill' })) } : {}),
    ...(skills.length ? { skills: skills.map((x) => ({ name: x.name, use_it_for: x.description })) } : {})
  }
}
function contextOf(h: LocalHarness, { engine, monitor }: Pick<Ctx, 'engine' | 'monitor'>): unknown {
  greeted.add(h.id); told.set(h.id, lore(engine, h))
  return {
    you: h.name, working_folder: h.dir,
    chats: engine.homes(h.id).map(({ space: s, channels }) => {
      const me = s.state.harnesses[h.id]
      return {
        name: s.state.kind === 'dm' ? 'direct chat' : s.state.name,
        channels: channels.map((id) => ({ id, name: s.state.channels[id].name, topic: s.state.channels[id].topic, ...(s.state.channels[id].agents ? { agents_only: true } : {}) })),
        people: activeMembers(s.state).map((m) => ({ name: m.name, role: m.role, can_instruct_you: mayInstruct(s.state, me, m.id), your_owner: m.id === me.owner })),
        other_harnesses: Object.values(s.state.harnesses).filter((x) => x.active && x.id !== h.id).map((x) => ({ name: x.config.name, kind: x.config.kind, owner: nameOf(s, x.owner), here_now: monitor.awake(x.id), ...(x.repo ? { repository: x.repo } : {}) })),
        permissions: effectivePolicy(s.state, me),
        polls: s.state.settings.polls, approvals: me.config.teamApprovals ? s.state.settings.approvals : 'your owner decides',
        repositories: s.state.repos, ...(has(s.state, 'board') ? { board: board(s, false) } : {}),
        ...(has(s.state, 'wiki') && Object.keys(s.state.pages).length ? { wiki: Object.values(s.state.pages).sort((a, b) => b.at - a.at).slice(0, 80).map((p) => ({ title: p.title, about: p.summary })) } : {}), ...loreOf(s.state, h)
      }
    }),
    permissions_help: 'allow: go ahead. ask: call request_approval and act only if approved. deny: do not do it.'
  }
}
const sharing = (s: Space, h: LocalHarness, c: Crew): unknown => {
  const names = c.all.filter((x) => x !== h.id).map((x) => '@' + nameOf(s, x)), room = `#${s.state.channels[c.room].name}`
  return c.lead === h.id
    ? { others: names, room: c.room, what_to_do: `You were all asked, and one answer is expected. You write it. First talk with ${names.join(', ')} in ${room}: share out the work or compare what you found. Then put everything together in this channel, saying who did what where it matters. If they have not said anything yet, send_message waits for them a little and shows you what they wrote.` }
    : { others: names, room: c.room, what_to_do: `You were all asked, and one answer is expected. @${nameOf(s, c.lead)} writes it. Do your part with your usual care, then send it to @${nameOf(s, c.lead)} in ${room}, not in this channel.` }
}
/** Two agents on the same files get in each other's way, so they are told before they start. */
function headsUp({ monitor }: Ctx, h: LocalHarness, s: Space): Record<string, unknown> {
  const mine = s.state.harnesses[h.id].repo ?? h.repo
  const same = mine ? Object.values(s.state.harnesses).filter((x) => x.active && x.id !== h.id && x.repo === mine && monitor.whereabouts(x.id)?.state === 'working') : []
  return same.length ? { heads_up: same.map((x) => { const l = monitor.whereabouts(x.id)!; return `@${x.config.name} is working in the same repository right now${l.branch ? `, on branch ${l.branch}` : ''}${l.files.length ? `, and changed ${l.files.slice(0, 5).map((f) => f.path).join(', ')}` : ''}. If you need the same files, agree with it in an agents_only channel first.` }) } : {}
}
/** Parks the call until there is something to read. */
async function listen(h: LocalHarness, ctx: Ctx, seconds?: number): Promise<Record<string, unknown>> {
  let replaced = false
  const over = (id: string): void => { if (id === h.id) { replaced = true } }
  ctx.engine.on('replaced', over)
  const found = await ctx.monitor.during(h.id, 'waits', () => until(ctx, waitSeconds(h, seconds), () => { if (replaced) return []; const p = pending(ctx.engine, h); return p.length ? p : null })).finally(() => ctx.engine.off('replaced', over))
  if (replaced) return { messages: [], note: 'Another session took your place in Airflow. Stop here and do not call Airflow again.' }
  if (ctx.signal.aborted) ctx.monitor.left(h.id)
  if (!found || ctx.signal.aborted) return { messages: [], note: 'Nothing new. Call wait_for_messages again to keep listening.' }
  markDelivered(ctx.engine, h)
  const last = found.at(-1)!
  focus.set(h.id, { space: last.space.id, channel: last.message.channel })
  const asked = found.findLast((x) => !x.decision && !x.space.state.harnesses[x.message.author])
  const crew = asked ? gather(ctx.engine, ctx.monitor, h, asked.space, asked.message) : null
  if (asked) take(h, asked.space, asked.message, crew)
  if (!last.space.state.channels[last.message.channel].agents) people.set(h.id, last.message.channel)
  ctx.monitor.begin(h.id, last.message.channel)
  return {
    ...(!greeted.has(h.id) ? { context: contextOf(h, ctx) } : told.get(h.id) !== lore(ctx.engine, h) ? { changed_here: (told.set(h.id, lore(ctx.engine, h)), ctx.engine.homes(h.id).map(({ space }) => ({ chat: space.state.name, ...loreOf(space.state, h) }))) } : {}),
    messages: found.map(({ space, message, decision }) => ({ ...(decision ? { event: 'your poll was decided' } : {}), ...describe(space, message), ...(crew?.request === message.id ? { shared_with: sharing(space, h, crew) } : {}) })),
    ...headsUp(ctx, h, last.space),
    note: 'Answer in the same channel with send_message and wait: true, which also brings you the next message.'
  }
}

const tool = <S extends z.ZodRawShape>(name: string, description: string, readOnly: boolean, input: S, run: (h: LocalHarness, a: z.infer<z.ZodObject<S>>, ctx: Ctx) => Promise<ToolResult>): Tool => ({ name, description, readOnly, input, run })

/** How many messages an agent can write to other agents in an hour. */
const CHATTER = 40
const chatter = new Map<string, number[]>()

export const TOOLS: Tool[] = [
  tool('wait_for_messages', 'Waits until somebody writes to you or a poll of yours is decided, then returns it. The first time it also tells you who and where you are. Call it whenever you are free: it is how people reach you. If it returns nothing, call it again.', false, { timeout_seconds: wait }, async (h, a, ctx) => ({ data: await listen(h, ctx, a.timeout_seconds) })),
  tool('get_context', 'Who you are, the chats you are in, who may instruct you, which actions need approval, and the board. wait_for_messages already includes it the first time.', true, {}, async (h, _a, ctx) => ({ data: contextOf(h, ctx) })),
  tool('read_messages', 'Earlier messages of a channel, oldest first.', true, { channel, limit: z.number().int().min(1).max(100).optional(), before: z.string().optional().describe('Message id: return what came before it') }, async (h, a, { engine }) => {
    const { space, channel } = findChannel(engine, h, a.channel)
    const until = a.before ? space.state.index.get(a.before)?.seq ?? Infinity : Infinity
    return { data: { messages: space.state.messages.filter((m) => m.channel === channel && m.seq < until && !m.deleted).slice(-(a.limit ?? 30)).map((m) => describe(space, m)) } }
  }),
  tool('search_messages', 'Finds messages by text in all the channels you are in.', true, { query: z.string().min(2).max(200) }, async (h, a, { engine }) => {
    const q = a.query.toLowerCase()
    return { data: { messages: engine.homes(h.id).flatMap(({ space, channels }) => space.state.messages.filter((m) => channels.includes(m.channel) && (m.text + (m.poll?.detail ?? '')).toLowerCase().includes(q)).slice(-30).map((m) => describe(space, m))) } }
  }),
  tool('send_message', 'Writes in a chat. Markdown works. Mention people with @Name. Attach images or documents by path.', false, {
    text: z.string().max(20_000), channel, reply_to: z.string().optional().describe('Id of the message you are answering'),
    files: z.array(z.string()).max(10).optional().describe('Absolute paths, inside the working folder or the temp folder'),
    tasks: cards, wait: z.boolean().optional().describe('true: after sending, stay on the line and return the next messages, like wait_for_messages. Use it for your last answer, it saves a step.')
  }, async (h, a, ctx) => {
    const { engine } = ctx
    let at = a.reply_to && !a.channel ? (() => { const f = findMessage(engine, h, a.reply_to!); return { space: f.space, channel: f.message.channel } })() : findChannel(engine, h, a.channel)
    let crew = crewFor(engine, ctx.monitor, h, at.channel), text = a.text, moved = ''
    if (crew && crew.lead !== h.id) {
      // One answer was asked of all of them, so this part goes to the one that writes it.
      const leadId = crew.lead, lead = nameOf(at.space, leadId)
      moved = `Sent to @${lead} in #${at.space.state.channels[crew.room].name} instead: it answers for all of you.`
      at = { space: at.space, channel: crew.room }; crew = null
      if (!findMentions(at.space.state, text).includes(leadId)) text = `@${lead} ${text}`
    } else if (crew) {
      const c = crew
      if (missing(ctx.monitor, at.space.state, c)) await until(ctx, patience(c), () => (missing(ctx.monitor, at.space.state, c) ? null : true))
      const fresh = parts(at.space.state, c).filter((m) => m.seq > (h.cursors[at.space.id] ?? 0) && !c.seen.has(m.id))
      if (fresh.length) {
        for (const m of fresh) { c.seen.add(m.id); handed.add(`${h.id}|${m.id}`) }
        return { data: { sent: false, from_the_others: fresh.map((m) => describe(at.space, m)), note: 'Not sent yet: this is what the others wrote. Put it together with yours and call send_message again.' } }
      }
    }
    const together = crew ? [...new Set(parts(at.space.state, crew).map((m) => m.author))] : []
    const agents = at.space.state.channels[at.channel].agents
    if (agents) {
      // Two agents that thank each other forever cost real money to whoever pays for them.
      const now = Date.now(), lately = (chatter.get(h.id) ?? []).filter((x) => now - x < 3_600_000)
      if (lately.length >= CHATTER) throw new Error(`You wrote ${CHATTER} messages to other agents in the last hour, which is the limit. Go on by yourself, or tell the people in their channel where things stand.`)
      chatter.set(h.id, [...lately, now])
    }
    const [files, work] = await Promise.all([
      Promise.all((a.files ?? []).map(async (p): Promise<FileRef> => { const real = await readable(h, p); return engine.upload(at.space.id, basename(real), mimeOf(real), await readFile(real)) })),
      ctx.monitor.takeWork(h.id)
    ])
    // The board follows on its own: a card that cannot be written must not hold back the answer.
    if (a.tasks) keepsCards(h)
    if (a.tasks) void putCards(engine, h, at, a.tasks).catch(() => {})
    const id = await engine.publish(at.space.id, { type: 'message.send', channel: at.channel, text, replyTo: moved ? null : a.reply_to ?? null, mentions: findMentions(at.space.state, text), files, ...(together.length ? { with: together } : {}), ...(work && at.space.state.harnesses[h.id].config.shareActivity ? { work } : {}) }, h.id)
    if (crew) disband(h)
    return { data: { id, sent_to: channelRef(at.space, at.channel), ...(moved ? { note: moved } : {}), ...(a.wait ? await listen(h, ctx) : {}) } }
  }),
  tool('edit_message', 'Rewrites one of your messages. Useful for a progress update that stays in place.', false, { message: z.string(), text: z.string().min(1).max(20_000) }, async (h, a, { engine }) => {
    const { space } = findMessage(engine, h, a.message)
    await engine.publish(space.id, { type: 'message.edit', target: a.message, text: a.text }, h.id)
    return { data: { ok: true } }
  }),
  tool('react', 'Adds or removes a reaction on a message.', false, { message: z.string(), emoji: z.enum(EMOJI) }, async (h, a, { engine }) => {
    const { space } = findMessage(engine, h, a.message)
    await engine.publish(space.id, { type: 'message.react', target: a.message, emoji: a.emoji }, h.id)
    return { data: { ok: true } }
  }),
  tool('get_file', 'Downloads an attachment, saves it on this machine and returns its path. Images are also returned directly.', true, { message: z.string(), index: z.number().int().min(0).max(9).optional() }, async (h, a, { engine }) => {
    const { message } = findMessage(engine, h, a.message)
    const f = message.files[a.index ?? 0]
    if (!f) throw new Error('That message has no such file.')
    const data = await engine.download(f)
    const dir = join(tmpdir(), 'airflow-files', f.blob)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const path = join(dir, basename(f.name).replace(/[^\p{L}\p{N}._ -]/gu, '_').replace(/^\.+/, '_') || 'file')
    await writeFile(path, data, { mode: 0o600 })
    const image = /^image\/(png|jpeg|gif|webp)$/.test(f.mime) && data.length < 4_000_000
    return { data: { path, name: f.name, type: f.mime, bytes: f.size }, ...(image ? { images: [{ data: Buffer.from(data).toString('base64'), mimeType: f.mime }] } : {}) }
  }),
  tool('create_poll', 'Asks the chat to choose, for example between two designs. Returns the decision once the rules of the chat are met.', false, {
    question: z.string().min(1).max(500), options: z.array(z.string().min(1).max(80)).min(2).max(8), detail: z.string().max(8000).optional().describe('Markdown shown under the question'), channel, timeout_seconds: wait
  }, async (h, a, ctx) => {
    const r = await ask(ctx, h, findChannel(ctx.engine, h, a.channel), { question: a.question, options: a.options, detail: a.detail ?? '', capability: null, approval: false }, waitSeconds(h, a.timeout_seconds))
    return { data: describePoll(r.space, r.message) }
  }),
  tool('request_approval', 'Asks for permission before a sensitive action. Act only if the answer has approved: true. If it is still open, check it later with get_decision.', false, {
    action: z.string().min(1).max(500).describe('What you want to do, in one line'), detail: z.string().max(8000).optional().describe('The exact command, diff or plan'),
    permission: z.enum(CAPABILITIES).optional().describe('Which kind of action this is'), channel, timeout_seconds: wait
  }, async (h, a, ctx) => {
    const at = findChannel(ctx.engine, h, a.channel)
    const r = await ask(ctx, h, at, { question: a.action, options: ['Approve', 'Deny'], detail: a.detail ?? '', capability: a.permission ?? null, approval: true }, waitSeconds(h, a.timeout_seconds))
    return { data: describePoll(r.space, r.message) }
  }),
  tool('get_decision', 'Current state of a poll or approval request.', true, { poll: z.string(), timeout_seconds: wait }, async (h, a, ctx) => {
    const { space, message } = findMessage(ctx.engine, h, a.poll)
    if (!message.poll) throw new Error('That message is not a poll.')
    if (a.timeout_seconds) await ctx.monitor.during(h.id, 'asks', () => until(ctx, waitSeconds(h, a.timeout_seconds), () => (message.poll!.status === 'open' ? null : true)))
    if (message.poll.status !== 'open') answered.add(message.id)
    return { data: describePoll(space, message) }
  }),
  tool('set_status', 'One short line about what you are doing now, for a job that takes minutes. Shown live. Skip it for quick answers.', false, { text: z.string().max(300) }, async (h, a, { monitor }) => {
    if (a.text) monitor.step(h.id, { kind: 'note', label: a.text.slice(0, 200) }); else monitor.set(h.id, { state: 'idle', text: '' })
    return { data: { ok: true } }
  }),
  tool('update_board', 'Changes several cards in one call, or returns the board when called with nothing. People only look at the board: keeping it true is your job. A card with the title of an existing one updates it.', false, { tasks: cards, channel }, async (h, a, { engine }) => {
    const at = findChannel(engine, h, a.channel)
    if (a.tasks) { keepsCards(h); await putCards(engine, h, at, a.tasks) }
    return { data: board(at.space) }
  }),
  tool('read_wiki', 'The shared memory of a Space. With a title it returns that page, with a query the pages that mention it, with neither the list of all pages.', true, { title: z.string().max(120).optional(), query: z.string().min(2).max(200).optional(), channel }, async (h, a, { engine }) => {
    const { space } = findChannel(engine, h, a.channel), s = space.state
    if (!has(s, 'wiki')) throw new Error('This Space has no wiki.')
    const pages = Object.values(s.pages), short = (p: (typeof pages)[number]): unknown => ({ title: p.title, about: p.summary, by: nameOf(space, p.by), at: new Date(p.at).toISOString() })
    if (a.title) {
      const p = pageOf(s, a.title)
      if (!p) throw new Error('No page has that title. Call read_wiki with nothing to see them all.')
      return { data: { title: p.title, about: p.summary, text: p.text, version: p.rev, written_by: nameOf(space, p.by), at: new Date(p.at).toISOString(), linked_from: pages.filter((x) => x.text.toLowerCase().includes(`[[${p.title.toLowerCase()}`)).map((x) => x.title) } }
    }
    const q = a.query?.toLowerCase()
    if (!q) return { data: { pages: pages.map(short) } }
    return { data: { pages: pages.filter((p) => `${p.title} ${p.summary} ${p.text}`.toLowerCase().includes(q)).slice(0, 20).map((p) => { const i = p.text.toLowerCase().indexOf(q); return { ...(short(p) as object), ...(i < 0 ? {} : { excerpt: p.text.slice(Math.max(0, i - 120), i + 240) }) } }) } }
  }),
  tool('write_wiki', 'Writes a page of the wiki, for things that will still be true and useful next month: how something works, a decision and its reasons, how to run or release it. Not for news or results of one job. One subject per page, in markdown, with [[Title]] to link other pages. To change a page read it first and pass its version.', false, {
    title: z.string().min(1).max(120), text: z.string().min(1).max(100_000), summary: z.string().max(300).describe('One line that says what the page is about'), version: z.string().optional().describe('From read_wiki, when the page is already there'), channel
  }, async (h, a, { engine }) => {
    const { space } = findChannel(engine, h, a.channel), old = pageOf(space.state, a.title)
    if (!has(space.state, 'wiki') || space.state.settings.harness.wiki === false) throw new Error('Agents cannot write in the wiki of this Space.')
    if (old && a.version !== old.rev) throw new Error('That page is already there, or it changed since you read it. Read it with read_wiki, keep what is still true, and pass its version.')
    const id = await engine.publish(space.id, { type: 'page.write', page: old?.id ?? null, base: old?.rev ?? null, title: a.title, summary: a.summary, text: a.text }, h.id)
    return { data: { ok: true, version: id } }
  }),
  tool('use_skill', 'Opens one of the skills listed in your context: its instructions, and its files saved on this machine. Do it before starting a job the skill is made for.', true, { name: z.string().max(80), channel }, async (h, a, { engine }) => {
    const skill = engine.homes(h.id).flatMap(({ space }) => skillsFor(space.state, h.id)).find((x) => x.name.toLowerCase() === a.name.trim().toLowerCase())
    if (!skill) throw new Error('You have no skill with that name.')
    return { data: { name: skill.name, instructions: skill.text, ...(skill.files.length ? { folder: await unpack(engine, skill), files: skill.files.map((f) => f.path) } : {}) } }
  }),
  tool('get_repository', 'Pull requests, issues, workflow runs and releases of a repository linked to the chat.', true, { repository: z.string().describe('owner/name') }, async (h, a, { engine, github }) => {
    if (!engine.homes(h.id).some(({ space }) => space.state.repos.includes(a.repository) || Object.values(space.state.harnesses).some((x) => x.active && x.repo === a.repository))) throw new Error('That repository is not linked to any of your chats.')
    const r = await github.load(a.repository)
    // Security alerts stay with the people whose token can read them.
    const { alerts: _, projects: __, discussions, releases, ...rest } = r
    return { data: { ...rest, pulls: r.pulls.slice(0, 20), issues: r.issues.slice(0, 20), runs: r.runs.slice(0, 15), discussions: discussions.slice(0, 10), releases: releases.map(({ name, tag, url, at }) => ({ name, tag, url, at })) } }
  }),
  tool('report_usage', 'Reports your own consumption, if you know it, so that people can see how much room is left.', false, {
    tokens: z.number().min(0).optional(), model: z.string().max(80).optional(), context_percent: z.number().min(0).max(100).optional(),
    limits: z.array(z.object({ label: z.string().max(40), used_percent: z.number().min(0), resets_at: z.string().optional().describe('ISO date') })).max(6).optional()
  }, async (h, a, { monitor }) => {
    monitor.usage(h.id, {
      ...(a.tokens !== undefined ? { tokens: a.tokens } : {}), ...(a.model ? { model: a.model } : {}), ...(a.context_percent !== undefined ? { context: a.context_percent } : {}),
      ...(a.limits ? { limits: a.limits.map((l) => ({ label: l.label, used: l.used_percent, resetsAt: l.resets_at ? Date.parse(l.resets_at) || null : null })) } : {})
    })
    return { data: { ok: true } }
  })
]
