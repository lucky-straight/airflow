import { useEffect, useState, type ReactNode } from 'react'
import { Brain, ChevronDown, Eye, FileDiff, FolderGit2, FolderOpen, GitBranch, Monitor, Plug, Plus, RotateCw, Settings2, Sun, Users } from 'lucide-react'
import type { HarnessLive } from '../../../shared/events.ts'
import { can, inChannel, type Harness, type SpaceState } from '../../../shared/reducer.ts'
import { HELLO, kindLabel } from '../../../shared/harnesses.ts'
import { locale, plural, t } from '../../../shared/i18n.ts'
import { act, agentsOf, call, changed, findModels, compact, folderName, isMine, liveOf, moodOf, nameIn, show, store, spacesOf, toast, useStore, WEB } from '../store.ts'
import { say, Stop } from './activity.tsx'
import { openAgent } from './agent.tsx'
import { sortOf, viewLocal } from './viewer.tsx'
import { Crew, Scene } from './art.tsx'
import { Patch } from './code.tsx'
import { Button, Dialog, Dot, Empty, Logo, Select, TeamMark } from './ui.tsx'

/** Opens an agent and shows how it goes, in a window of its own or where the button was. */
async function follow(id: string, how: 'startHarness' | 'reopen', inline = false): Promise<void> {
  if (WEB) { await call(how, id); store.stale.delete(id); toast('Your computer is opening it'); return }
  // One window at a time: this one takes the place of the agent's own.
  const at = inline ? {} : { waker: id, agent: null }
  // It is already on its way: a second press shows how it goes, it does not open it twice.
  const on = store.waking[id], last = on?.steps.at(-1)
  if (on && !['in', 'closed', 'quiet'].includes(last?.step ?? '') && Date.now() - (last?.at ?? on.at) < 90_000) { show(at); return }
  store.waking[id] = { steps: [], pasted: false, at: Date.now() }; store.stale.delete(id); show(at)
  try { if (await call<boolean>(how, id)) { store.waking[id].pasted = true; changed() } } catch (e) { delete store.waking[id]; show({ waker: null }); throw e }
}
/** Opens the agent in its own terminal. Those that Airflow cannot open get their first message copied instead. */
export async function wake(id: string, kind: string, inline = false): Promise<void> {
  const label = kindLabel(kind) === 'Harness' ? t('your agent') : kindLabel(kind)
  if (store.found?.find((f) => f.kind === kind)?.starts) {
    await follow(id, 'startHarness', inline)
  } else { await navigator.clipboard.writeText(HELLO); toast(t('Copied! Open {name} and paste it in', { name: label })) }
}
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
export function HarnessCard({ s, h, onEdit }: { s: SpaceState | null; h: { id: string; name: string; kind: string; owner: string }; onEdit?: () => void }): ReactNode {
  const l: HarnessLive | null = liveOf(h.id)
  const mine = isMine(h.owner)
  const { state, label, hint } = moodOf(h.id), dir = mine ? store.me!.harnesses.find((x) => x.id === h.id)?.dir : null
  const add = l?.files.reduce((n, f) => n + f.add, 0) ?? 0, del = l?.files.reduce((n, f) => n + f.del, 0) ?? 0
  const files = l?.files.slice(0, 5) ?? []
  const tasks = s ? Object.values(s.tasks).filter((t) => t.assignee === h.id && t.column === 'doing') : []
  return (
    <section className={`hcard ${state}`}>
      <header><Logo kind={h.kind} size={34} /><div><b>{h.name}</b><small title={dir ?? undefined}>{dir ? t('in {folder}', { folder: folderName(dir) }) : kindLabel(h.kind)}{s && !mine && `, ${t('with {name}', { name: nameIn(s, h.owner) })}`}</small></div><span className={`state ${state}`} title={hint}><Dot state={state} />{label}</span>
        {onEdit && <button className="icon" aria-label={t('Settings for {name}', { name: h.name })} title={t('Settings')} onClick={onEdit}><Settings2 size={16} /></button>}</header>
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
export const reopen = (id: string): Promise<void> => follow(id, 'reopen')
/** The model of an agent. It is chosen when the agent opens, so an open one has to be opened again to change it. */
export function Models({ id, mine, kind }: { id: string; mine: boolean; kind: string }): ReactNode {
  const { me, models, stale } = useStore()
  const h = me!.harnesses.find((x) => x.id === id), list = models[id], l = liveOf(id), now = l?.usage?.model, open = !!l && l.state !== 'offline'
  useEffect(() => { if (mine) findModels(id) }, [id, mine])
  if (!mine || !h || !list) return now || (mine && open) ? <div className="model" title={mine ? t('Change it in the window of the agent') : t('Model')}><Brain size={15} /><span>{now ?? t('Its own model')}</span></div> : null
  const choose = (m: string | null): void => void act(call('setModel', id, m)).then(() => { if (open) store.stale.add(id); changed() })
  return (
    <div className="model-pick">
      <div className="model"><Select label={t('Model of {name}', { name: h.name })} icon={<Brain size={15} />} value={h.model ?? ''} custom={(x) => t('Use {name}', { name: x })} options={[{ value: '', label: now && !h.model ? now : t('Its own model') }, ...byMaker([...new Set([...list, ...(h.model ? [h.model] : [])])]).map((m) => ({ value: m, ...nice(m) }))]} onChange={(v) => choose(v || null)} /></div>
      {stale.has(id) && open && <div className="restart"><p>{l.state === 'working' ? t('It switches when it opens again. Let it finish first.') : t('{kind} picks its model when it opens. Open it again to switch now.', { kind: kindLabel(kind) })}</p>{l.state !== 'working' && <Button kind="small" run={() => reopen(id)}><RotateCw size={13} />{t('Open again')}</Button>}</div>}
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
      {facts.length > 0 && <dl className="facts">{facts.map(([v, k]) => <div key={k}><dd>{v}</dd><dt>{k}</dt></div>)}</dl>}
      {l && l.files.length > 0 && <div className="changed"><button className="fold small" aria-expanded={files} onClick={() => setFiles(!files)}><ChevronDown size={13} /><FileDiff size={14} />{plural(l.files.length, '{n} file changed', '{n} files changed')}<em><b className="add">+{add}</b> <b className="del">-{del}</b></em></button>
        {files && <ul className="changes">{l.files.slice(0, 40).map((f) => <li key={f.path}><button disabled={!mine} title={f.path} aria-label={t('Show changes in {path}', { path: f.path })} onClick={() => show({ diff: { agent: h.id, path: f.path } })}><i className={'st ' + (f.status === '??' || f.status.includes('A') ? 'a' : f.status.includes('D') ? 'd' : 'm')}>{f.status === '??' ? 'A' : f.status[0]}</i><Path path={f.path} /><em><b className="add">+{f.add}</b> <b className="del">-{f.del}</b></em></button></li>)}</ul>}</div>}
      <footer>{!s && (teams.length > 0 ? <span className="teams" title={teams.map((x) => x.name).join(', ')}>{teams.slice(0, 5).map((x) => <TeamMark key={x.id} name={x.name} id={x.id} avatar={x.avatar} size={24} />)}</span> : <span className="muted">{t('In no Space yet')}</span>)}<span className="grow" />
        {here && state === 'working' && <Stop h={here} />}{mine && state === 'offline' && <WakeButton id={h.id} kind={h.kind} main />}</footer>
    </article>
  )
}

/** The agents of a channel, live. */
export function LivePanel({ s, channel }: { s: SpaceState; channel: string }): ReactNode {
  const list = agentsOf(s).filter((h) => inChannel(s, h, channel))
  return (
    <div className="panel-body">
      {list.map((h) => <HarnessCard key={h.id} s={s} h={asCard(h)} onEdit={() => openAgent(h.id, s.id)} />)}
      {!list.length && <Empty small art={<Scene name="plug" width={200} />} title={t('It\'s quiet in here')}><p>{t('Plug in an agent and watch it work live, right in this spot.')}</p><button className="button" onClick={() => show({ connect: { space: s.id } })}><Plug size={15} />{t('Plug in an agent')}</button></Empty>}
    </div>
  )
}
export function SpaceHarnesses({ s }: { s: SpaceState }): ReactNode {
  const list = agentsOf(s)
  return (
    <div className="page"><header className="top"><h1>{t('Agents')}</h1><span className="grow" />{list.length > 0 && !WEB && can(s, store.me!.id, 'addHarness') && <button className="button" onClick={() => show({ team: { space: s.id } })}><Users size={15} />{t('Build a team')}</button>}{list.length > 0 && <button className="button primary" onClick={() => show({ connect: { space: s.id } })}><Plus size={15} />{t('Add one')}</button>}</header>
      <div className="profiles">{list.map((h) => <Profile key={h.id} s={s} h={asCard(h)} onEdit={() => openAgent(h.id, s.id)} />)}</div>
      {!list.length && <Empty art={<Crew />} title={t('Your crew goes here')}><p>{t('Bring the agents you already use. You choose who can boss them around and what they\'re allowed to touch.')}</p><button className="button primary big" onClick={() => show({ connect: { space: s.id } })}><Plug size={16} />{t('Plug in an agent')}</button></Empty>}</div>
  )
}
export function MyHarnesses(): ReactNode {
  const { me } = useStore()
  return (
    <div className="page"><header className="top"><h1>{t('My agents')}</h1><span className="grow" />{me!.harnesses.length > 0 && <button className="button primary" onClick={() => show({ connect: { space: null } })}><Plus size={15} />{t('Add one')}</button>}</header>
      {me!.hostError && <p className="alert">{t('Your agents can\'t reach Airflow.')} {t(me!.hostError)} {t('Pick another port in Settings.')}</p>}
      <div className="profiles">{me!.harnesses.map((x) => <Profile key={x.id} s={null} h={{ ...x, owner: me!.id }} onEdit={() => openAgent(x.id)} />)}</div>
      {!me!.harnesses.length && <Empty art={<Crew />} title={t('No agents yet. Let\'s fix that')}><p>{t('Claude Code, Codex, OpenCode, Hermes, you name it. They keep running where they run now, Airflow just gives them a seat in the chat.')}</p><button className="button primary big" onClick={() => show({ connect: { space: null } })}><Plug size={16} />{t('Plug in my first agent')}</button></Empty>}</div>
  )
}
