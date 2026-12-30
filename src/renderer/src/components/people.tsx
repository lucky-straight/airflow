// Who can do what: the window of a person and the window of a channel. Both write the same rules, from two sides.
import { useState, type ReactNode } from 'react'
import { Bot, Hash, Lock, MessageCircle } from 'lucide-react'
import type { Access, From, Level, Perm, Role, RoomRules, Settings } from '../../../shared/events.ts'
import { activeMembers, atLeast, can, DEFAULT_SETTINGS, has, levelIn, worksIn, type Harness, type SpaceState } from '../../../shared/reducer.ts'
import { t } from '../../../shared/i18n.ts'
import { act, agentsOf, aroundOf, call, channelsOf, each, groupsOf, isMine, nameIn, openChannel, show, store, toast, useStore } from '../store.ts'
import { placed } from './connect.tsx'
import { Scene } from './art.tsx'
import { Avatar, Button, Choice, Dialog, Empty, Field, Logo, ROLE, Select, Sure, Switch, Toggle } from './ui.tsx'

const RANK: Role[] = ['guest', 'member', 'moderator', 'admin', 'owner']
/** Everybody decides only about people below their own place. */
export const below = (s: SpaceState, id: string): boolean => { const me = s.members[store.me!.id], x = s.members[id]; return !!me && !!x && atLeast(s, me.id, 'admin') && !isMine(id) && RANK.indexOf(x.role) < RANK.indexOf(me.role) }
/** What each role may do, from the bottom up. */
export const ROLES = [['guest', 'Reads and chats. Nothing else'], ['member', 'Everything the Space allows to everybody'], ['moderator', 'Keeps the chat tidy: deletes messages, closes polls, unplugs agents'], ['admin', 'Changes the rules, the roles and who is in']] as const
export const PERM_TEXT: [Perm, string, string][] = [['createChannels', 'Create and edit channels', 'Names, topics, archiving'], ['invite', 'Invite people', 'Make links to join this Space'], ['addHarness', 'Plug in agents', 'Connect agents to this Space'], ['linkRepos', 'Add repos', 'The ones everybody sees in Repos'], ['createPolls', 'Start polls', 'Ask everybody to choose'], ['writeWiki', 'Write in the wiki', 'Everybody can read it'], ['manageSkills', 'Choose the skills', 'What the agents in here learn, and who gets what']]
export const fromWho = (): [From, string][] => [['guest', t('Everybody')], ['member', t('Members')], ['moderator', t('Moderators')], ['admin', t('Admins')]]
/** What can be decided in one channel. */
const ROOM: [keyof RoomRules, string, string][] = [['write', 'Write', 'The others read along'], ['agents', 'Call the agents', 'An agent always listens to its owner'], ['react', 'React with an emoji', ''], ['files', 'Send files', 'Pictures and documents'], ['polls', 'Start polls', 'Agents can still ask for permission']]
const levels = (): [Level, string][] => [['write', t('Writes')], ['read', t('Reads')], ['none', t('Locked out')]]
const OPEN: Access = { everyone: 'write', people: {} }
/** Back to nothing when nobody is treated differently from the others. */
const tidy = (a: Access): Access | null => { const people = Object.fromEntries(Object.entries(a.people).filter(([, l]) => l !== a.everyone)); return a.everyone === 'write' && !Object.keys(people).length ? null : { everyone: a.everyone, people } }

/** For everybody in the Space, whoever writes and whoever reads. */
export const Receipts = ({ value: c, onChange, disabled }: { value: Settings; onChange: (s: Settings) => void; disabled?: boolean }): ReactNode => <Switch disabled={disabled} on={!!c.receipts} onChange={(receipts) => onChange({ ...c, receipts })} label={t('Show who read a message')} hint={t('Under what you write you see who read it and at what time, and the others see it about you. Agents are not in it.')} />
export function PersonWindow({ s, id, onClose }: { s: SpaceState; id: string; onClose: () => void }): ReactNode {
  useStore()
  const m = s.members[id], mine = isMine(id), boss = below(s, id), owner = s.owner === store.me!.id
  if (!m?.active) return null
  const there = aroundOf(id), rooms = channelsOf(s).filter((c) => !c.agents), over = RANK.indexOf(m.role) >= RANK.indexOf('admin')
  const usual = (k: Perm): boolean => atLeast(s, id, s.settings.perms[k] ?? DEFAULT_SETTINGS.perms[k]!)
  type Say = 'role' | 'yes' | 'no'
  const save = (perms: typeof m.perms, write: boolean | undefined): void => void act(call('publish', s.id, { type: 'member.perms', user: id, perms, ...(write === undefined ? {} : { write }) }))
  const setPerm = (k: Perm, v: Say): void => { const perms = { ...m.perms }; if (v === 'role') delete perms[k]; else perms[k] = v === 'yes'; save(perms, m.write) }
  const say = (x: boolean | undefined): Say => (x === undefined ? 'role' : x ? 'yes' : 'no'), answers = (): [Say, string][] => [['role', t('Like the role')], ['yes', t('Yes')], ['no', t('No')]]
  const writes = RANK.indexOf(m.role) >= RANK.indexOf(s.settings.write ?? 'guest')
  return (
    <Dialog size={boss ? 'steps' : undefined} title={mine ? t('That\'s you') : m.name} onClose={onClose}>
      <div className="person"><Avatar s={s} id={id} size={72} /><div><h2>{m.name}</h2><p><span className={`role ${m.role}`}>{t(ROLE[m.role])}</span>{!mine && there.state !== 'offline' && <small className={`there ${there.state}`}><i />{there.label}</small>}</p></div><span className="grow" />
        {!mine && <Button kind="primary" run={async () => { const x = await call<string>('openLink', id); onClose(); openChannel(x, null) }}><MessageCircle size={15} />{t('Send a message')}</Button>}</div>
      {boss && <>
        <Field label={t('Role')}><Select<string> label={t('Role of {name}', { name: m.name })} value={m.role} options={ROLES.filter(([r]) => owner || r !== 'admin').map(([r, text]) => ({ value: r, label: t(ROLE[r]), hint: t(text) }))} onChange={(r) => void act(call('setRole', s.id, id, r))} /></Field>
        <h3>{t('Channels')}</h3>
        {over ? <p className="muted">{t('Admins can get in everywhere.')}</p> : <div className="policy">{rooms.map((c) => <div key={c.id}><span className="cut-line">#{c.name}</span><Choice label={t('What {name} can do in #{channel}', { name: m.name, channel: c.name })} value={levelIn(s, id, c.id)} options={levels()} onChange={(l) => void act(call('setAccess', s.id, c.id, tidy({ ...(c.access ?? OPEN), people: { ...c.access?.people, [id]: l } })).then(() => toast('Saved')))} /></div>)}</div>}
        <h3>{t('Exceptions for {name}', { name: m.name })}</h3><p className="muted">{t('The role decides, unless you say otherwise here.')}</p>
        <div className="policy">{!over && <div><span>{t('Write in the chats')}<small>{writes ? t('The role says yes') : t('The role says no')}</small></span><Choice label={t('Write in the chats')} value={say(m.write)} options={answers()} onChange={(v) => save(m.perms, v === 'role' ? undefined : v === 'yes')} /></div>}
          {PERM_TEXT.map(([k, label]) => <div key={k}><span>{t(label)}<small>{usual(k) ? t('The role says yes') : t('The role says no')}</small></span><Choice label={t(label)} value={say(m.perms[k])} options={answers()} onChange={(v) => setPerm(k, v)} /></div>)}</div>
        <div className="danger-zone"><p className="muted">{t('Removing someone changes the encryption key and cancels open invites. What was already received stays.')}</p><Sure ask={t('Remove from the Space')} yes={t('Yes, remove')} run={() => call('removeMember', s.id, id).then(onClose)} /></div></>}
    </Dialog>
  )
}

/** Everybody first, then who is different. */
export function AccessEditor({ s, value, onChange, disabled }: { s: SpaceState; value: Access; onChange: (a: Access) => void; disabled?: boolean }): ReactNode {
  const people = activeMembers(s).filter((m) => !atLeast(s, m.id, 'admin')), special = people.filter((m) => m.id in value.people), rest = people.filter((m) => !(m.id in value.people))
  return (
    <><div className="policy"><div><span>{t('Everybody')}<small>{{ write: t('Whoever joins later too'), read: t('They read along, quietly'), none: t('They see the name and a lock') }[value.everyone]}</small></span><Choice label={t('Everybody')} disabled={disabled} value={value.everyone} options={levels()} onChange={(everyone) => onChange({ ...value, everyone })} /></div>
      {special.map((m) => <div key={m.id}><span className="with-face"><Avatar s={s} id={m.id} size={26} />{m.name}</span><Choice label={m.name} disabled={disabled} value={value.people[m.id]} options={levels()} onChange={(l) => onChange({ ...value, people: { ...value.people, [m.id]: l } })} />{!disabled && <button className="link" onClick={() => { const { [m.id]: _, ...people } = value.people; onChange({ ...value, people }) }}>{t('Like everybody')}</button>}</div>)}</div>
      {!disabled && rest.length > 0 && <Select<string> className="snug" label={t('Make an exception for somebody')} value="" empty={t('Make an exception for somebody')} options={rest.map((m) => ({ value: m.id, label: m.name, icon: <Avatar s={s} id={m.id} size={20} />, hint: t(ROLE[m.role]) }))} onChange={(u) => onChange({ ...value, people: { ...value.people, [u]: value.everyone === 'write' ? 'none' : 'write' } })} />}
      <p className="muted">{t('Admins can get in everywhere. Agents go where their owner can write.')}</p></>
  )
}
/** The agents that have this channel as their place. Each one is moved by its owner. */
function Workers({ s, id }: { s: SpaceState; id: string }): ReactNode {
  const list = agentsOf(s).filter((h) => isMine(h.owner) || worksIn(s, h, id))
  if (!list.length) return null
  const put = (h: Harness, on: boolean): void => { void act(call('publish', s.id, { type: 'harness.update', harness: h.id, config: placed(s, h, id, on) })) }
  return <><h3>{t('Agents who work here')}</h3><p className="muted">{t('The first one answers here without being called by name, the next ones when somebody calls them. Other agents find them here too, and what they tell each other stays on the agents\' side.')}</p>
    <div className="people">{list.map((h) => <div key={h.id}><Logo kind={h.config.kind} size={30} /><span>{h.config.name}<small>{h.config.channels ? channelsOf(s).filter((c) => !c.agents && h.config.channels!.includes(c.id)).map((c) => '#' + c.name).join(', ') || t('Nowhere yet') : t('In every channel, when somebody calls it')}</small></span>{isMine(h.owner) ? <Toggle on={h.config.channels !== null && h.config.channels.includes(id)} label={t('{name} works here', { name: h.config.name })} onChange={(on) => put(h, on)} /> : <span className="muted here">{t('Works here')}</span>}</div>)}</div></>
}
/** The heading a channel stands under. People make up the names. */
export const GroupPick = ({ s, value, onChange }: { s: SpaceState; value: string | null; onChange: (v: string | null) => void }): ReactNode => (
  <Field label={t('Group')} hint={t('Channels of the same group stand together under its name.')}><Select className="snug" label={t('Group')} value={value ?? ''} custom={(x) => t('New group "{name}"', { name: x.slice(0, 40) })} options={[{ value: '', label: t('No group') }, ...[...new Set([...groupsOf(s), ...(value ? [value] : [])])].map((g) => ({ value: g, label: g }))]} onChange={(v) => onChange(v.trim().slice(0, 40) || null)} /></Field>
)
/** Makes a group, or changes its name and what is in it. */
export function GroupWindow({ s, name: old, onClose }: { s: SpaceState; name: string; onClose: () => void }): ReactNode {
  const all = channelsOf(s).filter((c) => !c.agents || has(s, 'backstage')), was = all.filter((c) => old && c.group === old).map((c) => c.id)
  const [name, setName] = useState(old), [ids, setIds] = useState<string[]>(was), to = name.trim(), taken = to !== old && groupsOf(s).includes(to)
  const save = (group: string, inside: string[]): Promise<void> => each(all.filter((c) => (inside.includes(c.id) ? c.group !== group : was.includes(c.id))), (c) => call('publish', s.id, { type: 'channel.update', channel: c.id, group: inside.includes(c.id) ? group : null })).then(async () => {
    // With another name it stays where it was.
    const at = s.settings.sections?.indexOf('g:' + old) ?? -1
    if (group && group !== old && at >= 0 && atLeast(s, store.me!.id, 'admin')) await call('publish', s.id, { type: 'space.update', settings: { ...s.settings, sections: s.settings.sections!.with(at, 'g:' + group) } })
    onClose()
  })
  return (
    <Dialog title={old ? t('Change the group') : t('New group')} onClose={onClose} foot={<>{old && <Sure ask={t('Take the group apart')} yes={t('Yes, the channels stay')} run={() => save('', [])} />}<span className="grow" /><Button kind="primary" disabled={!to || !ids.length} run={() => save(to, ids)}>{t('Save')}</Button></>}>
      <Field label={t('Name')} hint={taken ? t('There is already a group with this name: they become one.') : undefined}><input autoFocus value={name} maxLength={40} placeholder={t('develop')} onChange={(e) => setName(e.target.value)} /></Field>
      <h3>{t('Which channels?')}</h3>
      <div className="checks tall">{all.map((c) => <label key={c.id}><input type="checkbox" checked={ids.includes(c.id)} onChange={(e) => setIds(e.target.checked ? [...ids, c.id] : ids.filter((x) => x !== c.id))} />{c.agents ? <Bot size={14} /> : c.access ? <Lock size={13} /> : '#'}{c.name}{c.group && c.group !== old && <small>{c.group}</small>}</label>)}</div>
    </Dialog>
  )
}
export function ChannelWindow({ s, id, onClose }: { s: SpaceState; id: string; onClose: () => void }): ReactNode {
  useStore()
  const c = s.channels[id], admin = atLeast(s, store.me!.id, 'admin'), edits = can(s, store.me!.id, 'createChannels')
  const [name, setName] = useState(c?.name ?? ''), [topic, setTopic] = useState(c?.topic ?? ''), [group, setGroup] = useState<string | null>(c?.group ?? null), [access, setAccess] = useState<Access>(c?.access ?? OPEN), [rules, setRules] = useState<RoomRules>(c?.rules ?? {})
  if (!c || c.archived) return null
  const words = name.trim() !== c.name || topic.trim() !== c.topic || group !== c.group, doors = JSON.stringify(tidy(access)) !== JSON.stringify(c.access)
  const same = (a: RoomRules, b: RoomRules): boolean => ROOM.every(([k]) => a[k] === b[k]), limits = !same(rules, c.rules)
  const like = (k: keyof RoomRules): string => { const who = k === 'write' ? s.settings.write ?? 'guest' : k === 'polls' ? s.settings.perms.createPolls : 'guest'; return who === 'owner' ? t('Owner') : fromWho().find((x) => x[0] === who)![1] }
  const last = channelsOf(s).filter((x) => x.agents === c.agents).length < 2, locked = !!tidy(access)
  const save = async (): Promise<void> => {
    if (words) await call('publish', s.id, { type: 'channel.update', channel: id, name: name.trim(), topic: topic.trim(), ...(group !== c.group ? { group } : {}) })
    if (limits) await call('publish', s.id, { type: 'channel.update', channel: id, rules })
    if (doors) await call('setAccess', s.id, id, tidy(access))
    toast('Saved'); onClose()
  }
  return (
    <Dialog size="steps" title={<span className="titled">{c.agents ? <Bot size={19} /> : c.access ? <Lock size={18} /> : <Hash size={19} />}{c.name}</span>} onClose={onClose}
      foot={(edits || admin) && <>{edits && !last && <Sure ask={t('Archive')} yes={t('Yes, archive')} run={() => call('publish', s.id, { type: 'channel.update', channel: id, archived: true }).then(onClose)} />}<span className="grow" /><Button kind="primary" disabled={!name.trim() || (!words && !doors && !limits)} run={save}>{t('Save')}</Button></>}>
      <Field label={t('Name')}><input disabled={!edits} value={name} maxLength={80} onChange={(e) => setName(e.target.value.toLowerCase().replace(/\s+/g, '-'))} /></Field>
      <Field label={t('What\'s it about?')} hint={t('Agents read this too, so it helps them stay on topic')}><input disabled={!edits} value={topic} maxLength={300} onChange={(e) => setTopic(e.target.value)} /></Field>
      {edits && <GroupPick s={s} value={group} onChange={setGroup} />}
      {!c.agents && has(s, 'backstage') && <Workers s={s} id={id} />}
      <h3>{t('Who gets in')}</h3>
      <AccessEditor s={s} value={access} onChange={setAccess} disabled={!admin} />
      {admin && locked && <p className="alert">{c.access ? t('It has keys of its own: whoever is locked out can\'t open what gets written here.') : t('From now on it gets keys of its own. What was written before is hidden from the ones locked out, but their computers already received it.')}</p>}
      {!c.agents && <><h3>{t('Who can do what in here')}</h3><div className="policy">{ROOM.map(([k, label, hint]) => <div key={k}><span>{t(label)}{hint && <small>{t(hint)}</small>}</span>
        <Select<From | ''> label={t(label)} disabled={!admin} value={rules[k] ?? ''} options={[{ value: '', label: t('Like the Space ({who})', { who: like(k) }) }, ...fromWho().map(([value, label]) => ({ value, label }))]} onChange={(v) => { const { [k]: _, ...rest } = rules; setRules(v ? { ...rest, [k]: v } : rest) }} /></div>)}</div>
        <p className="muted">{t('Whoever is named in the list above follows that.')}</p></>}
    </Dialog>
  )
}
/** Instead of the chat, for whoever may not read it. */
export function Shut({ s, channel }: { s: SpaceState; channel: string }): ReactNode {
  const bosses = activeMembers(s).filter((m) => atLeast(s, m.id, 'admin')).slice(0, 3)
  return <div className="page"><Empty art={<Scene name="locked" width={230} />} title={t('#{name} is locked', { name: s.channels[channel].name })}><p>{t('You can see it\'s there, but not what\'s inside. Need to get in? Ask {names}.', { names: bosses.map((m) => nameIn(s, m.id)).join(', ') })}</p></Empty></div>
}
export const openPerson = (space: string, id: string): void => { if (isMine(id)) show({ settings: 'me' }); else show({ person: { space, id } }) }
