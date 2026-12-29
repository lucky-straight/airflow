// The conversations that a person already had with an agent, to let one in here go on from there.
import { useEffect, useState, type ReactNode } from 'react'
import { Check, History, MessageSquareText, X } from 'lucide-react'
import type { LocalHarnessInfo, Past, Start } from '../../../shared/ipc.ts'
import { kindLabel } from '../../../shared/harnesses.ts'
import { plural, t } from '../../../shared/i18n.ts'
import { act, ago, call, folderName, moodOf, toast, WEB } from '../store.ts'
import { Scene } from './art.tsx'
import { reopen } from './harness.tsx'
import { Bones, Dialog, Empty, Logo, matches, SearchBox } from './ui.tsx'

/** Agents whose old conversations can go on in here. */
export const RESUMES = new Set(['claude-code', 'codex', 'opencode', 'goose'])
/** Claude Code and OpenCode work on a copy of the conversation. The others go on in the same one. */
const COPIES = new Set(['claude-code', 'opencode'])
const PAGE = 60
export type Session = NonNullable<Start['session']>

/** Gives a conversation to an agent that is already here. One that is open starts again from it. */
export async function goOn(id: string, s: Session): Promise<void> {
  await call('goOn', id, { id: s.id, title: s.title })
  if (moodOf(id).state !== 'offline') await reopen(id)
}
/** The conversation that was picked. */
export const Picked = ({ kind, title, onDrop }: { kind: string; title: string; onDrop: () => void }): ReactNode => (
  <div className="resumed"><History size={17} /><span><b title={title}>{title}</b><small>{COPIES.has(kind) ? t('It goes on from here in a copy. The original stays as it is.') : t('It goes on in this same conversation.')}</small></span><button type="button" className="icon small" title={t('Pick another chat')} aria-label={t('Pick another chat')} onClick={onDrop}><X size={14} /></button></div>
)
/** A chat, and the kind of agent it was with. */
export interface Found extends Past { kind: string }
/** Every conversation of some kinds of agent on this computer. Those of the project come first. With `many`, a press adds one or takes it out. */
export function Chats({ kinds, taken = [], many, full, project, focus, onPick }: { kinds: string[]; /** Conversations already given to somebody else. */ taken?: string[]; many?: Found[]; /** Why this one cannot be added to the others. */ full?: (x: Found) => string; project?: string; focus?: boolean; onPick: (x: Found) => void }): ReactNode {
  const [list, setList] = useState<Found[] | null>(null), [problem, setProblem] = useState(''), [q, setQ] = useState(''), [most, setMost] = useState(PAGE), all = kinds.join()
  // One kind that cannot be read does not hide the chats of the others.
  useEffect(() => { let on = true; setList(null); setProblem(''); void Promise.all(all.split(',').map((kind) => call<Past[] | null>('past', kind).then((l) => (l ?? []).map((x) => ({ ...x, kind })), (e: Error) => { if (on) setProblem(e.message); return [] }))).then((l) => { if (on) setList(l.flat().sort((a, b) => b.at - a.at)) }); return () => { on = false } }, [all])
  const near = (x: Past): boolean => !!project && !!x.dir && (x.dir === project || x.dir.startsWith(project + '/') || x.dir.startsWith(project + '\\'))
  const found = (list ?? []).filter((x) => matches(q, x.title, x.dir, x.from)), close = found.filter(near), shown = [...close, ...found.filter((x) => !near(x))], busy = new Set(taken)
  const row = (x: Found): ReactNode => {
    const on = !!many?.some((y) => y.kind === x.kind && y.id === x.id), who = x.by ? t('{name} is on it', { name: x.by }) : busy.has(x.id) ? t('Already taken') : !on && full?.(x)
    return <button type="button" key={x.kind + x.id} {...(many ? { role: 'checkbox', 'aria-checked': on } : {})} disabled={!!who} title={x.title} onClick={() => onPick(x)}>{many && <i>{on && <Check size={13} strokeWidth={3} />}</i>}{kinds.length > 1 ? <Logo kind={x.kind} size={26} /> : <MessageSquareText size={17} />}<span><b>{x.title}</b><small title={x.dir ?? undefined}>{[x.dir && folderName(x.dir), x.gone && t('folder not found'), x.from && t(x.from), who].filter(Boolean).join(', ')}</small></span><em>{ago(x.at)}</em></button>
  }
  if (list === null) return <Bones n={5} />
  if (!list.length) return problem ? <p className="alert">{t(problem)}</p> : <Empty small art={<Scene name="search" width={170} />} title={t('No chats found')}><p>{t('Chats show up here once you had one with this agent on this computer.')}</p></Empty>
  return <div className="old-chats"><SearchBox size="big" focus={focus} value={q} onChange={(x) => { setQ(x); setMost(PAGE) }} label={t('Search by title or folder')} />{problem && <p className="alert">{t(problem)}</p>}
    <div className={`offers chats ${focus ? '' : 'short'}`}>{close.length > 0 && <h3 key="near">{t('In {folder}', { folder: folderName(project!) })}</h3>}{shown.slice(0, close.length).slice(0, most).map(row)}{close.length > 0 && shown.length > close.length && most > close.length && <h3 key="far">{t('In other folders')}</h3>}{shown.slice(close.length, Math.max(most, close.length)).map(row)}
      {shown.length > most && <button type="button" className="link more" onClick={() => setMost(most + 200)}>{plural(shown.length - most, 'Show {n} more', 'Show {n} more')}</button>}{!shown.length && <p className="muted center">{t('Nope, nothing')}</p>}</div></div>
}
const whence = (kind: string): string => (kind === 'claude-code' ? t('From the terminal, the desktop app and VS Code. The agent keeps everything it knows from there.') : t('The agent keeps everything it knows from there.'))
export const PastChats = ({ kind, note, onClose, ...rest }: Omit<Parameters<typeof Chats>[0], 'focus' | 'kinds'> & { kind: string; note?: string; onClose: () => void }): ReactNode => (
  <Dialog size="steps" title={<span className="titled"><Logo kind={kind} size={24} />{t('Your chats with {name}', { name: kindLabel(kind) })}</span>} onClose={onClose}><p className="lead">{whence(kind)}</p>{note && <p className="alert calm">{note}</p>}<Chats kinds={[kind]} focus {...rest} /></Dialog>
)
/** For an agent that is already here: what it goes on from, and the way to choose it. */
export function From({ h }: { h: LocalHarnessInfo }): ReactNode {
  const [pick, setPick] = useState(false), open = moodOf(h.id).state !== 'offline'
  if (WEB || !RESUMES.has(h.kind)) return h.session ? <div className="resumed"><History size={17} /><span><b title={h.session}>{h.session}</b><small>{t('It goes on from this chat every time it opens. Start fresh leaves it behind.')}</small></span></div> : null
  return <>{h.session ? <div className="resumed"><History size={17} /><span><b title={h.session}>{h.session}</b><small>{t('It goes on from this chat every time it opens. Start fresh leaves it behind.')}</small></span><button className="button small" onClick={() => setPick(true)}>{t('Pick another chat')}</button>{!open && <button className="icon small" title={t('Leave it behind')} aria-label={t('Leave it behind')} onClick={() => void act(call('forgetSession', h.id))}><X size={14} /></button>}</div>
    : <button type="button" className="nudge tall" onClick={() => setPick(true)}><History size={18} />{t('Go on from a chat you already had')}</button>}
    {pick && <PastChats kind={h.kind} project={h.dir ?? undefined} note={open ? t('{name} is open. Pick a chat and it stops what it is doing, then opens again from there.', { name: h.name }) : undefined} onClose={() => setPick(false)} onPick={(x) => { setPick(false); void goOn(h.id, x).then(() => { if (!open) toast('Done. It goes on from there when you open it') }, (e: Error) => toast(e.message, true)) }} />}</>
}
