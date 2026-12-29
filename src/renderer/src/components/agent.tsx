// The window of one agent: how it is, what it may do in each Space, where it lives. It opens the same way from everywhere.
import { useEffect, useState, type ReactNode } from 'react'
import { Activity, Brain, Clock, FolderOpen, FolderPen, Gavel, KeyRound, RotateCw, ShieldCheck, Wrench, X } from 'lucide-react'
import type { HarnessConfig, Limits } from '../../../shared/events.ts'
import { atLeast, DEFAULT_POLICY, type SpaceState } from '../../../shared/reducer.ts'
import { enforces } from '../../../shared/harnesses.ts'
import { locale, plural, t } from '../../../shared/i18n.ts'
import type { LocalHarnessInfo } from '../../../shared/ipc.ts'
import { act, call, liveOf, moodOf, show, spacesOf, toast, useStore, WEB } from '../store.ts'
import { say } from './activity.tsx'
import { Scene } from './art.tsx'
import { configFrom, Guide, PolicyEditor, Rooms, Rules, SoundCheck } from './connect.tsx'
import { asCard, Profile, reopen } from './harness.tsx'
import { Memory } from './memory.tsx'
import { From } from './start.tsx'
import { Button, Choice, Dialog, Empty, Field, Logo, Select, Sure, Switch, Tabs, TeamMark } from './ui.tsx'

type Tab = 'now' | 'rules' | 'memory' | 'home' | 'limits'
export function AgentWindow({ id, space, tab: first, onClose }: { id: string; space: string | null; tab?: Tab; onClose: () => void }): ReactNode {
  const { me, spaces } = useStore()
  const local = me!.harnesses.find((h) => h.id === id), teams = spacesOf(), here = teams.filter((s) => s.harnesses[id]?.active)
  const [tab, setTab] = useState<Tab>(first ?? 'now'), [at, setAt] = useState(space ?? here[0]?.id ?? teams[0]?.id ?? null)
  const s = spaces.get(at ?? '') ?? null, there = s?.harnesses[id], gone = !local && !there?.active
  useEffect(() => { if (gone) onClose() }, [gone])
  const [draft, setDraft] = useState<{ space: string; c: HarnessConfig } | null>(null)
  if (gone) return null
  const boss = !!s && !!there?.active && atLeast(s, me!.id, 'admin')
  if (!local) return boss ? <Dialog size="tabs" title={tab === 'limits' ? t('House limits') : t('Right now')} onClose={onClose} nav={<><h2><Logo kind={there!.config.kind} size={24} /><span>{there!.config.name}</span></h2><Tabs value={tab === 'limits' ? 'limits' : 'now'} tabs={[['now', 'Right now', <Activity key="n" size={16} />], ['limits', 'House limits', <Gavel key="l" size={16} />]]} onChange={setTab} /></>}>{tab === 'limits' ? <House key={JSON.stringify(there!.limits)} s={s!} id={id} /> : <><div className="alone"><Profile s={s} h={asCard(there!)} /></div><Steps id={id} /></>}</Dialog>
    : <Dialog size="steps" title={<span className="titled"><Logo kind={there!.config.kind} size={24} />{there!.config.name}</span>} onClose={onClose}><div className="alone"><Profile s={s} h={asCard(there!)} /></div><Steps id={id} /></Dialog>
  const saved = s && (there?.active ? there.config : configFrom(s, local.name, local.kind)), c = draft && draft.space === at ? draft.c : saved
  const dirty = !!draft && draft.space === at && JSON.stringify(draft.c) !== JSON.stringify(saved)
  const foot = tab === 'rules' && s && c ? <>{there?.active && <Sure ask={t('Kick it out of this Space')} yes={t('Yes, kick it out')} run={() => call('publish', s.id, { type: 'harness.remove', harness: id }).then(() => setDraft(null))} />}<span className="grow" />{dirty && <button className="button quiet" onClick={() => setDraft(null)}>{t('Undo')}</button>}<Button kind="primary" disabled={!!there?.active && !dirty} run={() => call('attach', s.id, id, c).then(() => { setDraft(null); toast('Saved') })}>{there?.active ? t('Save') : t('Bring it in')}</Button></> : undefined
  return (
    <Dialog size="tabs" title={tab === 'now' ? t('Right now') : tab === 'rules' ? t('Rules') : tab === 'limits' ? t('House limits') : tab === 'memory' ? t('Memory') : t('Folder and setup')} onClose={onClose} foot={foot}
      nav={<><h2><Logo kind={local.kind} size={24} /><span>{local.name}</span></h2><Tabs value={tab} tabs={[['now', 'Right now', <Activity key="n" size={16} />], ['rules', 'Rules', <ShieldCheck key="r" size={16} />], ...(boss ? [['limits', 'House limits', <Gavel key="l" size={16} />] as const] : []), ['memory', 'Memory', <Brain key="m" size={16} />], ['home', 'Folder and setup', <Wrench key="h" size={16} />]]} onChange={setTab} /></>}>
      {tab === 'limits' && s && there?.active ? <House key={JSON.stringify(there.limits)} s={s} id={id} /> : tab === 'now' ? <Now id={id} s={here.find((x) => x.id === at) ?? here[0] ?? null} />
        : tab === 'rules' ? s && c ? <><Field label={t('Which Space?')}><Select className="snug" label={t('Which Space?')} value={s.id} options={teams.map((x) => ({ value: x.id, label: x.name, icon: <TeamMark name={x.name} id={x.id} avatar={x.avatar} size={20} />, hint: x.harnesses[id]?.active ? t('As @{name}', { name: x.harnesses[id].config.name }) : t('Not here yet') }))} onChange={(v) => { setAt(v); setDraft(null) }} /></Field><Rules key={s.id} s={s} id={id} value={c} onChange={(x) => setDraft({ space: s.id, c: x })} /></> : <Empty small art={<Scene name="sky" width={170} />} title={t('In no Space yet')} />
          : tab === 'memory' ? <Memory id={id} /> : <Home id={id} />}
    </Dialog>
  )
}

/** What the admins allow an agent in their Space, whoever it belongs to. */
function House({ s, id }: { s: SpaceState; id: string }): ReactNode {
  const h = s.harnesses[id], [v, setV] = useState<Limits>(h.limits ?? { instruct: 'members', channels: null, policy: Object.fromEntries(Object.keys(DEFAULT_POLICY).map((k) => [k, 'allow'])) as Limits['policy'] })
  const dirty = JSON.stringify(v) !== JSON.stringify(h.limits)
  return (
    <><p className="lead">{t('The most that {name} can do in here. Its owner can be stricter, never looser.', { name: h.config.name })}</p>
      <div className="ask"><h3>{t('Who can ask it for things, at most?')}</h3><Choice label={t('Who can ask it for things, at most?')} value={v.instruct} options={[['owner', t('Only its owner')], ['admins', t('Admins')], ['moderators', t('Moderators')], ['members', t('Everybody')]]} onChange={(instruct) => setV({ ...v, instruct })} /></div>
      <h3>{t('Where can it be reached?')}</h3><Rooms s={s} value={v.channels} onChange={(channels) => setV({ ...v, channels })} />
      <h3>{t('What can it do?')}</h3><PolicyEditor value={v.policy} floor={s.settings.harness.policy} onChange={(policy) => setV({ ...v, policy })} />
      <div className="row end">{h.limits && <Button run={() => call('publish', s.id, { type: 'harness.limits', harness: id, limits: null }).then(() => toast('No limits any more'))}>{t('Remove the limits')}</Button>}<span className="grow" /><Button kind="primary" disabled={!dirty} run={() => call('publish', s.id, { type: 'harness.limits', harness: id, limits: v }).then(() => toast('Saved'))}>{t('Save')}</Button></div></>
  )
}
/** Every step of the job, as it happens. */
export function Steps({ id }: { id: string }): ReactNode {
  const l = liveOf(id)
  if (!l || l.state === 'offline' || !l.steps.length) return null
  return <section className="live-steps" aria-live="polite"><h3>{t('Step by step')}</h3><ol>{l.steps.map((x, i) => <li key={i + x.label} className={i === l.steps.length - 1 && l.state === 'working' ? 'now' : ''} title={say(x)}>{say(x)}</li>).reverse()}</ol></section>
}
function Now({ id, s }: { id: string; s: SpaceState | null }): ReactNode {
  const { me } = useStore()
  const h = me!.harnesses.find((x) => x.id === id)!, state = moodOf(id).state
  const [testing, setTesting] = useState(false)
  return <><div className="alone"><Profile s={s} h={{ ...h, owner: me!.id }} /></div><Steps id={id} />
    {testing && s ? <SoundCheck s={s} id={id} /> : s && state !== 'offline' && state !== 'working' && <button className="button" onClick={() => setTesting(true)}>{t('Test it')}</button>}{!h.session && <From h={h} />}<Always h={h} /></>
}
/** When a timer of an agent goes off, in words. */
const when = (x: { next: number; every?: number; daily?: string; days?: number[] }): string => {
  if (x.every) return x.every % 1440 === 0 ? plural(x.every / 1440, 'Every day', 'Every {n} days') : x.every % 60 === 0 ? plural(x.every / 60, 'Every hour', 'Every {n} hours') : t('Every {n} minutes', { n: x.every })
  if (x.daily) { const day = new Intl.DateTimeFormat(locale(), { weekday: 'short' }); return x.days?.length && x.days.length < 7 ? t('{days} at {time}', { days: x.days.map((d) => day.format(new Date(2024, 0, 7 + d))).join(', '), time: x.daily }) : t('Every day at {time}', { time: x.daily }) }
  return new Date(x.next).toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}
/** What keeps it going when nobody is writing to it. */
function Always({ h }: { h: LocalHarnessInfo }): ReactNode {
  const { found } = useStore(), starts = !WEB && found?.find((f) => f.kind === h.kind)?.starts
  return (
    <>
      {starts && <Switch on={!!h.alwaysOn} onChange={(on) => void act(call('alwaysOn', h.id, on))} label={t('Always on')} hint={t('If it\'s closed when a message or a timer arrives, Airflow opens its window behind this one. It uses your plan, like when you open it.')} />}
      {!!h.timers?.length && <><h3>{t('On its calendar')}</h3><ul className="timers">{h.timers.map((x) => <li key={x.id}><Clock size={16} /><div><b title={x.name}>{x.name}</b><p title={x.note}>{when(x)}</p></div>{!WEB && <button className="icon" aria-label={t('Cancel {name}', { name: x.name })} title={t('Cancel it')} onClick={() => void act(call('dropTimer', h.id, x.id))}><X size={15} /></button>}</li>)}</ul></>}
    </>
  )
}
function Home({ id }: { id: string }): ReactNode {
  const { me } = useStore()
  const h = me!.harnesses.find((x) => x.id === id)!, open = moodOf(id).state !== 'offline'
  const [guide, setGuide] = useState(false), [moved, setMoved] = useState(false)
  const move = async (): Promise<void> => { const dir = await call<string | null>('pickFolder'); if (!dir || dir === h.dir) return; await call('moveHarness', id, dir); setMoved(open); toast('It works there from now on') }
  return (
    <>
      <div className="place"><FolderOpen size={20} /><div><b>{t('Works in')}</b><p title={h.dir ?? undefined}>{h.dir ?? t('No folder of its own')}</p></div>{!WEB && <>{h.dir && <Button run={() => call('reveal', id, null)}>{t('Show')}</Button>}<Button kind="primary" run={move}><FolderPen size={14} />{h.dir ? t('Change') : t('Choose a folder')}</Button></>}</div>
      {moved && open ? <div className="restart"><p>{t('The one that is open still sits in the old folder. Open it again to move it.')}</p><Button kind="small" run={() => reopen(id).then(() => setMoved(false))}><RotateCw size={13} />{t('Open again')}</Button></div> : <p className="muted">{WEB ? t('It lives on {computer}. Folder and connection are changed there.', { computer: h.on ?? t('your computer') }) : t('Name, rules and Spaces stay the same when you change it.')}</p>}
      {enforces(h.kind) && <Switch on={h.strict} onChange={(on) => void act(call('strict', id, on))} label={t('Pause it when Airflow is closed')} hint={t('No Airflow, no permission checks: it stops until you open the app again.')} />}
      {!WEB && <><h3>{t('Secrets it may use')}</h3><div className="row">{me!.secrets.filter((x) => x.agents.includes(id)).map((x) => <span key={x.id} className="tag" title={x.note || x.name}>{x.name}</span>)}{!me!.secrets.some((x) => x.agents.includes(id)) && <p className="muted">{t('None. A token to push, a password for a database: you choose who gets which.')}</p>}<span className="grow" /><button className="button" onClick={() => show({ agent: null, settings: 'secrets' })}><KeyRound size={14} />{t('Choose')}</button></div></>}
      {!WEB && <><h3>{t('Connection')}</h3>
      <div className="row">{h.auto && <Button run={() => call('connect', id).then(() => toast('All set up again'))}>{t('Set it up again')}</Button>}<button className="button quiet" aria-expanded={guide} onClick={() => setGuide(!guide)}>{t('Show me the manual way')}</button></div></>}
      {guide && <Guide id={id} strict={h.strict} />}
      <div className="danger-zone"><p className="muted">{t('It leaves every Space. Its messages stay.')}</p><Sure ask={t('Unplug for good')} yes={t('Yes, unplug')} run={() => call('deleteHarness', id)} /></div>
    </>
  )
}
/** Opens the window of an agent, on the rules it has in a Space when there is one. */
export const openAgent = (id: string, space: string | null = null, tab?: Tab): void => show({ agent: { id, space, tab } })
