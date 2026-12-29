// The memory of a Space: short pages that link to each other, written by people and agents.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { BookOpen, ChevronLeft, FilePlus2, History, Link2, ListChecks, Pencil, Search } from 'lucide-react'
import { can, has, type Page, type SpaceState } from '../../../shared/reducer.ts'
import { locale, plural, t } from '../../../shared/i18n.ts'
import { ago, agentsOf, call, columnOf, each, isMine, nameIn, openRooms, prefill, openChannel, store, toast, useStep, useStore } from '../store.ts'
import { Scene } from './art.tsx'
import { Avatar, Button, Choice, Edge, Empty, Field, Pick, PickBar, Sure, usePicks } from './ui.tsx'
import { Doc } from './viewer.tsx'

const LINK = /\[\[([^[\]|\n]{1,120})(?:\|([^[\]\n]{1,120}))?\]\]/g
/** Titles that a page points to. */
const linksOf = (text: string): string[] => [...new Set([...text.matchAll(LINK)].map((m) => m[1].trim()))]
/** Page links become normal links, except inside code. */
const wired = (text: string): string => text.split(/(```[\s\S]*?```|`[^`\n]*`)/).map((x, i) => (i % 2 ? x : x.replace(LINK, (_, a: string, b?: string) => `[${b ?? a}](#wiki/${encodeURIComponent(a.trim())})`))).join('')
type Draft = { page: Page | null; title: string; summary: string; text: string }

export function Wiki({ s }: { s: SpaceState }): ReactNode {
  useStore()
  const pages = Object.values(s.pages).sort((a, b) => a.title.localeCompare(b.title)), may = can(s, store.me!.id, 'writeWiki')
  const [open, setOpen] = useState<string | null>(null), [q, setQ] = useState(''), [draft, setDraft] = useState<Draft | null>(null), [past, setPast] = useState(false), p = usePicks()
  const find = (title: string): Page | undefined => pages.find((p) => p.title.toLowerCase() === title.toLowerCase())
  const page = s.pages[open ?? ''] ?? find('Home') ?? pages[0], words = q.trim().toLowerCase()
  const shown = pages.filter((p) => !words || `${p.title} ${p.summary} ${p.text}`.toLowerCase().includes(words))
  const from = useMemo(() => (page ? pages.filter((p) => p !== page && linksOf(p.text).some((x) => x.toLowerCase() === page.title.toLowerCase())) : []), [page?.rev, s.seq])
  const write = (title = ''): void => setDraft({ page: null, title, summary: '', text: '' })
  const visit = (href: string): boolean => { if (!href.startsWith('#wiki/')) return false; const title = decodeURIComponent(href.slice(6)), there = find(title); if (there) { setOpen(there.id); setPast(false) } else if (may) write(title); else toast(t('Nobody wrote "{title}" yet', { title })); return true }
  const crew = agentsOf(s).length, room = openRooms(s)[0], wide = columnOf('nav')
  // On a phone the list and the page take turns.
  useStep(open !== null && !draft, () => { setOpen(null); setPast(false) }); useStep(!!draft, () => setDraft(null))
  if (draft) return <Editor s={s} first={draft} onClose={(id) => { setDraft(null); if (id) setOpen(id) }} />
  if (!pages.length) return <div className="page"><header className="top"><h1>{t('Wiki')}</h1></header><Empty art={<Scene name="wiki" width={270} />} title={t('Nothing to remember yet')}><p>{t('Things worth knowing next month go here: how the project works, what you decided and why. Agents read it before they ask, and write in it as they learn.')}</p>
    {may && <div className="row center"><button className="button primary" onClick={() => write(t('Home'))}><FilePlus2 size={15} />{t('Write the first page')}</button>{crew > 0 && room && has(s, 'wiki') && <button className="button" onClick={() => { prefill(room.id, `@${t('everyone')} ${t('look at this project and start our wiki: a Home page with links, how it is built, how to run it, and the decisions you can find')}`); openChannel(s.id, room.id) }}>{t('Ask your agents to start it')}</button>}</div>}</Empty></div>
  return (
    <div className={`repo-page wiki ${open ? 'reading' : ''}`} style={{ '--nav-w': `${wide.width}px` } as React.CSSProperties}>
      <aside className="repo-nav"><Edge label={t('Width of the lists')} on=".repo-page" name="--nav-w" {...wide} /><header className="top"><h1>{t('Wiki')}</h1><span className="grow" />{may && pages.length > 1 && <button className="icon" aria-pressed={p.on} title={t('Select')} aria-label={t('Select')} onClick={() => (p.on ? p.stop() : p.start())}><ListChecks size={17} /></button>}{may && <button className="icon" title={t('New page')} aria-label={t('New page')} onClick={() => write()}><FilePlus2 size={17} /></button>}</header>
        <div className="scroll"><label className="searchbox"><Search size={14} /><input placeholder={t('Find a page')} aria-label={t('Find a page')} value={q} onChange={(e) => setQ(e.target.value)} /></label>
          <nav>{shown.map((x) => <Pick key={x.id} p={p} id={x.id} name={x.title}><button className="item" aria-current={x === page} title={x.summary || x.title} onClick={() => { setOpen(x.id); setPast(false) }}><BookOpen size={16} /><span>{x.title}</span></button></Pick>)}{!shown.length && <p className="hint">{t('Nope, nothing')}</p>}</nav></div><PickBar p={p} all={shown.map((x) => x.id)} remove={(ids) => each(ids, (id) => call('publish', s.id, { type: 'page.delete', page: id }))} /></aside>
      <div className="page"><header className="top"><h1 title={page.title}>{page.title}</h1><span className="grow" /><span className="muted by-line"><Avatar s={s} id={page.by} size={20} />{t('{name}, {when}', { name: isMine(page.by) ? t('You') : nameIn(s, page.by), when: ago(page.at) })}</span>
        {page.past.length > 0 && <button className="icon" aria-pressed={past} title={t('Older versions')} aria-label={t('Older versions')} onClick={() => setPast(!past)}><History size={17} /></button>}{may && <button className="button" onClick={() => setDraft({ page, title: page.title, summary: page.summary, text: page.text })}><Pencil size={14} />{t('Edit')}</button>}</header>
        <div className="wiki-body">{past ? <Past s={s} page={page} may={may} onDone={() => setPast(false)} /> : <>
          {page.summary && <p className="lead">{page.summary}</p>}<Doc text={wired(page.text)} onLink={visit} />
          {from.length > 0 && <footer className="linked"><h3><Link2 size={14} />{t('Mentioned in')}</h3>{from.map((p) => <button key={p.id} className="link" onClick={() => setOpen(p.id)}>{p.title}</button>)}</footer>}</>}</div></div>
    </div>
  )
}
function Past({ s, page, may, onDone }: { s: SpaceState; page: Page; may: boolean; onDone: () => void }): ReactNode {
  const [at, setAt] = useState(page.past[0].rev), old = page.past.find((x) => x.rev === at) ?? page.past[0]
  return <div className="past"><div className="chips" role="radiogroup" aria-label={t('Older versions')}>{page.past.map((x) => <button key={x.rev} role="radio" aria-checked={x === old} onClick={() => setAt(x.rev)}><Avatar s={s} id={x.by} size={18} />{new Date(x.at).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</button>)}</div>
    {may && <div className="row"><Button run={() => call('publish', s.id, { type: 'page.write', page: page.id, base: page.rev, title: page.title, summary: page.summary, text: old.text }).then(() => { toast('This version is back'); onDone() })}>{t('Bring this one back')}</Button></div>}<Doc text={wired(old.text)} /></div>
}
function Editor({ s, first, onClose }: { s: SpaceState; first: Draft; onClose: (id?: string) => void }): ReactNode {
  const [d, setD] = useState(first), [look, setLook] = useState(false), now = first.page ? s.pages[first.page.id] : undefined, moved = !!first.page && now?.rev !== first.page.rev
  const dirty = d.title !== first.title || d.summary !== first.summary || d.text !== first.text
  useEffect(() => { const stop = (e: BeforeUnloadEvent): void => { if (dirty) e.preventDefault() }; window.addEventListener('beforeunload', stop); return () => window.removeEventListener('beforeunload', stop) }, [dirty])
  const save = async (): Promise<void> => { const id = await call<string>('publish', s.id, { type: 'page.write', page: first.page && now ? first.page.id : null, base: first.page && now ? first.page.rev : null, title: d.title.trim(), summary: d.summary.trim(), text: d.text }); toast('Saved'); onClose(first.page && now ? first.page.id : id) }
  return (
    <div className="page wiki-edit"><header className="top"><button className="icon" title={t('Back')} aria-label={t('Back')} onClick={() => onClose()}><ChevronLeft size={18} /></button><h1>{first.page ? t('Edit {title}', { title: first.page.title }) : t('New page')}</h1><span className="grow" />
      <Choice label={t('Show')} value={look ? 'look' : 'write'} options={[['write', t('Write')], ['look', t('Preview')]]} onChange={(x) => setLook(x === 'look')} />
      {first.page && now && <Sure ask={t('Delete')} yes={t('Yes, delete')} run={() => call('publish', s.id, { type: 'page.delete', page: first.page!.id }).then(() => onClose())} />}<Button kind="primary" disabled={!d.title.trim() || !dirty || (moved && !!now)} run={save}>{t('Save')}</Button></header>
      <div className="wiki-body">{moved && <p className="alert">{now ? t('Somebody changed this page while you were writing. Copy your text, go back and open it again.') : t('Somebody deleted this page while you were writing. Saving makes it again.')}</p>}
        {look ? <><h1 className="big-title">{d.title}</h1><Doc text={wired(d.text)} /></> : <>
          <div className="two"><Field label={t('Title')}><input autoFocus={!d.title} value={d.title} maxLength={120} onChange={(e) => setD({ ...d, title: e.target.value.replace(/[[\]|]/g, '') })} /></Field><Field label={t('In one line')}><input value={d.summary} maxLength={300} placeholder={t('Agents see this first and decide if they need the page')} onChange={(e) => setD({ ...d, summary: e.target.value })} /></Field></div>
          <textarea className="long" aria-label={t('Text')} value={d.text} placeholder={t('Markdown works. Write [[Title]] to link another page.')} onChange={(e) => setD({ ...d, text: e.target.value })} />
          <p className="muted">{plural(linksOf(d.text).length, '{n} link to other pages', '{n} links to other pages')}</p></>}</div></div>
  )
}
