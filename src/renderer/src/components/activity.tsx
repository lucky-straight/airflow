// What an agent is doing right now, and what it did before each answer.
import { useEffect, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, Moon, RotateCw, Square } from 'lucide-react'
import type { Change, Step, Work } from '../../../shared/events.ts'
import type { Harness, Message, SpaceState } from '../../../shared/reducer.ts'
import { enforces } from '../../../shared/harnesses.ts'
import { plural, t } from '../../../shared/i18n.ts'
import { act, call, coming, isMine, liveOf, moodOf, nameIn, naps, show, store, stuckFor, useStore } from '../store.ts'
import { reopen, WakeButton } from './harness.tsx'
import { Avatar, Button } from './ui.tsx'
import { Sheet, sortOf, viewLocal } from './viewer.tsx'

const VERBS: [string, string][] = [['Running ', 'Running {what}'], ['Editing ', 'Editing {what}'], ['Writing ', 'Writing {what}'], ['Reading ', 'Reading {what}'], ['Searching for ', 'Looking for {what}'], ['Searching ', 'Searching the web for {what}'], ['Delegating: ', 'Handing over: {what}'], ['Using ', 'Using {what}']]
/** Labels travel in English, so that everybody reads them in their own language. */
export const say = (s: Step): string => { const v = s.kind === 'note' && !s.label.startsWith('Using ') ? undefined : VERBS.find(([x]) => s.label.startsWith(x)); return v ? t(v[1], { what: s.label.slice(v[0].length) }) : s.label }
export const took = (ms: number): string => { const s = Math.round(ms / 1000); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` }

const page = <path className="ink" d="M9 5h10l6 6v16H9Z" />
const DRAWINGS: Record<Step['kind'] | 'think' | 'talk', ReactNode> = {
  run: <><rect className="ink" x="5" y="7" width="24" height="20" rx="4" /><path className="ink thin" d="m10 14 4 3-4 3" /><path className="ink thin caret" d="M17 21h6" /></>,
  create: <>{page}<path className="ink thin write" d="M13 14h8M13 18h8M13 22h5" /></>,
  edit: <>{page}<path className="ink thin" d="M13 15h6M13 19h4" /><path className="ink thin pen" d="m18 24 8-8 3 3-8 8-4 1Z" /></>,
  read: <>{page}<path className="ink thin" d="M13 14h8M13 18h8M13 22h5" /><path className="ink thin glow" d="M7 9h20" /></>,
  search: <><path className="ink thin" d="M6 9h10M6 14h6M6 19h8M6 24h12" /><g className="look"><circle className="ink" cx="20" cy="15" r="5.5" /><path className="ink" d="m24 19 5 5" /></g></>,
  web: <><circle className="ink" cx="17" cy="17" r="11" /><path className="ink thin turn" d="M17 6c-7 6-7 16 0 22M17 6c7 6 7 16 0 22" /><path className="ink thin" d="M6 17h22" /></>,
  delegate: <><circle className="ink" cx="10" cy="17" r="4" /><circle className="ink" cx="25" cy="9" r="3.5" /><circle className="ink" cx="25" cy="25" r="3.5" /><path className="ink thin flow" d="m14 15 8-4M14 19l8 4" /></>,
  note: <><path className="ink" d="M6 9h22v14H16l-5 5v-5H6Z" /><path className="ink thin write" d="M11 14h12M11 18h8" /></>,
  talk: <><g className="turn-a"><path className="ink" d="M4 6h17v11H11l-4 4v-4H4Z" /><path className="ink thin" d="M8.500 11.500h8" /></g><g className="turn-b"><path className="ink warm" d="M14 15h16v11h-3v4l-4-4h-9Z" /><path className="ink thin" d="M18 20.500h8" /></g></>,
  think: <><path className="ink" d="M8 17h18l-1.500 9.500h-15Z" /><path className="ink" d="M5 17h24" /><path className="ink thin steam" d="M12 12q-2-3 0-6M17 12q2-3 0-6M22 12q-2-3 0-6" /></>
}
const Doing = ({ kind }: { kind: Step['kind'] | 'think' | 'talk' }): ReactNode => <svg className="doing" viewBox="0 0 34 34" width="40" height="40" aria-hidden>{DRAWINGS[kind]}</svg>
function Clock({ since }: { since: number }): ReactNode {
  const [, tick] = useState(0)
  useEffect(() => { const i = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(i) }, [])
  return <time>{took(Math.max(0, Date.now() - since))}</time>
}
export const Stop = ({ h }: { h: Harness }): ReactNode => (isMine(h.owner) && enforces(h.config.kind) ? <button className="stop" title={t('Stop this job. It stays in the chat')} onClick={() => void act(call('halt', h.id))}><Square size={10} fill="currentColor" />{t('Stop')}</button> : null)

/** The agent at work, where its answer is going to appear. */
export function AtWork({ s, h, channel, side }: { s: SpaceState; h: Harness; channel: string; side: boolean }): ReactNode {
  const l = liveOf(h.id)
  const [all, setAll] = useState(false)
  if (!l) return null
  const owed = side ? undefined : l.owes?.find((o) => o.channel === channel), since = owed?.since ?? l.since, quiet = stuckFor(h.id), mine = store.me!.harnesses.some((x) => x.id === h.id)
  // It has not forgotten: before it answers here it does something somewhere else.
  const away = side ? '' : l.state !== 'working' ? t('Waiting for the other agents') : l.side || s.channels[l.channel ?? '']?.agents ? t('Talking with the other agents') : l.channel && l.channel !== channel ? t('Busy with something else first') : ''
  const now = l.steps.at(-1), before = all ? l.steps.slice(0, -1) : l.steps.slice(-4, -1), more = l.steps.length > 4
  return (
    <article className="msg bot first at-work" aria-live="polite">
      <div className="who"><Avatar s={s} id={h.id} size={34} /></div>
      <div className="col"><div className="cooking">
        <Doing key={away ? 'talk' : now?.kind ?? 'think'} kind={away ? 'talk' : now?.kind ?? 'think'} />
        <div><header><b className="shimmer">{t('{name} is cooking', { name: h.config.name })}</b><i className="dots" aria-hidden><i /><i /><i /></i><span className="grow" />{since && <Clock since={since} />}<Stop h={h} /></header>
          <p title={away || (now && say(now))}>{away ? away : now ? say(now) : l.text || t('Reading what you wrote')}</p>
          {before.length > 0 && <ul>{before.map((x, i) => <li key={i + x.label} title={say(x)}>{say(x)}</li>)}</ul>}
          {quiet > 180_000 && <div className="stuck"><span>{t('Nothing new from it for {time}. It may be on something long, or stuck.', { time: took(quiet) })}</span>{mine && <Button kind="small" run={() => reopen(h.id)}><RotateCw size={13} />{t('Start it again')}</Button>}</div>}
          {more && <button className="fold small" aria-expanded={all} onClick={() => setAll(!all)}><ChevronDown size={13} />{all ? t('Only the latest') : t('All {n} steps', { n: l.steps.length })}</button>}</div>
      </div></div>
    </article>
  )
}
/** Agents that were asked something while they were closed or not listening. The chat says so, right where the answer would be. */
export const Sleepers = ({ s, list }: { s: SpaceState; list: { h: Harness; m: Message }[] }): ReactNode => list.map(({ h, m }) => <Sleeper key={`${h.id}${m.id}${moodOf(h.id).state}`} s={s} h={h} m={m} />)
function Sleeper({ s, h, m }: { s: SpaceState; h: Harness; m: Message }): ReactNode {
  const { waking, found } = useStore(), [born] = useState(Date.now), [, tick] = useState(0)
  useEffect(() => { const i = setInterval(() => tick((n) => n + 1), 5000); return () => clearInterval(i) }, [])
  const mine = isMine(h.owner), name = h.config.name, open = moodOf(h.id).state === 'idle', step = waking[h.id]?.steps.at(-1)?.step, failed = step === 'closed' || step === 'quiet'
  // Between one call and the next every agent stops listening for a moment.
  if (open && Date.now() - Math.max(born, m.ts) < 15_000 && !coming(h.id)) return null
  // It should be on its way by itself. After a minute that is only a hope, and people get the button.
  const up = coming(h.id) || (naps(h.id) && !failed && Date.now() - m.ts < 60_000)
  return (
    <article className="msg bot first at-work" aria-live="polite">
      <div className="who"><Avatar s={s} id={h.id} size={34} /></div>
      <div className="col"><div className="cooking asleep"><Moon size={22} />
        <div><b>{up ? t('{name} is waking up', { name }) : open ? t('{name} is not listening', { name }) : t('{name} is asleep', { name })}</b>
          <p>{up ? t('It got your message, and answers as soon as it is up.') : open ? mine ? t('It is open, but it may not have seen your message. Start it again to get an answer.') : t('It is open, but it may not have seen your message. {who} can start it again.', { who: nameIn(s, h.owner) }) : mine ? failed || naps(h.id) ? t('It did not wake up by itself. Your message waits for it.') : t('Your message waits for it. Wake it up to get an answer.') : t('It reads your message when {who} opens it.', { who: nameIn(s, h.owner) })}</p>
          {mine && !up && <div className="row">{open && found?.find((f) => f.kind === h.config.kind)?.starts ? <Button kind="small" run={() => reopen(h.id)}><RotateCw size={13} />{t('Start it again')}</Button> : <WakeButton id={h.id} kind={h.config.kind} small inline={false} />}</div>}</div></div></div>
    </article>
  )
}
/** In the chat of the people: agents that are busy with each other, somewhere people do not write. A press goes there. */
export function Backstage({ s, crew, room, onGo }: { s: SpaceState; crew: Harness[]; room: string; onGo?: () => void }): ReactNode {
  const names = crew.map((h) => h.config.name), since = Math.min(...crew.map((h) => liveOf(h.id)?.since ?? Date.now())), c = s.channels[room], where = c?.agents ? t('In #{name}', { name: c.name }) : t('On the agents\' side of #{name}', { name: c?.name ?? '' })
  const now = crew.map((h) => liveOf(h.id)?.steps.at(-1)).find(Boolean), who = names.length > 3 ? t('{names} and {n} more', { names: names.slice(0, 2).join(', '), n: names.length - 2 }) : names.length > 1 ? t('{a} and {b}', { a: names.slice(0, -1).join(', '), b: names.at(-1)! }) : names[0]
  return (
    <button className="backstage" disabled={!onGo} title={onGo && t('See what they write to each other')} onClick={onGo} aria-live="polite">
      <span className="pals">{crew.slice(0, 4).map((h) => <Avatar key={h.id} s={s} id={h.id} size={30} />)}</span><Doing kind="talk" />
      <span className="cut"><b className="shimmer">{names.length > 1 ? t('{names} are working backstage', { names: who }) : t('{name} is working backstage', { name: who })}</b><small>{now ? `${say(now)} · ` : ''}{where}</small></span>
      <Clock since={since} />{onGo && <ChevronRight size={16} />}
    </button>
  )
}
/** Who is writing, face first. */
export function Typing({ s, who }: { s: SpaceState; who: string[] }): ReactNode {
  return <article className="msg first typing" aria-live="polite"><div className="who-many">{who.slice(0, 3).map((u) => <Avatar key={u} s={s} id={u} size={34} />)}</div><div className="col"><div className="by"><b>{who.map((u) => nameIn(s, u)).join(', ')}</b></div><div className="bubble"><span className="thinking" aria-label={t('{names} is typing', { names: who.map((u) => nameIn(s, u)).join(', ') })}><i /><i /><i /></span></div></div></article>
}

const isNew = (f: Change): boolean => f.status === '??' || f.status.includes('A')
/** A file that an agent touched. Only on its own computer it can be opened. */
export function Touched({ agent, f }: { agent: string; f: Change }): ReactNode {
  const mine = store.me!.harnesses.some((h) => h.id === agent), still = liveOf(agent)?.files.some((x) => x.path === f.path), gone = f.status.includes('D')
  const name = f.path.split('/').at(-1)!
  return (
    <button className="touched" disabled={!mine || gone || (sortOf(name) === 'other' && !still)} title={f.path} onClick={() => (sortOf(name) === 'other' || (sortOf(name) === 'code' && still) || sortOf(name) === 'image' ? show({ diff: { agent, path: f.path } }) : viewLocal(agent, f.path))}>
      <Sheet name={name} size={34} /><span><b>{name}</b><small>{gone ? t('Deleted') : isNew(f) ? t('Created') : t('Edited')}{f.add > 0 && <em className="add"> +{f.add}</em>}{f.del > 0 && <em className="del"> -{f.del}</em>}</small></span></button>
  )
}
/** Under an answer: the files it left behind, and every step on request. */
export function Trace({ agent, w }: { agent: string; w: Work }): ReactNode {
  const [open, setOpen] = useState(false), few = 4
  const count = (...k: Step['kind'][]): number => w.steps.filter((x) => k.includes(x.kind)).length
  const run = count('run'), read = count('read', 'search'), web = count('web'), fresh = w.files.filter(isNew).length, edited = w.files.length - fresh
  const parts = [fresh && plural(fresh, 'made {n} file', 'made {n} files'), edited && plural(edited, 'changed {n} file', 'changed {n} files'), run && plural(run, 'ran {n} command', 'ran {n} commands'), read && plural(read, 'read {n} file', 'read {n} files'), web && plural(web, 'opened {n} page', 'opened {n} pages')].filter((x) => typeof x === 'string').slice(0, 3)
  const text = parts.join(', ') || plural(w.steps.length, '{n} step', '{n} steps')
  return (
    <div className="trace">
      {w.files.length > 0 && <div className="touches">{w.files.slice(0, open ? 50 : few).map((f) => <Touched key={f.path} agent={agent} f={f} />)}{!open && w.files.length > few && <button className="touched more-files" onClick={() => setOpen(true)}>+{w.files.length - few}</button>}</div>}
      {w.steps.length > 0 && <button className="fold small" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronDown size={13} />{text.charAt(0).toUpperCase() + text.slice(1)}{w.ms > 1500 && <em>{took(w.ms)}</em>}</button>}
      {open && <ol>{w.steps.map((x, i) => <li key={i}>{say(x)}</li>)}</ol>}
    </div>
  )
}
