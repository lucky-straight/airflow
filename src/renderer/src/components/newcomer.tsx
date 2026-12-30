// One more agent in a team that is there already: a channel, a place to work, and a line in the roles of the others, so that they know about it.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, Check, FolderOpen, History, UserPlus } from 'lucide-react'
import type { Project } from '../../../main/desks.ts'
import type { HarnessConfig, Policy } from '../../../shared/events.ts'
import { kindLabel } from '../../../shared/harnesses.ts'
import type { Desk } from '../../../shared/ipc.ts'
import { areaNames, tidy } from '../../../shared/names.ts'
import { can, DEFAULT_POLICY, has, type Skill, type SpaceState } from '../../../shared/reducer.ts'
import { chiefOf, chiefText, partOf, partsIn, partText, whereText, withOne } from '../../../shared/roles.ts'
import { t } from '../../../shared/i18n.ts'
import { act, agentsOf, call, channelsOf, coming, folderName, isMine, moodOf, openChannel, patiently, scan, squadOf, store, useStore } from '../store.ts'
import { Scene } from './art.tsx'
import { Fold, Obey, Vibes } from './connect.tsx'
import { WakeButton } from './harness.tsx'
import { PastChats, Picked, RESUMES, type Found } from './start.tsx'
import { hire } from './team.tsx'
import { Bones, Button, Dialog, Field, Logo, Select, Switch } from './ui.tsx'

export function Newcomer({ s, team, onClose }: { s: SpaceState; team: string; onClose: () => void }): ReactNode {
  const { me, found } = useStore(), crew = agentsOf(s).filter((h) => squadOf(h) === team), mine = crew.filter((h) => isMine(h.owner))
  /** The role that came with the team. A text that somebody wrote by hand has no list of the parts, and is left alone. */
  const roleOf = (now: SpaceState, id: string): Skill | undefined => Object.values(now.skills).find((x) => x.kind === 'context' && x.agents?.length === 1 && x.agents[0] === id && partsIn(x.text).length > 0)
  const [lead, setLead] = useState(() => chiefOf(crew.flatMap((h) => { const r = roleOf(s, h.id); return r ? [{ id: h.id, name: h.config.name, text: r.text }] : [] })) ?? mine[0]?.id ?? ''), chief = mine.find((h) => h.id === lead) ?? mine[0]
  const [who, setWho] = useState(''), [name, setName] = useState(''), [topic, setTopic] = useState(''), [chat, setChat] = useState<Found | null>(null), [picking, setPicking] = useState(false)
  const [p, setP] = useState<Project | null>(null), [brief, setBrief] = useState(''), [policy, setPolicy] = useState<Policy>(chief?.config.policy ?? DEFAULT_POLICY), [obey, setObey] = useState<HarnessConfig['instruct']>(chief?.config.instruct ?? 'owner'), [always, setAlways] = useState(me!.harnesses.find((h) => h.id === chief?.id)?.alwaysOn !== false)
  // What is already done stays done, so trying again goes on from there.
  const room = useRef(''), hired = useRef<{ id: string; sort?: Desk['sort']; said: string } | null>(null), [busy, setBusy] = useState(false), [over, setOver] = useState(false), [error, setError] = useState('')
  useEffect(() => {
    void scan()
    const dirs = me!.harnesses.filter((h) => h.dir && !h.on && crew.some((x) => x.id === h.id)).map((h) => h.dir!)
    if (dirs.length) void call<Project | null>('together', dirs).then((x) => setP((had) => had ?? x), () => {})
  }, [])

  const kinds = (found ?? []).filter((f) => f.auto).sort((a, b) => Number(a.folder === 'no') - Number(b.folder === 'no')), single = (k: string): boolean => kinds.find((f) => f.kind === k)?.folder === 'no'
  const old = me!.harnesses.filter((h) => !h.on && !crew.some((x) => x.id === h.id) && (s.harnesses[h.id]?.active || single(h.kind)))
  const options = [...kinds.filter((k) => !single(k.kind) || !me!.harnesses.some((h) => h.kind === k.kind && !h.on)).map((k) => ({ value: 'new:' + k.kind, label: t('A new {name}', { name: kindLabel(k.kind) }), icon: <Logo kind={k.kind} size={20} />, group: t('New in the team') })), ...old.map((h) => ({ value: 'old:' + h.id, label: h.name, icon: <Logo kind={h.kind} size={20} />, hint: h.dir ? folderName(h.dir) : undefined, group: t('Already with you') }))]
  const value = options.some((o) => o.value === who) ? who : options[0]?.value ?? '', id = value.startsWith('old:') ? value.slice(4) : undefined, local = me!.harnesses.find((h) => h.id === id), kind = local?.kind ?? value.slice(4)
  const word = name.trim(), there = channelsOf(s).find((c) => !c.agents && c.name.toLowerCase() === word.toLowerCase()), open = channelsOf(s).map((c) => c.name), part = there?.name ?? word
  const from = chat?.dir && !chat.gone ? chat.dir : p?.root, tells = has(s, 'skills') && can(s, me!.id, 'manageSkills')
  const wrong = hired.current ? '' : !value || !chief ? ' ' : !tidy(name) ? t('Give its part a name') : !there && !room.current && !can(s, me!.id, 'createChannels') ? t('Only admins can open new channels here. Use the names of channels that are already there') : !id && !from ? t('Choose a folder') : ''
  const choose = (x: Found): void => { setPicking(false); setChat(x); if (!word) setName(areaNames([x], open)[0]); if (!topic.trim()) setTopic(x.title.slice(0, 300)) }
  const look = async (): Promise<void> => { const dir = await call<string | null>('pickFolder'); if (dir) { setP(await call<Project>('project', dir)); if (chat) setChat({ ...chat, dir }) } }

  /** Everybody in the team hears about it: the coordinator, to hand out work, and the others, to know whom to ask. */
  const tell = async (one: string): Promise<void> => {
    const now = (): SpaceState => store.spaces.get(s.id)!, called = (x: string): string => now().harnesses[x]?.config.name ?? '', new_ = called(one), put = (body: object): Promise<unknown> => patiently(() => call('publish', s.id, { type: 'skill.put', ...body }))
    const homeOf = (x: string): { name: string; topic: string }[] => channelsOf(now()).filter((c) => !c.agents && now().harnesses[x]?.config.channels?.includes(c.id))
    // Copies of one repository, as long as that is true for all of them.
    const before = roleOf(now(), chief!.id)?.text, sort = hired.current!.sort, copy = before ? before.includes(whereText(true)) && (!sort || sort === 'copy') : sort === 'copy'
    const fresh = async (agent: string, text: string): Promise<void> => {
      const title = t('Role of {name}', { name: called(agent) }), before = Object.values(now().skills).find((x) => x.name.toLowerCase() === title.toLowerCase())
      // Words that somebody wrote by hand stay, after the new ones.
      const kept = before && !partsIn(before.text).length ? '\n\n' + before.text : ''
      await put({ skill: before?.id ?? null, name: title, kind: 'context', description: t('Its place in the team of {project}', { project: team }), text: (text + kept).slice(0, 60_000), files: before?.files ?? [], agents: [agent], source: null })
    }
    if (!roleOf(now(), chief!.id)) await fresh(chief!.id, [chiefText(team, homeOf(chief!.id)[0]?.name ?? part), crew.filter((h) => h.id !== chief!.id).flatMap((h) => homeOf(h.id).slice(0, 1).map((c) => partOf(c.name, c.topic, [h.config.name]))).concat(partOf(part, topic, [new_])).join('\n'), whereText(copy)].join('\n\n'))
    for (const h of crew) {
      const r = roleOf(now(), h.id); if (!r) continue
      const text = (copy ? r.text : r.text.replace(whereText(true), whereText(false)))
      const next = withOne(text, part, topic, new_).slice(0, 60_000)
      if (next !== r.text) await put({ skill: r.id, name: r.name, kind: r.kind, description: r.description, text: next, files: r.files, agents: r.agents, source: r.source })
    }
    await fresh(one, [partText(`#${part}${topic.trim() ? ` (${topic.trim()})` : ''}`, team, called(chief!.id), me!.name), partsIn(roleOf(now(), chief!.id)!.text).join('\n'), whereText(copy)].join('\n\n'))
  }
  const add = async (): Promise<void> => {
    setError(''); setBusy(true)
    try {
      room.current ||= there?.id ?? await patiently(() => call<string>('publish', s.id, { type: 'channel.create', name: word, topic: topic.trim(), group: channelsOf(s).find((c) => !c.agents && c.group && chief!.config.channels?.includes(c.id))?.group ?? team.slice(0, 40) }))
      hired.current ??= await hire(s, { key: 0, kind, id, from: chat ? { session: { id: chat.id, title: chat.title } } : undefined }, { channel: room.current, name: part, base: tidy(name), group: team, policy, obey, always, brief: brief.trim(), from, stay: !!chat })
      if (tells) await tell(hired.current.id)
      setOver(true)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  const title = <span className="titled">{over ? t('One more in the team!') : t('Add an agent to {name}', { name: team })}</span>
  if (over) {
    const h = store.spaces.get(s.id)!.harnesses[hired.current!.id], desk = channelsOf(s).find((c) => !c.agents && chief!.config.channels?.includes(c.id))
    return <Dialog firm size="steps" title={title} onClose={onClose} foot={<><span className="grow" /><button className="button primary" onClick={() => { onClose(); openChannel(s.id, desk?.id ?? room.current) }}>{t('Take me to #{name}', { name: desk?.name ?? word })}<ArrowRight size={15} /></button></>}>
      <div className="stage-in"><div className="center"><Scene name="party" width={170} /></div>
        <ul className="checklist"><li className="done"><i><Check size={13} strokeWidth={3} /></i><span>{hired.current!.said}</span></li>{tells && <li className="done"><i><Check size={13} strokeWidth={3} /></i><span>{t('Its role is written, and the others know it is here. Those already open hear it with their next message')}</span></li>}</ul>
        {!tells && <p className="alert">{t('In this Space only admins can give roles, so tell {name} yourself who joined and what it looks after.', { name: chief!.config.name })}</p>}
        <div className="people"><div><Logo kind={h.config.kind} size={32} /><span>{h.config.name}<small>#{word}</small></span>{moodOf(h.id).state !== 'offline' ? <span className="muted here">{t('Here')}</span> : coming(h.id) ? <span className="muted here">{t('On its way')}</span> : <WakeButton id={h.id} kind={h.config.kind} small inline />}</div></div></div></Dialog>
  }
  return (
    <Dialog firm size="steps" title={title} onClose={onClose} foot={<>{(error || wrong.trim()) && <span className={error ? 'bad' : 'muted'} role={error ? 'alert' : undefined}>{error ? t(error) : wrong}</span>}<span className="grow" /><Button kind="primary" disabled={!!wrong || busy} run={add}><UserPlus size={15} />{error ? t('Try again') : t('Add it to the team')}</Button></>}>
      <div className="stage-in">
        <p className="lead">{t('It gets a channel, a place to work and a role. The others hear about it, so the coordinator can hand it work.')}</p>
        {found === null ? <Bones n={3} /> : !options.length ? <p className="alert">{t('I found no agents on this computer that Airflow can set up by itself, like Claude Code, OpenCode, Hermes or Goose.')}</p> : <fieldset className="plain" disabled={busy || !!hired.current}>
          <Field label={t('Who joins?')}><Select label={t('Who joins?')} value={value} options={options} onChange={(v) => { setWho(v); setChat(null) }} /></Field>
          {RESUMES.has(kind) && (chat ? <Picked kind={kind} title={chat.title} onDrop={() => setChat(null)} /> : <button type="button" className="nudge tall" onClick={() => setPicking(true)}><History size={18} />{t('Go on from a chat you already had')}</button>)}
          <Field label={t('What is its part called?')} hint={!word ? undefined : there ? t('#{name} is already here, so it works there with whoever is in it', { name: there.name }) : t('It gets a channel of its own, #{name}', { name: word })}><input autoFocus value={name} maxLength={40} placeholder={t('tests')} onChange={(e) => setName(e.target.value.toLowerCase().replace(/\s+/g, '-'))} /></Field>
          <Field label={t('What does it look after?')} hint={t('The coordinator reads this to decide what to hand it.')}><input value={topic} maxLength={300} placeholder={t('Tests, and bugs you can make happen again')} onChange={(e) => setTopic(e.target.value)} /></Field>
          {!id && <Field label={t('The folder they work on')} hint={!p?.git || chat ? undefined : p.changes ? t('You have changes that are not committed. The copies start from the last commit, without them.') : t('The copies go in a folder next to it. Files that git ignores, like .env, stay where they are.')}><button type="button" className={`folder ${from ? 'set' : ''}`} title={from} onClick={() => void act(look())}><FolderOpen size={17} /><span>{from ?? t('Choose a folder')}</span>{from && <em>{t('Change')}</em>}</button></Field>}
          {mine.length > 1 && <Field label={t('Who coordinates?')}><Select label={t('Who coordinates?')} value={chief?.id ?? ''} options={mine.map((h) => ({ value: h.id, label: h.config.name, icon: <Logo kind={h.config.kind} size={20} /> }))} onChange={setLead} /></Field>}
          {!(id && s.harnesses[id]?.active) && <><h3>{t('How much freedom does it get?')}</h3><Vibes label={t('How much freedom does it get?')} value={policy} onChange={setPolicy} /><Obey value={obey} onChange={setObey} /></>}
          {!id && <Switch on={always} onChange={setAlways} label={t('Wake it up when there is work')} hint={t('Airflow opens an agent by itself when a message arrives for it. Off, you open them when you want.')} />}
          <div className="briefs"><Fold label={t('Something it has to know')}><textarea aria-label={t('Something it has to know')} rows={3} maxLength={20_000} value={brief} placeholder={t('What this one has to know, on top of the rest')} onChange={(e) => setBrief(e.target.value)} /></Fold></div></fieldset>}
        {picking && <PastChats kind={kind} project={p?.root} note={id && moodOf(id).state !== 'offline' ? t('{name} is open. Pick a chat and it stops what it is doing, then opens again from there.', { name: local!.name }) : undefined} onClose={() => setPicking(false)} onPick={choose} />}
      </div>
    </Dialog>
  )
}
