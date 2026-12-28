// What an agent starts from: a few words of its owner, or a conversation that the two already had somewhere else.
import { useEffect, useState, type ReactNode } from 'react'
import { History, MessageSquareText, X } from 'lucide-react'
import type { Past, Start } from '../../../shared/ipc.ts'
import { kindLabel } from '../../../shared/harnesses.ts'
import { plural, t } from '../../../shared/i18n.ts'
import { ago, call, folderName } from '../store.ts'
import { Scene } from './art.tsx'
import { Bones, Dialog, Empty, Field, Logo, matches, SearchBox } from './ui.tsx'

/** Agents whose old conversations can go on in here. */
export const RESUMES = new Set(['claude-code', 'codex', 'opencode', 'goose'])
/** Claude Code and OpenCode work on a copy of the conversation. The others go on in the same one. */
export const COPIES = new Set(['claude-code', 'opencode'])
const PAGE = 60

export function StartFrom({ kind, value, onChange, taken = [], small, onFolder }: { kind: string; value: Start; onChange: (v: Start) => void; /** Conversations already given to somebody else. */ taken?: string[]; small?: boolean; /** Where the conversation that was picked took place. */ onFolder?: (dir: string) => void }): ReactNode {
  const [pick, setPick] = useState(false), s = value.session
  return (
    <div className="start-from">
      <Field label={small ? t('Only for this one') : t('What should it know already?')} hint={small ? undefined : t('It reads this every time it starts. The project, what is done, what comes next, what to stay away from.')}><textarea value={value.brief ?? ''} maxLength={20_000} rows={small ? 2 : 4} placeholder={small ? t('What this one has to know, on top of the rest') : t('We sell bikes online. The new cart is half done, on the branch cart-2…')} onChange={(e) => onChange({ ...value, brief: e.target.value })} /></Field>
      {RESUMES.has(kind) && (s ? <div className="resumed"><History size={17} /><span><b title={s.title}>{s.title}</b><small>{COPIES.has(kind) ? t('It goes on from here in a copy. The original stays as it is.') : t('It goes on in this same conversation.')}</small></span><button type="button" className="icon small" title={t('Start from zero instead')} aria-label={t('Start from zero instead')} onClick={() => onChange({ ...value, session: undefined })}><X size={14} /></button></div>
        : <button type="button" className={`nudge ${small ? '' : 'tall'}`} onClick={() => setPick(true)}><History size={small ? 14 : 18} />{t('Go on from a chat you already had')}</button>)}
      {pick && <PastChats kind={kind} taken={taken} onClose={() => setPick(false)} onPick={(x) => { onChange({ ...value, session: { id: x.id, title: x.title } }); if (x.dir) onFolder?.(x.dir); setPick(false) }} />}
    </div>
  )
}
/** Every conversation of one kind of agent on this computer, wherever it took place. */
function PastChats({ kind, taken, onPick, onClose }: { kind: string; taken: string[]; onPick: (x: Past) => void; onClose: () => void }): ReactNode {
  const [list, setList] = useState<Past[] | null>(null), [problem, setProblem] = useState(''), [q, setQ] = useState(''), [most, setMost] = useState(PAGE)
  useEffect(() => { call<Past[] | null>('past', kind).then((x) => setList(x ?? []), (e: Error) => { setProblem(e.message); setList([]) }) }, [kind])
  const shown = (list ?? []).filter((x) => matches(q, x.title, x.dir, x.from)), busy = new Set(taken)
  return (
    <Dialog size="steps" title={<span className="titled"><Logo kind={kind} size={24} />{t('Your chats with {name}', { name: kindLabel(kind) })}</span>} onClose={onClose}>
      <p className="lead">{kind === 'claude-code' ? t('From the terminal, the desktop app and VS Code. The agent keeps everything it knows from there.') : t('The agent keeps everything it knows from there.')}</p>
      {problem && <p className="alert">{t(problem)}</p>}
      {list === null ? <Bones n={7} /> : !list.length ? <Empty small art={<Scene name="search" width={170} />} title={t('No chats found')}><p>{t('Chats show up here once you had one with this agent on this computer.')}</p></Empty> : <>
        <SearchBox size="big" focus value={q} onChange={(x) => { setQ(x); setMost(PAGE) }} label={t('Search by title or folder')} />
        <div className="offers chats">{shown.slice(0, most).map((x) => <button key={x.id} disabled={busy.has(x.id)} title={x.title} onClick={() => onPick(x)}><MessageSquareText size={17} /><span><b>{x.title}</b><small title={x.dir ?? undefined}>{[x.dir && folderName(x.dir), x.from && t(x.from), busy.has(x.id) && t('Already taken')].filter(Boolean).join(', ')}</small></span><em>{ago(x.at)}</em></button>)}</div>
        {shown.length > most && <button className="link more" onClick={() => setMost(most + 200)}>{plural(shown.length - most, 'Show {n} more', 'Show {n} more')}</button>}
        {!shown.length && <p className="muted center">{t('Nope, nothing')}</p>}</>}
    </Dialog>
  )
}
