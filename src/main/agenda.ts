// What keeps an agent going between one message and the next: its timers, an inbox that survives a restart, messages to send later,
// and its notes. Nothing here thinks or answers. It only puts things where the agent finds them the next time it listens.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Engine } from './engine.ts'
import type { Due, LocalHarness, Timer } from './keep.ts'
import { wakes } from './connect.ts'
import { newId } from './crypto.ts'
import { inChannel } from '../shared/reducer.ts'
import { findMentions } from '../shared/mentions.ts'

export const MIN_EVERY = 5, MOST = 20, AHEAD = 90 * 86_400_000
/** After an attempt to open an agent, how long before the next one. The last one repeats. */
const AGAIN = [10, 30, 120].map((m) => m * 60_000)

/** The next time a timer goes off, strictly after `now`, or null when it was for once only. */
export function nextOf(t: Pick<Timer, 'every' | 'daily' | 'days' | 'next'>, now: number): number | null {
  if (t.every) { const step = t.every * 60_000; return t.next > now ? t.next : t.next + step * (Math.floor((now - t.next) / step) + 1) }
  if (!t.daily) return null
  const [h, m] = t.daily.split(':').map(Number)
  for (let i = 0; i < 9; i++) {
    const d = new Date(now); d.setDate(d.getDate() + i); d.setHours(h, m, 0, 0)
    if (d.getTime() > now && (!t.days?.length || t.days.includes(d.getDay()))) return d.getTime()
  }
  return null
}

export class Agenda {
  private engine: Engine
  private timer: NodeJS.Timeout
  private tried = new Map<string, { at: number; times: number }>()
  private sending = new Set<string>()
  private o: { waiting: (h: LocalHarness) => boolean; state: (id: string) => string; open: (id: string) => void; also?: () => void }
  /** `state` says offline also for one that is open and has stopped listening for good. `open` starts a closed agent that its owner turned on for good, or opened inside Airflow and never closed. */
  constructor(engine: Engine, o: Agenda['o']) {
    this.engine = engine; this.o = o
    this.timer = setInterval(() => this.run(), 5000)
  }
  stop(): void { clearInterval(this.timer) }
  run(now = Date.now()): void {
    let changed = false
    this.o.also?.()
    for (const h of this.engine.data.harnesses) {
      for (const t of h.timers?.filter((x) => x.next <= now) ?? []) {
        // A timer that went off many times while nobody was listening is still one thing to do.
        const id = `${t.id}@${t.next}`, inbox = (h.inbox ??= []), old = inbox.find((x) => x.timer === t.id)
        if (!old) inbox.push({ id, kind: 'timer', at: t.next, space: t.space, channel: t.channel, title: t.name, text: t.note, timer: t.id }); else old.at = t.next
        const next = nextOf(t, now)
        if (next === null) h.timers = h.timers!.filter((x) => x !== t); else t.next = next
        changed = true
      }
      for (const x of h.later?.filter((x) => x.at <= now && !this.sending.has(x.id)) ?? []) {
        this.sending.add(x.id)
        const s = this.engine.spaces.get(x.space)?.state, there = s?.harnesses[h.id]
        const done = (why?: string): void => {
          this.sending.delete(x.id); h.later = h.later!.filter((y) => y !== x)
          if (why) (h.inbox ??= []).push({ id: x.id, kind: 'unsent', at: Date.now(), space: x.space, channel: x.channel, title: why, text: x.text })
          this.engine.vault.save()
        }
        // It may have lost its place since it wrote this.
        if (!s || !there?.active || !s.channels[x.channel] || s.channels[x.channel].archived || !inChannel(s, there, x.channel)) { done('You can no longer write in that channel'); continue }
        this.engine.publish(x.space, { type: 'message.send', channel: x.channel, text: x.text, replyTo: null, mentions: findMentions(s, x.text), files: [] }, h.id).then(() => done(), (e: Error) => done(e.message))
      }
      this.wake(h, now)
    }
    if (changed) { this.engine.vault.save(); this.engine.emit('local') }
  }
  private wake(h: LocalHarness, now: number): void {
    if (!wakes(h)) return
    const state = this.o.state(h.id)
    // One that is open and does not listen is not back yet: it is tried again later and later, not at every round.
    if (state !== 'offline') { if (state !== 'idle') this.tried.delete(h.id); return }
    if (!h.inbox?.length && !this.o.waiting(h)) return
    const t = this.tried.get(h.id)
    if (t && now - t.at < AGAIN[Math.min(t.times, AGAIN.length) - 1]) return
    this.tried.set(h.id, { at: now, times: (t?.times ?? 0) + 1 })
    this.o.open(h.id)
  }
}

export interface Plan { name: string; note: string; in_minutes?: number; at?: string; every_minutes?: number; daily_at?: string; days?: number[] }
/** Adds a timer, or changes the one with the same name. */
export function setTimer(engine: Engine, h: LocalHarness, at: { space: string; channel: string }, p: Plan, now = Date.now()): Timer {
  const ways = [p.in_minutes, p.at, p.every_minutes, p.daily_at].filter((x) => x !== undefined).length
  if (ways !== 1) throw new Error('Say when in one way: in_minutes, at, every_minutes or daily_at.')
  const base = { every: p.every_minutes, daily: p.daily_at, days: p.days }
  const next = p.at ? Date.parse(p.at) : p.in_minutes !== undefined ? now + p.in_minutes * 60_000 : p.every_minutes ? now + p.every_minutes * 60_000 : nextOf({ ...base, next: now }, now)!
  if (!(next > now) || next > now + AHEAD) throw new Error('That moment is not in the next 90 days.')
  const all = (h.timers ??= []), old = all.find((x) => x.name.toLowerCase() === p.name.toLowerCase())
  if (!old && all.length >= MOST) throw new Error(`You have ${MOST} timers already. Cancel one first.`)
  const t: Timer = { id: old?.id ?? newId(), name: p.name, note: p.note, ...at, next, ...(p.every_minutes ? { every: p.every_minutes } : {}), ...(p.daily_at ? { daily: p.daily_at, ...(p.days?.length ? { days: p.days } : {}) } : {}) }
  h.timers = [...all.filter((x) => x !== old), t]
  engine.vault.save(); engine.emit('local')
  return t
}
export function dropTimer(engine: Engine, h: LocalHarness, name: string): void {
  const t = h.timers?.find((x) => x.id === name || x.name.toLowerCase() === name.toLowerCase())
  if (!t) throw new Error('No timer has that name.')
  h.timers = h.timers!.filter((x) => x !== t); h.inbox = h.inbox?.filter((x) => x.timer !== t.id)
  engine.vault.save(); engine.emit('local')
}
/** What it was handed leaves the inbox, and is kept apart until the job is over. */
export function hand(h: LocalHarness, messages: { space: string; id: string }[]): Due[] {
  const due = h.inbox ?? []
  h.inbox = undefined
  h.doing = messages.length || due.length ? { at: Date.now(), messages, due } : undefined
  return due
}

/** Notes that an agent leaves for itself. They are a file like the rest of its memory, so its owner can read and change them. */
export const notesFile = (folder: string, id: string): string => join(folder, 'notes', id.replace(/[^\w-]/g, '') + '.md')
export function note(file: string, lines: string[]): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const old = existsSync(file) ? readFileSync(file, 'utf8') : '', fresh = [...new Set(lines.map((x) => '- ' + x.replace(/\s+/g, ' ').trim()))].filter((x) => x.length > 2 && !old.includes(x + '\n'))
  if (old.length + fresh.join('\n').length > 60_000) throw new Error('Your notes are full. Ask your owner to tidy them up in Airflow, under Memory.')
  if (fresh.length) appendFileSync(file, fresh.join('\n') + '\n', { mode: 0o600 })
}
/** The newest ones, in whole lines. The file can hold many more than an agent should start with. */
export const notes = (file: string, most = 8000): string => { try { const all = readFileSync(file, 'utf8'); return all.length > most ? all.slice(all.indexOf('\n', all.length - most) + 1) : all } catch { return '' } }
