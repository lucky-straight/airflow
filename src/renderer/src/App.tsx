import { Fragment, lazy, Suspense, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { AtSign, Bell as BellIcon, BookOpen, Bot, ChevronDown, ChevronLeft, Files as FilesIcon, FolderGit2, FolderPlus, Hash, Inbox, KanbanSquare, Link2, Lock, MessageCircle, Pencil, ScrollText, Plug, Plus, Search, Settings, UserPlus, Users, Vote, WandSparkles } from 'lucide-react'
import { activeMembers, atLeast, can, has, type SpaceState } from '../../shared/reducer.ts'
import { t } from '../../shared/i18n.ts'
import { act, agentsOf, ago, call, changed, channelsOf, columnOf, conversations, cooks, go, goBack, groupsOf, homeOf, isMine, isRequest, levelOf, liveOf, moodOf, moveChannel, nameIn, narrow, needsMe, openChannel, openRooms, orderSpaces, peerOf, pref, publish, roomOf, scan, sectionsOf, setPref, show, spaceName, store, spacesOf, squadOf, teamOf, unread, useStore, type Conversation } from './store.ts'
import { AppMark, Around, Avatar, Bones, Button, CopyLine, Dialog, Dot, Edge, Empty, Face, Field, InApp, Logo, moved, ROLE, Switch, TeamMark } from './components/ui.tsx'
import { Crew, Scene } from './components/art.tsx'
import { Jump } from './components/jump.tsx'
import { UpdateCard } from './components/update.tsx'
import { Cards } from './components/cards.tsx'
import { Quests } from './components/quests.tsx'
import { Chat } from './components/chat.tsx'
import { AgentWindow, openAgent } from './components/agent.tsx'
import { Diff, MyHarnesses, SpaceHarnesses, TeamUp } from './components/harness.tsx'
import { Viewer } from './components/viewer.tsx'
import { Dock } from './components/dock.tsx'
import { RollWindow, WakeWindow } from './components/waking.tsx'
import { FreedomWindow } from './components/connect.tsx'
import { gist } from '../../shared/gif.ts'
import { ringing } from './notices.ts'
import type { Access } from '../../shared/events.ts'
import { AccessEditor, ChannelWindow, GroupPick, GroupWindow, openPerson, PersonWindow } from './components/people.tsx'

// Everything that is not on screen at the start is loaded when it is needed, or when the window has nothing else to do.
// React's own lazy() shows a placeholder for a moment even when the code is already here, and that felt like a stutter.
const loads: (() => Promise<unknown>)[] = []
function later<P extends object>(load: () => Promise<ComponentType<P>>, meanwhile: ReactNode = null): ComponentType<P> {
  let Ready: ComponentType<P> | null = null, going: Promise<unknown> | null = null
  const get = (): Promise<unknown> => (going ??= load().then((c) => { Ready = c }))
  loads.push(get)
  return function Later(props: P) {
    const [, tick] = useState(0)
    useEffect(() => { if (!Ready) void get().then(() => tick(1)) }, [])
    return Ready ? <Ready {...props} /> : meanwhile
  }
}
const Bell = later(() => import('./components/bell.tsx').then((m) => m.Bell))
const Board = later(() => import('./components/board.tsx').then((m) => m.Board), <Bones as="page" />)
const Repos = later(() => import('./components/repos.tsx').then((m) => m.Repos), <Bones as="page" />)
const Polls = later(() => import('./components/library.tsx').then((m) => m.Polls), <Bones as="page" />)
const Files = later(() => import('./components/library.tsx').then((m) => m.Files), <Bones as="page" />)
const Wiki = later(() => import('./components/wiki.tsx').then((m) => m.Wiki), <Bones as="page" />)
const Skills = later(() => import('./components/skills.tsx').then((m) => m.Skills), <Bones as="page" />)
const Log = later(() => import('./components/library.tsx').then((m) => m.Log), <Bones as="page" />)
const AppSettings = later(() => import('./components/settings.tsx').then((m) => m.AppSettings))
const SpaceSettings = later(() => import('./components/settings.tsx').then((m) => m.SpaceSettings))
const Invite = later(() => import('./components/settings.tsx').then((m) => m.Invite))
const Newcomer = later(() => import('./components/newcomer.tsx').then((m) => m.Newcomer))
const Team = later(() => import('./components/team.tsx').then((m) => m.Team))
const Connect = later(() => import('./components/connect.tsx').then((m) => m.Connect))
const NewSpace = later(() => import('./components/newspace.tsx').then((m) => m.NewSpace))
const Welcome = lazy(() => import('./components/welcome.tsx').then((m) => ({ default: m.Welcome })))
const FirstAgent = lazy(() => import('./components/welcome.tsx').then((m) => ({ default: m.FirstAgent })))
const SignUp = lazy(() => import('./components/account.tsx').then((m) => ({ default: m.SignUp })))
const AskWindow = later(() => import('./components/account.tsx').then((m) => m.AskWindow))
const Tour = lazy(() => import('./components/welcome.tsx').then((m) => ({ default: m.Tour })))

const Splash = (): ReactNode => <div className="full splash drag"><AppMark size={52} /></div>
/** The app before anything in it is known. Only for whoever was here already: a newcomer gets the welcome. */
const Shell = (): ReactNode => <div className="app shell"><nav className="rail drag" /><aside className="side"><header className="top" /><Bones n={9} /></aside><main><div className="page"><header className="top"><span className="bone" style={{ width: 140, height: 16 }} /></header><Bones as="chat" n={7} /></div></main></div>
type SpaceTab = 'look' | 'people'
export function App(): ReactNode {
  const { ready, me, toast, link, view, connect, team: squad, add, building, waker, rally, free, settings, tour, fresh, jump, bell, spaces, viewer, diff, agent, person, room, nav } = useStore()
  const [invite, setInvite] = useState<string | null>(null), [team, setTeam] = useState<{ id: string; tab: SpaceTab } | null>(null)
  useEffect(() => { const d = document.documentElement.dataset; d.theme = me?.theme ?? 'system'; d.platform = me?.platform ?? (navigator.platform.startsWith('Mac') ? 'darwin' : '') }, [me?.theme, me?.platform])
  useEffect(() => { if (me) (window.requestIdleCallback ?? setTimeout)(() => { for (const l of loads) void l(); void scan() }, { timeout: 4000 }) }, [!!me])
  useEffect(() => {
    const key = (e: KeyboardEvent): void => { if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey) && store.me && !store.fresh && (store.jump || !document.querySelector('dialog[open], .tour'))) { e.preventDefault(); show({ jump: !store.jump }) } }
    // A file let go outside of a chat would open in the place of the whole app.
    const stray = (e: DragEvent): void => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault() }
    window.addEventListener('keydown', key); window.addEventListener('dragover', stray); window.addEventListener('drop', stray)
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('dragover', stray); window.removeEventListener('drop', stray) }
  }, [])
  const waiting = me ? conversations() : []
  const badge = waiting.reduce((n, c) => n + Math.max(c.unread, c.calls), 0)
  useEffect(() => { if (me) void call('badge', badge).catch(() => {}) }, [badge, !!me])
  // A new account starts in its own place, not in an empty inbox.
  const home = me ? homeOf() : undefined
  const [arrived, setArrived] = useState(false)
  useEffect(() => { if (home && !arrived) { setArrived(true); if (!narrow.matches && view.at === 'inbox' && !view.open && !home.messages.length) openChannel(home.id, null) } }, [!!home])
  useEffect(() => { if (me && !pref('been-here', false)) setPref('been-here', true) }, [!!me])
  if (!ready) return pref('been-here', false) ? <Shell /> : <Splash />
  if (!me || fresh) return <Suspense fallback={<Splash />}>{!me ? <Welcome /> : fresh === 'account' ? <SignUp /> : <FirstAgent />}<Toast t={toast} /></Suspense>
  const space = view.at === 'space' ? spaces.get(view.space) : undefined
  const talk = view.at === 'inbox' ? spaces.get(view.open?.space ?? '') : view.at === 'space' && view.tab === 'chat' ? space : undefined, at = talk?.kind === 'team' ? roomOf(talk, view.at === 'inbox' ? view.open!.channel : view.at === 'space' ? view.channel : null) : undefined
  const room0 = talk && at ? { s: talk, channel: at } : null
  const openInvite = (s: SpaceState): void => setInvite(s.id), openTeam = (s: SpaceState, tab: SpaceTab = 'look'): void => setTeam({ id: s.id, tab })
  const wide = columnOf('side')
  const quests = <Quests onInvite={openInvite} onPicture={(s) => openTeam(s)} />
  return (
    <div className={`app ${narrow.matches ? `phone ${nav ? 'at-lists' : 'at-page'}` : ''}`} style={{ '--side-w': `${wide.width}px` } as React.CSSProperties}>
      <Titlebar s={space} />
      <Rail waiting={waiting} />
      <aside className="side">
        {space ? <TeamSide key={space.id} s={space} onSettings={() => openTeam(space)} onInvite={() => openInvite(space)} /> : <HomeSide list={waiting} />}
        <UpdateCard />
        <UserBar />
        <Edge label={t('Width of the lists')} on=".app" name="--side-w" {...wide} />
      </aside>
      <main>{narrow.matches && !nav && <button className="icon backto" aria-label={t('Back')} title={t('Back')} onClick={goBack}><ChevronLeft size={22} /></button>}
        <Suspense fallback={<Bones as="page" />}>
          {space ? <SpaceView s={space} quests={quests} /> : view.at === 'harnesses' ? <MyHarnesses /> : <InboxView list={waiting} quests={quests} />}
        </Suspense>
      </main>
      <Dock s={room0?.s ?? null} channel={room0?.channel ?? null} />
      <Suspense>
        {settings && <AppSettings onClose={() => show({ settings: false })} />}
        {connect && <Connect key={'plug' + connect.kind} s={spaces.get(connect.space ?? '') ?? null} kind={connect.kind} onClose={() => show({ connect: null })} />}
        {team && spaces.has(team.id) && <SpaceSettings s={spaces.get(team.id)!} first={team.tab} onClose={() => setTeam(null)} />}
        {invite && spaces.has(invite) && <Invite s={spaces.get(invite)!} onClose={() => setInvite(null)} />}
        {squad && spaces.has(squad.space) && (squad.join !== undefined ? <Newcomer s={spaces.get(squad.space)!} team={squad.join} onClose={() => show({ team: null })} /> : <Team s={spaces.get(squad.space)!} onClose={() => show({ team: null })} />)}
        {building && <NewSpace onClose={() => show({ building: false })} />}
        {tour && <Tour last={t('Got it')} onDone={() => show({ tour: false })} />}
      </Suspense>
      {/* Each key starts with its own word: an agent can have two windows open, and two brothers with one key are drawn again and again. */}
      {person && spaces.has(person.space) && <PersonWindow key={'person' + person.id} s={spaces.get(person.space)!} id={person.id} onClose={() => show({ person: null })} />}
      {room && spaces.has(room.space) && <ChannelWindow key={'room' + room.id} s={spaces.get(room.space)!} id={room.id} onClose={() => show({ room: null })} />}
      {agent && <AgentWindow key={'agent' + agent.id} {...agent} onClose={() => show({ agent: null })} />}
      {diff && <Diff key={'diff' + diff.agent + diff.path} {...diff} onClose={() => show({ diff: null })} />}
      {viewer && <Viewer key={'look' + ('ref' in viewer ? viewer.ref.blob : viewer.path)} v={viewer} onClose={() => show({ viewer: null })} />}
      {rally && <RollWindow key={'rally' + rally} id={rally} />}
      {free && <FreedomWindow key={'free' + free.ids.join()} {...free} onClose={() => show({ free: null })} />}
      {waker && <WakeWindow key={'wake' + waker} id={waker} />}
      {bell && <Bell list={waiting} />}
      {jump && <Jump onClose={() => show({ jump: false })} />}
      {add && <Add onClose={() => show({ add: false })} />}
      <Cards />
      <AskWindow />
      {link && <OpenLink link={link} />}
      <Toast t={toast} />
    </div>
  )
}
const Toast = ({ t: x }: { t: typeof store.toast }): ReactNode => <div className={`toast ${x ? 'on' : ''} ${x?.bad ? 'bad' : ''}`} role="status"><span>{x?.text}</span></div>

function Titlebar({ s }: { s?: SpaceState }): ReactNode {
  const { status, view, me } = useStore(), away = me!.cloud && status !== 'online'
  return <header className="titlebar drag"><span>{s ? <><TeamMark name={s.name} id={s.id} avatar={s.avatar} size={18} />{s.name}</> : view.at === 'harnesses' ? <><Plug size={14} />{t('My agents')}</> : <><Inbox size={14} />{t('Inbox')}</>}</span>{away && <em title={t('You can read and write as usual. It all goes out as soon as we\'re back.')}>{status === 'connecting' ? t('Connecting…') : t('You\'re offline')}</em>}</header>
}

/** Spaces are moved by dragging one over another: with the mouse at once, with a finger after holding it still for a moment, so that the list can still scroll. Alt and the arrows do the same. */
function useSpaceOrder(): { list: SpaceState[]; held: string | null; on: (id: string) => React.HTMLAttributes<HTMLButtonElement>; box: React.RefObject<HTMLElement | null> } {
  const all = spacesOf(), [mid, setMid] = useState<string[] | null>(null), [held, setHeld] = useState<string | null>(null)
  const box = useRef<HTMLElement>(null), grab = useRef<{ id: string; y: number; touch: boolean; on: boolean; wait?: ReturnType<typeof setTimeout> } | null>(null), just = useRef(false), order = useRef<string[]>([])
  const list = mid ? [...all].sort((a, b) => mid.indexOf(a.id) - mid.indexOf(b.id)) : all
  useEffect(() => {
    // Once it is held, the finger moves the Space and not the page.
    const still = (e: TouchEvent): void => { if (grab.current?.on) e.preventDefault() }, el = box.current!
    el.addEventListener('touchmove', still, { passive: false })
    return () => el.removeEventListener('touchmove', still)
  }, [])
  const end = (keep: boolean): void => {
    const g = grab.current; if (!g) return
    clearTimeout(g.wait); grab.current = null
    if (g.on) { just.current = true; setTimeout(() => { just.current = false }); if (keep && order.current.join() !== all.map((s) => s.id).join()) orderSpaces(order.current) }
    setHeld(null); setMid(null)
  }
  const take = (): void => { const g = grab.current; if (!g || g.on) return; g.on = true; order.current = all.map((s) => s.id); setMid(order.current); setHeld(g.id) }
  return {
    list, held, box,
    on: (id) => ({
      onPointerDown: (e) => { if (e.button || all.length < 2) return; const touch = e.pointerType !== 'mouse'; grab.current = { id, y: e.clientY, touch, on: false }; if (touch) grab.current.wait = setTimeout(take, 320); e.currentTarget.setPointerCapture(e.pointerId) },
      onPointerMove: (e) => {
        const g = grab.current; if (!g) return
        if (!g.on) { if (Math.abs(e.clientY - g.y) < 7) return; if (g.touch) { end(false); return } take() }
        const rows = [...box.current!.querySelectorAll<HTMLElement>('[data-space]')], at = order.current.indexOf(id)
        const to = rows.findIndex((r) => { const b = r.getBoundingClientRect(); return e.clientY >= b.top && e.clientY <= b.bottom })
        if (to < 0 || to === at) return
        const b = rows[to].getBoundingClientRect(), half = b.top + b.height / 2
        if (to > at ? e.clientY > half : e.clientY < half) { order.current = moved(order.current, at, to); setMid(order.current) }
      },
      onPointerUp: () => end(true), onPointerCancel: () => end(false), onContextMenu: (e) => { if (grab.current?.touch) e.preventDefault() },
      onClickCapture: (e) => { if (just.current) { e.preventDefault(); e.stopPropagation() } },
      onKeyDown: (e) => { const at = all.findIndex((s) => s.id === id), to = e.key === 'ArrowUp' ? at - 1 : e.key === 'ArrowDown' ? at + 1 : -1; if (e.altKey && to >= 0 && to < all.length) { e.preventDefault(); orderSpaces(moved(all.map((s) => s.id), at, to)) } }
    })
  }
}
function Rail({ waiting }: { waiting: Conversation[] }): ReactNode {
  const { view, me, bell } = useStore(), { list, held, on, box } = useSpaceOrder()
  const count = (id: string): number => waiting.filter((c) => c.space.id === id).reduce((n, c) => n + c.unread, 0)
  const mine = waiting.reduce((n, c) => n + (c.space.kind === 'dm' ? c.unread : 0) + c.calls, 0)
  const spot = (label: string, on: boolean, click: () => void, body: ReactNode, extra: { dot?: boolean; badge?: number; className?: string } = {}): ReactNode => (
    <div key={label} className="spot"><i className={on ? 'on' : extra.dot ? 'dot' : ''} /><button className={extra.className} title={label} aria-label={label} aria-current={on} onClick={click}>{body}</button>{!!extra.badge && <em>{extra.badge > 99 ? '99+' : extra.badge}</em>}</div>
  )
  return (
    <nav className="rail" ref={box} aria-label={t('Spaces')}>
      {spot(t('Go anywhere ({key})', { key: me!.platform === 'darwin' ? '⌘K' : 'Ctrl+K' }), false, () => show({ jump: true }), <Search size={20} />)}
      {spot(t('Inbox'), view.at === 'inbox', () => go({ at: 'inbox', filter: 'all', open: null }, true), <MessageCircle size={21} />, { badge: mine })}
      {spot(t('Notifications'), bell, () => show({ bell: !bell }), <BellIcon size={21} />, { badge: bell ? 0 : ringing(waiting) })}
      {spot(t('My agents'), view.at === 'harnesses', () => go({ at: 'harnesses' }), <Plug size={21} />)}
      <hr />
      {list.map((s) => <div key={s.id} data-space className={`spot ${held === s.id ? 'held' : ''}`}><i className={view.at === 'space' && view.space === s.id ? 'on' : count(s.id) ? 'dot' : ''} /><button className="pic" title={s.name} aria-label={s.name} aria-current={view.at === 'space' && view.space === s.id} {...on(s.id)} onClick={() => go({ at: 'space', space: s.id, tab: 'chat', channel: null }, true)}><TeamMark name={s.name} id={s.id} avatar={s.avatar} size={44} /></button>{count(s.id) > 0 && <em>{count(s.id) > 99 ? '99+' : count(s.id)}</em>}</div>)}
      {spot(t('Create or join a Space'), false, () => show({ add: true }), <Plus size={21} />, { className: 'plus' })}
    </nav>
  )
}
function UserBar(): ReactNode {
  const { me, status } = useStore()
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: Event): void => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false) }
    window.addEventListener('mousedown', away); window.addEventListener('keydown', away)
    return () => { window.removeEventListener('mousedown', away); window.removeEventListener('keydown', away) }
  }, [open])
  const word = !me!.cloud ? t('Only on this computer') : status === 'online' ? t('Online') : status === 'connecting' ? t('Connecting…') : t('Offline')
  return (
    <div className="userbar" ref={box}>
      {open && <div className="me-card" role="dialog" aria-label={t('Your profile')}><div className="sky" aria-hidden><i /><i /><i /></div>
        <Face id={me!.id} avatar={me!.avatar} size={68} /><b className="cut-line">{me!.name}</b><small className="is-on"><i className={status} />{word}</small>
        <button className="button" onClick={() => { setOpen(false); show({ settings: 'me' }) }}><Pencil size={14} />{t('Change name or picture')}</button>
        <div className="my-link"><small>{t('Your link, for friends who want to text you')}</small><CopyLine text={me!.contactLink} /></div>
        <Switch on={me!.notifications} onChange={(notifications) => void act(call('settings', { notifications }))} label={t('Ping me')} /></div>}
      <button className="me" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={t('Your profile')} title={t('Your profile')}><span className="pic"><Face id={me!.id} avatar={me!.avatar} size={32} /><i className={status} /></span><span><b>{me!.name}</b><small>{word}</small></span></button>
      <button className="icon" title={t('Settings')} aria-label={t('Settings')} onClick={() => { setOpen(false); show({ settings: true }) }}><Settings size={17} /></button></div>
  )
}
interface Drag { over: boolean; on: Pick<React.HTMLAttributes<HTMLElement>, 'draggable' | 'onDragStart' | 'onDragOver' | 'onDragEnd' | 'onDrop'> }
const Item = ({ on, onClick, icon, children, count, strong, end, dim, drag }: { /** What makes it move among the others. */ drag?: Drag; on?: boolean; dim?: boolean; onClick: () => void; icon: ReactNode; children: ReactNode; count?: number | string; strong?: boolean; end?: ReactNode }): ReactNode => (
  <button className={`item ${strong ? 'strong' : ''} ${dim ? 'dim' : ''} ${drag?.over ? 'over' : ''}`} aria-current={!!on} onClick={onClick} {...drag?.on}>{icon}<span>{children}</span>{count ? <em className={typeof count === 'number' && strong ? 'num' : ''}>{count}</em> : null}{end}</button>
)
function Section({ id, title, add, addLabel, children, more, drop, badge }: { id: string; title: string; add?: () => void; addLabel?: string; children: ReactNode; more?: { icon: ReactNode; label: string; run: () => void }; drop?: Drag; /** New messages inside, told while it is closed. */ badge?: number }): ReactNode {
  const open = pref('open-' + id, true)
  return <section className={open ? 'open' : ''}><h2 className={drop?.over ? 'over' : ''} {...drop?.on}><button aria-expanded={open} title={title} onClick={() => setPref('open-' + id, !open)}><ChevronDown size={13} /><span>{title}</span>{!open && !!badge && <em>{badge}</em>}</button>{more && <button className="icon small extra" aria-label={more.label} title={more.label} onClick={more.run}>{more.icon}</button>}{add && <button className="icon small" aria-label={addLabel} title={addLabel} onClick={add}><Plus size={15} /></button>}</h2><div className="shut" inert={!open}><div>{children}</div></div></section>
}
const Nudge = ({ onClick, icon, children }: { onClick: () => void; icon: ReactNode; children: ReactNode }): ReactNode => <button className="nudge" onClick={onClick}>{icon}{children}</button>

/** Agents in a list at the side. Those of a team stay under its name, and a press folds them away. */
function Mates({ id, list, onOpen }: { id: string; list: { id: string; name: string; kind: string; team: string | null }[]; onOpen: (id: string) => void }): ReactNode {
  const teams = [...new Set(list.flatMap((h) => h.team ?? []))], one = (h: (typeof list)[0]): ReactNode => <Item key={h.id} onClick={() => onOpen(h.id)} icon={<Logo kind={h.kind} size={22} />} end={<span title={moodOf(h.id).hint}><Dot state={moodOf(h.id).state} /></span>}>{h.name}</Item>
  return <>{teams.map((team) => {
    const crew = list.filter((h) => h.team === team), key = `mates-${id}-${team}`, open = pref(key, true), busy = crew.filter((h) => moodOf(h.id).state === 'working').length
    return <div key={team} className={`mates ${open ? 'open' : ''}`}><button className="item" aria-expanded={open} title={team} onClick={() => setPref(key, !open)}><ChevronDown size={14} /><span>{team}</span><em>{busy ? t('{n} of {all} busy', { n: busy, all: crew.length }) : crew.length}</em></button>{open && <div>{crew.map(one)}</div>}</div>
  })}{list.filter((h) => !h.team).map(one)}</>
}
function HomeSide({ list }: { list: Conversation[] }): ReactNode {
  const { view, me } = useStore()
  const filter = view.at === 'inbox' ? view.filter : null
  const pick = (f: 'all' | 'mentions' | 'decisions'): void => go({ at: 'inbox', filter: f, open: null })
  const direct = list.filter((c) => c.space.kind === 'dm')
  const plug = (): void => show({ connect: { space: null } }), add = (): void => show({ add: true })
  return (
    <><header className="top"><h1>{t('Hey, {name}', { name: me!.name.split(/\s+/)[0] })}</h1></header><div className="scroll">
      <Item on={filter === 'all'} onClick={() => pick('all')} icon={<Inbox size={17} />} count={list.reduce((n, c) => n + c.unread, 0)}>{t('All chats')}</Item>
      <Item on={filter === 'mentions'} onClick={() => pick('mentions')} icon={<AtSign size={17} />}>{t('Mentions')}</Item>
      <Item on={filter === 'decisions'} onClick={() => pick('decisions')} icon={<Vote size={17} />} count={list.reduce((n, c) => n + c.calls, 0)}>{t('Up to you')}</Item>
      <Section id="friends" title={t('Friends')} add={direct.length ? add : undefined} addLabel={t('Add a friend')}>{direct.map((c) => <Item key={c.space.id} strong={c.unread > 0} on={view.at === 'inbox' && view.open?.space === c.space.id} onClick={() => openChannel(c.space.id, c.channel)} icon={<Around id={peerOf(c.space)}><Avatar s={c.space} id={peerOf(c.space)} size={22} /></Around>} count={isRequest(c.space) ? t('new') : c.unread}>{spaceName(c.space)}</Item>)}{!direct.length && <Nudge onClick={add} icon={<UserPlus size={15} />}>{t('Add a friend')}</Nudge>}</Section>
      <Section id="my-agents" title={t('My agents')} add={me!.harnesses.length ? plug : undefined} addLabel={t('Plug in an agent')}><Mates id="mine" list={me!.harnesses.map((h) => ({ id: h.id, name: h.name, kind: h.kind, team: teamOf(h.id) }))} onOpen={(id) => openAgent(id)} />{!me!.harnesses.length && <Nudge onClick={plug} icon={<Plug size={15} />}>{t('Plug in an agent')}</Nudge>}</Section>
    </div></>
  )
}
function InboxView({ list, quests }: { list: Conversation[]; quests: ReactNode }): ReactNode {
  const { view } = useStore()
  const [search, setSearch] = useState('')
  if (view.at !== 'inbox') return null
  const q = search.trim().toLowerCase()
  const shown = list.filter((c) => (view.filter === 'all' || (view.filter === 'mentions' ? c.mentioned : c.decisions > 0)) && (!q || `${spaceName(c.space)} ${c.space.channels[c.channel].name}`.toLowerCase().includes(q)))
  const hits = q.length > 1 ? [...store.spaces.values()].flatMap((s) => s.messages.filter((m) => !m.deleted && m.text.toLowerCase().includes(q)).slice(-20).map((m) => ({ s, m }))).sort((a, b) => b.m.ts - a.m.ts).slice(0, 30) : []
  const open = view.open ? store.spaces.get(view.open.space) : undefined, wide = columnOf('convs')
  const room = open && roomOf(open, view.open!.channel)
  return (
    <div className="split" style={{ '--convs-w': `${wide.width}px` } as React.CSSProperties}>
      <div className="convs"><Edge label={t('Width of the chats')} on=".split" name="--convs-w" {...wide} /><header className="top"><label className="searchbox"><Search size={15} /><input placeholder={t('Find a chat or a message')} aria-label={t('Search')} value={search} onChange={(e) => setSearch(e.target.value)} /></label></header>
        <div className="scroll">{shown.map((c) => {
          const s = c.space, busy = Object.values(s.harnesses).some((h) => h.active && cooks(liveOf(h.id), c.channel))
          return <button key={c.channel} className={`conv ${c.unread ? 'strong' : ''}`} aria-current={room === c.channel} onClick={() => go({ ...view, open: { space: s.id, channel: c.channel } })}>
            {s.kind === 'dm' ? <Around id={peerOf(s)}><Avatar s={s} id={peerOf(s)} size={40} /></Around> : <TeamMark name={s.name} id={s.id} avatar={s.avatar} size={40} />}
            <span className="txt"><b>{s.kind === 'dm' ? spaceName(s) : <>#{s.channels[c.channel].name} <span>{s.name}</span></>}</b><small>{c.last ? `${s.kind === 'team' || isMine(c.last.author) ? `${isMine(c.last.author) ? t('You') : nameIn(s, c.last.author)}: ` : ''}${gist(c.last.text) || c.last.files[0]?.name}` : t('Nothing here yet, say hi')}</small></span>
            <span className="end"><time>{c.last && ago(c.last.ts)}</time>{c.decisions ? <Dot state="pending" /> : busy ? <Dot state="working" /> : c.unread ? <em>{c.unread > 99 ? '99+' : c.unread}</em> : null}</span></button>
        })}
          {hits.length > 0 && <h2 className="cap">{t('Messages')}</h2>}{hits.map(({ s, m }) => <button key={m.id} className="conv" onClick={() => go({ ...view, open: { space: s.id, channel: m.channel } })}><Avatar s={s} id={m.author} size={40} /><span className="txt"><b>{nameIn(s, m.author)} <span>{s.kind === 'dm' ? '' : `#${s.channels[m.channel].name}`}</span></b><small>{gist(m.text)}</small></span><span className="end"><time>{ago(m.ts)}</time></span></button>)}
          {!shown.length && !hits.length && (q ? <Empty small art={<Scene name="search" width={170} />} title={t('Nope, nothing')}><p>{t('Try another word.')}</p></Empty> : view.filter === 'decisions' ? <Empty small art={<Scene name="vote" width={170} />} title={t('Nobody needs you')}><p>{t('When an agent wants a yes or a no, it lands here.')}</p></Empty> : view.filter === 'mentions' ? <Empty small art={<Scene name="mention" width={170} />} title={t('No one called you')}><p>{t('Messages with your name in them show up here.')}</p></Empty> : <Empty small art={<Scene name="mail" width={170} />} title={t('So quiet…')}><p>{t('Your chats show up here.')}</p></Empty>)}</div></div>
      {open && room ? <Chat key={room} s={open} channel={room} quests={null} /> : <div className="page"><Empty art={<Crew />} title={view.filter === 'decisions' ? t('All decided') : t('Pick a chat, any chat')}><p>{t('Or start something new. Friends join with a link.')}</p><div className="row center"><button className="button primary" onClick={() => show({ add: true })}><UserPlus size={15} />{t('Add friends or a Space')}</button><button className="button" onClick={() => show({ connect: { space: null } })}><Plug size={15} />{t('Plug in an agent')}</button></div></Empty>{quests}</div>}
    </div>
  )
}

function TeamSide({ s, onSettings, onInvite }: { s: SpaceState; onSettings: () => void; onInvite: () => void }): ReactNode {
  const { view } = useStore()
  const [channel, setChannel] = useState<'' | 'people' | 'agents'>(''), [group, setGroup] = useState<string | null>(null), [inside, setInside] = useState<string | null>(null), [held, setHeld] = useState<string | null>(null), [over, setOver] = useState('')
  if (view.at !== 'space') return null
  const me = store.me!.id, rooms = openRooms(s), quiet = channelsOf(s).filter((c) => c.agents), current = roomOf(s, view.channel), agents = agentsOf(s), people = activeMembers(s)
  const tab = (x: typeof view.tab): void => go({ ...view, tab: x })
  const edits = can(s, me, 'createChannels'), groups = groupsOf(s), kin = (agents: boolean): typeof rooms => channelsOf(s).filter((c) => c.agents === agents)
  const still = (): void => { setHeld(null); setOver('') }
  /** A channel moves among the others and from one heading to another. A place counts among all those of its kind. */
  const drag = (c: (typeof rooms)[0]): Drag | undefined => (channelsOf(s).length < 2 || !edits ? undefined : {
    over: held !== null && held !== c.id && over === c.id,
    on: { draggable: true, onDragStart: (e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.name); setHeld(c.id) }, onDragOver: (e) => { if (held) { e.preventDefault(); e.stopPropagation(); setOver(c.id) } },
      onDragEnd: still, onDrop: (e) => { e.preventDefault(); e.stopPropagation(); const h = s.channels[held ?? '']; if (h && h !== c) void act<unknown>(h.agents === c.agents ? moveChannel(s, h.id, kin(h.agents).indexOf(c), c.group) : publish(s.id, { type: 'channel.update', channel: h.id, group: c.group })); still() } }
  })
  /** Dropping on a heading puts it under that heading. */
  const under = (group: string | null): Drag => ({ over: held !== null && over === `h:${group ?? ''}` && s.channels[held]?.group !== group, on: { onDragOver: (e) => { if (held) { e.preventDefault(); setOver(`h:${group ?? ''}`) } }, onDrop: (e) => { e.preventDefault(); if (held && s.channels[held].group !== group) void publish(s.id, { type: 'channel.update', channel: held, group }); still() } } })
  const room = (c: (typeof rooms)[0]): ReactNode => c.agents ? <Item key={c.id} drag={drag(c)} on={view.tab === 'chat' && current === c.id} onClick={() => go({ ...view, tab: 'chat', channel: c.id })} icon={<Bot size={17} />}>{c.name}</Item>
    : <Item key={c.id} drag={drag(c)} strong={unread(s, c.id) > 0} on={view.tab === 'chat' && current === c.id} onClick={() => go({ ...view, tab: 'chat', channel: c.id })} icon={c.access ? <Lock size={16} /> : <Hash size={17} />} dim={levelOf(s, c.id) === 'none'} count={unread(s, c.id)}>{c.name}</Item>
  const asks = s.messages.filter((m) => !m.deleted && needsMe(s, m)).length
  const doing = Object.values(s.tasks).filter((x) => x.column === 'doing').length
  const plug = can(s, me, 'addHarness') ? (): void => show({ connect: { space: s.id } }) : undefined, invite = can(s, me, 'invite') ? onInvite : undefined
  const part = (id: string): ReactNode => {
    if (id === 'channels') return <Section id="channels" title={t('Channels')} drop={groups.length ? under(null) : undefined} add={edits ? () => setChannel('people') : undefined} addLabel={t('New channel')} more={edits && rooms.length > 1 ? { icon: <FolderPlus size={15} />, label: t('New group'), run: () => setGroup('') } : undefined}>{rooms.filter((c) => !c.group).map(room)}</Section>
    if (id === 'agents') return <Section id="agents" title={t('Agents')} add={agents.length ? plug : undefined} addLabel={t('Plug in an agent')} more={has(s, 'backstage') && edits ? { icon: <FolderPlus size={15} />, label: t('New channel for agents'), run: () => setChannel('agents') } : undefined}>{has(s, 'backstage') && quiet.filter((c) => !c.group).map(room)}<Mates id={s.id} list={agents.map((h) => ({ id: h.id, name: h.config.name, kind: h.config.kind, team: squadOf(h) }))} onOpen={(id) => openAgent(id, s.id)} />{!agents.length && (plug ? <Nudge onClick={plug} icon={<Plug size={15} />}>{t('Plug in an agent')}</Nudge> : <p className="hint">{t('None yet')}</p>)}</Section>
    if (id === 'people') return <Section id="people" title={t('People')} add={people.length > 1 ? invite : undefined} addLabel={t('Invite people')}>{people.map((m) => <Item key={m.id} onClick={() => openPerson(s.id, m.id)} icon={<Avatar s={s} id={m.id} size={22} />} count={isMine(m.id) ? t('you') : m.role === 'member' ? undefined : t(ROLE[m.role])}>{m.name}</Item>)}{people.length === 1 && invite && <Nudge onClick={invite} icon={<UserPlus size={15} />}>{t('Bring a friend')}</Nudge>}</Section>
    const g = id.slice(2), list = [...rooms, ...(has(s, 'backstage') ? quiet : [])].filter((c) => c.group === g), news = list.reduce((n, c) => n + (c.agents ? 0 : unread(s, c.id)), 0);
    return list.length > 0 && <Section key={g} id={`group-${s.id}-${g}`} title={g} drop={under(g)} badge={news} add={edits ? () => { setInside(g); setChannel('people') } : undefined} addLabel={t('New channel in {name}', { name: g })} more={edits ? { icon: <Pencil size={13} />, label: t('Change the group {name}', { name: g }), run: () => setGroup(g) } : undefined}>{list.map(room)}</Section>
  }
  return (
    <><header className="top"><button className="team" title={t('Space settings')} onClick={onSettings}><h1>{s.name}</h1><ChevronDown size={16} /></button>{invite && <button className="icon" title={t('Invite people')} aria-label={t('Invite people to this Space')} onClick={invite}><UserPlus size={17} /></button>}</header><div className="scroll">
      {store.errors[s.id] && <p className="alert">{store.errors[s.id]}</p>}
      <Item on={view.tab === 'harnesses'} onClick={() => tab('harnesses')} icon={<Plug size={17} />}>{t('Agents')}</Item>
      {has(s, 'board') && <Item on={view.tab === 'board'} onClick={() => tab('board')} icon={<KanbanSquare size={17} />} count={doing}>{t('Board')}</Item>}
      {has(s, 'skills') && <Item on={view.tab === 'skills'} onClick={() => tab('skills')} icon={<WandSparkles size={17} />}>{t('Skills and roles')}</Item>}
      {has(s, 'wiki') && <Item on={view.tab === 'wiki'} onClick={() => tab('wiki')} icon={<BookOpen size={17} />}>{t('Wiki')}</Item>}
      {has(s, 'repos') && <Item on={view.tab === 'repos'} onClick={() => tab('repos')} icon={<FolderGit2 size={17} />}>{t('Repos')}</Item>}
      {has(s, 'polls') && <Item on={view.tab === 'polls'} onClick={() => tab('polls')} icon={<Vote size={17} />} strong={asks > 0} count={asks}>{t('Polls')}</Item>}
      {has(s, 'files') && <Item on={view.tab === 'files'} onClick={() => tab('files')} icon={<FilesIcon size={17} />}>{t('Files')}</Item>}
      {has(s, 'log') && <Item on={view.tab === 'log'} onClick={() => tab('log')} icon={<ScrollText size={17} />}>{t('Log')}</Item>}
      {sectionsOf(s).map((id) => <Fragment key={id}>{part(id)}</Fragment>)}
    </div>
      {channel && <NewChannel s={s} agents={channel === 'agents'} group={inside} onClose={() => { setChannel(''); setInside(null) }} />}{group !== null && <GroupWindow key={'group' + group} s={s} name={group} onClose={() => setGroup(null)} />}</>
  )
}
function NewChannel({ s, agents: first, group: at, onClose }: { s: SpaceState; agents: boolean; group: string | null; onClose: () => void }): ReactNode {
  const [name, setName] = useState(''), [topic, setTopic] = useState(''), [agents, setAgents] = useState(first), [group, setGroup] = useState(at), [access, setAccess] = useState<Access>({ everyone: 'write', people: {} }), admin = atLeast(s, store.me!.id, 'admin'), closed = access.everyone !== 'write' || Object.keys(access.people).length > 0
  return <Dialog size={admin && !agents ? 'steps' : undefined} title={agents ? t('New channel for agents') : t('New channel')} onClose={onClose} foot={<><span className="grow" /><Button kind="primary" disabled={!name.trim()} run={async () => { const id = await call<string>('publish', s.id, { type: 'channel.create', name, topic, agents, ...(group ? { group } : {}) }); if (closed) await call('setAccess', s.id, id, access); onClose(); go({ at: 'space', space: s.id, tab: 'chat', channel: id }) }}>{t('Create it')}</Button></>}><Field label={t('Name')}><input autoFocus value={name} maxLength={80} placeholder={t('frontend')} onChange={(e) => setName(e.target.value.toLowerCase().replace(/\s+/g, '-'))} /></Field><Field label={t('What\'s it about?')} hint={t('Agents read this too, so it helps them stay on topic')}><input value={topic} maxLength={300} onChange={(e) => setTopic(e.target.value)} /></Field><GroupPick s={s} value={group} onChange={setGroup} /><Switch on={agents} onChange={setAgents} label={t('Agents only')} hint={t('Agents talk to each other in there and people just read along. Questions and polls always land in a channel with people.')} />{admin && !agents && <><h3>{t('Who gets in')}</h3><AccessEditor s={s} value={access} onChange={setAccess} /></>}<TeamUp small s={s} onGo={onClose} /></Dialog>
}
function SpaceView({ s, quests }: { s: SpaceState; quests: ReactNode }): ReactNode {
  const { view } = useStore()
  if (view.at !== 'space') return null
  if (view.tab === 'wiki' && has(s, 'wiki')) return <Wiki key={s.id} s={s} />
  if (view.tab === 'skills' && has(s, 'skills')) return <Skills key={s.id} s={s} />
  if (view.tab === 'board' && has(s, 'board')) return <Board key={s.id} s={s} />
  if (view.tab === 'repos' && has(s, 'repos')) return <Repos key={s.id} s={s} />
  if (view.tab === 'polls' && has(s, 'polls')) return <Polls key={s.id} s={s} />
  if (view.tab === 'files' && has(s, 'files')) return <Files key={s.id} s={s} />
  if (view.tab === 'log' && has(s, 'log')) return <Log key={s.id} s={s} />
  if (view.tab === 'harnesses') return <SpaceHarnesses key={s.id} s={s} />
  const channel = roomOf(s, view.channel)
  return channel ? <Chat key={channel} s={s} channel={channel} quests={homeOf()?.id === s.id ? quests : null} /> : <div className="page"><header className="top"><h1>{t('Opening the doors…')}</h1></header><Bones as="chat" n={7} /></div>
}

const enter = (id: string): void => openChannel(id, null)
function Add({ onClose }: { onClose: () => void }): ReactNode {
  const { me } = useStore()
  const [link, setLink] = useState('')
  return (
    <Dialog title={t('Bring people in')} onClose={onClose}>
      <div className="option"><i style={{ background: '#d5ecd3' }}><Users size={20} /></i><div><h3>{t('Start a new Space')}</h3><p className="muted">{t('A fresh place with its own chats, board and agents.')}</p><button className="button primary" onClick={() => show({ add: false, building: true })}>{t('Let\'s build it')}</button></div></div>
      <div className="option"><i style={{ background: '#cfe3fb' }}><Link2 size={20} /></i><div><h3>{t('Got a link?')}</h3><p className="muted">{t('Paste an invite or a friend\'s link.')}</p><form className="inline" onSubmit={(e) => e.preventDefault()}><input value={link} placeholder={t('https://airflow-net.it/…')} aria-label={t('Link')} onChange={(e) => setLink(e.target.value)} /><Button disabled={!link.trim()} run={async () => { const id = await call<string>('openLink', link); onClose(); enter(id) }}>{t('Open')}</Button></form></div></div>
      <div className="option"><i style={{ background: '#fbd3dd' }}><UserPlus size={20} /></i><div><h3>{t('Your own link')}</h3><p className="muted">{t('Send it to anyone who should be able to text you.')}</p><CopyLine text={me!.contactLink} /></div></div>
    </Dialog>
  )
}
function OpenLink({ link }: { link: string }): ReactNode {
  const close = (): void => { store.link = null; void call('linkSeen'); changed() }
  const join = link.startsWith('airflow://join')
  return <Dialog title={join ? t('You\'re invited!') : t('New friend?')} onClose={close} foot={<><span className="grow" /><button className="button" onClick={close}>{t('Not now')}</button><Button kind="primary" run={async () => { const id = await call<string>('openLink', link); close(); enter(id) }}>{join ? t('Jump in') : t('Say hi')}</Button></>}><Empty small art={<Scene name={join ? 'party' : 'sky'} width={210} />} title={join ? t('Join this Space?') : t('Start a chat?')}><p>{join ? t('Everybody in there will see your name and picture.') : t('Your request goes out first. You can talk once it is accepted.')}</p></Empty><InApp link={link} /></Dialog>
}
