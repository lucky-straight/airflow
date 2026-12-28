// What the agents of a Space know, and what each of them may do. One page, because the two questions always come together.
import { useEffect, useState, type ReactNode } from 'react'
import { ChevronLeft, Download, ExternalLink, FolderOpen, GitFork, PenLine, Plus, Search, Sparkles, StickyNote, Store, WandSparkles } from 'lucide-react'
import type { HarnessConfig } from '../../../shared/events.ts'
import { can, instructors, skillsFor, type Skill, type SpaceState } from '../../../shared/reducer.ts'
import { plural, t } from '../../../shared/i18n.ts'
import { skillSource } from '../../../shared/source.ts'
import type { Hit, Offer } from '../../../main/skills.ts'
import { act, agentsOf, bytes, call, compact, each, isMine, nameIn, store, toast, useStore, WEB } from '../store.ts'
import { openAgent } from './agent.tsx'
import { Scene } from './art.tsx'
import { Bones, Button, Dialog, Empty, Field, Logo, matches, Pick, PickBar, PickButton, SearchBox, Sure, Tabs, usePicks } from './ui.tsx'
import { Doc } from './viewer.tsx'

export const WHO: Record<HarnessConfig['instruct'], string> = { owner: 'Only its owner', admins: 'Admins', moderators: 'Moderators', members: 'Everybody' }
/** Null means all of them, also the ones that come later. */
function Pupils({ s, value, onChange, disabled }: { s: SpaceState; value: string[] | null; onChange: (v: string[] | null) => void; disabled?: boolean }): ReactNode {
  const list = agentsOf(s)
  return <div className="pupils" role="group" aria-label={t('Who gets it')}><button type="button" role="checkbox" aria-checked={value === null} disabled={disabled} onClick={() => onChange(value === null ? [] : null)}><Sparkles size={16} />{t('Every agent')}</button>
    {list.map((h) => { const on = value === null || value.includes(h.id); return <button type="button" key={h.id} role="checkbox" aria-checked={on} disabled={disabled} onClick={() => onChange(value === null ? list.filter((x) => x !== h).map((x) => x.id) : on ? value.filter((x) => x !== h.id) : [...value, h.id])}><Logo kind={h.config.kind} size={20} />{h.config.name}</button> })}</div>
}
const bodyOf = (x: Skill, over: Partial<Skill>): object => { const { id, by: _, at: __, ...rest } = { ...x, ...over }; return { type: 'skill.put', skill: id, ...rest } }

export function Skills({ s }: { s: SpaceState }): ReactNode {
  useStore()
  const may = can(s, store.me!.id, 'manageSkills'), list = Object.values(s.skills).sort((a, b) => a.name.localeCompare(b.name)), crew = agentsOf(s)
  const [open, setOpen] = useState<string | null>(null), [add, setAdd] = useState(false), [write, setWrite] = useState<'skill' | 'context' | null>(null), [q, setQ] = useState(''), p = usePicks()
  // With agents or skills on the page there is something to look at, so the drawing leaves and the buttons go to the top.
  const bare = !list.length && !crew.length, shown = list.filter((x) => matches(q, x.name, x.description, x.text, ...crew.filter((h) => x.agents?.includes(h.id)).map((h) => h.config.name))), folk = crew.filter((h) => matches(q, h.config.name, nameIn(s, h.owner)))
  const wall = (kind: Skill['kind']): Skill[] => shown.filter((x) => x.kind === kind)
  const card = (x: Skill): ReactNode => { const who = crew.filter((h) => !x.agents || x.agents.includes(h.id)); return <Pick key={x.id} p={p} id={x.id} name={x.name}><button className={`skill ${x.kind}`} onClick={() => setOpen(x.id)}><i>{x.kind === 'skill' ? <WandSparkles size={19} /> : <StickyNote size={19} />}</i><b>{x.name}</b><p>{x.description || x.text.slice(0, 160)}</p><footer>{x.agents === null ? <span>{t('Every agent')}</span> : who.length ? <span className="who-many">{who.slice(0, 6).map((h) => <Logo key={h.id} kind={h.config.kind} size={22} />)}</span> : <span>{t('Nobody yet')}</span>}{x.files.length > 0 && <em>{plural(x.files.length, '{n} file', '{n} files')}</em>}</footer></button></Pick> }
  return (
    <div className="page"><header className="top"><h1>{t('Skills and roles')}</h1>{!bare && <SearchBox value={q} onChange={setQ} label={t('Find a skill or an agent')} />}<span className="grow" />{may && list.length > 0 && <PickButton p={p} />}{may && !bare && <><button className="button" onClick={() => setWrite('context')}><StickyNote size={14} />{t('New context')}</button><button className="button primary" onClick={() => setAdd(true)}><Plus size={15} />{t('Add a skill')}</button></>}</header>
      {folk.length > 0 && !p.on && <section className="block"><h2>{t('Who may do what')}</h2><div className="crew-rules">{folk.map((h) => { const n = skillsFor(s, h.id).length, rooms = h.limits?.channels ?? h.config.channels; return <button key={h.id} onClick={() => openAgent(h.id, s.id, 'limits')}><Logo kind={h.config.kind} size={34} /><span><b>{h.config.name}</b><small>{isMine(h.owner) ? t('your agent') : t('{name}\'s agent', { name: nameIn(s, h.owner) })}</small></span><dl><div><dt>{t('Listens to')}</dt><dd>{t(WHO[instructors(h)])}</dd></div><div><dt>{t('Where')}</dt><dd>{rooms ? plural(rooms.length, '{n} channel', '{n} channels') : t('Everywhere')}</dd></div><div><dt>{t('Knows')}</dt><dd>{plural(n, '{n} thing', '{n} things')}</dd></div></dl></button> })}</div></section>}
      {wall('skill').length > 0 && <section className="block"><h2>{t('Skills')}</h2><p className="muted">{t('Instructions that an agent opens when a job needs them.')}</p><div className="skill-wall">{wall('skill').map(card)}</div></section>}
      {wall('context').length > 0 && <section className="block"><h2>{t('Contexts')}</h2><p className="muted">{t('Short notes that agents always keep in mind.')}</p><div className="skill-wall">{wall('context').map(card)}</div></section>}
      {!bare && !!q.trim() && !shown.length && !folk.length && <Empty art={<Scene name="search" width={220} />} title={t('Nothing matches')} />}
      <PickBar p={p} all={shown.map((x) => x.id)} remove={(ids) => each(ids, (id) => call('publish', s.id, { type: 'skill.delete', skill: id }))} />
      {!list.length && !bare && !q.trim() && <section className="block"><h2>{t('Skills')}</h2><p className="muted">{t('None yet. A skill is a set of instructions for one kind of job, like your release checklist or how you write tests.')}</p></section>}
      {bare && <Empty art={<Scene name="skills" width={260} />} title={t('Teach them something')}><p>{t('A skill is a set of instructions for one kind of job, like your release checklist or how you write tests. Add one from GitHub or write your own, then choose who gets it.')}</p>{may ? <div className="row center"><button className="button primary" onClick={() => setAdd(true)}><Plus size={15} />{t('Add a skill')}</button><button className="button" onClick={() => setWrite('context')}><StickyNote size={14} />{t('Write a context')}</button></div> : <p className="muted">{t('Only admins can add them here.')}</p>}</Empty>}
      {open && s.skills[open] && <SkillWindow s={s} x={s.skills[open]} may={may} onClose={() => setOpen(null)} />}
      {add && <AddSkill s={s} onWrite={() => { setAdd(false); setWrite('skill') }} onClose={() => setAdd(false)} />}
      {write && <WriteSkill s={s} kind={write} onClose={() => setWrite(null)} />}</div>
  )
}
function SkillWindow({ s, x, may, onClose }: { s: SpaceState; x: Skill; may: boolean; onClose: () => void }): ReactNode {
  const [edit, setEdit] = useState(false)
  if (edit) return <WriteSkill s={s} kind={x.kind} old={x} onClose={() => setEdit(false)} />
  return (
    <Dialog size="steps" title={<span className="titled">{x.kind === 'skill' ? <WandSparkles size={19} /> : <StickyNote size={19} />}{x.name}</span>} onClose={onClose} foot={may && <><Sure ask={t('Delete')} yes={t('Yes, delete')} run={() => call('publish', s.id, { type: 'skill.delete', skill: x.id }).then(onClose)} /><span className="grow" /><button className="button" onClick={() => setEdit(true)}><PenLine size={14} />{t('Edit')}</button></>}>
      {x.description && <p className="lead">{x.description}</p>}{x.source && <a className="link" href={x.source} target="_blank" rel="noreferrer">{x.source.replace('https://github.com/', '')}<ExternalLink size={12} /></a>}
      <h3>{t('Who gets it')}</h3><Pupils s={s} value={x.agents} disabled={!may} onChange={(agents) => void act(call('publish', s.id, bodyOf(x, { agents })))} />
      {x.files.length > 0 && <><h3>{t('Comes with')}</h3><ul className="file-list">{x.files.map((f) => <li key={f.path} title={f.path}><span>{f.path}</span><em>{bytes(f.file.size)}</em></li>)}</ul></>}
      <h3>{x.kind === 'skill' ? t('What it teaches') : t('What they keep in mind')}</h3><Doc text={x.text || t('Nothing')} /></Dialog>
  )
}
function WriteSkill({ s, kind, old, onClose }: { s: SpaceState; kind: Skill['kind']; old?: Skill; onClose: () => void }): ReactNode {
  const [name, setName] = useState(old?.name ?? ''), [description, setDescription] = useState(old?.description ?? ''), [text, setText] = useState(old?.text ?? ''), [agents, setAgents] = useState<string[] | null>(old ? old.agents : null)
  const skill = kind === 'skill'
  return (
    <Dialog firm size="steps" title={old ? t('Edit {title}', { title: old.name }) : skill ? t('Write a skill') : t('Write a context')} onClose={onClose} foot={<><span className="grow" /><Button kind="primary" disabled={!name.trim() || !text.trim() || (skill && !description.trim())} run={() => call('publish', s.id, { type: 'skill.put', skill: old?.id ?? null, name: name.trim(), kind, description: description.trim(), text, files: old?.files ?? [], agents, source: old?.source ?? null }).then(() => { toast('Saved'); onClose() })}>{t('Save')}</Button></>}>
      <p className="lead">{skill ? t('Agents see the name and when to use it. They open the rest only when they need it.') : t('Agents read all of it, every time. Keep it short: house rules, names, tone, things they always get wrong.')}</p>
      <Field label={t('Name')}><input autoFocus value={name} maxLength={64} placeholder={skill ? t('release-checklist') : t('house-rules')} onChange={(e) => setName(e.target.value.replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/^[ ._-]+/, ''))} /></Field>
      {skill && <Field label={t('When should they use it?')}><input value={description} maxLength={1000} placeholder={t('Before every release, or when somebody asks to ship')} onChange={(e) => setDescription(e.target.value)} /></Field>}
      <Field label={skill ? t('How it\'s done') : t('What they should know')}><textarea className="long" value={text} maxLength={60_000} placeholder={t('Markdown works.')} onChange={(e) => setText(e.target.value)} /></Field>
      <h3>{t('Who gets it')}</h3><Pupils s={s} value={agents} onChange={setAgents} /></Dialog>
  )
}

// The number is the account on GitHub: by name, the pictures of organisations do not come.
const SHELVES: [string, number, string, string][] = [['anthropics/skills', 76263028, 'Anthropic', 'Documents, design, testing web apps'], ['openai/skills', 14957082, 'OpenAI', 'Made for Codex, fine for the others too'], ['vercel-labs/agent-skills', 108547162, 'Vercel', 'React, Next.js and the web'], ['huggingface/skills', 25720743, 'Hugging Face', 'Models, datasets and training'], ['obra/superpowers', 45416, 'Superpowers', 'Planning, debugging, working with care']]
function AddSkill({ s, onWrite, onClose }: { s: SpaceState; onWrite: () => void; onClose: () => void }): ReactNode {
  const [tab, setTab] = useState<'shelf' | 'search' | 'own'>('shelf'), [repo, setRepo] = useState<string | null>(null), [want, setWant] = useState(''), [typed, setTyped] = useState(''), [wrong, setWrong] = useState('')
  const look = (): void => { try { const x = skillSource(typed); setWrong(''); setWant(x.want); setRepo(x.repo) } catch (e) { setWrong((e as Error).message) } }
  const [q, setQ] = useState(''), [hits, setHits] = useState<Hit[] | null>(null), [problem, setProblem] = useState('')
  useEffect(() => { const x = q.trim(); if (x.length < 2) { setHits(null); return } let off = false; const i = setTimeout(() => { setProblem(''); call<Hit[]>('findSkills', x).then((r) => { if (!off) setHits(r) }, (e: Error) => { if (!off) setProblem(e.message) }) }, 350); return () => { off = true; clearTimeout(i) } }, [q])
  if (repo) return <Shelf s={s} repo={repo} want={want} onBack={() => setRepo(null)} onClose={onClose} />
  return (
    <Dialog size="tabs" title={tab === 'shelf' ? t('Collections') : tab === 'search' ? t('Search') : t('Your own')} onClose={onClose} nav={<><h2><WandSparkles size={19} /><span>{t('Add a skill')}</span></h2><Tabs value={tab} tabs={[['shelf', 'Collections', <GitFork key="a" size={16} />], ['search', 'Search', <Search key="b" size={16} />], ['own', 'Your own', <PenLine key="c" size={16} />]]} onChange={setTab} /></>}>
      {tab === 'shelf' ? <><div className="shelves">{SHELVES.map(([r, id, who, what]) => <button key={r} onClick={() => { setWant(''); setRepo(r) }}><img src={`https://avatars.githubusercontent.com/u/${id}?s=80`} alt="" width={40} height={40} loading="lazy" /><span><b>{who}</b><small>{t(what)}</small></span></button>)}
          <a href="https://mcpmarket.com/tools/skills" target="_blank" rel="noreferrer"><i><Store size={20} /></i><span><b>MCP Market</b><small>{t('Opens in the browser. Copy what you like and paste it below')}</small></span><ExternalLink size={14} /></a></div>
        <h3>{t('From a link')}</h3><form className="inline" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) look() }}><input value={typed} placeholder={t('GitHub link, or the install command')} aria-label={t('Repository')} onChange={(e) => { setTyped(e.target.value); setWrong('') }} /><button className="button" disabled={!typed.trim()}>{t('Look inside')}</button></form>
        {wrong && <p className="alert">{t(wrong)}</p>}</>
        : tab === 'search' ? <><label className="searchbox big"><Search size={16} /><input autoFocus placeholder={t('What should they learn?')} aria-label={t('Search')} value={q} onChange={(e) => setQ(e.target.value)} /></label><p className="muted">{t('Searches skills.sh, a public directory. Anyone can publish there, so read a skill before you hand it out.')}</p>
          {problem && <p className="alert">{t(problem)}</p>}<div className="offers">{hits?.map((h) => <button key={h.repo + h.name} onClick={() => { setWant(h.name); setRepo(h.repo) }}><span><b>{h.name}</b><small>{h.repo}</small></span><em><Download size={12} />{compact(h.installs)}</em></button>)}</div>{hits && !hits.length && <p className="muted center">{t('Nope, nothing')}</p>}</>
          : <><button className="nudge tall" onClick={onWrite}><PenLine size={18} />{t('Write one here')}</button>{!WEB && <button className="nudge tall" onClick={() => void act(call<string | null>('addSkillFolder', s.id, null)).then((n) => { if (n) { toast(t('{name} is in', { name: n })); onClose() } })}><FolderOpen size={18} />{t('Pick a folder with a SKILL.md')}</button>}</>}
    </Dialog>
  )
}
function Shelf({ s, repo, want, onBack, onClose }: { s: SpaceState; repo: string; want: string; onBack: () => void; onClose: () => void }): ReactNode {
  const [list, setList] = useState<Offer[] | null>(null), [problem, setProblem] = useState(''), [q, setQ] = useState(want), [agents, setAgents] = useState<string[] | null>(null)
  useEffect(() => { call<Offer[]>('skillsIn', repo).then(setList, (e: Error) => setProblem(e.message)) }, [repo])
  const words = q.trim().toLowerCase(), here = new Set(Object.values(s.skills).map((x) => x.name.toLowerCase())), shown = list?.filter((x) => !words || `${x.name} ${x.description} ${x.path}`.toLowerCase().includes(words)) ?? []
  return (
    <Dialog size="steps" title={repo.replace(/^https?:\/\/(www\.)?github\.com\//, '')} onClose={onClose} foot={<><button className="button quiet" onClick={onBack}><ChevronLeft size={15} />{t('Back')}</button><span className="grow" /><button className="button" onClick={onClose}>{t('Done')}</button></>}>
      {problem ? <p className="alert">{t(problem)}</p> : !list ? <Bones n={7} /> : !list.length ? <Empty small art={<Scene name="oops" width={170} />} title={t('No skills in here')}><p>{t('A skill is a folder with a SKILL.md file.')}</p></Empty> : <>
        <p className="alert">{t('A skill tells your agents what to do. Add only what comes from somebody you trust.')}</p>
        <h3>{t('Who gets it')}</h3><Pupils s={s} value={agents} onChange={setAgents} />
        <label className="searchbox"><Search size={14} /><input placeholder={t('Search')} aria-label={t('Search')} value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <div className="offers">{shown.map((x) => <div key={x.path}><span><b>{x.name}</b><small title={x.description}>{x.description || x.path}</small></span><em>{bytes(x.size)}</em><Button kind={here.has(x.name.toLowerCase()) ? '' : 'primary'} run={() => call<string>('addSkill', s.id, repo, x.path, agents).then((name) => toast(t('{name} is in', { name })))}>{here.has(x.name.toLowerCase()) ? t('Update') : t('Add')}</Button></div>)}</div></>}
    </Dialog>
  )
}
