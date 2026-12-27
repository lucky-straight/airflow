// What happens around a job without the agent having to think about it: several agents that owe one answer, and the card on the board.
import type { Engine, Space } from './engine.ts'
import type { Monitor } from './monitor.ts'
import type { LocalHarness } from './vault.ts'
import type { HarnessLive } from '../shared/events.ts'
import { backstages, crewOf, has, inChannel, type Message, type SpaceState } from '../shared/reducer.ts'
import { splitMentions } from '../shared/mentions.ts'

/** How long the first agent waits for the others, and after how long they are free to speak for themselves. */
const PATIENCE = 180_000, FREE = 600_000

export interface Crew { space: string; request: string; seq: number; channel: string; room: string; lead: string; all: string[]; at: number; seen: Set<string> }
const crews = new Map<string, Crew>()

/** One person asked several agents the same thing. Only those that are here now count: nobody waits for one that is asleep. */
export function gather(engine: Engine, monitor: Monitor, h: LocalHarness, space: Space, m: Message): Crew | null {
  crews.delete(h.id)
  const all = crewOf(space.state, m).filter((x) => x === h.id || monitor.awake(x))
  if (all.length < 2 || !all.includes(h.id)) return null
  const room = backstages(space.state).find((c) => all.every((x) => inChannel(space.state, space.state.harnesses[x], c.id)))!
  const crew: Crew = { space: space.id, request: m.id, seq: m.seq, channel: m.channel, room: room.id, lead: all[0], all, at: Date.now(), seen: new Set() }
  crews.set(h.id, crew)
  return crew
}
/** The shared job of an agent, while it still matters for what it writes in that channel. */
export function crewFor(engine: Engine, monitor: Monitor, h: LocalHarness, channel: string): Crew | null {
  const c = crews.get(h.id), s = c && engine.spaces.get(c.space)?.state
  if (!c || !s || c.channel !== channel) return null
  // The answer is out, the first one left, or it takes too long: everybody speaks for themselves again.
  if (c.lead !== h.id && (Date.now() - c.at > FREE || !monitor.awake(c.lead) || s.messages.some((m) => m.seq > c.seq && m.author === c.lead && m.channel === c.channel && !m.poll))) { crews.delete(h.id); return null }
  return c
}
export const parts = (s: SpaceState, c: Crew): Message[] => s.messages.filter((m) => m.seq > c.seq && m.channel === c.room && m.author !== c.lead && c.all.includes(m.author) && !m.deleted)
/** Whether somebody still has to say something, and there is time to wait for it. */
export const missing = (monitor: Monitor, s: SpaceState, c: Crew): boolean => { const said = new Set(parts(s, c).map((m) => m.author)); return Date.now() - c.at < PATIENCE && c.all.some((x) => x !== c.lead && !said.has(x) && monitor.awake(x)) }
export const patience = (c: Crew): number => Math.max(0, (c.at + PATIENCE - Date.now()) / 1000)
export const disband = (h: LocalHarness): void => { crews.delete(h.id) }

interface Job { space: string; channel: string; title: string; at: number; card: string | null; done: boolean }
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
  jobs.set(h.id, { space: space.id, channel: m.channel, title, at: Date.now(), card: null, done: false })
}
/** The agent keeps its own cards for this job, so we stay out of the way. */
export const keepsCards = (h: { id: string }): void => { const j = jobs.get(h.id); if (j && !j.card) j.done = true }

/** Puts long jobs on the board, and closes them when the agent is free again. */
export function follow(engine: Engine, id: string, live: HarnessLive): void {
  const j = jobs.get(id), space = j && engine.spaces.get(j.space), s = space?.state
  if (!j || !s || j.done) return
  const h = s.harnesses[id]
  if (!h?.active || !has(s, 'board') || !s.settings.harness.tasks || !h.config.shareActivity) return
  if (live.state === 'working' && j.card === null && (live.steps.length >= 3 || Date.now() - j.at > 30_000)) {
    j.card = ''
    void engine.publish(j.space, { type: 'task.create', title: j.title, notes: '', column: 'doing', channel: j.channel, assignee: id, milestone: null, progress: 0 }, id).then((card) => { j.card = card; if (j.done) close(engine, id, j) }, () => {})
  }
  if (live.state === 'listening') { j.done = true; close(engine, id, j) }
  // It left halfway: the card goes back to where somebody can pick it up.
  if (live.state === 'offline' && j.card) { j.done = true; move(engine, id, j, 'todo', 0) }
}
const close = (engine: Engine, id: string, j: Job): void => { if (j.card) move(engine, id, j, 'done', 100) }
function move(engine: Engine, id: string, j: Job, column: 'todo' | 'done', progress: number): void {
  const t = engine.spaces.get(j.space)?.state.tasks[j.card!]
  if (t && t.column !== 'done') void engine.publish(j.space, { type: 'task.update', task: t.id, patch: { column, progress } }, id).catch(() => {})
}
