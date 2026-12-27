// Your own models: anything that speaks like OpenAI, given to the agents that can use it.
import { Fragment, useState, type ReactNode } from 'react'
import { Boxes, Check, Pencil, Plus, Search } from 'lucide-react'
import { kindLabel } from '../../../shared/harnesses.ts'
import { plural, t } from '../../../shared/i18n.ts'
import { call, changed, findModels, store, toast, useStore } from '../store.ts'
import { Scene } from './art.tsx'
import { byMaker, nice } from './harness.tsx'
import { Button, Empty, Field, Logo, Sure } from './ui.tsx'

/** A provider can have hundreds of them. */
const PAGE = 40
const TAKES = ['opencode', 'hermes-agent', 'goose', 'qwen-code']
const PLACES: [string, string][] = [['Ollama', 'http://localhost:11434/v1'], ['LM Studio', 'http://localhost:1234/v1'], ['OpenRouter', 'https://openrouter.ai/api/v1']]
/** The lists of models are asked again, because they just changed. */
const again = (): void => { for (const h of store.me!.harnesses) if (TAKES.includes(h.kind)) { delete store.models[h.id]; findModels(h.id) } changed() }
export function Endpoints(): ReactNode {
  const { me } = useStore()
  const [at, setAt] = useState<string | null>(null), list = me!.endpoints
  if (at !== null) return <Form key={at} id={at || null} onClose={() => setAt(null)} />
  if (!list.length) return <Empty small art={<Scene name="plug" width={200} />} title={t('Bring your own models')}><p>{t('Something that runs on your computer, at work, or behind a key you pay for. If it speaks like OpenAI, your agents can use it.')}</p><button className="button primary" onClick={() => setAt('')}><Plus size={15} />{t('Add models')}</button></Empty>
  return <><p className="muted">{t('Pick one of these models in the window of an agent. The change counts from the next time it opens.')}</p>
    <div className="offers">{list.map((e) => <div key={e.id}><Boxes size={20} /><span className="cut"><b>{e.name}</b><small className="cut-line" title={e.url}>{e.url}</small></span><span className="kinds-row">{e.kinds.map((k) => <span key={k} title={kindLabel(k)}><Logo kind={k} size={22} /></span>)}</span><em>{plural(e.models.length, '{n} model', '{n} models')}</em><button className="icon" title={t('Edit')} aria-label={t('Edit {title}', { title: e.name })} onClick={() => setAt(e.id)}><Pencil size={15} /></button></div>)}</div>
    <div className="row"><button className="button" onClick={() => setAt('')}><Plus size={15} />{t('Add models')}</button></div></>
}
function Form({ id, onClose }: { id: string | null; onClose: () => void }): ReactNode {
  const { me, found } = useStore(), old = me!.endpoints.find((e) => e.id === id)
  const here = TAKES.filter((k) => old?.kinds.includes(k) || me!.harnesses.some((h) => h.kind === k) || found?.some((f) => f.kind === k))
  const [name, setName] = useState(old?.name ?? ''), [url, setUrl] = useState(old?.url ?? ''), [key, setKey] = useState(''), [all, setAll] = useState<string[] | null>(old?.models ?? null), [on, setOn] = useState<string[]>(old?.models ?? []), [kinds, setKinds] = useState<string[]>(old?.kinds ?? here), [q, setQ] = useState(''), [room, setRoom] = useState(PAGE), typed = q.trim()
  const flip = (list: string[], x: string): string[] => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x])
  const look = async (): Promise<void> => {
    const got = await call<{ url: string; models: string[] }>('askModels', url, key || null, id)
    setUrl(got.url); setAll([...new Set([...on, ...got.models])]); if (!on.length && got.models.length <= 12) setOn(got.models)
    if (!name) try { setName(new URL(got.url).hostname.replace(/^(api|www)\./, '')) } catch { /* the person writes it */ }
  }
  const shown = byMaker((all ?? []).filter((m) => m.toLowerCase().includes(typed.toLowerCase())))
  return (
    <>
      {!old && <div className="chips flat">{PLACES.map(([n, u]) => <button key={n} aria-pressed={url === u} onClick={() => { setName(n); setUrl(u); setAll(null); setOn([]) }}>{n}</button>)}</div>}
      <Field label={t('Address')} hint={t('The one from its manual, it usually ends with /v1')}><input value={url} placeholder="https://…/v1" spellCheck={false} onChange={(e) => { setUrl(e.target.value); if (!old) setAll(null) }} /></Field>
      <Field label={t('Key')} hint={old?.locked ? t('There is one already. Leave this empty to keep it.') : t('Leave it empty if it wants none. Agents that use it get it in their own settings, on this computer.')}><input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} /></Field>
      <div className="row"><Button kind={all ? '' : 'primary'} disabled={!url.trim()} run={look}>{all ? t('Ask for the list again') : t('See which models are there')}</Button></div>
      {all && <><Field label={t('Name')}><input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></Field>
        <div className="ask"><h3>{t('Which models?')}<small>{on.length ? plural(on.length, '{n} picked, out of {all}', '{n} picked, out of {all}', { all: all.length }) : t('Pick the ones you really use. A short list is easier to choose from.')}</small></h3>{on.length > 0 && <button className="link" onClick={() => setOn([])}>{t('Start over')}</button>}</div>
        <div className="models">
          <label className="searchbox"><Search size={14} /><input placeholder={t('Find a model, or type its name')} aria-label={t('Find a model, or type its name')} spellCheck={false} value={q} onChange={(e) => { setQ(e.target.value); setRoom(PAGE) }} /></label>
          <div className="ticks">{shown.slice(0, room).map((m, i) => { const { label, group } = nice(m), had = on.includes(m); return <Fragment key={m}>{group && group !== nice(shown[i - 1] ?? '').group && <b className="group">{group}</b>}<button role="checkbox" aria-checked={had} title={m} onClick={() => setOn(flip(on, m))}><i>{had && <Check size={13} />}</i><span>{label}</span></button></Fragment> })}
            {typed && !all.includes(typed) && <button role="checkbox" aria-checked={false} onClick={() => { setAll([typed, ...all]); setOn([...on, typed]); setQ('') }}><Plus size={17} /><span>{t('Use {name}', { name: typed })}</span></button>}
            {shown.length > room && <button className="rest" onClick={() => setRoom(room + 100)}>{t('{n} more', { n: shown.length - room })}</button>}</div></div>
        <h3>{t('Who gets them?')}</h3>
        {here.length ? <div className="pupils">{here.map((k) => <button key={k} aria-pressed={kinds.includes(k)} onClick={() => setKinds(flip(kinds, k))}><Logo kind={k} size={20} />{kindLabel(k)}</button>)}</div> : <p className="muted">{t('OpenCode, Hermes, goose and Qwen Code can use them. None of them is on this computer yet.')}</p>}
        <p className="muted">{t('Claude Code, Codex and the others only take models from their own settings.')}</p></>}
      <div className="row">{old && <Sure ask={t('Remove')} yes={t('Yes, remove')} run={() => call('deleteEndpoint', old.id).then(() => { again(); onClose() })} />}<span className="grow" /><button className="button quiet" onClick={onClose}>{t('Back')}</button>
        {all && <Button kind="primary" disabled={!name.trim() || !on.length} run={() => call('saveEndpoint', { id, name, url, key: key || null, models: on, kinds: kinds.filter((k) => here.includes(k)) }).then(() => { again(); toast('Your agents can use them now'); onClose() })}>{t('Save')}</Button>}</div>
    </>
  )
}
