// What happens around a job without the agent having to think about it: several agents that owe one answer, and the card on the board.
import type { Engine, Space } from './engine.ts'
import type { Monitor } from './monitor.ts'
import type { LocalHarness } from './keep.ts'
import type { HarnessLive } from '../shared/events.ts'
import { backstages, crewOf, has, inChannel, type Message, type SpaceState } from '../shared/reducer.ts'
import { splitMentions } from '../shared/mentions.ts'

/** How long the first agent waits for one that says nothing, and for one that is still working on its part. */
const PATIENCE = 180_000, WORK = 900_000
/** After this long a question asked to many is an old story, and everybody speaks for themselves. */
const OVER = 1_800_000

export interface Crew { space: string; request: string; seq: number; channel: string; room: string; lead: string; all: string[]; at: number; seen: Set<string>; /** Since when the one that answers is not there. */ away: number; /** Another one has to answer now, and does not know it yet. */ untold?: boolean }
const known = new WeakMap<Engine, Map<string, Crew>>()
const crewsOf = (engine: Engine): Map<string, Crew> => { let m = known.get(engine); if (!m) known.set(engine, (m = new Map())); return m }
/** The shared request that each agent is on. */
const on = new Map<string, string>()

/** One person asked several agents the same thing. Who takes part is settled when the question arrives, the same for all of them:
 *  settling it when each one reads it gave two answers whenever one was late. */
export function gather(engine: Engine, monitor: Monitor, space: Space, m: Message): Crew | null {
  const crews = crewsOf(engine), had = crews.get(m.id)
  if (had) return had
  const asked = crewOf(space.state, m)
  if (!asked.length) return null
  const room = backstages(space.state).find((c) => asked.every((x) => inChannel(space.state, space.state.harnesses[x], c.id)))!, all = asked.filter((x) => monitor.awake(x))
  const crew: Crew = { space: space.id, request: m.id, seq: m.seq, channel: m.channel, room: room.id, lead: all[0] ?? '', all, at: Date.now(), seen: new Set(), away: 0 }
  crews.set(m.id, crew)
  if (crews.size > 200) crews.delete(crews.keys().next().value!)
  return crew
}
/** An agent reads a request. Whoever was asleep when it arrived joins the others now. */
export function join(engine: Engine, monitor: Monitor, h: LocalHarness, space: Space, m: Message): Crew | null {
  const c = gather(engine, monitor, space, m)
  if (!c) { on.delete(h.id); return null }
  if (!c.all.includes(h.id)) c.all.push(h.id)
  c.lead ||= h.id
  on.set(h.id, m.id)
  return c.all.length > 1 ? c : null
}
export const answerOf = (s: SpaceState, c: Crew): Message | undefined => s.messages.find((m) => m.seq > c.seq && m.author === c.lead && m.channel === c.channel && !m.side && !m.poll && !m.deleted)
/** The shared job of an agent, while it still matters for what it writes in that channel. */
export function crewFor(engine: Engine, monitor: Monitor, h: LocalHarness, channel: string): Crew | null {
  const c = crewsOf(engine).get(on.get(h.id) ?? ''), s = c && engine.spaces.get(c.space)?.state
  if (!c || !s || c.channel !== channel || c.all.length < 2) return null
  const out = !!answerOf(s, c)
  // The first answer is out: the one that wrote it goes on by itself, and the others tell it what they would add.
  if (Date.now() - c.at > OVER || (out && c.lead === h.id)) { on.delete(h.id); return null }
  if (!out) relay(monitor, c)
  return c
}
/** When the one that had to answer is gone, the next one does. */
export function relay(monitor: Monitor, c: Crew): boolean {
  if (monitor.awake(c.lead)) { c.away = 0; return false }
  c.away ||= Date.now()
  const next = c.all.find((x) => x !== c.lead && monitor.awake(x))
  if (!next || Date.now() - c.away < 20_000) return false
  c.lead = next; c.away = 0; c.untold = true
  return true
}
/** The agents that now have to write an answer that was somebody else's. */
export function handovers(engine: Engine, monitor: Monitor): { id: string; crew: Crew }[] {
  const out: { id: string; crew: Crew }[] = []
  for (const c of crewsOf(engine).values()) {
    const s = engine.spaces.get(c.space)?.state
    if (s && c.all.length > 1 && Date.now() - c.at < OVER && !answerOf(s, c)) { relay(monitor, c); if (c.untold && engine.data.harnesses.some((h) => h.id === c.lead)) { c.untold = false; out.push({ id: c.lead, crew: c }) } }
  }
  return out
}
export const parts = (s: SpaceState, c: Crew): Message[] => s.messages.filter((m) => m.seq > c.seq && m.channel === c.room && m.author !== c.lead && c.all.includes(m.author) && !m.deleted)
/** Those that still have to say something and are worth waiting for. */
export function missing(monitor: Monitor, s: SpaceState, c: Crew): string[] {
  const said = new Set(parts(s, c).map((m) => m.author)), gone = Date.now() - c.at
  return c.all.filter((x) => {
    if (x === c.lead || said.has(x) || !monitor.awake(x)) return false
    const state = monitor.whereabouts(x)?.state
    // Back to listening without a word: it had nothing to add.
    return state === 'listening' ? gone < 20_000 : gone < (state === 'working' || state === 'waiting' ? WORK : PATIENCE)
  })
}

interface Job { request: string; space: string; channel: string; title: string; at: number; card: string | null; done: boolean }
const jobs = new Map<string, Job>()
/** The request in a few words, for the title of a card. */
export function titleOf(s: SpaceState, text: string): string {
  const line = splitMentions(s, text).filter((x) => typeof x === 'string').join('').replace(/```[\s\S]*?```/g, ' ').replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').replace(/^[\s,:;.!-]+/, '').trim()
  const cut = line.length > 90 ? line.slice(0, 90).replace(/\s+\S*$/, '') + '…' : line
  return cut.charAt(0).toUpperCase() + cut.slice(1)
}
/** Takes note of a request. It becomes a card only if it turns out to be real work. */
export function take(h: LocalHarness, space: Space, m: Message, crew: Crew | null): void {
  const s = space.state, title = titleOf(s, m.text)
  if (s.harnesses[m.author] || s.channels[m.channel].access || !title || (crew && crew.lead !== h.id)) { jobs.delete(h.id); return }
  jobs.set(h.id, { request: m.id, space: space.id, channel: m.channel, title, at: Date.now(), card: null, done: false })
}
/** The agent keeps its own cards for this job, so we stay out of the way. */
export const keepsCards = (h: { id: string }): void => { const j = jobs.get(h.id); if (j && !j.card) j.done = true }

/** Puts long jobs on the board, and closes them when the agent is free again. */
export function follow(engine: Engine, id: string, live: HarnessLive): void {
  const j = jobs.get(id), space = j && engine.spaces.get(j.space), s = space?.state
  if (!j || !s || j.done) return
  const h = s.harnesses[id]
  if (!h?.active || !has(s, 'board') || !s.settings.harness.tasks || !h.config.shareActivity) return
  // Thinking for a while about a short answer is not a job. Agents that do not say what they do get a card after two minutes.
  const real = live.steps.filter((x) => !(x.kind === 'note' && x.label.startsWith('Using '))).length, long = Date.now() - j.at
  if (live.state === 'working' && j.card === null && (real >= 3 || (real > 0 && long > 30_000) || (!live.steps.length && long > 120_000))) {
    j.card = ''
    void engine.publish(j.space, { type: 'task.create', title: j.title, notes: '', column: 'doing', channel: j.channel, assignee: id, milestone: null, progress: 0 }, id).then((card) => { j.card = card; if (gone(engine, j)) forget(engine, j.request); else if (j.done) close(engine, id, j) }, () => {})
  }
  if (live.state === 'listening' && !live.owes?.some((o) => o.channel === j.channel)) { j.done = true; close(engine, id, j) }
  // It left halfway: the card goes back to where somebody can pick it up.
  if (live.state === 'offline' && j.card) { j.done = true; move(engine, id, j, 'todo', 0) }
}
const gone = (engine: Engine, j: Job): boolean => !!engine.spaces.get(j.space)?.state.index.get(j.request)?.deleted
/** Somebody took the request back, or it was only the test of a connection: its card goes too. */
export function forget(engine: Engine, request: string): void {
  for (const [id, j] of jobs) if (j.request === request && engine.data.harnesses.some((h) => h.id === id)) { j.done = true; if (j.card) void engine.publish(j.space, { type: 'task.delete', task: j.card }, id).catch(() => {}); if (j.card !== '') jobs.delete(id) }
}
const close = (engine: Engine, id: string, j: Job): void => { if (j.card) move(engine, id, j, 'done', 100) }
function move(engine: Engine, id: string, j: Job, column: 'todo' | 'done', progress: number): void {
  const t = engine.spaces.get(j.space)?.state.tasks[j.card!]
  if (t && t.column !== 'done') void engine.publish(j.space, { type: 'task.update', task: t.id, patch: { column, progress } }, id).catch(() => {})
}
