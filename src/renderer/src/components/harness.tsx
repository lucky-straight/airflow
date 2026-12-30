import { useEffect, useState, type ReactNode } from 'react'
import { Brain, ChevronDown, ChevronRight, ChevronUp, ExternalLink, Eye, FileDiff, FolderGit2, FolderOpen, GitBranch, Monitor, Moon, Plug, Plus, RotateCw, Settings2, SquareTerminal, Sun, Trash2, Users } from 'lucide-react'
import type { HarnessLive } from '../../../shared/events.ts'
import { atLeast, can, inChannel, type Harness, type SpaceState } from '../../../shared/reducer.ts'
import { HELLO, kindLabel } from '../../../shared/harnesses.ts'
import { locale, plural, t } from '../../../shared/i18n.ts'
import { act, agentsOf, call, changed, channelsOf, coming, dismiss, each, findModels, compact, folderName, GUIDE, isMine, liveOf, moodOf, nameIn, pref, setPref, show, squadOf, store, spacesOf, teamOf, toast, useStore, WEB } from '../store.ts'
import { say, Stop } from './activity.tsx'
import { openAgent } from './agent.tsx'
import { Freedom } from './connect.tsx'
import { Roll } from './waking.tsx'
import { sortOf, viewLocal } from './viewer.tsx'
import { Crew, Scene } from './art.tsx'
import { Patch } from './code.tsx'
import { Button, Dialog, Dot, Empty, Field, Logo, matches, Pick, PickBar, PickButton, SearchBox, Select, Switch, TeamMark, usePicks } from './ui.tsx'

/** Opens an agent and shows how it goes, in a window of its own or where the button was. */
async function follow(id: string, how: 'startHarness' | 'reopen', inline = false, fresh = false): Promise<void> {
  if (WEB) { await call(how, id, fresh); toast('Your computer is opening it'); return }
  // One window at a time: this one takes the place of the agent's own.
  const at = inline ? {} : { waker: id, agent: null }
  // It is already on its way: a second press shows how it goes, it does not open it twice.
  const on = store.waking[id], last = on?.steps.at(-1)
  if (on && coming(id) && (last?.step === 'turn' || Date.now() - (last?.at ?? on.at) < 90_000)) { show(at); return }
  store.waking[id] = { steps: [], pasted: false, at: Date.now(), asked: true }; show(at)
  try { if (await call<boolean>(how, id, fresh)) { store.waking[id].pasted = true; changed() } } catch (e) { delete store.waking[id]; show({ waker: null }); throw e }
}
/** Opens the agent. Those that Airflow cannot open get their first message copied instead. */
export async function wake(id: string, kind: string, inline = false): Promise<void> {
  const label = kindLabel(kind) === 'Harness' ? t('your agent') : kindLabel(kind)
  if (store.found?.find((f) => f.kind === kind)?.starts) {
    await follow(id, 'startHarness', inline)
  } else { await navigator.clipboard.writeText(HELLO); toast(t('Copied! Open {name} and paste it in', { name: label })) }
}
/** For an agent that runs inside the app: a look at its terminal, and the way to close it. */
const Inside = ({ id, name }: { id: string; name: string }): ReactNode => <>
  <button className="icon" title={t('Its terminal')} aria-label={t('Terminal of {name}', { name })} onClick={() => { show({ agent: null }); void import('./terminal.tsx').then((m) => act(m.showAgent(id))) }}><SquareTerminal size={16} /></button>
  <button className="icon" title={t('Put it to sleep')} aria-label={t('Put {name} to sleep', { name })} onClick={() => void act(call('closeAgent', id).then(() => { delete store.waking[id]; changed() }))}><Moon size={16} /></button>
  <button className="icon" title={t('Start it again')} aria-label={t('Start {name} again', { name })} onClick={() => void act(reopen(id))}><RotateCw size={15} /></button></>
export const WakeButton = ({ id, kind, main, small, inline }: { id: string; kind: string; main?: boolean; small?: boolean; inline?: boolean }): ReactNode => {
  const { found } = useStore()
  return <Button kind={`${main ? 'primary' : ''} ${small ? 'small' : ''}`} run={() => wake(id, kind, inline)}><Sun size={14} />{found?.find((f) => f.kind === kind)?.starts ? t('Open it for me') : t('Copy its wake-up message')}</Button>
}

export function Meter({ label, used, resetsAt }: { label: string; used: number; resetsAt?: number | null }): ReactNode {
  const left = Math.max(0, Math.round(100 - used))
  const hours = resetsAt ? (resetsAt - Date.now()) / 3_600_000 : 0
  return <div className={`meter ${left < 10 ? 'low' : left < 30 ? 'mid' : ''}`} title={resetsAt ? t('Back to full {when}', { when: new Date(resetsAt).toLocaleString(locale()) }) : undefined}><span>{label}</span><i role="meter" aria-label={label} aria-valuenow={left} aria-valuemin={0} aria-valuemax={100}><b style={{ width: `${left}%` }} /></i><em>{t('{n}% left', { n: left })}{hours > 0 && `, ${hours < 1 ? `${Math.ceil(hours * 60)}m` : hours < 48 ? `${Math.round(hours)}h` : `${Math.round(hours / 24)}d`}`}</em></div>
}
/** The end of a path says more than its beginning, so the folder is what gets cut. */
const Path = ({ path }: { path: string }): ReactNode => { const i = path.lastIndexOf('/') + 1; return <span className="path"><span>{path.slice(0, i)}</span><b>{path.slice(i)}</b></span> }
export function HarnessCard({ s, h, onEdit, onFold }: { s: SpaceState | null; h: { id: string; name: string; kind: string; owner: string }; onEdit?: () => void; onFold?: () => void }): ReactNode {
  const l: HarnessLive | null = liveOf(h.id)
  const mine = isMine(h.owner)
  const { state, label, hint } = moodOf(h.id), dir = mine ? store.me!.harnesses.find((x) => x.id === h.id)?.dir : null
  const add = l?.files.reduce((n, f) => n + f.add, 0) ?? 0, del = l?.files.reduce((n, f) => n + f.del, 0) ?? 0
  const files = l?.files.slice(0, 5) ?? []
  const tasks = s ? Object.values(s.tasks).filter((t) => t.assignee === h.id && t.column === 'doing') : []
  return (
    <section className={`hcard ${state}`}>
      <header><Logo kind={h.kind} size={34} /><div><b>{h.name}</b><small title={dir ?? undefined}>{dir ? t('in {folder}', { folder: folderName(dir) }) : kindLabel(h.kind)}{s && !mine && `, ${t('with {name}', { name: nameIn(s, h.owner) })}`}</small></div><span className={`state ${state}`} title={hint}><Dot state={state} />{label}</span>
        {onEdit && <button className="icon" aria-label={t('Settings for {name}', { name: h.name })} title={t('Settings')} onClick={onEdit}><Settings2 size={16} /></button>}{onFold && <button className="icon" aria-label={t('Show less')} title={t('Show less')} onClick={onFold}><ChevronUp size={16} /></button>}</header>
      {l && state !== 'offline' && (l.steps.at(-1) || l.text) && <p className="now">{l.steps.at(-1) ? say(l.steps.at(-1)!) : l.text}</p>}
      {s && <Models id={h.id} mine={mine} kind={h.kind} />}
      {mine && state === 'offline' && <div className="wake"><p>{hint}</p><WakeButton id={h.id} kind={h.kind} main /></div>}
      {tasks.map((t) => <div className="mini-task" key={t.id}><span>{t.title}</span><em>{t.progress}%</em><i><b style={{ width: `${t.progress}%` }} /></i></div>)}
      {l?.branch && <div className="tree"><GitBranch size={14} /><span title={l.branch}>{l.branch}</span>{l.files.length > 0 ? <em>{plural(l.files.length, '{n} file', '{n} files')} <b className="add">+{add}</b> <b className="del">-{del}</b></em> : <em>{t('all clean')}</em>}</div>}
      {files.length > 0 && <ul className="changes">{files.map((f) => <li key={f.path}><button disabled={!mine} aria-label={t('Show changes in {path}', { path: f.path })} title={f.path} onClick={() => show({ diff: { agent: h.id, path: f.path } })}><i className={'st ' + (f.status === '??' || f.status.includes('A') ? 'a' : f.status.includes('D') ? 'd' : 'm')}>{f.status === '??' ? 'A' : f.status[0]}</i><Path path={f.path} /><em><b className="add">+{f.add}</b> <b className="del">-{f.del}</b></em></button></li>)}{l!.files.length > files.length && <li className="rest">{t('and {n} more', { n: l!.files.length - files.length })}</li>}</ul>}
      {l?.usage && <div className="usage">{l.usage.limits.map((x) => <Meter key={x.label} {...x} label={x.label} />)}{l.usage.context !== null && <Meter label={t('memory')} used={l.usage.context} />}<small>{[l.usage.tokens > 0 && t('{n} tokens so far', { n: compact(l.usage.tokens) })].filter(Boolean).join(', ')}</small></div>}
    </section>
  )
}
/** The changes of one file, and the file itself when it is something to look at. */
export function Diff({ agent, path, onClose }: { agent: string; path: string; onClose: () => void }): ReactNode {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => { void act(call<string>('diff', agent, path)).then((x) => { if (x === undefined) onClose(); else setText(x) }) }, [agent, path])
  if (text === null) return null
  return <Dialog title={path.split('/').at(-1)!} size="wide" onClose={onClose}><div className="pathline"><p className="muted cut-line" title={path}>{path}</p>{['page', 'doc', 'table'].includes(sortOf(path)) && <button className="button small" onClick={() => { onClose(); viewLocal(agent, path) }}><Eye size={14} />{t('Preview')}</button>}{!WEB && <Button kind="small" run={() => call('reveal', agent, path)}><FolderOpen size={14} />{t('Show in folder')}</Button>}</div><Patch text={text} path={path} limit={26} /></Dialog>
}
/** `provider::maker/model` reads better with the model alone, under a title that says the rest. */
export const nice = (m: string): { label: string; group?: string } => {
  const [p, n] = m.includes('::') ? m.split('::') : ['', m], cut = n.lastIndexOf('/'), name = n.slice(cut + 1), group = [p.replace(/^custom:/, ''), cut > 0 ? n.slice(0, cut) : ''].filter(Boolean).join(', ')
  return { label: /^[a-z]+$/.test(name) ? name[0].toUpperCase() + name.slice(1) : name, ...(group ? { group } : {}) }
}
/** Models of the same maker next to each other, in the order in which the makers first show up. */
export const byMaker = (list: string[]): string[] => { const all = new Map<string, string[]>(); for (const m of list) { const g = nice(m).group ?? ''; all.set(g, [...(all.get(g) ?? []), m]) } return [...all.values()].flat() }
export const reopen = (id: string, fresh = false): Promise<void> => follow(id, 'reopen', false, fresh)
/** The model of an agent. It is chosen when the agent opens, so an open one has to be opened again to change it. */
export function Models({ id, mine, kind }: { id: string; mine: boolean; kind: string }): ReactNode {
  const { me, models, waking } = useStore()
  const h = me!.harnesses.find((x) => x.id === id), list = models[id], l = liveOf(id), now = l?.usage?.model, open = !!l && l.state !== 'offline', step = waking[id]?.steps.at(-1)?.step
  useEffect(() => { if (mine) findModels(id) }, [id, mine])
  if (!mine || !h || !list) return now || (mine && open) ? <div className="model" title={mine ? t('Change it in the window of the agent') : t('Model')}><Brain size={15} /><span>{now ?? t('Its own model')}</span></div> : null
  const choose = (m: string | null): void => void act(call('setModel', id, m)).then(changed)
  return (
    <div className="model-pick">
      <div className="model"><Select label={t('Model of {name}', { name: h.name })} icon={<Brain size={15} />} value={h.model ?? ''} custom={(x) => t('Use {name}', { name: x })} options={[{ value: '', label: now && !h.model ? now : t('Its own model') }, ...byMaker([...new Set([...list, ...(h.model ? [h.model] : [])])]).map((m) => ({ value: m, ...nice(m) }))]} onChange={(v) => choose(v || null)} /></div>
      {/* It stays until the agent is in with the new model, however many times it takes. */}
      {h.stale && !coming(id) && (open || h.inside || step === 'closed' || step === 'quiet') && <div className="restart"><p>{l?.state === 'working' ? t('It switches when it opens again. Let it finish first.') : step === 'closed' || step === 'quiet' ? t('It did not come back with the new model. Try again, or pick another one.') : t('{kind} picks its model when it opens. Open it again to switch now.', { kind: kindLabel(kind) })}</p>{l?.state !== 'working' && <Button kind="small" run={() => reopen(id)}><RotateCw size={13} />{t('Open again')}</Button>}</div>}
    </div>
  )
}
export const asCard = (h: Harness): { id: string; name: string; kind: string; owner: string } => ({ id: h.id, name: h.config.name, kind: h.config.kind, owner: h.owner })

const SKY = ['#ffd9b8', '#cfe3fb', '#d5ecd3', '#e5d8f8', '#fbd3dd', '#fde3b4', '#c8e9ea']
/** An agent in full: who it is, how it feels, where it works and how much is left in it. */
export function Profile({ s, h, onEdit }: { s: SpaceState | null; h: { id: string; name: string; kind: string; owner: string }; onEdit?: () => void }): ReactNode {
  const [files, setFiles] = useState(false)
  const l = liveOf(h.id), mine = isMine(h.owner), local = mine ? store.me!.harnesses.find((x) => x.id === h.id) : undefined, { state, label, hint } = moodOf(h.id)
  const sky = SKY[[...h.kind].reduce((n, c) => n + c.charCodeAt(0), 0) % SKY.length], teams = spacesOf().filter((x) => x.harnesses[h.id]?.active)
  const here = s?.harnesses[h.id], step = l?.steps.at(-1), repo = local?.repo ?? here?.repo ?? teams.map((x) => x.harnesses[h.id].repo).find(Boolean)
  const add = l?.files.reduce((n, f) => n + f.add, 0) ?? 0, del = l?.files.reduce((n, f) => n + f.del, 0) ?? 0
  const left = (used: number): string => `${Math.max(0, Math.round(100 - used))}%`
  const facts: [string, string][] = [...(l?.usage?.limits ?? []).slice(0, 2).map((x): [string, string] => [left(x.used), t('left of {label}', { label: x.label })]), ...(l?.usage?.context != null ? [[left(l.usage.context), t('memory left')] as [string, string]] : []), ...(l?.usage?.tokens ? [[compact(l.usage.tokens), t('tokens so far')] as [string, string]] : [])].slice(0, 3)
  return (
    <article className={`profile-card ${state} ${onEdit ? 'opens' : ''}`} style={{ '--sky': sky } as React.CSSProperties} onClick={(e) => { if (!(e.target as Element).closest('button, a, input, label, .list-box') && !getSelection()?.toString()) onEdit?.() }}>
      <div className="sky" aria-hidden><i /><i /><i /></div>
      <span className={`state ${state}`} title={hint}><Dot state={state} />{label}</span>
      <div className="badge"><Logo kind={h.kind} size={66} /></div>
      <header><h2>{onEdit ? <button title={t('Open its settings')} aria-label={t('Settings for {name}', { name: h.name })} onClick={onEdit}>{h.name}</button> : h.name}</h2><p>{kindLabel(h.kind)}{!mine && s && `, ${t('with {name}', { name: nameIn(s, h.owner) })}`}</p></header>
      <p className="mood">{state === 'working' && step ? say(step) : l?.text && state !== 'offline' ? l.text : hint}</p>
      <ul className="where">{local?.on && <li title={t('The computer where it lives')}><Monitor size={14} />{local.on}</li>}{local?.dir && <li title={local.dir}><FolderOpen size={14} />{folderName(local.dir)}</li>}{repo && <li title={repo}><FolderGit2 size={14} />{repo}</li>}{l?.branch && <li title={l.branch}><GitBranch size={14} />{l.branch}</li>}</ul>
      <Models id={h.id} mine={mine} kind={h.kind} />
      {mine && <Freedom ids={[h.id]} space={s?.id ?? null} row />}
      {facts.length > 0 && <dl className="facts">{facts.map(([v, k]) => <div key={k}><dd>{v}</dd><dt>{k}</dt></div>)}</dl>}
      {l && l.files.length > 0 && <div className="changed"><button className="fold small" aria-expanded={files} onClick={() => setFiles(!files)}><ChevronDown size={13} /><FileDiff size={14} />{plural(l.files.length, '{n} file changed', '{n} files changed')}<em><b className="add">+{add}</b> <b className="del">-{del}</b></em></button>
        {files && <ul className="changes">{l.files.slice(0, 40).map((f) => <li key={f.path}><button disabled={!mine} title={f.path} aria-label={t('Show changes in {path}', { path: f.path })} onClick={() => show({ diff: { agent: h.id, path: f.path } })}><i className={'st ' + (f.status === '??' || f.status.includes('A') ? 'a' : f.status.includes('D') ? 'd' : 'm')}>{f.status === '??' ? 'A' : f.status[0]}</i><Path path={f.path} /><em><b className="add">+{f.add}</b> <b className="del">-{f.del}</b></em></button></li>)}</ul>}</div>}
      <footer>{!s && (teams.length > 0 ? <span className="teams" title={teams.map((x) => x.name).join(', ')}>{teams.slice(0, 5).map((x) => <TeamMark key={x.id} name={x.name} id={x.id} avatar={x.avatar} size={24} />)}</span> : <span className="muted">{t('In no Space yet')}</span>)}<span className="grow" />
        {here && state === 'working' && <Stop h={here} />}{local?.inside && <Inside id={h.id} name={h.name} />}{mine && state === 'offline' && <WakeButton id={h.id} kind={h.kind} main />}</footer>
    </article>
  )
}

/** The repo of an agent, or the name of its folder when the code is not on GitHub. Folders are only known for your own agents. */
export function placeOf(h: Harness): { repo: string | null; folder: string } {
  const own = isMine(h.owner) ? store.me!.harnesses.find((x) => x.id === h.id) : undefined
  return { repo: h.repo ?? own?.repo ?? null, folder: folderName(own?.dir) }
}
/** An agent in one line: what it is doing, or where it works. A press opens the rest under it, when there is something to open. */
export function AtWork({ s, h, onOpen }: { s: SpaceState; h: Harness; onOpen?: () => void }): ReactNode {
  const l = liveOf(h.id), mood = moodOf(h.id), { folder } = placeOf(h), step = l?.steps.at(-1), busy = mood.state === 'working' || mood.state === 'waiting'
  const add = l?.files.reduce((n, f) => n + f.add, 0) ?? 0, del = l?.files.reduce((n, f) => n + f.del, 0) ?? 0, now = busy ? (step && say(step)) || l?.text || mood.label : ''
  const line = <><Logo kind={h.config.kind} size={30} /><span><b>{h.config.name}</b><small className="cut-line" title={now || undefined}>{now || (onOpen ? mood.label : l?.branch ? l.branch : isMine(h.owner) ? (folder !== h.config.name && folder) || mood.label : t('with {name}', { name: nameIn(s, h.owner) }))}</small></span>{!!l?.files.length && <em><b className="add">+{add}</b> <b className="del">-{del}</b></em>}<Dot state={mood.state} /></>
  return onOpen ? <button className="at-repo" aria-expanded={false} title={mood.hint} onClick={onOpen}>{line}</button> : <div className="at-repo" title={mood.hint}>{line}</div>
}
const BUSY: HarnessLive['state'][] = ['waiting', 'working', 'listening', 'idle', 'offline']
/** Every agent of the Space and what it is up to, live. Those of the channel come first, and whoever is busy before the others. */
export function LivePanel({ s, channel }: { s: SpaceState; channel: string }): ReactNode {
  const rank = (h: Harness): number => BUSY.indexOf(moodOf(h.id).state), list = [...agentsOf(s)].sort((a, b) => rank(a) - rank(b)), here = list.filter((h) => inChannel(s, h, channel)), rest = list.filter((h) => !here.includes(h))
  // The one agent of a channel is shown in full. With more of them, only the one that was pressed.
  const [picked, setPicked] = useState<string | null>(null), open = picked ?? (here.length === 1 ? here[0].id : '')
  const row = (h: Harness): ReactNode => h.id === open ? <div key={h.id} className="unfolded"><HarnessCard s={s} h={asCard(h)} onEdit={() => openAgent(h.id, s.id)} onFold={() => setPicked('')} /></div> : <AtWork key={h.id} s={s} h={h} onOpen={() => setPicked(h.id)} />
  return (
    <div className="panel-body">
      {here.length > 0 && <section className="crew-list">{rest.length > 0 && <h2>{t('In this channel')}</h2>}{here.map(row)}</section>}
      {rest.length > 0 && <section className="crew-list">{here.length > 0 && <h2>{t('Elsewhere in the Space')}</h2>}{rest.map(row)}</section>}
      {!list.length && <Empty small art={<Scene name="plug" width={200} />} title={t('It\'s quiet in here')}><p>{t('Plug in an agent and watch it work live, right in this spot.')}</p><button className="button" onClick={() => show({ connect: { space: s.id } })}><Plug size={15} />{t('Plug in an agent')}</button></Empty>}
    </div>
  )
}
/** The way to a whole team, wherever somebody could start making its channels and agents one by one. */
export const TeamUp = ({ s, onGo, small }: { s: SpaceState; onGo?: () => void; small?: boolean }): ReactNode => (WEB || !can(s, store.me!.id, 'addHarness') ? null
  : <button type="button" className={`teamup ${small ? 'small' : ''}`} onClick={() => { onGo?.(); show({ team: { space: s.id } }) }}><Users size={20} /><span><b>{small ? t('Making room for several agents?') : t('A team of agents')}</b><small>{small ? t('Build a team: channels, agents and roles in one go.') : t('Start from chats you already had, or say which parts the project has. Airflow opens the channels, puts an agent in each and gives out the roles.')}</small></span><ChevronRight size={16} /></button>)

const nameOf = (h: Harness): string => `${h.config.name} ${kindLabel(h.config.kind)}`
/** The agents of a Space, with those of a team under one roof: a team can have ten, and they come and go together. */
export function SpaceHarnesses({ s }: { s: SpaceState }): ReactNode {
  useStore()
  const list = agentsOf(s), p = usePicks(), [q, setQ] = useState(''), [away, setAway] = useState<string | null>(null), [naming, setNaming] = useState<string[] | null>(null)
  const me = store.me!.id, boss = atLeast(s, me, 'moderator'), may = (h: Harness): boolean => isMine(h.owner) || boss, add = can(s, me, 'addHarness')
  const shown = list.filter((h) => matches(q, nameOf(h), squadOf(h), nameIn(s, h.owner), ...channelsOf(s).filter((c) => h.config.channels?.includes(c.id)).map((c) => c.name)))
  const squads = [...new Set(shown.flatMap((h) => squadOf(h) ?? []))], alone = shown.filter((h) => !squadOf(h) || !squads.includes(squadOf(h)!))
  const card = (h: Harness): ReactNode => <Pick key={h.id} p={p} id={h.id} name={h.config.name} may={may(h)}><Profile s={s} h={asCard(h)} onEdit={() => openAgent(h.id, s.id)} /></Pick>
  return (
    <div className="page"><header className="top"><h1>{t('Agents')}</h1>{list.length > 0 && <SearchBox value={q} onChange={setQ} label={t('Find an agent')} />}<span className="grow" />{list.length > 1 && list.some(may) && <PickButton p={p} />}{list.length > 0 && !WEB && add && <button className="button" onClick={() => show({ team: { space: s.id } })}><Users size={15} />{t('Build a team')}</button>}{list.length > 0 && add && <button className="button primary" onClick={() => show({ connect: { space: s.id } })}><Plus size={15} />{t('Add one')}</button>}</header>
      {squads.length > 0 && <div className="squads">{squads.map((name) => <Squad key={name} s={s} name={name} list={shown.filter((h) => squadOf(h) === name)} all={list.filter((h) => squadOf(h) === name)} open={!!q || p.on} card={card} onRemove={list.some((h) => squadOf(h) === name && may(h)) ? () => setAway(name) : undefined} />)}</div>}
      {squads.length > 0 && alone.length > 0 && <h2 className="cap">{t('On their own')}</h2>}
      <div className="profiles">{alone.map(card)}</div>
      {list.length > 0 && !shown.length && <Empty art={<Scene name="search" width={220} />} title={t('Nothing matches')}><p>{t('Try another name, a team or a channel.')}</p></Empty>}
      <PickBar p={p} all={shown.filter(may).map((h) => h.id)} ask={t('Remove')} remove={(ids) => dismiss(s, ids)}><Freedom ids={p.ids} space={s.id} />{p.ids.some((id) => isMine(s.harnesses[id]?.owner ?? '')) && <button className="button" onClick={() => setNaming(p.ids.filter((id) => isMine(s.harnesses[id]?.owner ?? '')))}><Users size={14} />{t('Put in a team')}</button>}</PickBar>
      {away !== null && <Farewell s={s} name={away} list={list.filter((h) => squadOf(h) === away && may(h))} onClose={() => setAway(null)} />}
      {naming && <Together s={s} ids={naming} onClose={() => setNaming(null)} done={() => { setNaming(null); p.stop() }} />}
      {!list.length && <Empty art={<Crew />} title={t('Your crew goes here')}><p>{t('Bring the agents you already use. You choose who can boss them around and what they\'re allowed to touch.')}</p><div className="row center"><button className="button primary big" onClick={() => show({ connect: { space: s.id } })}><Plug size={16} />{t('Plug in an agent')}</button>{!WEB && add && <button className="button big" onClick={() => show({ team: { space: s.id } })}><Users size={16} />{t('Build a team')}</button>}</div><a className="link" href={GUIDE} target="_blank" rel="noreferrer">{t('One agent or a team? The guide explains it')}<ExternalLink size={12} /></a></Empty>}</div>
  )
}
/** One card for a whole team. It opens on its agents. */
function Squad({ s, name, list, all, open: wide, card, onRemove }: { s: SpaceState; name: string; list: Harness[]; all: Harness[]; open: boolean; card: (h: Harness) => ReactNode; onRemove?: () => void }): ReactNode {
  const { found, me, rallies } = useStore(), rally = `${s.id}/${name}`, inside = all.filter((h) => me!.harnesses.some((x) => x.id === h.id && x.inside))
  const asleep = WEB ? [] : all.filter((h) => isMine(h.owner) && moodOf(h.id).state === 'offline' && !coming(h.id) && me!.harnesses.some((x) => x.id === h.id) && found?.find((f) => f.kind === h.config.kind)?.starts)
  const rooms = channelsOf(s).filter((c) => !c.agents && all.some((h) => h.config.channels?.includes(c.id)))
  return (
    <Roof id={s.id} name={name} all={all.map((h) => ({ id: h.id, kind: h.config.kind }))} wide={wide} where={rooms.slice(0, 6).map((c) => '#' + c.name).join(' ')} tail={rallies[rally] && <Roll id={rally} brief />} cards={list.map(card)}>
      {!WEB && can(s, me!.id, 'addHarness') && all.some((h) => isMine(h.owner)) && <button className="button" onClick={() => show({ team: { space: s.id, join: name } })}><Plus size={15} />{t('Add an agent')}</button>}<Freedom ids={all.map((h) => h.id)} space={s.id} />{asleep.length > 0 && <Button run={() => { show({ rally }); return openEach(asleep, rally, name) }}><Sun size={14} />{t('Open them all')}</Button>}{inside.length > 0 && <button className="icon" title={t('Put them all to sleep')} aria-label={t('Put them all to sleep')} onClick={() => void act(each(inside, (h) => call('closeAgent', h.id)))}><Moon size={16} /></button>}{onRemove && <button className="icon" title={t('Remove the team')} aria-label={t('Remove the team {name}', { name })} onClick={onRemove}><Trash2 size={16} /></button>}
    </Roof>
  )
}
/** The name of a team with its agents under it. */
function Roof({ id, name, all, wide, where, tail, cards, children }: { id: string; name: string; all: { id: string; kind: string }[]; /** Always open, because somebody is looking for something. */ wide: boolean; where?: string; tail?: ReactNode; cards: ReactNode; children?: ReactNode }): ReactNode {
  const key = `squad-${id}-${name}`, open = wide || pref(key, false), awake = all.filter((h) => moodOf(h.id).state !== 'offline').length
  return (
    <section className={`squad ${open ? 'open' : ''}`}><header><button className="squad-head" aria-expanded={open} disabled={wide} onClick={() => setPref(key, !open)}><span className="pile" style={{ '--n': Math.min(all.length, 5) } as React.CSSProperties}>{all.slice(0, 5).map((h) => <Logo key={h.id} kind={h.kind} size={30} />)}</span><span className="cut"><b>{name}</b><small>{plural(all.length, '{n} agent', '{n} agents')}, {awake ? t('{n} awake', { n: awake }) : t('all asleep')}{where && ` · ${where}`}</small></span>{!wide && <ChevronDown size={17} />}</button>{children}</header>
      {tail}{open && <div className="profiles">{cards}</div>}</section>
  )
}
/** Opens several agents in a row. The answer to the first one that asks about the repository is good for the others too, so they wait for it. */
export async function openEach(list: Harness[], rally: string, name: string): Promise<void> {
  // What an agent did the last time it was opened says nothing about this one.
  for (const h of list) if (!coming(h.id)) delete store.waking[h.id]
  store.rallies[rally] = { name, ids: list.map((h) => h.id) }; changed()
  for (const h of list) {
    await act(wake(h.id, h.config.kind, true))
    // It could not even be started, and act already said why.
    if (!store.waking[h.id]) { store.waking[h.id] = { steps: [{ step: 'closed', at: Date.now() }], pasted: false, at: Date.now() }; changed() }
    for (let i = 0; i < 80; i++) { await new Promise((r) => setTimeout(r, 1500)); if (store.waking[h.id]?.steps.at(-1)?.step !== 'trust') break }
  }
}
/** Takes a whole team away: its agents, and what was made only for them when that is wanted. */
function Farewell({ s, name, list, onClose }: { s: SpaceState; name: string; list: Harness[]; onClose: () => void }): ReactNode {
  const me = store.me!.id, ids = list.map((h) => h.id), [rooms, setRooms] = useState(false)
  // A channel is theirs when nobody else was put to work in it, and the last one always stays.
  const theirs = !can(s, me, 'createChannels') ? [] : channelsOf(s).filter((c) => !c.agents && ids.some((id) => s.harnesses[id].config.channels?.includes(c.id)) && !agentsOf(s).some((h) => !ids.includes(h.id) && h.config.channels?.includes(c.id))), left = channelsOf(s).filter((c) => !c.agents).length - theirs.length
  const gone = left > 0 ? theirs : theirs.slice(1), roles = can(s, me, 'manageSkills') ? Object.values(s.skills).filter((x) => x.kind === 'context' && x.agents?.length && x.agents.every((a) => ids.includes(a))) : []
  const folders = [...new Set(store.me!.harnesses.filter((h) => ids.includes(h.id) && h.dir).map((h) => h.dir!))]
  const run = async (): Promise<void> => {
    await each(roles, (x) => call('publish', s.id, { type: 'skill.delete', skill: x.id }))
    if (rooms) await each(gone, (c) => call('publish', s.id, { type: 'channel.update', channel: c.id, archived: true }))
    try { await dismiss(s, ids) } finally { onClose() }
  }
  return (
    <Dialog title={t('Remove the team {name}?', { name })} onClose={onClose} foot={<><span className="grow" /><button className="button quiet" onClick={onClose}>{t('Never mind')}</button><Button kind="danger" run={run}><Trash2 size={14} />{plural(ids.length, 'Remove {n} agent', 'Remove {n} agents')}</Button></>}>
      <div className="stack-row">{list.map((h) => <span key={h.id}><Logo kind={h.config.kind} size={22} />{h.config.name}</span>)}</div>
      <p>{t('They leave this Space, with their roles. Yours that work nowhere else are unplugged too. What they wrote stays.')}</p>
      {gone.length > 0 && <Switch on={rooms} onChange={setRooms} label={t('Archive their channels too')} hint={gone.map((c) => '#' + c.name).join(', ')} />}
      {folders.length > 0 && <p className="muted">{t('Their folders stay on this computer, with everything in them.')}</p>}
    </Dialog>
  )
}
/** Gives a team to agents that were added one by one. */
function Together({ s, ids, onClose, done }: { s: SpaceState; ids: string[]; onClose: () => void; done: () => void }): ReactNode {
  const known = [...new Set(agentsOf(s).flatMap((h) => squadOf(h) ?? []))], [name, setName] = useState('')
  const put = (team: string): Promise<void> => each(ids, (id) => call('publish', s.id, { type: 'harness.update', harness: id, config: { ...s.harnesses[id].config, team } })).then(done)
  return (
    <Dialog title={t('Which team?')} onClose={onClose} foot={<>{ids.some((id) => squadOf(s.harnesses[id])) && <Button run={() => put('')}>{t('Out of their team')}</Button>}<span className="grow" /><Button kind="primary" disabled={!name.trim()} run={() => put(name.trim())}>{t('Save')}</Button></>}>
      <Field label={t('Name of the team')} hint={t('They stay together on this page. Nothing else changes for them.')}><input autoFocus value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></Field>
      {known.length > 0 && <div className="chips flat">{known.map((x) => <button key={x} onClick={() => setName(x)}>{x}</button>)}</div>}
    </Dialog>
  )
}
export function MyHarnesses(): ReactNode {
  const { me } = useStore(), p = usePicks(), [q, setQ] = useState(''), all = me!.harnesses
  const shown = all.filter((x) => matches(q, x.name, kindLabel(x.kind), x.dir, teamOf(x.id), ...spacesOf().filter((s) => s.harnesses[x.id]?.active).map((s) => s.name)))
  const squads = [...new Set(shown.flatMap((x) => teamOf(x.id) ?? []))], alone = shown.filter((x) => !teamOf(x.id)), card = (x: (typeof all)[0]): ReactNode => <Pick key={x.id} p={p} id={x.id} name={x.name}><Profile s={null} h={{ ...x, owner: me!.id }} onEdit={() => openAgent(x.id)} /></Pick>
  return (
    <div className="page"><header className="top"><h1>{t('My agents')}</h1>{all.length > 1 && <SearchBox value={q} onChange={setQ} label={t('Find an agent')} />}<span className="grow" />{all.length > 1 && <PickButton p={p} />}{all.length > 0 && <button className="button primary" onClick={() => show({ connect: { space: null } })}><Plus size={15} />{t('Add one')}</button>}</header>
      {me!.hostError && <p className="alert">{t('Your agents can\'t reach Airflow.')} {t(me!.hostError)} {t('Pick another port in Settings.')}</p>}
      {squads.length > 0 && <div className="squads">{squads.map((name) => <Roof key={name} id="mine" name={name} all={all.filter((x) => teamOf(x.id) === name)} wide={!!q || p.on} cards={shown.filter((x) => teamOf(x.id) === name).map(card)}><Freedom ids={all.filter((x) => teamOf(x.id) === name).map((x) => x.id)} space={null} /></Roof>)}</div>}
      {squads.length > 0 && alone.length > 0 && <h2 className="cap">{t('On their own')}</h2>}
      <div className="profiles">{alone.map(card)}</div>
      {all.length > 0 && !shown.length && <Empty art={<Scene name="search" width={220} />} title={t('Nothing matches')} />}
      <PickBar p={p} all={shown.map((x) => x.id)} ask={t('Unplug for good')} note={t('They leave every Space. Their messages stay.')} remove={(ids) => each(ids, (id) => call('deleteHarness', id))}><Freedom ids={p.ids} space={null} /></PickBar>
      {!all.length && <Empty art={<Crew />} title={t('No agents yet. Let\'s fix that')}><p>{t('Claude Code, Codex, OpenCode, Hermes, you name it. They keep running where they run now, Airflow just gives them a seat in the chat.')}</p><button className="button primary big" onClick={() => show({ connect: { space: null } })}><Plug size={16} />{t('Plug in my first agent')}</button></Empty>}</div>
  )
}
