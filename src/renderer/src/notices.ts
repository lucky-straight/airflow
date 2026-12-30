// What waits behind the bell. Nothing is written down for it: it comes from what was not read, so reading is enough to clear it.
import type { SpaceEvent } from '../../shared/events.ts'
import { hushed, joinMarks, type BellMarks } from '../../shared/bell.ts'
import type { Message, SpaceState } from '../../shared/reducer.ts'
import { aboutMe, bellMode, changed, isMine, isNews, levelOf, needsMe, noteBell, readUpTo, store, type Conversation } from './store.ts'

/** `talk`: messages of one author in one place. `ask`: a decision. `news`: something that happened in a Space. The others are about this computer. */
export type Notice = { key: string; ts: number } & (
  | { sort: 'talk'; space: SpaceState; /** From the oldest. */ list: Message[] } | { sort: 'ask'; space: SpaceState; list: [Message] }
  | { sort: 'news'; space: SpaceState; event: SpaceEvent } | { sort: 'wake'; agent: string; name: string; kind: string; how: 'closed' | 'quiet' | 'trust' } | { sort: 'update'; version: string } | { sort: 'door'; problem: string })
export interface Room { space: SpaceState; channel: string; n: number; ts: number }

const WEEK = 7 * 86_400_000
/** What is worth a line of its own when somebody wants to hear everything. */
function worth(s: SpaceState, e: SpaceEvent, all: boolean): boolean {
  const b = e.body, me = store.me!.id
  if (isMine(e.author)) return false
  switch (b.type) {
    case 'task.create': return b.assignee === me
    case 'task.update': return b.patch.assignee === me
    case 'member.role': return all || b.user === me
    case 'member.perms': return b.user === me
    case 'member.join': case 'member.leave': case 'member.remove': case 'harness.add': case 'harness.remove': case 'milestone.create': return all
    case 'channel.create': return all && levelOf(s, e.id) !== 'none'
    case 'message.react': { const m = s.index.get(b.target); return all && !!m && !m.deleted && isMine(m.author) && !!m.reactions[b.emoji]?.includes(e.author) }
    case 'poll.vote': case 'poll.close': { const m = s.index.get(b.poll); return all && !!m?.poll && !m.deleted && m.poll.decidedSeq === e.seq && levelOf(s, m.channel) !== 'none' }
    default: return false
  }
}
/** The log is long and the bell is drawn often, so each Space is looked at again only when something in it moved. */
const kept = new WeakMap<SpaceState, { of: string; list: SpaceEvent[] }>()
function newsOf(s: SpaceState, all: boolean, marks: BellMarks): SpaceEvent[] {
  const log = store.logs.get(s.id) ?? [], done = marks.done[s.id] ?? 0, of = [log.length, s.seq, done, all].join(), old = kept.get(s)
  if (old?.of === of) return old.list
  const list: SpaceEvent[] = []
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i]
    // What happened before you came in is history.
    if (e.seq <= done || Date.now() - e.ts > WEEK || (e.body.type === 'member.join' && isMine(e.author))) break
    if (worth(s, e, all)) list.push(e)
  }
  kept.set(s, { of, list })
  return list
}
/** Notices of this computer that somebody put aside, and when the list was opened last. They do not outlive the window. */
const aside = new Set<string>()
let looked = 0

function local(): Notice[] {
  const me = store.me!, out: Notice[] = []
  for (const h of me.harnesses) {
    const last = store.waking[h.id]?.steps.at(-1), how = last?.step
    if (last && (how === 'closed' || how === 'quiet' || how === 'trust')) out.push({ sort: 'wake', key: `wake-${h.id}-${last.at}`, ts: last.at, agent: h.id, name: h.name, kind: h.kind, how })
  }
  if (store.update) out.push({ sort: 'update', key: 'update-' + store.update.version, ts: store.update.at, version: store.update.version })
  if (me.hostError) out.push({ sort: 'door', key: 'door-' + me.hostError, ts: 0, problem: me.hostError })
  return out.filter((x) => !aside.has(x.key))
}
/** Everything that waits, the newest first, and below it the channels that only have something new. */
export function notices(list: Conversation[]): { mine: Notice[]; rooms: Room[] } {
  const all = bellMode() === 'all', marks = store.bellMarks, mine: Notice[] = local(), rooms: Room[] = [], open = new Map(list.map((c) => [c.space.id + c.channel, c]))
  for (const s of new Set(list.map((c) => c.space))) {
    const by = new Map<string, Notice & { sort: 'talk' }>(), rest = new Map<string, Room>(), upTo = new Map<string, number>()
    if (list.some((c) => c.space === s && (c.unread || c.calls))) for (const m of s.messages) {
      if (m.side || m.deleted || !open.has(s.id + m.channel) || hushed(marks, s.id, m.seq)) continue
      if (needsMe(s, m)) { mine.push({ sort: 'ask', key: m.id, ts: m.ts, space: s, list: [m] }); continue }
      let from = upTo.get(m.channel); if (from === undefined) upTo.set(m.channel, from = readUpTo(s, m.channel))
      if (m.seq <= from || !isNews(m)) continue
      if (all || aboutMe(s, m)) { const k = m.channel + m.author, x = by.get(k); if (x) { x.list.push(m); x.ts = m.ts; x.key = m.id } else by.set(k, { sort: 'talk', key: m.id, ts: m.ts, space: s, list: [m] }) }
      else { const x = rest.get(m.channel); if (x) { x.n++; x.ts = m.ts } else rest.set(m.channel, { space: s, channel: m.channel, n: 1, ts: m.ts }) }
    }
    mine.push(...by.values(), ...newsOf(s, all, marks).filter((e) => !hushed(marks, s.id, e.seq)).map((e): Notice => ({ sort: 'news', key: e.id, ts: e.ts, space: s, event: e })))
    rooms.push(...rest.values())
  }
  return { mine: mine.sort((a, b) => b.ts - a.ts), rooms: rooms.sort((a, b) => b.ts - a.ts) }
}
const seqOf = (x: Notice): number => (x.sort === 'news' ? x.event.seq : 'list' in x ? x.list.at(-1)!.seq : 0)
/** Nobody looked at it yet, on any device. */
export const isFresh = (x: Notice, marks: BellMarks, at: number): boolean => ('space' in x ? seqOf(x) > (marks.seen[x.space.id] ?? 0) : x.ts > at)
export const ringing = (list: Conversation[]): number => notices(list).mine.filter((x) => isFresh(x, store.bellMarks, looked)).length
/** What was new when the list was opened. Looking at it is enough to quiet the bell, everywhere. */
export const glance = (): { marks: BellMarks; at: number } => ({ marks: joinMarks(store.bellMarks, {}), at: looked })
export function look(list: Conversation[]): void {
  const seen: Record<string, number> = {}
  for (const x of notices(list).mine) if ('space' in x && isFresh(x, store.bellMarks, looked)) seen[x.space.id] = Math.max(seen[x.space.id] ?? 0, seqOf(x))
  looked = Date.now()
  if (Object.keys(seen).length) noteBell({ seen }); else changed()
}
/** One line less. A message stays unread in its channel, and a decision still waits there. */
export function putAside(x: Notice): void {
  if (!('space' in x)) { aside.add(x.key); changed(); return }
  noteBell({ hush: { [x.space.id]: (x.sort === 'news' ? [x.event.seq] : x.list.map((m) => m.seq)).map((n): [number, number] => [n, n]) } })
}
/** Clears the news of every Space, and what this computer had to say. Decisions stay. */
export function clearNews(): void {
  for (const x of local()) aside.add(x.key)
  noteBell({ done: Object.fromEntries([...store.spaces.values()].map((s) => [s.id, s.seq])) })
}
