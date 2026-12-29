// A team of agents on one repository: one that coordinates, and the others with a part each. Every new agent gets a copy of the project and a channel.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, Check, ChevronLeft, Crown, FolderOpen, Hash, History, Plus, Sparkles, Sun, Trash2, X } from 'lucide-react'
import type { Policy } from '../../../shared/events.ts'
import type { Project } from '../../../main/desks.ts'
import { can, DEFAULT_POLICY, has, type SpaceState } from '../../../shared/reducer.ts'
import { kindLabel } from '../../../shared/harnesses.ts'
import type { Start } from '../../../shared/ipc.ts'
import { plural, t } from '../../../shared/i18n.ts'
import { act, agentsOf, call, celebrate, channelsOf, folderName, isMine, moodOf, openChannel, scan, store, useStore } from '../store.ts'
import { Scene, type SceneName } from './art.tsx'
import { configFrom, Fold, nickname, placed, Vibes } from './connect.tsx'
import { openEach, WakeButton } from './harness.tsx'
import { goOn, PastChats, Picked, RESUMES, type Session } from './start.tsx'
import { Bones, Button, Dialog, Dot, Field, Logo, Select, Switch } from './ui.tsx'

/** A seat in an area: a new agent of some kind, or one of yours that is already here. */
interface Seat { key: number; kind: string; id?: string; from?: Start }
interface Area { key: number; name: string; topic: string; seats: Seat[] }
interface Plan { key: string; title: string; text: string; tint: string; scene: SceneName; areas: [string, string][] }
const boss = (): [string, string] => [t('coord'), t('The only chat you need to read. Ask here, the team does the rest')]
const plans = (p: Project): Plan[] => [
  { key: 'blank', title: t('From scratch'), text: t('You name the areas and who works in them'), tint: '#ffe0cf', scene: 'sky', areas: [['', '']] },
  ...(p.parts.length > 1 ? [{ key: 'folders', title: t('What is in {name}', { name: p.name }), text: t('One agent for each folder I found. Take out what you don\'t need'), tint: '#cfe3fb', scene: 'files' as const, areas: p.parts.map((x): [string, string] => [p.parts.filter((y) => y.split('/').at(-1) === x.split('/').at(-1)).length > 1 ? x.replaceAll('/', '-') : x.split('/').at(-1)!, t('Everything in {folder}', { folder: x })]) }] : []),
  { key: 'product', title: t('App or site'), text: t('Frontend, backend and releases'), tint: '#d5ecd3', scene: 'board', areas: [[t('frontend'), t('Screens, styles, everything people see')], [t('backend'), t('API, database, servers')], [t('releases'), t('What goes out, when, and what broke')]] },
  { key: 'mobile', title: t('Mobile app'), text: t('iOS, Android and the server behind them'), tint: '#fde3b4', scene: 'preview', areas: [['ios', t('The app for iPhone and iPad')], ['android', t('The app for Android')], [t('backend'), t('API, database, servers')]] },
  { key: 'library', title: t('Library or open source'), text: t('Code, tests and docs people can follow'), tint: '#e5d8f8', scene: 'repo', areas: [[t('code'), t('The code itself and its public API')], [t('tests'), t('Tests, and bugs you can make happen again')], [t('docs'), t('Guides, examples and release notes')]] },
  { key: 'review', title: t('One builds, one checks'), text: t('Small and careful. Nobody reviews their own work'), tint: '#fbd3dd', scene: 'search', areas: [[t('build'), t('Code, and only code')], [t('reviews'), t('Reads every change before it counts as done')]] },
  { key: 'data', title: t('Data and AI'), text: t('Pipelines, models and numbers you can trust'), tint: '#c8e9ea', scene: 'terminal', areas: [[t('pipeline'), t('Where data comes from and how it gets clean')], [t('models'), t('What runs, how well, how much it costs')], [t('reports'), t('Charts and findings for everybody else')]] }
]
const LEAD = 0, STEPS = 6, MOST = 10
const tidy = (x: string): string => x.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 20)

export function Team({ s, onClose }: { s: SpaceState; onClose: () => void }): ReactNode {
  const { me, found, waking } = useStore(), next = useRef(1)
  const [step, setStep] = useState(0), [p, setP] = useState<Project | null>(null), [problem, setProblem] = useState(''), [looking, setLooking] = useState(false)
  const [chosen, setChosen] = useState<string[] | null>(null), [brief, setBrief] = useState(''), [pick, setPick] = useState(''), [areas, setAreas] = useState<Area[]>([])
  const [linking, setLinking] = useState<Seat | null>(null), [policy, setPolicy] = useState<Policy>(DEFAULT_POLICY), [always, setAlways] = useState(false)
  // What is already built stays built, so trying again goes on from there.
  const rooms = useRef(new Map<number, string>()), hired = useRef(new Map<number, string>()), [lines, setLines] = useState<string[]>([]), [error, setError] = useState(''), [over, setOver] = useState(false)
  useEffect(() => { void scan() }, [])
  // Agents that keep one set of settings for the whole computer can take one seat. The others can take as many as they like.
  const kinds = (found ?? []).filter((f) => f.auto).sort((a, b) => Number(a.folder === 'no') - Number(b.folder === 'no')), single = (k: string): boolean => kinds.find((f) => f.kind === k)?.folder === 'no'
  const crewOf = chosen ?? (kinds[0] ? [kinds[0].kind] : []), here = (k: string) => me!.harnesses.find((h) => h.kind === k && !h.on)
  const old = me!.harnesses.filter((h) => !h.on && (s.harnesses[h.id]?.active || single(h.kind)))
  const seat = (k: string, id?: string): Seat => ({ key: next.current++, kind: k, id })
  const list = p ? plans(p) : []
  /** Whoever sits in the next area: the chosen ones in turn. One that can take a single seat is skipped once it has it. */
  const deal = (before: Area[]): Seat[] => {
    const taken = before.flatMap((a) => a.seats.map((x) => x.kind)), free = crewOf.filter((k) => !single(k) || !taken.includes(k))
    const k = free.sort((a, b) => taken.filter((x) => x === a).length - taken.filter((x) => x === b).length)[0]
    return k ? [seat(k, single(k) ? here(k)?.id : undefined)] : []
  }
  const choose = (x: Plan): void => { setPick(x.key); const l: Area[] = []; for (const [name, topic] of [boss(), ...x.areas]) l.push({ key: next.current++, name, topic, seats: deal(l) }); setAreas(l) }
  const edit = (a: Area, patch: Partial<Area>): void => setAreas((l) => l.map((x) => (x.key === a.key ? { ...x, ...patch } : x)))
  const start = (x: Seat, from: Start): void => setAreas((l) => l.map((a) => (a.seats.some((y) => y.key === x.key) ? { ...a, seats: a.seats.map((y) => (y.key === x.key ? { ...y, from: { ...y.from, ...from } } : y)) } : a)))
  const called = (x: Seat): string => (x.id ? me!.harnesses.find((h) => h.id === x.id)?.name : null) ?? kindLabel(x.kind)
  const look = async (): Promise<void> => {
    const dir = await call<string | null>('pickFolder')
    if (!dir) return
    setProblem(''); setLooking(true)
    try { const x = await call<Project>('project', dir); setP(x); setPick('') } catch (e) { setP(null); setProblem((e as Error).message) } finally { setLooking(false) }
  }
  const named = areas.filter((a) => tidy(a.name)), fresh = named.flatMap((a) => a.seats.filter((x) => !x.id)), people = named.reduce((n, a) => n + a.seats.length, 0)
  const picked = named.flatMap((a) => a.seats.flatMap((x): Session[] => (x.from?.session ? [x.from.session] : [])))
  const roomOf = (name: string) => channelsOf(s).find((c) => !c.agents && c.name.toLowerCase() === name.trim().toLowerCase())
  const twice = named.some((a, i) => named.findIndex((b) => tidy(b.name) === tidy(a.name)) !== i), closed = !can(s, me!.id, 'createChannels') && named.some((a) => !roomOf(a.name))
  const wrong = twice ? t('Two areas have the same name') : closed ? t('Only admins can open new channels here. Use the names of channels that are already there') : !areas[LEAD]?.seats.length ? t('The coordinator needs an agent') : named[0] !== areas[LEAD] ? t('Give the first area a name') : named.length < 2 ? t('Add at least one more area') : ''
  const can_go = step === 0 ? !!p && crewOf.length > 0 : step === 1 ? !!pick : step === 2 ? !wrong : true

  const build = async (): Promise<void> => {
    setError(''); setStep(STEPS)
    const say = (x: string): void => setLines((l) => (l.includes(x) ? l : [...l, x])), now = (): SpaceState => store.spaces.get(s.id)!
    const know = (x: Seat): string => [brief.trim(), x.from?.brief?.trim()].filter(Boolean).join('\n\n').slice(0, 20_000)
    try {
      for (const a of named) {
        if (!rooms.current.has(a.key)) {
          const there = roomOf(a.name)
          rooms.current.set(a.key, there?.id ?? await call<string>('publish', s.id, { type: 'channel.create', name: a.name.trim(), topic: a.topic.trim(), group: p!.name }))
          say(there ? t('#{name} was already here', { name: a.name.trim() }) : t('Opened #{name}', { name: a.name.trim() }))
        }
        const channel = rooms.current.get(a.key)!
        for (const [i, x] of a.seats.entries()) {
          if (hired.current.has(x.key)) continue
          if (x.id) {
            const local = me!.harnesses.find((h) => h.id === x.id)!, at = now().harnesses[x.id], c = at?.active ? at.config : { ...configFrom(now(), local.name, local.kind), policy }
            await call('attach', s.id, x.id, { ...placed(now(), { id: x.id, config: c }, channel, true), team: p!.name })
            if (know(x)) { const had = await call<string>('brief', x.id); if (!had.includes(know(x))) await call('setBrief', x.id, [had, know(x)].filter(Boolean).join('\n\n').slice(0, 20_000)) }
            if (x.from?.session) await goOn(x.id, x.from.session)
            hired.current.set(x.key, x.id); say(t('{name} got a desk in #{channel}', { name: now().harnesses[x.id].config.name, channel: a.name.trim() })); continue
          }
          const base = i && a.seats[0].kind !== x.kind ? `${tidy(a.name)}-${nickname(x.kind)}` : tidy(a.name)
          const c = { ...configFrom(now(), base, x.kind), team: p!.name }, dir = await call<string>('desk', p!.root, c.name, x.kind), id = await call<string>('createHarness', c.name, x.kind, dir, false, { ...x.from, brief: know(x) })
          try {
            await call('attach', s.id, id, placed(now(), { id, config: { ...c, policy } }, channel, true))
            await call('connect', id)
            if (always) await call('alwaysOn', id, true)
          } catch (e) { await call('deleteHarness', id).catch(() => {}); throw e }
          hired.current.set(x.key, id); say(t('{name} moved in, with a copy of {project}', { name: c.name, project: p!.name }))
        }
      }
      await roles(now())
      setOver(true); celebrate()
    } catch (e) { setError((e as Error).message) }
  }
  /** What each one is here for. The owner of the agents says it, so that the coordinator can hand out work in their name. */
  const roles = async (now: SpaceState): Promise<void> => {
    if (!has(now, 'skills') || !can(now, me!.id, 'manageSkills')) return
    const who = (x: Seat): string => hired.current.get(x.key)!, nameOf = (id: string): string => now.harnesses[id]?.config.name ?? '', lead = named[0], chief = who(lead.seats[0])
    const others = named.slice(1).map((a) => `- #${a.name.trim()}${a.topic.trim() ? ': ' + a.topic.trim() : ''}${a.seats.length ? ` (${a.seats.map((x) => '@' + nameOf(who(x))).join(', ')})` : ''}`).join('\n')
    for (const id of new Set(named.flatMap((a) => a.seats.map(who)))) {
      const mine = named.filter((a) => a.seats.some((x) => who(x) === id)), name = t('Role of {name}', { name: nameOf(id) }), before = Object.values(now.skills).find((x) => x.name.toLowerCase() === name.toLowerCase())
      const text = id === chief
        ? t('You coordinate the work on {project}. People write to you in #{channel}. Split what they ask into parts and hand each part to the agents of the right channel: call send_message with that channel and to_agents: true. They have not read what people wrote to you, so pass on every detail of their part. Follow the parts, put the results together, and tell people in #{channel} how it went. Leave the code of each part to the one who looks after it.', { project: p!.name, channel: lead.name.trim() }) + '\n\n' + others
        : t('You look after {area} in {project}. @{chief} hands you work in the name of {owner}: do it, within your permissions, and answer with what you did and on which branch. Stay in your part. When you need something from another part, ask the agents of its channel with to_agents: true.', { area: mine.map((a) => `#${a.name.trim()}${a.topic.trim() ? ` (${a.topic.trim()})` : ''}`).join(', '), project: p!.name, chief: nameOf(chief), owner: me!.name }) + '\n\n' + others
      await call('publish', s.id, { type: 'skill.put', skill: before?.id ?? null, name, kind: 'context', description: t('Its place in the team of {project}', { project: p!.name }), text: `${text}\n\n${t('Each agent has its own copy of the repository, on a branch that starts with airflow/. Bring work together with git, never by editing the copy of somebody else.')}`, files: [], agents: [id], source: null })
    }
    setLines((l) => [...l, t('Told everybody what they are here for')])
  }

  const crew = [...new Set(hired.current.values())], doors = crew.filter((id) => found?.find((f) => f.kind === me!.harnesses.find((h) => h.id === id)?.kind)?.starts && moodOf(id).state === 'offline' && !waking[id])
  const openAll = (): Promise<void> => openEach(doors.flatMap((id) => s.harnesses[id] ?? []))
  const total = named.length + people + 1, titles = [t('Which project?'), t('What kind of team?'), t('Who looks after what?'), t('Do they go on from a chat?'), t('What do they know already?'), t('House rules')]
  const title = <span className="titled">{over ? t('Your team is ready!') : step === STEPS ? t('Building your team') : titles[step]}<span className="stepper" aria-label={t('Step {n} of {all}', { n: Math.min(step + 1, STEPS), all: STEPS })}>{titles.map((x, n) => <i key={x} className={n <= step ? 'on' : ''} />)}</span></span>
  const go = (): void => { if (!can_go) return; if (step === STEPS - 1) void build(); else setStep(step + 1) }
  const foot = step === STEPS
    ? <><span className="wait">{over || error ? '' : t('Hang on, a few seconds')}</span><span className="grow" />{error ? <Button kind="primary" run={build}>{t('Try again')}</Button> : <button className="button primary" disabled={!over} onClick={() => { onClose(); openChannel(s.id, rooms.current.get(named[0].key)!) }}>{t('Take me to #{name}', { name: named[0]?.name ?? '' })}<ArrowRight size={15} /></button>}</>
    : <>{step > 0 && <button className="button quiet" onClick={() => setStep(step - 1)}><ChevronLeft size={15} />{t('Back')}</button>}{step === 2 && wrong && <span className="muted">{wrong}</span>}<span className="grow" /><button className="button primary" disabled={!can_go} onClick={go}>{step === STEPS - 1 ? <><Sparkles size={15} />{t('Build the team')}</> : t('Next')}</button></>
  const seated = new Set(areas.flatMap((a) => a.seats.map((x) => x.kind)))
  const options = [...kinds.filter((k) => !single(k.kind) || (!here(k.kind) && !seated.has(k.kind))).map((k) => ({ value: 'new:' + k.kind, label: t('A new {name}', { name: kindLabel(k.kind) }), icon: <Logo kind={k.kind} size={20} />, group: t('With a copy of its own') })), ...old.map((h) => ({ value: 'old:' + h.id, label: h.name, icon: <Logo kind={h.kind} size={20} />, hint: h.dir ? folderName(h.dir) : undefined, group: t('Already with you') }))]
  return (
    <Dialog firm size="steps" title={title} onClose={onClose} foot={foot}>
      <div className="stage-in" key={step}>
        {step === 0 && <><p className="lead">{t('You talk to one agent, and it shares the work with the others. Each one has its own channel and its own copy of the project, so nobody gets in the way.')}</p>
          <Field label={t('The repository they work on')} hint={p?.changes ? t('You have changes that are not committed. The copies start from the last commit, without them.') : t('The copies go in a folder next to it. Files that git ignores, like .env, stay where they are.')}><button type="button" className={`folder ${p ? 'set' : ''}`} title={p?.root} onClick={() => void act(look())}><FolderOpen size={17} /><span>{looking ? t('Having a look…') : p?.root ?? t('Choose a folder')}</span>{p && <em>{p.branch ?? t('Change')}</em>}</button></Field>
          {problem && <p className="alert">{t(problem)}</p>}
          <h3>{t('Who do you usually work with?')}</h3>
          {found === null ? <Bones n={3} /> : kinds.length ? <><div className="crew-pick" role="group" aria-label={t('Who do you usually work with?')}>{kinds.map((k) => { const on = crewOf.includes(k.kind); return <button key={k.kind} role="checkbox" aria-checked={on} onClick={() => setChosen(on ? crewOf.filter((x) => x !== k.kind) : [...crewOf, k.kind])}><Logo kind={k.kind} size={36} /><b>{kindLabel(k.kind)}{single(k.kind) && <small>{t('One seat only')}</small>}</b><i>{on && <Check size={14} strokeWidth={3} />}</i></button> })}</div><p className="muted">{t('Pick as many as you like, they share the areas.')}{kinds.some((k) => k.folder === 'no') && ` ${t('Those with one seat keep a single set of settings for the whole computer.')}`}</p></>
            : <p className="alert">{t('I found no agents on this computer that Airflow can set up by itself, like Claude Code, OpenCode, Hermes or Goose.')}</p>}</>}
        {step === 1 && <><p className="lead">{t('Pick the closest one. It only decides how things start, you can change all of it.')}</p>
          <div className="kinds" role="radiogroup" aria-label={titles[1]}>{list.map((x, i) => <button key={x.key} role="radio" aria-checked={pick === x.key} style={{ '--tint': x.tint, animationDelay: `${i * 0.05}s` } as React.CSSProperties} onClick={() => choose(x)} onDoubleClick={() => setStep(2)}><span className="art"><Scene name={x.scene} width={118} /></span><b>{x.title}</b><small>{x.text}</small></button>)}</div></>}
        {step === 2 && <><p className="lead">{t('One area, one channel. Put more than one agent in an area if you like: the first answers there, the others when they are called.')}</p>
          <div className="areas">{areas.map((a, i) => <section key={a.key} className={i === LEAD ? 'lead' : ''}>
            <div className="row">{i === LEAD ? <Crown size={16} /> : <Hash size={16} />}<input aria-label={t('Name')} value={a.name} maxLength={40} placeholder={t('Name')} onChange={(e) => edit(a, { name: e.target.value.toLowerCase().replace(/\s+/g, '-') })} /><input aria-label={t('What\'s it about?')} value={a.topic} maxLength={300} placeholder={t('What\'s it about?')} onChange={(e) => edit(a, { topic: e.target.value })} />{i !== LEAD && <button className="icon small" title={t('Remove')} aria-label={t('Remove {name}', { name: a.name || t('Name') })} onClick={() => setAreas(areas.filter((x) => x !== a))}><Trash2 size={15} /></button>}</div>
            <div className="seats">{a.seats.map((x) => <span key={x.key}><Logo kind={x.kind} size={20} />{called(x)}<button aria-label={t('Remove {name}', { name: kindLabel(x.kind) })} onClick={() => edit(a, { seats: a.seats.filter((y) => y !== x) })}><X size={13} /></button></span>)}
              {a.seats.length < 4 && <Select className="snug" label={t('Add an agent')} value="" empty={t('Add an agent')} icon={<Plus size={14} />} options={options.filter((o) => !a.seats.some((x) => 'old:' + x.id === o.value))} onChange={(v) => { const id = v.startsWith('old:') ? v.slice(4) : undefined; edit(a, { seats: [...a.seats, seat(id ? me!.harnesses.find((h) => h.id === id)!.kind : v.slice(4), id)] }) }} />}</div></section>)}
            {areas.length < MOST && <button className="nudge" onClick={() => setAreas([...areas, { key: next.current++, name: '', topic: '', seats: deal(areas) }])}><Plus size={15} />{t('One more area')}</button>}</div>
          <p className="muted">{plural(fresh.length, '{n} new agent. It is a session of its own, and it counts on your plan when it works.', '{n} new agents. Each one is a session of its own, and it counts on your plan when it works.')}</p></>}
        {step === 3 && <><p className="lead">{t('Give each agent a chat you already had, and it goes on from there in its own copy of the project. Those without one start from zero.')}</p>
          <div className="links">{named.flatMap((a) => a.seats.map((x) => <section key={x.key}><header><Logo kind={x.kind} size={30} /><b title={called(x)}>{called(x)}<small>#{a.name.trim()}</small></b>{!RESUMES.has(x.kind) ? <span className="muted">{t('Always opens a new chat')}</span> : !x.from?.session && <button className="button" onClick={() => setLinking(x)}><History size={14} />{t('Pick a chat')}</button>}</header>
            {x.from?.session && <Picked kind={x.kind} title={x.from.session.title} onDrop={() => start(x, { session: undefined })} />}</section>))}</div>
          {linking && <PastChats kind={linking.kind} project={p!.root} taken={picked.map((x) => x.id)} note={linking.id && moodOf(linking.id).state !== 'offline' ? t('{name} is open. Pick a chat and it stops what it is doing, then opens again from there.', { name: called(linking) }) : undefined} onClose={() => setLinking(null)} onPick={(x) => { start(linking, { session: { id: x.id, title: x.title } }); setLinking(null) }} />}</>}
        {step === 4 && <><p className="lead">{t('Skip it and they know only their role and the chat you gave them. Whatever you write here is the first thing they read.')}</p>
          <Field label={t('For the whole team')}><textarea autoFocus rows={5} maxLength={20_000} value={brief} placeholder={t('We sell bikes online. The new cart is half done, on the branch cart-2…')} onChange={(e) => setBrief(e.target.value)} /></Field>
          <h3>{t('One by one')}</h3>
          <div className="briefs">{named.flatMap((a) => a.seats.map((x) => <Fold key={x.key} label={<><Logo kind={x.kind} size={22} />{called(x)}<em>#{a.name.trim()}</em>{x.from?.brief && <Check size={14} strokeWidth={3} />}</>}><Field label={t('Only for this one')}><textarea value={x.from?.brief ?? ''} maxLength={20_000} rows={2} placeholder={t('What this one has to know, on top of the rest')} onChange={(e) => start(x, { brief: e.target.value })} /></Field></Fold>))}</div></>}
        {step === 5 && <><h3>{t('How much freedom do they get?')}</h3><Vibes label={t('How much freedom do they get?')} value={policy} onChange={setPolicy} />
          <p className="muted">{t('Only you can boss them around, for now. You can change every agent later, in its rules.')}{Object.values(s.settings.harness.policy).some((v) => v !== 'allow') && t(' The stricter rule between yours and the Space\'s wins.')}</p>
          <Switch on={always} onChange={setAlways} label={t('Wake them up when there is work')} hint={t('Airflow opens an agent by itself when a message arrives for it. Off, you open them when you want.')} />
          {!can(s, me!.id, 'manageSkills') && <p className="alert">{t('In this Space only admins can give roles, so tell the coordinator what you expect in your first message.')}</p>}</>}
        {step === STEPS && <div className="build">
          <div className="center"><Scene name={over ? 'party' : error ? 'oops' : 'plug'} width={over ? 170 : 220} /></div>
          {!over && <><div className="way" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((lines.length / total) * 100)} aria-label={t('Building your team')}><b style={{ width: `${Math.max(4, (lines.length / total) * 100)}%` }} /></div>
            <ul className="checklist rolling" aria-live="polite">{lines.slice(-4).map((x) => <li key={x} className="done"><i><Check size={13} strokeWidth={3} /></i><span>{x}</span></li>)}{error ? <li className="bad"><i><X size={13} strokeWidth={3} /></i><span title={t(error)}>{t(error)}</span></li> : <li className="busy" key="busy"><i><span className="loading" /></i><span>{t('Making copies and handing out keys')}</span></li>}</ul></>}
          {over && <><p className="lead center">{t('Open them, then write in #{name}. Claude Code may ask if you trust the repository: pick Yes with the arrows, then press Enter. Once is enough for all of them.', { name: named[0].name })}</p>
            <div className="people">{agentsOf(s).filter((h) => isMine(h.owner) && crew.includes(h.id)).map((h) => { const local = me!.harnesses.find((x) => x.id === h.id), state = moodOf(h.id).state; return <div key={h.id}><Logo kind={h.config.kind} size={32} /><span>{h.config.name}<small title={local?.dir ?? undefined}>{channelsOf(s).filter((c) => !c.agents && h.config.channels?.includes(c.id)).map((c) => '#' + c.name).join(', ')}</small></span>{state !== 'offline' ? <span className="muted here"><Dot state={state} /> {t('Here')}</span> : waking[h.id] ? <span className="muted here">{t('On its way')}</span> : <WakeButton id={h.id} kind={h.config.kind} small inline />}</div> })}</div>
            {doors.length > 1 && <Button kind="big" run={openAll}><Sun size={15} />{t('Open them all')}</Button>}</>}</div>}
      </div>
    </Dialog>
  )
}
