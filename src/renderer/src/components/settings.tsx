import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Bell, Blocks, BookOpen, Bot, Boxes, Cable, Camera, Clapperboard, ExternalLink, Folder, FolderGit2, Hash, Image, KanbanSquare, KeyRound, Lock, Palette, Play, Plug, ScrollText, Search, Settings2, ShieldCheck, SlidersHorizontal, UserPlus, UserRound, Users, Vote, WandSparkles } from 'lucide-react'
import { LANGUAGES, plural, t, type Language } from '../../../shared/i18n.ts'
import { CAPABILITIES, type DecisionRule, type Feature, type Policy, type Settings } from '../../../shared/events.ts'
import { activeMembers, atLeast, can, DEFAULT_SETTINGS, has, votesNeeded, type SpaceState } from '../../../shared/reducer.ts'
import { act, call, channelsOf, friendsOf, GUIDE, isMine, moveChannel, peerOf, sectionsOf, show, spaceName, store, toast, useStore, prefText, setPrefText, WEB } from '../store.ts'
import { Account, WebPings } from './account.tsx'
import { Listeners, PolicyEditor } from './connect.tsx'
import { below, fromWho, PERM_TEXT, ROLES } from './people.tsx'
import { Scene } from './art.tsx'
import { Endpoints } from './endpoints.tsx'
import { Secrets } from './secrets.tsx'
import { Avatar, Button, Choice, CopyLine, Dialog, Empty, Face, Field, GitHubMark, Grip, moved, PicturePick, ROLE, Select, Stepper, Switch, Tabs, TeamMark } from './ui.tsx'

export function Rule({ title, value, onChange, people, approval, disabled }: { title: string; value: DecisionRule; onChange: (r: DecisionRule) => void; people: number; approval?: boolean; disabled: boolean }): ReactNode {
  const n = votesNeeded(value, people)
  return (
    <div className="rule"><h3>{title}</h3>
      <Choice label={title} disabled={disabled} value={value.mode} options={[['first', t('First vote')], ['quorum', t('A set number')], ['majority', t('Majority')]]} onChange={(mode) => onChange({ ...value, mode })} />
      {value.mode === 'quorum' && <Field label={t('How many votes?')}><Stepper label={t('How many votes?')} min={1} max={100} disabled={disabled} value={value.quorum} onChange={(quorum) => onChange({ ...value, quorum })} /></Field>}
      <Field label={t('Who gets to vote?')}><Select<DecisionRule['voters']> label={t('Who gets to vote?')} disabled={disabled} value={value.voters} options={[...(approval ? [{ value: 'harness-owner' as const, label: t('Whoever owns the agent') }] : []), { value: 'member', label: t('Everybody') }, { value: 'moderator', label: t('Moderators') }, { value: 'admin', label: t('Admins') }, { value: 'owner', label: t('Owner of the Space') }]} onChange={(voters) => onChange({ ...value, voters })} /></Field>
      <small>{value.voters === 'harness-owner' ? t('Whoever plugged the agent in decides.') : approval ? plural(n, 'With the people here today, {n} yes is enough. A single no stops it.', 'With the people here today, {n} yeses are enough. A single no stops it.') : plural(n, 'With the people here today, {n} vote settles it.', 'With the people here today, {n} votes for the same option settle it.')}</small></div>
  )
}
const PARTS: [Feature, string, string, ReactNode][] = [
  ['backstage', 'Backstage', 'Channels where agents talk to each other. Off, each one answers for itself', <Bot key="b" size={17} />], ['board', 'Board', 'Cards for the work in progress, kept by the agents', <KanbanSquare key="o" size={17} />],
  ['wiki', 'Wiki', 'The shared memory of the Space', <BookOpen key="w" size={17} />], ['skills', 'Skills', 'What agents learn, and who gets what', <WandSparkles key="s" size={17} />], ['repos', 'Repos', 'Code, issues and releases from GitHub', <FolderGit2 key="r" size={17} />],
  ['polls', 'Polls', 'Agents can still ask for permission', <Vote key="p" size={17} />], ['files', 'Files', 'Sending pictures and documents', <Image key="f" size={17} />], ['log', 'Log', 'The page with everything that happened', <ScrollText key="l" size={17} />]
]
/** The parts of a Space, each with its switch. */
export function Parts({ value, onChange, disabled }: { value: Settings; onChange: (s: Settings) => void; disabled?: boolean }): ReactNode {
  return <div className="parts">{PARTS.map(([k, label, hint, icon]) => <div key={k}>{icon}<Switch disabled={disabled} on={value.features?.[k] !== false} onChange={(on) => onChange({ ...value, features: { ...value.features, [k]: on } })} label={t(label)} hint={t(hint)} /></div>)}</div>
}
export const Rights = ({ value: c, onChange, disabled }: { value: Settings; onChange: (s: Settings) => void; disabled?: boolean }): ReactNode => <div className="policy"><div><span>{t('Write in the chats')}<small>{t('A channel can have its own rule. The others read along')}</small></span><Choice label={t('Write in the chats')} disabled={disabled} value={c.write ?? 'guest'} options={fromWho()} onChange={(v) => { const { write: _, ...rest } = c; onChange(v === 'guest' ? rest : { ...rest, write: v }) }} /></div>{PERM_TEXT.map(([k, l, hint]) => <div key={k}><span>{t(l)}<small>{t(hint)}</small></span><Choice label={t(l)} disabled={disabled} value={c.perms[k] ?? DEFAULT_SETTINGS.perms[k]!} options={[['member', t('Everybody')], ['moderator', t('Moderators')], ['admin', t('Admins')], ['owner', t('Owner')]]} onChange={(v) => onChange({ ...c, perms: { ...c.perms, [k]: v } })} /></div>)}</div>
export const InChat = ({ value: c, onChange, disabled }: { value: Settings; onChange: (s: Settings) => void; disabled?: boolean }): ReactNode => { const set = (patch: Partial<Settings['harness']>): void => onChange({ ...c, harness: { ...c.harness, ...patch } }); return <><Switch disabled={disabled} on={c.harness.tasks} onChange={(tasks) => set({ tasks })} label={t('Keep the board up to date')} hint={t('They add cards and move them on their own. Off, the board stays still.')} /><Switch disabled={disabled} on={c.harness.wiki !== false} onChange={(wiki) => set({ wiki })} label={t('Write in the wiki')} hint={t('They note down what will still be useful next month. Only people can delete pages.')} /><Switch disabled={disabled} on={c.harness.polls} onChange={(polls) => set({ polls })} label={t('Start polls')} hint={t('Asking for permission always works.')} /><Switch disabled={disabled} on={c.harness.files} onChange={(files) => set({ files })} label={t('Send files')} hint={t('Screenshots, reports, documents. Only from their project or temporary folder.')} /></> }
const TEAM_TABS = [['look', 'Look', <Image size={16} />], ['parts', 'What\'s in here', <Blocks size={16} />], ['people', 'People', <Users size={16} />], ['rights', 'Who can do what', <Settings2 size={16} />], ['decisions', 'Decisions', <Vote size={16} />], ['agents', 'Agent rules', <Bot size={16} />], ['channels', 'Channels', <Hash size={16} />]] as const

export function SpaceSettings({ s, first = 'look', onClose }: { s: SpaceState; first?: 'look' | 'people'; onClose: () => void }): ReactNode {
  useStore()
  const me = store.me!.id, admin = atLeast(s, me, 'admin'), owner = s.owner === me
  const [tab, setTab] = useState<(typeof TEAM_TABS)[number][0]>(first)
  const [c, setC] = useState(s.settings), [name, setName] = useState(s.name), [avatar, setAvatar] = useState(s.avatar), [sure, setSure] = useState<string | null>(null), [invite, setInvite] = useState(false)
  const dirty = JSON.stringify(c) !== JSON.stringify(s.settings) || name !== s.name || avatar !== s.avatar
  const n = activeMembers(s).length
  const undo = (): void => { setC(s.settings); setName(s.name); setAvatar(s.avatar) }
  return (
    <Dialog size="tabs" title={t(TEAM_TABS.find((x) => x[0] === tab)![1])} onClose={onClose} nav={<><h2><TeamMark name={s.name} id={s.id} avatar={s.avatar} size={22} /><span>{s.name}</span></h2><Tabs value={tab} tabs={TEAM_TABS} onChange={setTab} /></>}
      foot={admin && dirty && <><span className="muted">{t('You changed something')}</span><span className="grow" /><button className="button" onClick={undo}>{t('Undo')}</button><Button kind="primary" disabled={!name.trim()} run={() => call('publish', s.id, { type: 'space.update', name, settings: c, ...(avatar !== s.avatar ? { avatar } : {}) }).then(() => toast('Saved'))}>{t('Save')}</Button></>}>
      {!admin && tab !== 'people' && <p className="alert">{t('Only admins can change this. Ask nicely.')}</p>}
      {tab === 'look' && <>
        <div className="profile">{admin ? <PicturePick className="bigface" onPick={setAvatar}><TeamMark name={name || '?'} id={s.id} avatar={avatar} size={88} /><span><Camera size={15} /></span></PicturePick> : <TeamMark name={s.name} id={s.id} avatar={s.avatar} size={88} />}<div>{admin && <PicturePick onPick={setAvatar}>{t('Change picture')}</PicturePick>}{admin && avatar && <button className="link" onClick={() => setAvatar(null)}>{t('Back to the letter')}</button>}</div></div>
        <Field label={t('Space name')}><input disabled={!admin} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field>
        <SectionOrder s={s} order={c.sections} onChange={admin ? (sections) => setC({ ...c, sections }) : undefined} />
        <div className="danger-zone"><h3>{owner ? t('Delete this Space') : t('Leave this Space')}</h3><p className="muted">{owner ? t('Wipes every message and file from the relay, for everybody. There\'s no undo.') : t('You\'ll need a new invite to come back.')}</p>
          {sure === null ? <button className="button danger" onClick={() => setSure('')}>{owner ? t('Delete it') : t('Leave')}</button> : <form className="inline" onSubmit={(e) => e.preventDefault()}><input autoFocus placeholder={t('Type {name} to confirm', { name: s.name })} aria-label={t('Type {name} to confirm', { name: s.name })} value={sure} onChange={(e) => setSure(e.target.value)} /><Button kind="danger" disabled={sure !== s.name} run={() => call('leave', s.id).then(onClose)}>{owner ? t('Delete for good') : t('Bye')}</Button></form>}</div></>}
      {tab === 'people' && <>{can(s, me, 'invite') && <button className="button primary" onClick={() => setInvite(true)}>{t('Invite people')}</button>}
        <div className="people">{activeMembers(s).map((m) => <div key={m.id}><Avatar s={s} id={m.id} size={34} /><span>{m.name}{isMine(m.id) && ` (${t('you')})`}{!below(s, m.id) && <small>{t(ROLE[m.role])}</small>}</span>
          {below(s, m.id) && <><Select<string> label={t('Role of {name}', { name: m.name })} value={m.role} options={ROLES.filter(([r]) => owner || r !== 'admin').map(([r, text]) => ({ value: r, label: t(ROLE[r]), hint: t(text) }))} onChange={(r) => void act(call('setRole', s.id, m.id, r))} /><button className="button" onClick={() => show({ person: { space: s.id, id: m.id } })}><SlidersHorizontal size={14} />{t('Permissions')}</button></>}</div>)}</div>
        <dl className="roles">{ROLES.map(([r, text]) => <div key={r}><dt><span className={`role ${r}`}>{t(ROLE[r])}</span></dt><dd>{t(text)}</dd></div>)}</dl>
        <p className="muted">{t('Removing someone changes the encryption key and cancels open invites. They keep what they already got.')}</p></>}
      {tab === 'parts' && <><p className="muted">{t('Switch off what you don\'t need. Nothing gets deleted: it comes back as it was.')}</p><Parts disabled={!admin} value={c} onChange={setC} /></>}
      {tab === 'rights' && <><p className="muted">{t('For one person at a time, open People and pick a name.')}</p><Rights disabled={!admin} value={c} onChange={setC} /><Listeners s={s} /><Switch disabled={!admin} on={!!c.open} onChange={(open) => setC({ ...c, open })} label={t('Open door')} hint={t('For a community. Admins can make a link that works for everybody and never ends. When somebody leaves, the encryption key stays the same, so treat what is written here as public.')} /></>}
      {tab === 'decisions' && <><Rule title={t('Polls')} disabled={!admin} people={n} value={c.polls} onChange={(polls) => setC({ ...c, polls })} /><Rule title={t('When an agent asks for permission')} approval disabled={!admin} people={n} value={c.approvals} onChange={(approvals) => setC({ ...c, approvals })} /><p className="muted">{t('A shared vote only counts for agents whose owner is fine with it. Polls that are already open keep their old rule.')}</p></>}
      {tab === 'agents' && <><p className="muted">{t('The minimum for every agent in here. If the rules of an agent are different, the stricter one always wins: owners can be stricter than this, never looser.')}</p><PolicyEditor disabled={!admin} value={c.harness.policy} onChange={(policy) => setC({ ...c, harness: { ...c.harness, policy } })} />
        <button className="link" disabled={!admin} onClick={() => setC({ ...c, harness: { ...c.harness, policy: Object.fromEntries(CAPABILITIES.map((k) => [k, 'ask'])) as Policy } })}>{t('Make them ask for everything')}</button>
        <h3>{t('In the chat they can')}</h3><InChat disabled={!admin} value={c} onChange={setC} /></>}
      {tab === 'channels' && <Channels s={s} />}
      {invite && <Invite s={s} onClose={() => setInvite(false)} />}
    </Dialog>
  )
}
const SECTIONS: Record<string, [string, ReactNode]> = { channels: ['Channels', <Hash size={17} />], backstage: ['Agents only', <Bot size={17} />], agents: ['Agents', <Plug size={17} />], people: ['People', <Users size={17} />] }
/** What comes first in the list at the side. Without `onChange` it is only there to be read. */
function SectionOrder({ s, order, onChange }: { s: SpaceState; order: string[] | undefined; onChange?: (l: string[]) => void }): ReactNode {
  const list = sectionsOf(s, order).filter((x) => x !== 'backstage' || has(s, 'backstage') || has(s, 'board')), name = (x: string): string => (SECTIONS[x] ? t(SECTIONS[x][0]) : x.slice(2))
  return <div><h3>{t('Order of the sections')}</h3>{onChange && <p className="muted">{t('Drag them to decide what comes first at the side. Everybody in the Space sees the same order.')}</p>}<div className="people sorts">{list.map((x, i) => <div key={x} data-row>{onChange && <Grip at={i} size={list.length} label={t('Move {name}', { name: name(x) })} onMove={(from, to) => onChange(moved(list, from, to))} />}<span className="logo-spot">{SECTIONS[x]?.[1] ?? <Folder size={17} />}</span><span>{name(x)}{!SECTIONS[x] && <small>{t('Group of channels')}</small>}</span></div>)}</div></div>
}
function Channels({ s }: { s: SpaceState }): ReactNode {
  const all = channelsOf(s), order = can(s, store.me!.id, 'createChannels'), [mid, setMid] = useState<string[] | null>(null), save = useRef<ReturnType<typeof setTimeout>>(undefined)
  // While a row is being dragged the list changes only here. The new place is sent once the hand stops.
  const list = (agents: boolean): typeof all => { const l = all.filter((c) => c.agents === agents); return mid ? l.sort((a, b) => mid.indexOf(a.id) - mid.indexOf(b.id)) : l }
  const move = (l: typeof all, from: number, to: number): void => {
    const next = moved(l, from, to).map((c) => c.id)
    setMid([...next, ...all.filter((c) => !next.includes(c.id)).map((c) => c.id)]); clearTimeout(save.current)
    save.current = setTimeout(() => void moveChannel(s, l[from].id, to).then(() => setMid(null)), 500)
  }
  const rows = (agents: boolean): ReactNode => { const l = list(agents); return l.length > 0 && <div className="people sorts">{l.map((c, i) => <div key={c.id} data-row>{order && <Grip at={i} size={l.length} label={t('Move #{name}', { name: c.name })} onMove={(from, to) => move(l, from, to)} />}<span className="logo-spot">{c.agents ? <Bot size={17} /> : c.access ? <Lock size={16} /> : <Hash size={17} />}</span><span>{c.name}<small>{c.agents ? t('Agents only') : c.access ? { write: t('Closed for some'), read: t('Most people only read'), none: t('Only for some') }[c.access.everyone] : c.topic || t('Open to everybody')}</small></span><button className="button" onClick={() => show({ room: { space: s.id, id: c.id } })}><SlidersHorizontal size={14} />{t('Open')}</button></div>)}</div> }
  return <>{order && <p className="muted">{t('Drag a channel to put it where you like. Everybody sees the same order.')}</p>}{rows(false)}{has(s, 'backstage') && rows(true)}</>
}
export function Invite({ s, onClose }: { s: SpaceState; onClose: () => void }): ReactNode {
  const wide = !!s.settings.open && atLeast(s, store.me!.id, 'admin')
  const { spaces } = useStore(), friends = friendsOf().sort((a, b) => spaceName(a).localeCompare(spaceName(b))), [q, setQ] = useState(''), [asked, setAsked] = useState<string[]>([])
  const found = friends.filter((f) => spaceName(f).toLowerCase().includes(q.trim().toLowerCase())), now = spaces.get(s.id) ?? s
  const [who, setWho] = useState<'few' | 'all'>(wide ? 'all' : 'few'), all = who === 'all', [hours, setHours] = useState('24'), [uses, setUses] = useState('5'), [link, setLink] = useState('')
  return (
    <Dialog title={t('Bring people to {name}', { name: s.name })} onClose={onClose} foot={<><span className="grow" />{link ? <button className="button primary" onClick={onClose}>{t('Done')}</button> : <Button kind="primary" run={async () => setLink(await call<string>('invite', s.id, all ? 168 : Number(hours), all ? 1 : Number(uses), all))}>{t('Make a link')}</Button>}</>}>
      {(link || !friends.length) && <Empty small art={<Scene name={link ? 'party' : 'sky'} width={200} />} title={link ? t('Here\'s your link!') : t('One link and they\'re in')}><p>{link ? all ? t('It never ends and works for everybody. Put it wherever people can find it.') : t('Send it in private: whoever has it can join and read everything from the start.') : t('It opens in the app or in the browser. The link does the rest.')}</p></Empty>}
      {!link && friends.length > 0 && <div className="friends"><h3>{t('Your friends')}</h3>{friends.length > 6 && <label className="searchbox"><Search size={14} /><input placeholder={t('Find a friend')} aria-label={t('Find a friend')} value={q} onChange={(e) => setQ(e.target.value)} /></label>}
        <div className="people">{found.map((f) => { const id = peerOf(f), inside = now.members[id]?.active; return <div key={f.id}><Avatar s={f} id={id} size={32} /><span className="cut-line">{spaceName(f)}</span>{inside || asked.includes(id) ? <small className="here">{inside ? t('Already in') : t('Asked')}</small> : <Button run={() => call('inviteFriend', s.id, f.id).then(() => { setAsked((x) => [...x, id]) })}><UserPlus size={14} />{t('Invite')}</Button>}</div> })}{!found.length && <p className="muted">{t('Nope, nothing')}</p>}</div>
        <h3>{t('Or with a link')}</h3></div>}
      {link ? <CopyLine text={link} />
        : <>{wide && <div className="cases" role="radiogroup" aria-label={t('Who is it for?')}>{([['all', t('Everybody, forever'), t('One link for the whole world. It never ends.')], ['few', t('A few people'), t('You say how many, and for how long.')]] as const).map(([k, a, b]) => <button key={k} role="radio" aria-checked={who === k} onClick={() => setWho(k)}><b>{a}</b><small>{b}</small></button>)}</div>}
          {!all && <div className="two"><Field label={t('How many people?')}><Select label={t('How many people?')} value={uses} options={[{ value: '1', label: t('Just one') }, { value: '5', label: t('Up to 5') }, { value: '25', label: t('Up to 25') }]} onChange={setUses} /></Field><Field label={t('Works for')}><Select label={t('Works for')} value={hours} options={[{ value: '1', label: t('1 hour') }, { value: '24', label: t('1 day') }, { value: '168', label: t('7 days') }]} onChange={setHours} /></Field></div>}</>}
    </Dialog>
  )
}

const APP_TABS = [['me', 'Me', <UserRound size={16} />], ['account', 'Account', <ShieldCheck size={16} />], ['look', 'Look', <Palette size={16} />], ['pings', 'Pings', <Bell size={16} />], ['models', 'Your models', <Boxes size={16} />], ['secrets', 'Secrets', <Lock size={16} />], ['github', 'GitHub', <GitHubMark size={16} />], ['gifs', 'GIFs', <Clapperboard size={16} />], ['wires', 'Connection', <Cable size={16} />], ['key', 'Recovery key', <KeyRound size={16} />]] as const
/** Ports and keys of models belong to a computer. */
const SHOWN = APP_TABS.filter(([k]) => !WEB || (k !== 'models' && k !== 'wires' && k !== 'secrets'))
export function AppSettings({ onClose }: { onClose: () => void }): ReactNode {
  const { me: m, device, settings } = useStore()
  const me = m!
  const [tab, setTab] = useState<(typeof APP_TABS)[number][0]>(typeof settings === 'string' ? settings : 'look')
  const [name, setName] = useState(me.name), [avatar, setAvatar] = useState(me.avatar), [token, setToken] = useState(''), [port, setPort] = useState(String(me.port)), [key, setKey] = useState(''), [gif, setGif] = useState(''), [cli, setCli] = useState(false)
  useEffect(() => { void call<boolean>('hasGithubCli').then(setCli, () => {}); return () => { store.device = null } }, [])
  const dirty = name !== me.name || avatar !== me.avatar, moved = Number(port) !== me.port
  return (
    <Dialog size="tabs" title={t(APP_TABS.find((x) => x[0] === tab)![1])} onClose={onClose} nav={<><h2><span>{t('Settings')}</span></h2><Tabs value={tab} tabs={SHOWN} onChange={setTab} /><span className="grow" /><button className="navlink" onClick={() => { onClose(); show({ tour: true }) }}><Play size={14} />{t('Replay the intro')}</button><a className="navlink" href={GUIDE} target="_blank" rel="noreferrer"><BookOpen size={14} />{t('Guide')}</a><small>{`Airflow ${me.version}`}</small></>}
      foot={tab === 'me' && dirty ? <><span className="muted">{t('You changed something')}</span><span className="grow" /><button className="button" onClick={() => { setName(me.name); setAvatar(me.avatar) }}>{t('Undo')}</button><Button kind="primary" disabled={!name.trim()} run={() => call('profile', name.trim(), avatar).then(() => toast('Looking good'))}>{t('Save')}</Button></>
        : tab === 'wires' && moved ? <><span className="grow" /><Button kind="primary" disabled={!(Number(port) >= 1024 && Number(port) <= 65535)} run={() => call('settings', { port: Number(port) }).then(() => toast('Moved. Restart agents that are running'))}>{t('Use this port')}</Button></> : null}>
      {tab === 'me' && <><div className="profile"><PicturePick className="bigface" onPick={setAvatar}><Face id={me.id} avatar={avatar} size={88} /><span><Camera size={15} /></span></PicturePick><div><PicturePick onPick={setAvatar}>{t('Change picture')}</PicturePick>{avatar && <button className="link" onClick={() => setAvatar(null)}>{t('Back to the doodle')}</button>}</div></div>
        <Field label={t('Your name')}><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label={t('Your link')} hint={t('Anyone with it can send you a chat request')}><CopyLine text={me.contactLink} /></Field></>}
      {tab === 'account' && <Account />}
      {tab === 'look' && <><div className="themes" role="radiogroup" aria-label={t('Theme')}>{([['system', 'Same as my device'], ['light', 'Light'], ['dark', 'Dark']] as const).map(([k, l]) => <button key={k} role="radio" aria-checked={me.theme === k} onClick={() => void act(call('settings', { theme: k }))}><i className={k}><b /><b /><b /></i>{t(l)}</button>)}</div>
        <Field label={t('Language')}><Select<Language> label={t('Language')} value={me.language} options={[{ value: 'system', label: t('Same as my device') }, ...Object.entries(LANGUAGES).map(([k, l]) => ({ value: k as Language, label: l }))]} onChange={(language) => void act(call('settings', { language }))} /></Field></>}
      {tab === 'pings' && <><Switch on={me.notifications} onChange={(notifications) => void act(call('settings', { notifications }))} label={t('Ping me')} hint={WEB ? t('A notification while Airflow is open in the background.') : t('A notification on your computer, only while Airflow is in the background.')} />{WEB && <WebPings />}
        <div className="ask"><h3>{t('Cards in the corner')}<small>{t('For what happens in another channel while you\'re in the app')}</small></h3><Choice label={t('Cards in the corner')} value={prefText<'all' | 'me' | 'off'>('cards', 'me')} options={[['all', t('Everything')], ['me', t('Only about me')], ['off', t('Never')]]} onChange={(v) => setPrefText('cards', v)} /></div><Empty small art={<Scene name="mention" width={200} />} title={t('Only when it matters')}><p>{t('Someone calls you, texts you, or an agent needs a yes.')}</p></Empty></>}
      {tab === 'github' && (me.github ? <><Empty small art={<Scene name="party" width={200} />} title={t('GitHub is connected')}><p>{t('Your access stays on this device. It\'s only used to read your repos.')}</p><Button kind="danger" run={() => call('githubToken', null)}>{t('Disconnect')}</Button></Empty></> : <>
        <p className="muted">{t('Public repos work without any of this. Connect GitHub to pick from your own list and see your private ones too.')}</p>
        {cli && <div className="launch"><GitHubMark size={34} /><div><b>{t('You\'re already signed in on this computer')}</b><p>{t('Airflow can use the login of GitHub\'s command line tool. Your repos show up right away.')}</p></div><Button kind="primary" run={() => call<string>('githubCli').then((l) => toast(t('Hey {name}, you\'re in', { name: l })))}>{t('Use my GitHub login')}</Button></div>}
        {me.githubApp ? (device ? <Empty small title={device.userCode}><p>{t('Type this code on github.com and you\'re done.')}</p></Empty> : <Button kind="primary" run={() => call<string>('githubLogin').then((l) => toast(t('Hey {name}, you\'re in', { name: l })))}>{t('Sign in with GitHub')}</Button>)
          : <ol className="steps"><li><i>1</i><div><b>{t('Create a token on GitHub')}</b><p>{t('Pick the repos you want, then give read access to Contents, Issues, Pull requests, Actions, Discussions, Projects and Dependabot alerts. What you leave out stays grey in Repos.')}</p><a className="button" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">{t('Open GitHub')}<ExternalLink size={13} /></a></div></li>
            <li><i>2</i><div><b>{t('Paste it here')}</b><form className="inline" onSubmit={(e) => e.preventDefault()}><input type="password" autoComplete="off" aria-label={t('Token')} placeholder={t('github_pat_…')} value={token} onChange={(e) => setToken(e.target.value)} /><Button kind="primary" disabled={!token.trim()} run={() => call<string>('githubToken', token).then((l) => { setToken(''); toast(t('Hey {name}, you\'re in', { name: l })) })}>{t('Connect')}</Button></form></div></li></ol>}</>)}
      {tab === 'gifs' && (me.giphy && !me.gifsAway ? <Empty small art={<Scene name="party" width={200} />} title={t('GIFs are on')}><p>{t('Your key stays on this device. Whoever opens a chat with a GIF in it downloads that GIF from Giphy.')}</p><Button kind="danger" run={() => call('giphyKey', null)}>{t('Remove the key')}</Button></Empty> : <>
        <p className="muted">{t('GIFs come from Giphy. It wants a key, which is free and yours. When you send a GIF, everybody in the chat downloads it from Giphy, not from Airflow.')}</p>
        {me.gifsAway && <p className="muted">{t('GIFs go through your computer while it\'s on. Add a key here to have them without it.')}</p>}
        <ol className="steps"><li><i>1</i><div><b>{t('Get a key from Giphy')}</b><p>{t('Sign up, press Create an App, choose API and copy the key.')}</p><a className="button" href="https://developers.giphy.com/dashboard/" target="_blank" rel="noreferrer">{t('Open Giphy')}<ExternalLink size={13} /></a></div></li>
          <li><i>2</i><div><b>{t('Paste it here')}</b><form className="inline" onSubmit={(e) => e.preventDefault()}><input type="password" autoComplete="off" aria-label={t('Giphy key')} value={gif} onChange={(e) => setGif(e.target.value)} /><Button kind="primary" disabled={!gif.trim()} run={() => call('giphyKey', gif).then(() => { setGif(''); toast('GIFs are on') })}>{t('Turn on GIFs')}</Button></form></div></li></ol></>)}
      {tab === 'models' && <Endpoints />}
      {tab === 'secrets' && <Secrets />}
      {tab === 'wires' && <>{me.hostError && <p className="alert">{t('Agents can\'t get in.')} {t(me.hostError)}</p>}<Switch on={!!me.windows} onChange={(windows) => void act(call('settings', { windows }))} label={t('Open agents in windows of the terminal')} hint={t('Off, they run inside Airflow with no windows. Up to {n} are open at once on this computer. The others nap, and wake up when something arrives.', { n: me.seats ?? 0 })} /><Field label={t('Port for your agents')} hint={t('Change it only if something else is using it. Agents that Airflow set up get the new one on their own.')}><input inputMode="numeric" maxLength={5} value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))} /></Field>
        <Field label={t('Relay')} hint={t('It passes your messages along and can\'t read them')}><CopyLine text={me.relay} /></Field></>}
      {tab === 'key' && <><Empty small art={<Scene name="sky" width={200} />} title={t('This key is you')}><p>{t('Save it somewhere safe. It opens your account on another computer, and there\'s no password reset if you lose it. Never share it.')}</p>{!key && <Button kind="primary" run={async () => setKey(await call('recoveryKey'))}>{t('Show me the key')}</Button>}</Empty>{key && <CopyLine text={key} />}</>}
    </Dialog>
  )
}
