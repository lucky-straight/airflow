// Turns the event log of a space into its current state.
// This is where authorization lives: the relay cannot read events, so every client applies
// the same rules to the same ordered log and drops whatever the author was not allowed to do.
import type { Access, Body, Capability, Column, DecisionRule, Feature, FileRef, From, HarnessConfig, Level, Limits, Perm, Policy, Role, RoomRules, Settings, SpaceEvent, Verdict, Work } from './events.ts'

export interface Member { id: string; name: string; avatar: string | null; boxKey: string; role: Role; active: boolean; /** Exceptions to what the role may do, for this person only. */ perms: Partial<Record<Perm, boolean>>; /** Writes, or never writes, whatever the Space says. */ write?: boolean }
export interface Channel { id: string; name: string; topic: string; archived: boolean; /** A room where only agents write, so that they do not fill the chats of people. */ agents: boolean
  /** Null: everybody reads and writes. Otherwise what is written there is locked with keys of its own: `n` counts them, `holders` have the newest. */
  access: Access | null; n: number; hash: string; holders: string[]; /** Null: where it was made. */ place: number | null; /** The heading it is listed under. */ group: string | null
  /** Who may do what in here. */ rules: RoomRules }
export interface Harness { id: string; owner: string; config: HarnessConfig; active: boolean; /** The repository it works on, as it says itself. */ repo: string | null; /** What the admins decided for it. */ limits: Limits | null }
export interface Poll {
  id: string; channel: string; question: string; options: string[]; detail: string; capability: Capability | null; approval: boolean
  rule: DecisionRule; votes: Record<string, number>; status: 'open' | 'decided' | 'closed'; result: number | null; decidedSeq: number | null
}
export interface Message {
  id: string; seq: number; ts: number; author: string; channel: string; text: string; replyTo: string | null
  mentions: string[]; files: FileRef[]; edited: boolean; deleted: boolean; reactions: Record<string, string[]>; poll: Poll | null; work: Work | null; /** Agents that had a part in it. */ with: string[]; /** Written on the agents' side of the channel, away from the chat of the people. */ side: boolean; /** Its author had just made room in its memory. */ fresh: boolean
}
export interface Task {
  id: string; title: string; notes: string; column: Column; channel: string | null; assignee: string | null
  milestone: string | null; progress: number; createdBy: string; updatedBy: string; updatedAt: number
}
/** A page of the wiki. `rev` names the version, `past` keeps the older ones, newest first. */
export interface Page { id: string; title: string; summary: string; text: string; by: string; at: number; rev: string; past: { rev: string; title: string; text: string; by: string; at: number }[] }
export interface Skill { id: string; name: string; kind: 'skill' | 'context'; description: string; text: string; files: { path: string; file: FileRef }[]; agents: string[] | null; source: string | null; by: string; at: number }
export interface Milestone { id: string; title: string; due: string | null }
export interface SpaceState {
  id: string; kind: 'team' | 'dm'; name: string; avatar: string | null; owner: string; peers: string[]; settings: Settings; seq: number; epoch: number
  rotations: Record<number, string[]>
  members: Record<string, Member>; channels: Record<string, Channel>; harnesses: Record<string, Harness>
  messages: Message[]; index: Map<string, Message>; tasks: Record<string, Task>; milestones: Record<string, Milestone>; pages: Record<string, Page>; skills: Record<string, Skill>
  /** Who read up to where in a channel, and when, from the oldest. Only what was written after `receiptsFrom`, when the Space started to keep it. */
  receipts: Record<string, Record<string, { seq: number; at: number }[]>>; receiptsFrom: number
  repos: string[]; /** Taken off the list on purpose, even if an agent works there. */ hidden: string[]; /** Newest last. */ pins: string[]; seen: Set<string>
}

const RANK: Record<Role, number> = { guest: 0, member: 1, moderator: 2, admin: 3, owner: 4 }
const STRICT: Record<Verdict, number> = { allow: 0, ask: 1, deny: 2 }

export const DEFAULT_POLICY: Policy = { edit: 'allow', shell: 'allow', network: 'allow', git: 'allow', push: 'ask', destructive: 'ask', deploy: 'ask' }
export const DEFAULT_SETTINGS: Settings = {
  perms: { createChannels: 'admin', invite: 'admin', addHarness: 'member', manageTasks: 'member', linkRepos: 'admin', createPolls: 'member', writeWiki: 'member', manageSkills: 'admin' },
  harness: { tasks: true, polls: true, files: true, wiki: true, policy: DEFAULT_POLICY },
  polls: { mode: 'first', quorum: 2, voters: 'member' },
  approvals: { mode: 'first', quorum: 1, voters: 'harness-owner' }
}

export const OWNER_APPROVES: DecisionRule = { mode: 'first', quorum: 1, voters: 'harness-owner' }

export function emptySpace(id: string): SpaceState {
  return {
    id, kind: 'team', name: '', avatar: null, owner: '', peers: [], settings: DEFAULT_SETTINGS, seq: 0, epoch: 1, rotations: {},
    members: {}, channels: {}, harnesses: {}, messages: [], index: new Map(), tasks: {}, milestones: {}, pages: {}, skills: {}, receipts: {}, receiptsFrom: 0, repos: [], hidden: [], pins: [], seen: new Set()
  }
}

export const atLeast = (s: SpaceState, user: string, role: Role): boolean => {
  const m = s.members[user]
  return !!m?.active && RANK[m.role] >= RANK[role]
}
/** What the role allows, unless somebody decided otherwise for this person. */
export const can = (s: SpaceState, user: string, perm: Perm): boolean => s.members[user]?.active === true && (s.members[user].perms[perm] ?? atLeast(s, user, s.settings.perms[perm] ?? DEFAULT_SETTINGS.perms[perm]!))
/** Puts things in the order somebody chose. What the order does not know goes after the one it usually follows. */
export function arranged(all: string[], order: string[] = []): string[] {
  const out = [...new Set(order)].filter((x) => all.includes(x))
  all.forEach((x, i) => { if (!out.includes(x)) out.splice(out.indexOf(all.slice(0, i).findLast((y) => out.includes(y)) ?? '') + 1, 0, x) })
  return out
}
/** Whether a part of the Space is switched on. */
export const has = (s: SpaceState, f: Feature): boolean => s.settings.features?.[f] !== false
/** Where a channel stands. One that nobody moved stands where it was made. */
export const placeOf = (s: SpaceState, c: Channel): number => c.place ?? Object.keys(s.channels).indexOf(c.id)
export const inOrder = (s: SpaceState): Channel[] => Object.values(s.channels).map((c, i): [number, Channel] => [c.place ?? i, c]).sort((a, b) => a[0] - b[0]).map((x) => x[1])
/** What a person can do in a channel. Admins are never locked out: they hold the keys. */
export function levelIn(s: SpaceState, user: string, channel: string): Level {
  const c = s.channels[channel], m = s.members[user]
  if (!c || !m?.active) return 'none'
  if (RANK[m.role] >= RANK.admin) return 'write'
  const level = c.access ? c.access.people[user] ?? c.access.everyone : 'write'
  return level === 'write' && !mayWrite(s, m, c) ? 'read' : level
}
/** A name on the list of a channel comes first, then somebody who was silenced, then the rule of the channel, then the one of the Space. */
function mayWrite(s: SpaceState, m: Member, c: Channel): boolean {
  if (c.access?.people[m.id] === 'write') return true
  if (m.write === false) return false
  if (m.write && !c.rules.write) return true
  return RANK[m.role] >= RANK[c.rules.write ?? s.settings.write ?? 'guest']
}
/** Whether a person may do something in a channel. Agents count as their owner. */
export function mayIn(s: SpaceState, user: string, channel: string, what: Exclude<keyof RoomRules, 'write'>): boolean {
  const m = s.members[s.harnesses[user]?.owner ?? user], rule: From | undefined = s.channels[channel]?.rules[what]
  if (!m?.active) return false
  return rule ? RANK[m.role] >= RANK[rule] : what !== 'polls' || !!s.harnesses[user] || can(s, user, 'createPolls')
}
export const reads = (s: SpaceState, user: string, channel: string): boolean => levelIn(s, user, channel) !== 'none'
export const activeMembers = (s: SpaceState): Member[] => Object.values(s.members).filter((m) => m.active)

/** The stricter of what the harness owner chose and what the space requires. */
export function effectivePolicy(s: SpaceState, h: Harness): Policy {
  const out = { ...h.config.policy }
  for (const k of Object.keys(out) as Capability[]) {
    for (const required of [s.settings.harness.policy[k], h.limits?.policy[k] ?? 'allow'] as const) if (STRICT[required] > STRICT[out[k]]) out[k] = required
  }
  return out
}

/** Whose rule decides about one thing. When the owner of an agent and the Space want different things, the stricter one wins. */
export function ruler(s: SpaceState, h: Harness, k: Capability): 'owner' | 'space' | 'limits' {
  const own = STRICT[h.config.policy[k]], space = STRICT[s.settings.harness.policy[k]], limits = STRICT[h.limits?.policy[k] ?? 'allow']
  return own >= space && own >= limits ? 'owner' : space >= limits ? 'space' : 'limits'
}

const CLOSED = ['members', 'moderators', 'admins', 'owner'] as const
/** Who may ask it for things: the stricter of what its owner and the admins chose. */
export const instructors = (h: Harness): HarnessConfig['instruct'] => CLOSED[Math.max(CLOSED.indexOf(h.config.instruct), CLOSED.indexOf(h.limits?.instruct ?? 'members'))]
/** Whether a message from `author` in `channel` may be delivered to the harness. In the rooms of the agents they can always reach each other. */
export function mayInstruct(s: SpaceState, h: Harness, author: string, channel?: string): boolean {
  if (!h.active || author === h.id) return false
  const other = s.harnesses[author]
  if (other) return other.active && (h.config.fromHarnesses || !!s.channels[channel ?? '']?.agents)
  if (author === h.owner) return true
  if (channel && !mayIn(s, author, channel, 'agents')) return false
  const who = instructors(h)
  return who !== 'owner' && atLeast(s, author, ({ admins: 'admin', moderators: 'moderator', members: 'member' } as const)[who])
}
/** The rooms of the agents, those still open. */
export const backstages = (s: SpaceState): Channel[] => Object.values(s.channels).filter((c) => c.agents && !c.archived && has(s, 'backstage'))
/** An agent is where its owner put it, unless the admins said no or its owner cannot write there. */
export const inChannel = (s: SpaceState, h: Harness, channel: string): boolean =>
  (h.config.channels === null || h.config.channels.includes(channel)) && (!h.limits?.channels || h.limits.channels.includes(channel)) && levelIn(s, h.owner, channel) === 'write' && (!s.channels[channel].agents || has(s, 'backstage'))
/** Every channel of people has a side for the agents. An agent can write there also where it does not work, unless the admins keep it out. */
export const reaches = (s: SpaceState, h: Harness, channel: string): boolean => {
  const c = s.channels[channel]
  return !!c && !c.agents && !c.archived && h.active && s.kind === 'team' && has(s, 'backstage') && (!h.limits?.channels || h.limits.channels.includes(channel)) && levelIn(s, h.owner, channel) === 'write'
}
/** The channels an agent was put in are where it works. One that is everywhere works in none in particular, and is called by name. */
export const worksIn = (s: SpaceState, h: Harness, channel: string): boolean => !!(h.config.channels ?? h.limits?.channels)?.includes(channel) && reaches(s, h, channel) && inChannel(s, h, channel)
/** The agents that a message of a person is for. `direct`: called by name, or answered to. Without a name, those that listen to everything hear it too. */
export function calledBy(s: SpaceState, m: Message): { direct: Harness[]; others: Harness[] } {
  if (s.harnesses[m.author] || m.side || m.deleted || m.poll) return { direct: [], others: [] }
  const here = Object.values(s.harnesses).filter((h) => h.active && inChannel(s, h, m.channel) && mayInstruct(s, h, m.author, m.channel)), to = m.replyTo ? s.index.get(m.replyTo)?.author : undefined
  const direct = here.filter((h) => m.mentions.includes(h.id) || h.id === to), named = m.mentions.some((x) => s.harnesses[x])
  return { direct, others: named ? [] : here.filter((h) => h.config.listen === 'all' && !direct.includes(h)) }
}
/** Who gets what is written on the agents' side: whoever is called, otherwise whoever is answered, otherwise the agents that work in the channel. When only some of them speak without a call, those take it and the others are left in peace, so that two never start the same job.
 * A call finds an agent only in its channels, unless its owner keeps it in a room of the agents, where everybody can reach it anyway. */
export function hearsSide(s: SpaceState, h: Harness, m: Pick<Message, 'author' | 'channel' | 'mentions' | 'replyTo'>): boolean {
  if (m.author === h.id || !s.harnesses[m.author] || !reaches(s, h, m.channel)) return false
  const called = m.mentions.filter((x) => s.harnesses[x]), answered = m.replyTo ? s.index.get(m.replyTo)?.author : undefined
  if (called.length) return called.includes(h.id) && (inChannel(s, h, m.channel) || backstages(s).some((c) => inChannel(s, h, c.id)))
  if (answered && s.harnesses[answered] && answered !== m.author) return answered === h.id
  return worksIn(s, h, m.channel) && (h.config.listen === 'all' || !Object.values(s.harnesses).some((x) => x.id !== m.author && x.config.listen === 'all' && worksIn(s, x, m.channel)))
}
/** Agents that are asked the same thing by one person, in the order in which they were called. The first one answers for all of them. */
export function crewOf(s: SpaceState, m: Pick<Message, 'author' | 'channel' | 'mentions'>): string[] {
  if (s.harnesses[m.author] || s.channels[m.channel]?.agents) return []
  const list = m.mentions.filter((x) => { const h = s.harnesses[x]; return h && inChannel(s, h, m.channel) && mayInstruct(s, h, m.author, m.channel) })
  return list.length > 1 && backstages(s).some((c) => list.every((x) => inChannel(s, s.harnesses[x], c.id))) ? list : []
}
/** What agents write to each other, in a room of theirs or on their side of a channel. */
export const amongAgents = (s: SpaceState, m: Pick<Message, 'channel' | 'side'>): boolean => m.side || !!s.channels[m.channel]?.agents
export const FILE_DAYS = { agents: 30, chats: 0 }
/** The files of a message were cleared away: they have been here for as long as the Space keeps them. Pinned ones stay. */
export function cleared(s: SpaceState, m: Pick<Message, 'id' | 'channel' | 'side' | 'ts' | 'files'>, now = Date.now()): boolean {
  const k = amongAgents(s, m) ? 'agents' : 'chats', days = s.settings.fileDays?.[k] ?? FILE_DAYS[k]
  return m.files.length > 0 && days > 0 && now - m.ts > days * 86_400_000 && !s.pins.includes(m.id)
}
/** Who read a message of a person, and when, first the ones who did it first. Null where nobody keeps track of it. */
export function readersOf(s: SpaceState, m: Message): { read: { id: string; at: number }[]; not: string[] } | null {
  if (!s.settings.receipts || m.seq <= s.receiptsFrom || m.side || s.channels[m.channel]?.agents) return null
  const read: { id: string; at: number }[] = [], not: string[] = []
  for (const x of activeMembers(s)) {
    if (x.id === m.author || (s.kind === 'team' && !reads(s, x.id, m.channel))) continue
    const at = s.receipts[m.channel]?.[x.id]?.find((r) => r.seq >= m.seq)?.at
    if (at === undefined) not.push(x.id); else read.push({ id: x.id, at })
  }
  return { read: read.sort((a, b) => a.at - b.at), not }
}
export const skillsFor = (s: SpaceState, harness: string): Skill[] => (has(s, 'skills') ? Object.values(s.skills).filter((x) => !x.agents || x.agents.includes(harness)) : [])

export function eligibleVoters(s: SpaceState, poll: Pick<Poll, 'rule' | 'channel'>, author: string): string[] {
  const h = s.harnesses[author], owner = h?.owner ?? author
  // Admins who may tell an agent what to do may also say yes to it. Moderators and members may not, or asking would protect the owner from nobody.
  if (poll.rule.voters === 'harness-owner') return activeMembers(s).filter((m) => m.id === owner || (h && atLeast(s, m.id, 'admin') && mayInstruct(s, h, m.id, poll.channel) && reads(s, m.id, poll.channel))).map((m) => m.id)
  const min = poll.rule.voters
  return activeMembers(s).filter((m) => RANK[m.role] >= RANK[min] && reads(s, m.id, poll.channel)).map((m) => m.id)
}
export function votesNeeded(rule: DecisionRule, eligible: number): number {
  if (rule.mode === 'first' || rule.voters === 'harness-owner') return 1
  if (rule.mode === 'majority') return Math.floor(eligible / 2) + 1
  return Math.max(1, Math.min(rule.quorum, eligible))
}

/** Approvals always end with the "Deny" option. */
export const APPROVAL_OPTIONS = ['Approve', 'Approve for 1 hour', 'Deny']
export const approved = (p: Poll): boolean => p.approval && p.status === 'decided' && p.result !== null && p.result < 2

function settle(s: SpaceState, m: Message, seq: number): void {
  const p = m.poll!
  const eligible = eligibleVoters(s, p, m.author)
  const votes = eligible.filter((u) => u in p.votes).map((u) => p.votes[u])
  const need = votesNeeded(p.rule, eligible.length)
  const decide = (result: number): void => { p.status = 'decided'; p.result = result; p.decidedSeq = seq }
  if (p.approval) {
    // One "Deny" is a veto. The one-hour grant needs everyone who approved to have asked for it.
    if (votes.includes(2)) return decide(2)
    if (votes.length >= need) decide(votes.every((v) => v === 1) ? 1 : 0)
    return
  }
  for (let o = 0; o < p.options.length; o++) if (votes.filter((v) => v === o).length >= need) return decide(o)
}

type Handler<T extends Body['type']> = (s: SpaceState, e: SpaceEvent, b: Extract<Body, { type: T }>) => string | void

const DENIED = 'not allowed'
const actsInChannel = (s: SpaceState, author: string, channel: string): boolean => {
  const c = s.channels[channel]
  if (!c || c.archived) return false
  const h = s.harnesses[author]
  return h ? inChannel(s, h, channel) : !c.agents && levelIn(s, author, channel) === 'write'
}
const managesTasks = (s: SpaceState, author: string): boolean =>
  has(s, 'board') && (s.harnesses[author] ? s.settings.harness.tasks : can(s, author, 'manageTasks'))
const writesWiki = (s: SpaceState, author: string): boolean => has(s, 'wiki') && (s.harnesses[author] ? s.settings.harness.wiki !== false : can(s, author, 'writeWiki'))
const ownsMessage = (s: SpaceState, m: Message, author: string): boolean => m.author === author || s.harnesses[m.author]?.owner === author
const nameTaken = (s: SpaceState, name: string, except?: string): boolean =>
  Object.values(s.harnesses).some((h) => h.active && h.id !== except && h.config.name.toLowerCase() === name.toLowerCase())

const handlers: { [T in Body['type']]: Handler<T> } = {
  'space.create': () => 'duplicate create',
  'space.update': (s, e, b) => {
    if (!atLeast(s, e.author, 'admin')) return DENIED
    if (b.name) s.name = b.name
    if (b.avatar !== undefined) s.avatar = b.avatar
    // Turned on it starts from here, and turned off it forgets: nobody finds out later what was read in the meantime.
    if (b.settings && !!b.settings.receipts !== !!s.settings.receipts) { s.receipts = {}; s.receiptsFrom = e.seq }
    if (b.settings) s.settings = b.settings
  },
  'member.join': (s, e, b) => {
    if (s.kind === 'dm' && !s.peers.includes(e.author)) return DENIED
    if (s.harnesses[e.author]) return DENIED
    // In a direct chat both people are equals.
    // Leaving and coming back is not a way out of being a guest.
    const role: Role = e.author === s.owner || s.kind === 'dm' ? 'owner' : s.members[e.author]?.role === 'guest' ? 'guest' : 'member'
    s.members[e.author] = { id: e.author, name: b.name, avatar: b.avatar, boxKey: b.boxKey, role, active: true, perms: s.members[e.author]?.perms ?? {}, write: s.members[e.author]?.write }
  },
  'member.update': (s, e, b) => { Object.assign(s.members[e.author], { name: b.name, avatar: b.avatar }) },
  'member.leave': (s, e) => drop(s, e.author),
  'member.remove': (s, e, b) => {
    const t = s.members[b.user]
    if (!t?.active || !atLeast(s, e.author, 'admin') || RANK[s.members[e.author].role] <= RANK[t.role]) return DENIED
    drop(s, b.user)
  },
  'member.role': (s, e, b) => {
    // Everybody hands out only what is below their own place.
    const t = s.members[b.user], mine = RANK[s.members[e.author].role]
    if (!t?.active || !atLeast(s, e.author, 'admin') || RANK[t.role] >= mine || RANK[b.role] >= mine) return DENIED
    t.role = b.role
  },
  'key.rotate': (s, e, b) => {
    if (!atLeast(s, e.author, 'admin') || b.epoch !== e.epoch + 1) return DENIED
    // Two admins can race; the relay accepts one of them, so both hashes are remembered.
    ;(s.rotations[b.epoch] ??= []).push(b.keyHash)
  },
  'channel.create': (s, e, b) => {
    if (!can(s, e.author, 'createChannels')) return DENIED
    s.channels[e.id] = { id: e.id, name: b.name, topic: b.topic, archived: false, agents: s.kind === 'team' && !!b.agents, access: null, n: 0, hash: '', holders: [], place: null, group: b.group?.trim() || null, rules: {} }
  },
  'channel.update': (s, e, b) => {
    const c = s.channels[b.channel]
    if (!c || !can(s, e.author, 'createChannels')) return DENIED
    if (b.rules && (s.kind === 'dm' || !atLeast(s, e.author, 'admin'))) return DENIED
    // One room for people and one for agents always stay.
    if (b.archived && !c.archived && !Object.values(s.channels).some((x) => x !== c && !x.archived && x.agents === c.agents)) return 'the last one of its kind has to stay'
    if (b.name !== undefined) c.name = b.name
    if (b.topic !== undefined) c.topic = b.topic
    if (b.place !== undefined) c.place = b.place
    if (b.group !== undefined) c.group = b.group?.trim() || null
    if (b.archived !== undefined) c.archived = b.archived
    if (b.rules) c.rules = b.rules
  },
  'message.send': (s, e, b) => {
    const agent = s.harnesses[e.author]
    if (b.side ? !agent || !reaches(s, agent, b.channel) : !actsInChannel(s, e.author, b.channel)) return DENIED
    if (!b.text.trim() && !b.files.length) return 'empty message'
    if (b.files.length && (!has(s, 'files') || !mayIn(s, e.author, b.channel, 'files') || (s.harnesses[e.author] && !s.settings.harness.files))) return DENIED
    push(s, e, { channel: b.channel, text: b.text, replyTo: b.replyTo, mentions: b.mentions, files: b.files, poll: null, fresh: !!agent && !!b.fresh, work: s.harnesses[e.author] ? b.work ?? null : null, with: s.harnesses[e.author] ? (b.with ?? []).filter((x) => x !== e.author && s.harnesses[x]) : [], side: !!b.side })
  },
  'message.edit': (s, e, b) => {
    const m = s.index.get(b.target)
    if (!m || m.author !== e.author || m.poll || m.deleted) return DENIED
    // Changing old messages is not a way around being silenced.
    const who = s.members[s.harnesses[e.author]?.owner ?? e.author]
    if (who && RANK[who.role] < RANK.admin && !mayWrite(s, who, s.channels[m.channel])) return DENIED
    m.text = b.text; m.edited = true
  },
  'message.delete': (s, e, b) => {
    const m = s.index.get(b.target)
    if (!m || !(ownsMessage(s, m, e.author) || atLeast(s, e.author, 'moderator'))) return DENIED
    // A deleted request must not stay open and must never read as approved.
    if (m.poll) { m.poll.status = 'closed'; m.poll.result = null; m.poll.decidedSeq = e.seq; m.poll.detail = '' }
    m.deleted = true; m.text = ''; m.files = []; m.mentions = []; m.reactions = {}; m.work = null
    s.pins = s.pins.filter((x) => x !== m.id)
  },
  'message.pin': (s, e, b) => {
    const m = s.index.get(b.target)
    if (!m || m.deleted || !atLeast(s, e.author, 'member')) return DENIED
    s.pins = [...s.pins.filter((x) => x !== m.id), ...(b.on ? [m.id] : [])]
  },
  'message.read': (s, e, b) => {
    const m = s.index.get(b.target)
    if (!m || m.side || !s.settings.receipts || !s.members[e.author] || !reads(s, e.author, m.channel)) return DENIED
    const mine = ((s.receipts[m.channel] ??= {})[e.author] ??= [])
    if (m.seq <= Math.max(s.receiptsFrom, mine.at(-1)?.seq ?? 0)) return 'read already'
    // Clocks differ: nobody reads something before it is written.
    mine.push({ seq: m.seq, at: Math.max(e.ts, m.ts) })
  },
  'message.react': (s, e, b) => {
    const m = s.index.get(b.target)
    if (!m || m.deleted || !reads(s, s.harnesses[e.author]?.owner ?? e.author, m.channel) || !mayIn(s, e.author, m.channel, 'react')) return DENIED
    const who = (m.reactions[b.emoji] ??= [])
    const i = who.indexOf(e.author)
    if (i < 0) who.push(e.author); else who.splice(i, 1)
    if (!who.length) delete m.reactions[b.emoji]
  },
  'poll.create': (s, e, b) => {
    // People cannot answer in a room of agents, so nothing is asked there.
    if (!actsInChannel(s, e.author, b.channel) || s.channels[b.channel].agents) return DENIED
    const h = s.harnesses[e.author]
    // Approvals are the safety path, so they work even where harness polls are switched off.
    if (b.approval ? !h : (h && !s.settings.harness.polls) || !mayIn(s, e.author, b.channel, 'polls')) return DENIED
    if (!b.approval && !has(s, 'polls')) return DENIED
    // Older versions show the question without its files. So where files are not allowed they are left out, and the poll counts the same for everybody.
    const files = has(s, 'files') && mayIn(s, e.author, b.channel, 'files') && (!h || s.settings.harness.files) ? b.files ?? [] : []
    push(s, e, {
      channel: b.channel, text: b.question, replyTo: null, mentions: [], files, work: null, with: [],
      poll: {
        id: e.id, channel: b.channel, question: b.question, options: b.approval ? APPROVAL_OPTIONS : b.options, detail: b.detail, capability: b.capability, approval: b.approval,
        // The rule is frozen here so that changing the settings never changes an open decision.
        rule: { ...(!b.approval ? s.settings.polls : h!.config.teamApprovals ? s.settings.approvals : OWNER_APPROVES) }, votes: {}, status: 'open', result: null, decidedSeq: null
      }
    })
  },
  'poll.vote': (s, e, b) => {
    const m = s.index.get(b.poll)
    if (!m?.poll || m.poll.status !== 'open' || b.option >= m.poll.options.length) return DENIED
    if (!eligibleVoters(s, m.poll, m.author).includes(e.author)) return DENIED
    m.poll.votes[e.author] = b.option
    settle(s, m, e.seq)
  },
  'poll.close': (s, e, b) => {
    const m = s.index.get(b.poll)
    if (!m?.poll || m.poll.status !== 'open' || !(ownsMessage(s, m, e.author) || atLeast(s, e.author, 'moderator'))) return DENIED
    m.poll.status = 'closed'; m.poll.decidedSeq = e.seq
  },
  'harness.add': (s, e, b) => {
    if (!can(s, e.author, 'addHarness') || s.members[b.harness]) return DENIED
    const known = s.harnesses[b.harness]
    if (known && known.owner !== e.author) return DENIED
    if (nameTaken(s, b.config.name, b.harness)) return 'name taken'
    s.harnesses[b.harness] = { id: b.harness, owner: e.author, config: b.config, active: true, repo: known?.repo ?? null, limits: known?.limits ?? null }
  },
  'harness.update': (s, e, b) => {
    const h = s.harnesses[b.harness]
    if (!h?.active || h.owner !== e.author) return DENIED
    if (nameTaken(s, b.config.name, b.harness)) return 'name taken'
    h.config = b.config
  },
  'harness.remove': (s, e, b) => {
    const h = s.harnesses[b.harness]
    if (!h?.active || !(h.owner === e.author || atLeast(s, e.author, 'moderator'))) return DENIED
    h.active = false
  },
  'harness.repo': (s, e, b) => {
    if (!s.harnesses[e.author]) return DENIED
    s.harnesses[e.author].repo = b.repo
  },
  'task.create': (s, e, b) => {
    if (!managesTasks(s, e.author)) return DENIED
    const { type: _, ...fields } = b
    s.tasks[e.id] = { id: e.id, ...fields, createdBy: e.author, updatedBy: e.author, updatedAt: e.ts }
  },
  'task.update': (s, e, b) => {
    const t = s.tasks[b.task]
    if (!t || !managesTasks(s, e.author)) return DENIED
    Object.assign(t, b.patch, { updatedBy: e.author, updatedAt: e.ts })
  },
  'task.delete': (s, e, b) => {
    if (!s.tasks[b.task] || !managesTasks(s, e.author)) return DENIED
    delete s.tasks[b.task]
  },
  'milestone.create': (s, e, b) => {
    if (!managesTasks(s, e.author)) return DENIED
    s.milestones[e.id] = { id: e.id, title: b.title, due: b.due }
  },
  'milestone.delete': (s, e, b) => {
    if (!s.milestones[b.milestone] || !managesTasks(s, e.author)) return DENIED
    delete s.milestones[b.milestone]
    for (const t of Object.values(s.tasks)) if (t.milestone === b.milestone) t.milestone = null
  },
  'repo.add': (s, e, b) => {
    if (!can(s, e.author, 'linkRepos') || !has(s, 'repos')) return DENIED
    if (!s.repos.includes(b.repo)) s.repos = [...s.repos, b.repo]
    s.hidden = s.hidden.filter((r) => r !== b.repo)
  },
  'repo.remove': (s, e, b) => {
    if (!can(s, e.author, 'linkRepos')) return DENIED
    s.repos = s.repos.filter((r) => r !== b.repo)
    if (!s.hidden.includes(b.repo)) s.hidden = [...s.hidden, b.repo]
  },
  'member.perms': (s, e, b) => {
    const m = s.members[b.user]
    if (!m?.active || !atLeast(s, e.author, 'admin') || RANK[m.role] >= RANK[s.members[e.author].role]) return DENIED
    m.perms = b.perms; m.write = b.write
  },
  'harness.limits': (s, e, b) => {
    const h = s.harnesses[b.harness]
    if (!h?.active || !atLeast(s, e.author, 'admin')) return DENIED
    h.limits = b.limits
  },
  'channel.access': (s, e, b) => {
    const c = s.channels[b.channel]
    if (!c || s.kind === 'dm' || !atLeast(s, e.author, 'admin')) return DENIED
    // Same keys for more people, or a new one. Two admins at the same time: the second one starts again.
    if (b.n === c.n ? b.hash !== c.hash : b.n !== c.n + 1) return 'the keys of this channel changed in the meantime'
    c.holders = b.n === c.n ? [...new Set([...c.holders, ...Object.keys(b.keys)])] : Object.keys(b.keys)
    c.n = b.n; c.hash = b.hash; c.access = b.access
  },
  sealed: () => 'locked',
  'page.write': (s, e, b) => {
    if (!writesWiki(s, e.author)) return DENIED
    const old = b.page ? s.pages[b.page] : undefined
    if (b.page && !old) return 'that page is not there any more'
    if (old && b.base !== old.rev) return 'somebody changed this page in the meantime'
    if (Object.values(s.pages).some((p) => p !== old && p.title.toLowerCase() === b.title.toLowerCase())) return 'there is already a page with that title'
    const id = old?.id ?? e.id
    s.pages[id] = { id, title: b.title, summary: b.summary, text: b.text, by: e.author, at: e.ts, rev: e.id, past: old ? [{ rev: old.rev, title: old.title, text: old.text, by: old.by, at: old.at }, ...old.past].slice(0, 20) : [] }
  },
  'page.delete': (s, e, b) => {
    // Agents write, people throw away.
    if (!s.pages[b.page] || s.harnesses[e.author] || !writesWiki(s, e.author)) return DENIED
    delete s.pages[b.page]
  },
  'skill.put': (s, e, b) => {
    if (!has(s, 'skills') || !can(s, e.author, 'manageSkills')) return DENIED
    if (b.skill && !s.skills[b.skill]) return 'that skill is not there any more'
    const { type: _, skill, ...fields } = b, id = skill ?? e.id
    if (Object.values(s.skills).some((x) => x.id !== id && x.name.toLowerCase() === b.name.toLowerCase())) return 'there is already one with that name'
    s.skills[id] = { id, ...fields, by: e.author, at: e.ts }
  },
  'skill.delete': (s, e, b) => {
    if (!s.skills[b.skill] || !can(s, e.author, 'manageSkills')) return DENIED
    delete s.skills[b.skill]
  }
}

const HARNESS_MAY = new Set<Body['type']>([
  'message.send', 'message.edit', 'message.delete', 'message.react', 'poll.create', 'poll.close', 'harness.repo',
  'task.create', 'task.update', 'task.delete', 'milestone.create', 'milestone.delete', 'page.write'
])

function drop(s: SpaceState, user: string): void {
  s.members[user].active = false
  if (s.members[user].role !== 'guest') s.members[user].role = 'member'
  for (const h of Object.values(s.harnesses)) if (h.owner === user) h.active = false
}
function push(s: SpaceState, e: SpaceEvent, m: Omit<Message, 'id' | 'seq' | 'ts' | 'author' | 'edited' | 'deleted' | 'reactions' | 'side' | 'fresh'> & { side?: boolean; fresh?: boolean }): void {
  const msg: Message = { id: e.id, seq: e.seq, ts: e.ts, author: e.author, edited: false, deleted: false, reactions: {}, side: false, fresh: false, ...m }
  s.messages.push(msg)
  s.index.set(msg.id, msg)
}

/** Applies one verified event in place. Returns why it was dropped, or null. */
export function apply(s: SpaceState, e: SpaceEvent): string | null {
  s.seq = Math.max(s.seq, e.seq)
  if (s.seen.has(e.id)) return 'replayed'
  s.seen.add(e.id)
  const b = e.body
  if (!s.owner) {
    if (b.type !== 'space.create') return 'space not created'
    Object.assign(s, { kind: b.kind, name: b.name, owner: e.author, peers: b.peers })
    return null
  }
  if (b.type !== 'member.join') {
    const h = s.harnesses[e.author]
    if (h ? !h.active || !HARNESS_MAY.has(b.type) : !s.members[e.author]?.active) return DENIED
  }
  return (handlers[b.type] as Handler<Body['type']>)(s, e, b as never) ?? null
}

export function progress(tasks: Task[]): number {
  if (!tasks.length) return 0
  return Math.round(tasks.reduce((n, t) => n + (t.column === 'done' ? 100 : t.progress), 0) / tasks.length)
}
