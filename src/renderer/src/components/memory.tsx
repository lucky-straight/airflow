// What an agent remembers and what it reads when it starts. The files are its own: here a person reads and changes them.
import { useEffect, useState, type ReactNode } from 'react'
import { Brain, ChevronLeft, FileText, Globe, History, MessageSquareText, NotebookPen, Plus, RotateCw } from 'lucide-react'
import type { MemoryFile } from '../../../shared/ipc.ts'
import { plural, t } from '../../../shared/i18n.ts'
import { ago, call, compact, folderName, liveOf, store, toast, WEB } from '../store.ts'
import { Meter, reopen } from './harness.tsx'
import { Bones, Button, Choice, Field, Sure } from './ui.tsx'
import { Doc } from './viewer.tsx'

const NOTES = new Set(['claude-code', 'hermes-agent'])
/** Four letters make about one token. */
const tokens = (list: MemoryFile[]): number => Math.round(list.reduce((n, f) => n + (f.size ?? 0), 0) / 4)
export function Memory({ id }: { id: string }): ReactNode {
  const h = store.me!.harnesses.find((x) => x.id === id)!, l = liveOf(id), open = !!l && l.state !== 'offline'
  const [files, setFiles] = useState<MemoryFile[] | null>(null), [at, setAt] = useState<MemoryFile | null>(null), [name, setName] = useState<string | null>(null)
  const look = (): Promise<MemoryFile[]> => call<MemoryFile[]>('memories', id).then((x) => { setFiles(x); return x })
  useEffect(() => { void look().catch(() => setFiles([])) }, [id, h.dir])
  if (at) return <Edit key={at.path} id={id} f={at} onClose={() => { setAt(null); void look() }} />
  if (!files) return <Bones n={5} />
  const always = files.filter((f) => f.sort !== 'memory' && f.size !== null), used = l?.usage?.context
  const group = (sort: MemoryFile['sort'], title: string, hint: string, icon: ReactNode, end?: ReactNode): ReactNode => {
    const list = files.filter((f) => f.sort === sort)
    return (list.length > 0 || end) && <section className="mind"><header>{icon}<div><h3>{title}</h3><p className="muted">{hint}</p></div>{end}</header>
      {list.map((f) => <button key={f.path} title={f.place} onClick={() => setAt(f)}><FileText size={16} /><span><b>{f.name}</b><small>{f.place}</small></span><em>{f.size === null ? t('Not there yet') : `${t('{n} tokens', { n: compact(Math.max(1, Math.round(f.size / 4))) })}, ${ago(f.at!)}`}</em></button>)}</section>
  }
  return (
    <>
      {open && <div className="room-left">{used != null && <Meter label={t('Room left in this chat')} used={used} />}<div className="row"><p className="muted">{t('A long chat makes it slower and forgetful. A fresh one starts from the files below.')}</p><Sure ask={<><RotateCw size={14} />{t('Start fresh')}</>} yes={t('Yes, open it again')} kind="" run={() => reopen(id, true)} /></div></div>}
      <Brief id={id} />
      {always.length > 0 && <p className="muted">{plural(always.length, 'It reads {n} file every time it starts, about {tokens} tokens.', 'It reads {n} files every time it starts, about {tokens} tokens.', { tokens: compact(tokens(always)) })}</p>}
      {group('project', h.dir ? t('In {folder}', { folder: folderName(h.dir) }) : t('In this project'), t('How to work here. Everybody on the project shares these files.'), <NotebookPen size={18} />)}
      {group('always', t('Everywhere'), t('Your own wishes. They go with it in every project.'), <Globe size={18} />)}
      {NOTES.has(h.kind) && group('memory', t('Its own notes'), t('It writes these by itself as it learns. Fix what is wrong, delete what is old.'), <Brain size={18} />, <button className="button small" onClick={() => setName('')}><Plus size={13} />{t('New note')}</button>)}
      {name !== null && <form className="inline" onSubmit={(e) => e.preventDefault()}><input autoFocus value={name} maxLength={60} aria-label={t('Name')} placeholder={t('How we name branches')} onChange={(e) => setName(e.target.value)} /><Button kind="primary" disabled={!name.trim()} run={async () => { const path = await call<string>('addMemory', id, name); setName(null); setAt((await look()).find((f) => f.path === path) ?? null) }}>{t('Create it')}</Button></form>}
      {!NOTES.has(h.kind) && <p className="muted">{t('This one keeps no notes between chats. What you write in the files above is all it knows from the start, plus the wiki of each Space.')}</p>}
    </>
  )
}
/** What its owner wants it to know, whatever else it finds in its files. */
function Brief({ id }: { id: string }): ReactNode {
  const h = store.me!.harnesses.find((x) => x.id === id)!
  const [was, setWas] = useState<string | null>(null), [text, setText] = useState('')
  useEffect(() => { void call<string>('brief', id).then((x) => { setWas(x); setText(x) }, () => {}) }, [id])
  return <section className="mind"><header><MessageSquareText size={18} /><div><h3>{t('From you')}</h3><p className="muted">{t('It reads this first, every time it starts.')}</p></div></header>
    {was === null ? <Bones as="text" n={2} /> : <><textarea aria-label={t('From you')} value={text} rows={4} maxLength={20_000} placeholder={t('The project, what is done, what comes next, what to stay away from.')} onChange={(e) => setText(e.target.value)} />{text !== was && <div className="row end"><button className="button quiet" onClick={() => setText(was)}>{t('Undo')}</button><Button kind="primary" run={() => call('setBrief', id, text).then(() => { setWas(text); toast('Saved') })}>{t('Save')}</Button></div>}</>}
    {h.session && <div className="resumed"><History size={17} /><span><b title={h.session}>{h.session}</b><small>{t('It goes on from this chat every time it opens. Start fresh leaves it behind.')}</small></span>{!open(id) && !WEB && <Button kind="small" run={() => call('forgetSession', id)}>{t('Leave it behind')}</Button>}</div>}</section>
}
const open = (id: string): boolean => (liveOf(id)?.state ?? 'offline') !== 'offline'
function Edit({ id, f, onClose }: { id: string; f: MemoryFile; onClose: () => void }): ReactNode {
  const [was, setWas] = useState<{ text: string; stamp: string } | null>(null), [text, setText] = useState(''), [problem, setProblem] = useState(''), [look, setLook] = useState(false)
  const load = (): Promise<void> => call<{ text: string; stamp: string }>('readMemory', id, f.path).then((x) => { setWas(x); setText(x.text); setProblem('') }, (e: Error) => setProblem(e.message))
  useEffect(() => { void load() }, [])
  const dirty = was !== null && text !== was.text
  return (
    <div className="mind-edit"><header className="row"><button className="icon" title={t('Back')} aria-label={t('Back')} onClick={onClose}><ChevronLeft size={18} /></button><div className="cut"><b>{f.name}</b><small className="cut-line" title={f.place}>{f.place}</small></div><span className="grow" /><Choice label={t('Show')} value={look ? 'look' : 'write'} options={[['write', t('Write')], ['look', t('Preview')]]} onChange={(x) => setLook(x === 'look')} /></header>
      {problem && <p className="alert">{t(problem)}</p>}
      {was && (look ? <Doc text={text} /> : <Field label={t('Text')}><textarea className="long" value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} /></Field>)}
      <div className="row"><p className="muted">{t('An open agent notices the next time it starts.')}</p><span className="grow" />{f.sort === 'memory' && <Sure ask={t('Delete')} yes={t('Yes, delete')} run={() => call('dropMemory', id, f.path).then(onClose)} />}
        <Button kind="primary" disabled={!dirty} run={() => call<string>('writeMemory', id, f.path, text, was!.stamp).then((stamp) => { setWas({ text, stamp }); toast('Saved') })}>{t('Save')}</Button></div></div>
  )
}
