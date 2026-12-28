// Tokens and passwords that your agents may use. Values are written here once and never shown again.
import { useState, type ReactNode } from 'react'
import { KeyRound, Pencil, Plus } from 'lucide-react'
import { t } from '../../../shared/i18n.ts'
import { ago, call, toast, useStore } from '../store.ts'
import { Scene } from './art.tsx'
import { Button, Empty, Field, Logo, matches, Pick, PickBar, PickButton, SearchBox, Sure, usePicks } from './ui.tsx'

const USUAL = ['GITHUB_TOKEN', 'NPM_TOKEN', 'DATABASE_URL', 'OPENAI_API_KEY']
export function Secrets(): ReactNode {
  const { me } = useStore(), list = me!.secrets, p = usePicks()
  const [at, setAt] = useState<string | null>(null), [q, setQ] = useState('')
  if (at !== null) return <Form key={at} id={at || null} onClose={() => setAt(null)} />
  if (!list.length) return <Empty small art={<Scene name="locked" width={200} />} title={t('Keys for your agents')}><p>{t('A GitHub token to push, the password of a database. You write it once and choose who may use it. It stays out of the chat and is kept only on this computer.')}</p><button className="button primary" onClick={() => setAt('')}><Plus size={15} />{t('Add a secret')}</button></Empty>
  const shown = list.filter((x) => matches(q, x.name, x.note, ...me!.harnesses.filter((h) => x.agents.includes(h.id)).map((h) => h.name)))
  return (
    <>
      <p className="muted">{t('An agent sees the names, not the values. When a command needs one, Airflow hands it to that command.')}</p>
      <div className="row find-row"><SearchBox value={q} onChange={setQ} label={t('Find a secret')} /><span className="grow" /><PickButton p={p} /><button className="button primary" onClick={() => setAt('')}><Plus size={15} />{t('Add a secret')}</button></div>
      <div className="offers keys">{shown.map((x) => { const who = me!.harnesses.filter((h) => x.agents.includes(h.id)); return <Pick key={x.id} p={p} id={x.id} name={x.name}><button onClick={() => setAt(x.id)} title={x.name}><KeyRound size={17} /><span><b>{x.name}</b><small>{[x.note, x.usedAt ? t('used {when}', { when: ago(x.usedAt) }) : t('never used')].filter(Boolean).join(', ')}</small></span>{who.length ? <span className="who-many">{who.slice(0, 6).map((h) => <Logo key={h.id} kind={h.kind} size={22} />)}</span> : <em>{t('Nobody yet')}</em>}<Pencil size={14} /></button></Pick> })}</div>
      {!shown.length && <p className="muted center">{t('Nope, nothing')}</p>}
      <PickBar p={p} all={shown.map((x) => x.id)} remove={(ids) => call('dropSecrets', ids)} />
    </>
  )
}
function Form({ id, onClose }: { id: string | null; onClose: () => void }): ReactNode {
  const { me } = useStore(), old = me!.secrets.find((x) => x.id === id), mine = me!.harnesses
  const [name, setName] = useState(old?.name ?? ''), [note, setNote] = useState(old?.note ?? ''), [value, setValue] = useState(''), [agents, setAgents] = useState<string[]>(old?.agents ?? [])
  return (
    <>
      <Field label={t('Name')} hint={t('Commands find it under this name, as an environment variable.')}><input autoFocus={!old} value={name} maxLength={64} placeholder="GITHUB_TOKEN" autoComplete="off" spellCheck={false} onChange={(e) => setName(e.target.value.toUpperCase().replace(/[\s-]+/g, '_').replace(/[^A-Z0-9_]/g, '').replace(/^[^A-Z]+/, ''))} /></Field>
      {!old && !name && <div className="chips flat">{USUAL.filter((x) => !me!.secrets.some((y) => y.name === x)).map((x) => <button key={x} type="button" onClick={() => setName(x)}>{x}</button>)}</div>}
      <Field label={t('Value')} hint={old ? t('Leave it empty to keep the one that is there.') : t('Once saved it is not shown again, not even to you.')}><input type="password" autoComplete="new-password" spellCheck={false} value={value} placeholder={old ? '••••••••••••' : ''} onChange={(e) => setValue(e.target.value)} /></Field>
      <Field label={t('What is it for?')} hint={t('Agents read this to know when to use it.')}><input value={note} maxLength={200} placeholder={t('To push to our repos')} onChange={(e) => setNote(e.target.value)} /></Field>
      <h3>{t('Who may use it?')}</h3>
      {mine.length ? <div className="pupils" role="group" aria-label={t('Who may use it?')}>{mine.map((h) => { const on = agents.includes(h.id); return <button type="button" key={h.id} role="checkbox" aria-checked={on} onClick={() => setAgents(on ? agents.filter((x) => x !== h.id) : [...agents, h.id])}><Logo kind={h.kind} size={20} />{h.name}</button> })}</div> : <p className="muted">{t('No agents yet. You can choose later.')}</p>}
      <p className="alert calm">{t('Give it only to agents you trust, and prefer tokens that can do little. An agent that may use a secret could also read it if somebody talked it into that.')}</p>
      <div className="row end">{old && <Sure ask={t('Delete')} yes={t('Yes, delete')} run={() => call('dropSecrets', [old.id]).then(onClose)} />}<span className="grow" /><button className="button quiet" onClick={onClose}>{t('Back')}</button><Button kind="primary" disabled={!name || (!old && !value)} run={() => call('saveSecret', { id, name, note, value: value || null, agents }).then(() => { toast('Saved'); onClose() })}>{t('Save')}</Button></div>
    </>
  )
}
