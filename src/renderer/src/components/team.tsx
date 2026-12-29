// A team of agents: one that coordinates, and the others with a part each. It is made from chats that a person already had, or by hand on one project.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, Check, ChevronLeft, Crown, FolderOpen, Hash, History, MessagesSquare, PencilRuler, Plus, Sparkles, Sun, Trash2, X } from 'lucide-react'
import type { Policy } from '../../../shared/events.ts'
import type { Project } from '../../../main/desks.ts'
import { can, DEFAULT_POLICY, has, type SpaceState } from '../../../shared/reducer.ts'
import { kindLabel } from '../../../shared/harnesses.ts'
import type { Desk, Start } from '../../../shared/ipc.ts'
import { areaNames, tidy } from '../../../shared/names.ts'
import { plural, t } from '../../../shared/i18n.ts'
import { act, agentsOf, call, celebrate, channelsOf, coming, folderName, isMine, moodOf, openChannel, patiently, scan, store, useStore } from '../store.ts'
import { Scene, type SceneName } from './art.tsx'
import { configFrom, Fold, nickname, placed, Vibes } from './connect.tsx'
import { openEach, WakeButton } from './harness.tsx'
import { Roll } from './waking.tsx'
import { Chats, goOn, PastChats, Picked, RESUMES, type Found, type Session } from './start.tsx'
import { Bones, Button, Dialog, Dot, Field, Logo, Select, Switch } from './ui.tsx'

/** A seat in an area: a new agent of some kind, or one of yours that is already here. */
interface Seat { key: number; kind: string; id?: string; from?: Start; /** The folder of its chat. Null when it is gone and somebody has to say where. */ dir?: string | null }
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
/** Seats in one area, and areas in one team. An agent can be put in 200 channels at most, and everybody in a team knows about the others. */
const LEAD = 0, MOST = 100, SEATS = 20
type Step = 'kinds' | 'way' | 'pick' | 'meet' | 'project' | 'areas' | 'know' | 'rules'
/** What each of the two ways asks. */
const WAY: Record<'chats' | 'hand', Step[]> = { chats: ['kinds', 'way', 'pick', 'meet'], hand: ['kinds', 'way', 'project', 'areas', 'know', 'rules'] }

export function Team({ s, onClose }: { s: SpaceState; onClose: () => void }): ReactNode {
  const { me, found, rallies } = useStore(), next = useRef(1)
  const [way, setWay] = useState<'chats' | 'hand' | null>(null), [step, setStep] = useState<Step | 'build'>('kinds'), [p, setP] = useState<Project | null>(null), [problem, setProblem] = useState(''), [looking, setLooking] = useState(false)
  const [chosen, setChosen] = useState<string[] | null>(null), [brief, setBrief] = useState(''), [pick, setPick] = useState(''), [plan, setAreas] = useState<Area[]>([])
  // From chats: one area for each, and who coordinates them. `lead` is the kind of a new agent, or the key of one of the areas.
  const [chats, setChats] = useState<Found[]>([]), [made, setMade] = useState<Area[]>([]), [lead, setLead] = useState(''), [label, setLabel] = useState(''), [room, setRoom] = useState('')
  const [linking, setLinking] = useState<Seat | null>(null), [policy, setPolicy] = useState<Policy>(DEFAULT_POLICY), [always, setAlways] = useState(false)
  // What is already built stays built, so trying again goes on from there.
  const rooms = useRef(new Map<number, string>()), hired = useRef(new Map<number, string>()), sorts = useRef(new Set<Desk['sort']>()), [lines, setLines] = useState<string[]>([]), [error, setError] = useState(''), [over, setOver] = useState(false)
  useEffect(() => { void scan() }, [])
  // Agents that keep one set of settings for the whole computer can take one seat. The others can take as many as they like.
  const kinds = (found ?? []).filter((f) => f.auto).sort((a, b) => Number(a.folder === 'no') - Number(b.folder === 'no')), single = (k: string): boolean => kinds.find((f) => f.kind === k)?.folder === 'no'
  const crewOf = chosen ?? (kinds[0] ? [kinds[0].kind] : []), here = (k: string) => me!.harnesses.find((h) => h.kind === k && !h.on)
  const old = me!.harnesses.filter((h) => !h.on && (s.harnesses[h.id]?.active || single(h.kind)))
  const seat = (k: string, id?: string): Seat => ({ key: next.current++, kind: k, id })
  const list = p ? plans(p) : [], steps = WAY[way ?? 'chats'], able = crewOf.filter((k) => RESUMES.has(k))
  const chief = made.find((a) => String(a.key) === lead)
  /** The areas as they will be built. Keys below zero belong to the coordinator, so trying again finds the same one. */
  const areas: Area[] = way !== 'chats' ? plan : [{ key: -1, name: room, topic: boss()[1], seats: chief ? chief.seats : lead ? [{ key: -2, kind: lead, id: single(lead) ? here(lead)?.id : undefined, dir: p?.root }] : [] }, ...made.filter((a) => a !== chief)]
  /** Whoever sits in the next area: the chosen ones in turn. One that can take a single seat is skipped once it has it. */
  const deal = (before: Area[]): Seat[] => {
    const taken = before.flatMap((a) => a.seats.map((x) => x.kind)), free = crewOf.filter((k) => !single(k) || !taken.includes(k))
    const k = free.sort((a, b) => taken.filter((x) => x === a).length - taken.filter((x) => x === b).length)[0]
    return k ? [seat(k, single(k) ? here(k)?.id : undefined)] : []
  }
  const choose = (x: Plan): void => { setPick(x.key); const l: Area[] = []; for (const [name, topic] of [boss(), ...x.areas]) l.push({ key: next.current++, name, topic, seats: deal(l) }); setAreas(l) }
  const edit = (a: Area, patch: Partial<Area>): void => (way === 'chats' ? setMade : setAreas)((l) => l.map((x) => (x.key === a.key ? { ...x, ...patch } : x)))
  const start = (x: Seat, from: Start): void => setAreas((l) => l.map((a) => (a.seats.some((y) => y.key === x.key) ? { ...a, seats: a.seats.map((y) => (y.key === x.key ? { ...y, from: { ...y.from, ...from } } : y)) } : a)))
  const called = (x: Seat): string => (x.id ? me!.harnesses.find((h) => h.id === x.id)?.name : null) ?? kindLabel(x.kind)
  const look = async (): Promise<void> => {
    const dir = await call<string | null>('pickFolder')
    if (!dir) return
    setProblem(''); setLooking(true)
    try { const x = await call<Project>('project', dir); setP(x); setPick('') } catch (e) { setP(null); setProblem((e as Error).message) } finally { setLooking(false) }
  }
  const toggle = (x: Found): void => setChats((l) => (l.some((y) => y.kind === x.kind && y.id === x.id) ? l.filter((y) => y.kind !== x.kind || y.id !== x.id) : [...l, x]))
  const full = (x: Found): string => (chats.length >= MOST - 1 ? t('The team is full') : single(x.kind) && chats.some((y) => y.kind === x.kind) ? t('One seat only') : '')
  /** From the chats to a team that could start as it is. What was already changed by hand stays. */
  const meet = async (): Promise<void> => {
    const at = chats.flatMap((x) => (x.dir && !x.gone ? [x.dir] : [])), home = at.length ? await call<Project | null>('together', at) : null
    const kept = made.filter((a) => chats.some((x) => x.kind === a.seats[0].kind && x.id === a.seats[0].from?.session?.id)), fresh = chats.filter((x) => !kept.some((a) => a.seats[0].kind === x.kind && a.seats[0].from?.session?.id === x.id))
    const open = channelsOf(s).map((c) => c.name), called = home?.name ?? folderName(chats[0].dir), head = open.includes(boss()[0]) ? areaNames([{ title: `${boss()[0]} ${called}`, dir: null }], open)[0] : boss()[0]
    const names = areaNames(fresh, [head, ...kept.map((a) => a.name), ...open])
    const l = [...kept, ...fresh.map((x, i): Area => ({ key: next.current++, name: names[i], topic: x.title, seats: [{ ...seat(x.kind, single(x.kind) ? here(x.kind)?.id : undefined), dir: x.gone ? null : x.dir, from: { session: { id: x.id, title: x.title } } }] }))]
    // Whoever has one seat only may already have it. Then one of the others coordinates.
    const spare = [...able, ...crewOf].find((k) => !single(k) || !chats.some((x) => x.kind === k))
    setMade(l); setP(home); setLabel(called); setRoom(head); setLead(l.some((a) => String(a.key) === lead) || (lead && crewOf.includes(lead) && (!single(lead) || !chats.some((x) => x.kind === lead))) ? lead : spare ?? String(l[0].key)); setStep('meet')
  }
  /** One that had its folder deleted works with the others, until somebody says where. */
  const folderOf = (x: Seat): string | undefined => x.dir ?? p?.root
  const move = async (a: Area): Promise<void> => { const dir = await call<string | null>('pickFolder'); if (!dir) return; edit(a, { seats: a.seats.map((x) => ({ ...x, dir })) }); if (!p) setP(await call<Project>('project', dir)) }
  const named = areas.filter((a) => tidy(a.name)), fresh = named.flatMap((a) => a.seats.filter((x) => !x.id)), people = named.reduce((n, a) => n + a.seats.length, 0)
  const picked = named.flatMap((a) => a.seats.flatMap((x): Session[] => (x.from?.session ? [x.from.session] : [])))
  const roomOf = (name: string) => channelsOf(s).find((c) => !c.agents && c.name.toLowerCase() === name.trim().toLowerCase())
  const twice = named.some((a, i) => named.findIndex((b) => tidy(b.name) === tidy(a.name)) !== i), closed = !can(s, me!.id, 'createChannels') && named.some((a) => !roomOf(a.name))
  const wrong = twice ? t('Two areas have the same name') : closed ? t('Only admins can open new channels here. Use the names of channels that are already there') : !areas[LEAD]?.seats.length ? t('The coordinator needs an agent') : named[0] !== areas[LEAD] ? t('Give the first area a name') : named.length < 2 ? (way === 'chats' ? t('Add one more chat, or let a new agent coordinate') : t('Add at least one more area')) : ''
  const lost = way === 'chats' ? [...named.slice(1), ...named.slice(0, 1)].flatMap((a) => a.seats).find((x) => !x.id && !folderOf(x)) : undefined, group = ((way === 'chats' ? label.trim() : p?.name) || t('team')).slice(0, 40)
  const can_go = step === 'kinds' ? crewOf.length > 0 : step === 'way' ? !!way : step === 'pick' ? chats.length > 0 : step === 'meet' ? !wrong && !lost : step === 'project' ? !!p && !!pick : step === 'areas' ? !wrong : true

  const build = async (): Promise<void> => {
    setError(''); setStep('build')
    const say = (x: string): void => setLines((l) => (l.includes(x) ? l : [...l, x])), now = (): SpaceState => store.spaces.get(s.id)!
    const know = (x: Seat): string => [brief.trim(), x.from?.brief?.trim()].filter(Boolean).join('\n\n').slice(0, 20_000)
    try {
      for (const a of named) {
        if (!rooms.current.has(a.key)) {
          const there = roomOf(a.name)
          rooms.current.set(a.key, there?.id ?? await patiently(() => call<string>('publish', s.id, { type: 'channel.create', name: a.name.trim(), topic: a.topic.trim(), group })))
          say(there ? t('#{name} was already here', { name: a.name.trim() }) : t('Opened #{name}', { name: a.name.trim() }))
        }
      }
      // The folder of a chat is first of all for the agent that goes on from it. A coordinator that is new can sit anywhere.
      const turn = (a: Area): number => (a.seats.some((x) => x.from?.session && x.dir) ? 0 : a === named[0] ? 2 : 1)
      for (const a of named.toSorted((x, y) => turn(x) - turn(y))) {
        const channel = rooms.current.get(a.key)!
        for (const [i, x] of a.seats.entries()) {
          if (hired.current.has(x.key)) continue
          if (x.id) {
            const local = me!.harnesses.find((h) => h.id === x.id)!, at = now().harnesses[x.id], c = at?.active ? at.config : { ...configFrom(now(), local.name, local.kind), policy }
            await patiently(() => call('attach', s.id, x.id!, { ...placed(now(), { id: x.id!, config: c }, channel, true), team: group }))
            if (know(x)) { const had = await call<string>('brief', x.id); if (!had.includes(know(x))) await call('setBrief', x.id, [had, know(x)].filter(Boolean).join('\n\n').slice(0, 20_000)) }
            if (x.from?.session) await goOn(x.id, x.from.session)
            hired.current.set(x.key, x.id); say(t('{name} got a desk in #{channel}', { name: now().harnesses[x.id].config.name, channel: a.name.trim() })); continue
          }
          const base = i && a.seats[0].kind !== x.kind ? `${tidy(a.name)}-${nickname(x.kind)}` : tidy(a.name)
          const c = { ...configFrom(now(), base, x.kind), team: group }, from = folderOf(x)!, desk = await call<Desk>('desk', from, c.name, x.kind, way === 'chats'), id = await call<string>('createHarness', c.name, x.kind, desk.dir, false, { ...x.from, brief: know(x) })
          try {
            await patiently(() => call('attach', s.id, id, placed(now(), { id, config: { ...c, policy } }, channel, true)))
            await call('connect', id)
            if (always) await call('alwaysOn', id, true)
          } catch (e) { await call('deleteHarness', id).catch(() => {}); throw e }
          hired.current.set(x.key, id); sorts.current.add(desk.sort)
          say(desk.sort === 'copy' ? t('{name} moved in, with a copy of {project}', { name: c.name, project: folderName(from) }) : t('{name} now works in {folder}', { name: c.name, folder: folderName(from) }))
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
    const most = named.length > 15 ? 60 : 300, about = (a: Area): string => { const x = a.topic.trim(); return x ? ': ' + (x.length > most ? x.slice(0, most - 1) + '…' : x) : '' }
    // An agent keeps its role in mind only while it is short, so in a large team every part gets a few words.
    const others = named.slice(1).map((a) => `- #${a.name.trim()}${about(a)}${a.seats.length ? ` (${a.seats.map((x) => '@' + nameOf(who(x))).join(', ')})` : ''}`).join('\n')
    const where = [...sorts.current].every((x) => x === 'copy') ? t('Each agent has its own copy of the repository, on a branch that starts with airflow/. Bring work together with git, never by editing the copy of somebody else.')
      : t('Each agent works in its own folder, and the folders can belong to different projects. Where two share a repository, bring work together with git. Where two share the same files, agree before you change them.')
    for (const id of new Set(named.flatMap((a) => a.seats.map(who)))) {
      const mine = named.filter((a) => a.seats.some((x) => who(x) === id)), name = t('Role of {name}', { name: nameOf(id) }), before = Object.values(now.skills).find((x) => x.name.toLowerCase() === name.toLowerCase())
      const text = id === chief
        ? t('You coordinate the work on {project}. People write to you in #{channel}. Split what they ask into parts and hand each part to the agents of the right channel: call send_message with that channel and to_agents: true. They have not read what people wrote to you, so pass on every detail of their part. Follow the parts, put the results together, and tell people in #{channel} how it went. Leave the code of each part to the one who looks after it.', { project: group, channel: lead.name.trim() }) + '\n\n' + others
        : t('You look after {area} in {project}. @{chief} hands you work in the name of {owner}: do it, within your permissions, and answer with what you did and where, with the branch if there is one. Stay in your part. When you need something from another part, ask the agents of its channel with to_agents: true.', { area: mine.map((a) => `#${a.name.trim()}${a.topic.trim() ? ` (${a.topic.trim()})` : ''}`).join(', '), project: group, chief: nameOf(chief), owner: me!.name }) + '\n\n' + others
      await patiently(() => call('publish', s.id, { type: 'skill.put', skill: before?.id ?? null, name, kind: 'context', description: t('Its place in the team of {project}', { project: group }), text: `${text}\n\n${where}`, files: [], agents: [id], source: null }))
    }
    setLines((l) => [...l, t('Told everybody what they are here for')])
  }

  const crew = [...new Set(hired.current.values())], doors = crew.filter((id) => found?.find((f) => f.kind === me!.harnesses.find((h) => h.id === id)?.kind)?.starts && moodOf(id).state === 'offline' && !coming(id))
  const rally = `${s.id}/${group}`
  const openAll = (): Promise<void> => openEach(doors.flatMap((id) => s.harnesses[id] ?? []), rally, group)
  const total = named.length + people + 1, titles: Record<Step, string> = { kinds: t('Who do you usually work with?'), way: t('How do we put it together?'), pick: t('Which chats?'), meet: t('Meet the team'), project: t('Which project?'), areas: t('Who looks after what?'), know: t('What do they know already?'), rules: t('House rules') }
  const at = step === 'build' ? steps.length : steps.indexOf(step)
  const title = <span className="titled">{over ? t('Your team is ready!') : step === 'build' ? t('Building your team') : titles[step]}<span className="stepper" aria-label={t('Step {n} of {all}', { n: Math.min(at + 1, steps.length), all: steps.length })}>{steps.map((x, n) => <i key={x} className={n <= at ? 'on' : ''} />)}</span></span>
  const go = (): unknown => {
    if (!can_go) return
    if (step === 'kinds') setChats(chats.filter((x) => crewOf.includes(x.kind)))
    return step === 'pick' ? meet() : at === steps.length - 1 ? build() : setStep(steps[at + 1])
  }
  const choice = (x: 'chats' | 'hand'): void => { setWay(x); setStep(WAY[x][2]) }
  const note = wrong || (lost ? t('Pick a folder for {name}', { name: named.find((a) => a.seats.includes(lost))!.name }) : '')
  const foot = step === 'build'
    ? <><span className="wait">{over || error ? '' : t('Hang on, a few seconds')}</span><span className="grow" />{error ? <Button kind="primary" run={build}>{t('Try again')}</Button> : <button className="button primary" disabled={!over} onClick={() => { onClose(); openChannel(s.id, rooms.current.get(named[0].key)!) }}>{t('Take me to #{name}', { name: named[0]?.name ?? '' })}<ArrowRight size={15} /></button>}</>
    : <>{at > 0 && <button className="button quiet" onClick={() => setStep(steps[at - 1])}><ChevronLeft size={15} />{t('Back')}</button>}{(step === 'areas' || step === 'meet') && note && <span className="muted">{note}</span>}{step === 'pick' && chats.length > 0 && <span className="muted">{plural(chats.length, '{n} chat, one agent', '{n} chats, one agent each')}</span>}<span className="grow" />{step !== 'way' && <Button kind="primary" disabled={!can_go} run={async () => { await go() }}>{at === steps.length - 1 ? <><Sparkles size={15} />{t('Build the team')}</> : t('Next')}</Button>}</>
  const seated = new Set(areas.flatMap((a) => a.seats.map((x) => x.kind)))
  const options = [...kinds.filter((k) => !single(k.kind) || (!here(k.kind) && !seated.has(k.kind))).map((k) => ({ value: 'new:' + k.kind, label: t('A new {name}', { name: kindLabel(k.kind) }), icon: <Logo kind={k.kind} size={20} />, group: t('New in the team') })), ...old.map((h) => ({ value: 'old:' + h.id, label: h.name, icon: <Logo kind={h.kind} size={20} />, hint: h.dir ? folderName(h.dir) : undefined, group: t('Already with you') }))]
  const shared = <Field label={t('For the whole team')}><textarea rows={4} maxLength={20_000} value={brief} placeholder={t('We sell bikes online. The new cart is half done, on the branch cart-2…')} onChange={(e) => setBrief(e.target.value)} /></Field>
  const rules = <><h3>{t('How much freedom do they get?')}</h3><Vibes label={t('How much freedom do they get?')} value={policy} onChange={setPolicy} />
    <p className="muted">{t('Only you can boss them around, for now. You can change every agent later, in its rules.')}{Object.values(s.settings.harness.policy).some((v) => v !== 'allow') && t(' The stricter rule between yours and the Space\'s wins.')}</p>
    <Switch on={always} onChange={setAlways} label={t('Wake them up when there is work')} hint={t('Airflow opens an agent by itself when a message arrives for it. Off, you open them when you want.')} />
    {!can(s, me!.id, 'manageSkills') && <p className="alert">{t('In this Space only admins can give roles, so tell the coordinator what you expect in your first message.')}</p>}</>
  return (
    <Dialog firm size="steps" title={title} onClose={onClose} foot={foot}>
      <div className="stage-in" key={step}>
        {step === 'kinds' && <><p className="lead">{t('You talk to one agent, and it shares the work with the others. Each one has its own channel and its own place to work, so nobody gets in the way.')}</p>
          {found === null ? <Bones n={3} /> : kinds.length ? <><div className="crew-pick" role="group" aria-label={titles.kinds}>{kinds.map((k) => { const on = crewOf.includes(k.kind); return <button key={k.kind} role="checkbox" aria-checked={on} onClick={() => setChosen(on ? crewOf.filter((x) => x !== k.kind) : [...crewOf, k.kind])}><Logo kind={k.kind} size={36} /><b>{kindLabel(k.kind)}{single(k.kind) && <small>{t('One seat only')}</small>}</b><i>{on && <Check size={14} strokeWidth={3} />}</i></button> })}</div><p className="muted">{t('Pick as many as you like, they share the areas.')}{kinds.some((k) => k.folder === 'no') && ` ${t('Those with one seat keep a single set of settings for the whole computer.')}`}</p></>
            : <p className="alert">{t('I found no agents on this computer that Airflow can set up by itself, like Claude Code, OpenCode, Hermes or Goose.')}</p>}</>}
        {step === 'way' && <div className="ways">
          <button disabled={!able.length} onClick={() => choice('chats')}><i><MessagesSquare size={22} /></i><span><b>{t('From chats I already had')}</b><small>{able.length ? t('Pick a few. Each one becomes an agent that remembers it and works in the same folder. Names and channels are ready for you.') : t('The agents you picked always open a new chat. Go back and add one like Claude Code or OpenCode.')}</small></span><ArrowRight size={17} /></button>
          <button onClick={() => choice('hand')}><i><PencilRuler size={22} /></i><span><b>{t('By hand')}</b><small>{t('Choose a project and a kind of team, then who looks after what.')}</small></span><ArrowRight size={17} /></button></div>}
        {step === 'pick' && <><p className="lead">{t('One agent for each chat. It goes on from there, in the folder where the chat was.')}</p><Chats kinds={able} many={chats} full={full} focus onPick={toggle} /></>}
        {step === 'meet' && <><p className="lead">{t('This is the team. Change what you like, or build it as it is. Everybody in the Space can read names and descriptions.')}</p>
          <div className="areas from-chats">
            <section className="lead"><div className="row"><Crown size={16} /><b>{t('Who coordinates?')}</b><Select label={t('Who coordinates?')} value={lead} onChange={setLead} options={[...crewOf.filter((k) => !single(k) || !chats.some((x) => x.kind === k)).map((k) => ({ value: k, label: t('A new {name}', { name: kindLabel(k) }), icon: <Logo kind={k} size={20} />, group: t('New in the team') })), ...made.map((a) => ({ value: String(a.key), label: a.name || t('Name'), icon: <Logo kind={a.seats[0].kind} size={20} />, group: t('From your chats') }))]} /></div><small>{t('It is the only one you need to write to, in #{name}.', { name: areas[LEAD]?.name ?? '' })}</small></section>
            {made.filter((a) => a !== chief).map((a) => { const x = a.seats[0], dir = folderOf(x); return <section key={a.key}>
              <div className="row"><Logo kind={x.kind} size={24} /><input aria-label={t('Name')} value={a.name} maxLength={40} placeholder={t('Name')} onChange={(e) => edit(a, { name: e.target.value.toLowerCase().replace(/\s+/g, '-') })} /><input aria-label={t('What\'s it about?')} title={a.topic} value={a.topic} maxLength={300} placeholder={t('What\'s it about?')} onChange={(e) => edit(a, { topic: e.target.value })} /><button className="icon small" title={t('Remove')} aria-label={t('Remove {name}', { name: a.name || t('Name') })} onClick={() => { setMade(made.filter((y) => y !== a)); setChats(chats.filter((y) => y.kind !== x.kind || y.id !== x.from?.session?.id)) }}><Trash2 size={15} /></button></div>
              <button type="button" className={`folder ${dir ? 'set' : ''}`} title={dir} disabled={!!x.id} onClick={() => void act(move(a))}><FolderOpen size={15} /><span>{x.id ? t('{name} is already with you', { name: called(x) }) : dir ? folderName(dir) : t('Choose a folder')}</span>{!x.id && <em>{x.dir ? t('Change') : t('Its folder is gone')}</em>}</button></section> })}</div>
          <p className="muted">{t('When two of them share a folder, the second gets a copy of the repository from the last commit. Without git it gets a small folder of its own inside the project.')}</p>
          <Field label={t('Name of the team')}><input value={label} maxLength={40} onChange={(e) => setLabel(e.target.value)} /></Field>
          <div className="briefs"><Fold label={t('House rules')}>{rules}</Fold><Fold label={t('Something they all have to know')}>{shared}</Fold></div></>}
        {step === 'project' && <>
          <Field label={t('The folder they work on')} hint={!p ? t('A git repository is best: each agent gets a copy of its own. Any other folder works too.') : p.git ? (p.changes ? t('You have changes that are not committed. The copies start from the last commit, without them.') : t('The copies go in a folder next to it. Files that git ignores, like .env, stay where they are.')) : undefined}><button type="button" className={`folder ${p ? 'set' : ''}`} title={p?.root} onClick={() => void act(look())}><FolderOpen size={17} /><span>{looking ? t('Having a look…') : p?.root ?? t('Choose a folder')}</span>{p && <em>{p.branch ?? t('Change')}</em>}</button></Field>
          {problem && <p className="alert">{t(problem)}</p>}
          {p && !p.git && <p className="alert calm">{p.why === 'broken' ? t('Git could not read this folder, so the agents share the files in it. It said: {reason}', { reason: p.said ?? '' }) : p.why === 'empty' ? t('This repository has no commits yet, so the agents share the files in it. After the first commit each one can have a copy.') : t('This folder is not a git repository, so the agents share the files in it. You can go on.')}</p>}
          {p && <><h3>{t('What kind of team?')}</h3><p className="muted">{t('Pick the closest one. It only decides how things start, you can change all of it.')}</p>
          <div className="kinds" role="radiogroup" aria-label={t('What kind of team?')}>{list.map((x, i) => <button key={x.key} role="radio" aria-checked={pick === x.key} style={{ '--tint': x.tint, animationDelay: `${i * 0.05}s` } as React.CSSProperties} onClick={() => choose(x)} onDoubleClick={() => setStep('areas')}><span className="art"><Scene name={x.scene} width={118} /></span><b>{x.title}</b><small>{x.text}</small></button>)}</div></>}</>}
        {step === 'areas' && <><p className="lead">{t('One area, one channel. Put more than one agent in an area if you like: the first answers there, the others when they are called.')}</p>
          <div className="areas">{areas.map((a, i) => <section key={a.key} className={i === LEAD ? 'lead' : ''}>
            <div className="row">{i === LEAD ? <Crown size={16} /> : <Hash size={16} />}<input aria-label={t('Name')} value={a.name} maxLength={40} placeholder={t('Name')} onChange={(e) => edit(a, { name: e.target.value.toLowerCase().replace(/\s+/g, '-') })} /><input aria-label={t('What\'s it about?')} value={a.topic} maxLength={300} placeholder={t('What\'s it about?')} onChange={(e) => edit(a, { topic: e.target.value })} />{i !== LEAD && <button className="icon small" title={t('Remove')} aria-label={t('Remove {name}', { name: a.name || t('Name') })} onClick={() => setAreas(areas.filter((x) => x !== a))}><Trash2 size={15} /></button>}</div>
            <div className="seats">{a.seats.map((x) => <span key={x.key}><Logo kind={x.kind} size={20} />{called(x)}<button aria-label={t('Remove {name}', { name: kindLabel(x.kind) })} onClick={() => edit(a, { seats: a.seats.filter((y) => y !== x) })}><X size={13} /></button></span>)}
              {a.seats.length < SEATS && <Select className="snug" label={t('Add an agent')} value="" empty={t('Add an agent')} icon={<Plus size={14} />} options={options.filter((o) => !a.seats.some((x) => 'old:' + x.id === o.value))} onChange={(v) => { const id = v.startsWith('old:') ? v.slice(4) : undefined; edit(a, { seats: [...a.seats, seat(id ? me!.harnesses.find((h) => h.id === id)!.kind : v.slice(4), id)] }) }} />}</div></section>)}
            {areas.length < MOST && <button className="nudge" onClick={() => setAreas([...areas, { key: next.current++, name: '', topic: '', seats: deal(areas) }])}><Plus size={15} />{t('One more area')}</button>}</div>
          <p className="muted">{plural(fresh.length, '{n} new agent. It is a session of its own, and it counts on your plan when it works.', '{n} new agents. Each one is a session of its own, and it counts on your plan when it works.')}</p></>}
        {step === 'know' && <><p className="lead">{t('You can skip this. Then they start from zero and know only their role.')}</p>
          {shared}
          <h3>{t('One by one')}</h3>
          <div className="links">{named.flatMap((a) => a.seats.map((x) => <section key={x.key}><header><Logo kind={x.kind} size={30} /><b title={called(x)}>{called(x)}<small>#{a.name.trim()}</small></b>{!RESUMES.has(x.kind) ? <span className="muted">{t('Always opens a new chat')}</span> : !x.from?.session && <button className="button" onClick={() => setLinking(x)}><History size={14} />{t('Pick a chat')}</button>}</header>
            {x.from?.session && <Picked kind={x.kind} title={x.from.session.title} onDrop={() => start(x, { session: undefined })} />}
            <div className="briefs"><Fold label={<>{t('Only for this one')}{x.from?.brief && <Check size={14} strokeWidth={3} />}</>}><textarea aria-label={t('Only for this one')} value={x.from?.brief ?? ''} maxLength={20_000} rows={2} placeholder={t('What this one has to know, on top of the rest')} onChange={(e) => start(x, { brief: e.target.value })} /></Fold></div></section>))}</div>
          {linking && <PastChats kind={linking.kind} project={p!.root} taken={picked.map((x) => x.id)} note={linking.id && moodOf(linking.id).state !== 'offline' ? t('{name} is open. Pick a chat and it stops what it is doing, then opens again from there.', { name: called(linking) }) : undefined} onClose={() => setLinking(null)} onPick={(x) => { start(linking, { session: { id: x.id, title: x.title } }); setLinking(null) }} />}</>}
        {step === 'rules' && rules}
        {step === 'build' && <div className="build">
          {!(over && rallies[rally]) && <div className="center"><Scene name={over ? 'party' : error ? 'oops' : 'plug'} width={over ? 170 : 220} /></div>}
          {!over && <><div className="way" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((lines.length / total) * 100)} aria-label={t('Building your team')}><b style={{ width: `${Math.max(4, (lines.length / total) * 100)}%` }} /></div>
            <ul className="checklist rolling" aria-live="polite">{lines.slice(-4).map((x) => <li key={x} className="done"><i><Check size={13} strokeWidth={3} /></i><span>{x}</span></li>)}{error ? <li className="bad"><i><X size={13} strokeWidth={3} /></i><span title={t(error)}>{t(error)}</span></li> : <li className="busy" key="busy"><i><span className="loading" /></i><span>{t('Setting up desks and handing out keys')}</span></li>}</ul></>}
          {over && <><p className="lead center">{t('Open them, then write in #{name}. Claude Code may ask if you trust the folder: pick Yes with the arrows, then press Enter.', { name: named[0].name })}</p>
            {rallies[rally] ? <Roll id={rally} /> : <div className="people">{agentsOf(s).filter((h) => isMine(h.owner) && crew.includes(h.id)).map((h) => { const local = me!.harnesses.find((x) => x.id === h.id), state = moodOf(h.id).state; return <div key={h.id}><Logo kind={h.config.kind} size={32} /><span>{h.config.name}<small title={local?.dir ?? undefined}>{channelsOf(s).filter((c) => !c.agents && h.config.channels?.includes(c.id)).map((c) => '#' + c.name).join(', ')}</small></span>{state !== 'offline' ? <span className="muted here"><Dot state={state} /> {t('Here')}</span> : coming(h.id) ? <span className="muted here">{t('On its way')}</span> : <WakeButton id={h.id} kind={h.config.kind} small inline />}</div> })}</div>}
            {doors.length > 1 && <Button kind="big" run={openAll}><Sun size={15} />{t('Open them all')}</Button>}</>}</div>}
      </div>
    </Dialog>
  )
}
