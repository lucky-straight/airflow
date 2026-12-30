// Plugging an agent in: pick it, say what it may do, and let the app do the wiring.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Bot, Check, ChevronDown, ChevronLeft, ExternalLink, FolderOpen, FolderPlus, Leaf, Lock, RotateCw, ShieldCheck, SlidersHorizontal, X, Zap } from 'lucide-react'
import { CAPABILITIES, type Capability, type HarnessConfig, type Policy, type Verdict } from '../../../shared/events.ts'
import { DEFAULT_POLICY, effectivePolicy, has, inChannel, instructors, type Harness, type SpaceState } from '../../../shared/reducer.ts'
import { enforces, HARNESS_KINDS, kindLabel, type SetupStep } from '../../../shared/harnesses.ts'
import type { Found } from '../../../main/connect.ts'
import { plural, t } from '../../../shared/i18n.ts'
import type { Start } from '../../../shared/ipc.ts'
import { act, agentsOf, call, celebrate, channelsOf, each, folderName, isMine, moodOf, openChannel, openRooms, publish, scan, show, store, spacesOf, toast, useStore, WEB } from '../store.ts'
import { Scene } from './art.tsx'
import { TeamUp, WakeButton } from './harness.tsx'
import { Chats, goOn, Picked, RESUMES } from './start.tsx'
import { Waking } from './waking.tsx'
import { Bones, Button, Choice, CodeBox, CopyLine, Dialog, Dot, Empty, Face, Field, Logo, SearchBox, Select, Switch, TeamMark } from './ui.tsx'

const CAPABILITY_TEXT: Record<Capability, [string, string]> = {
  edit: ['Touch files', 'Create and change them'], shell: ['Run commands', 'Anything in the terminal'], network: ['Go online', 'Downloads, installs, web pages'],
  git: ['Mess with git history', 'Commit, merge, switch branch'], push: ['Push to GitHub', 'Push, pull requests, releases'],
  destructive: ['Do scary stuff', 'Delete, reset, force push, sudo'], deploy: ['Ship it', 'Publish packages, reach servers']
}
const ORDER: Verdict[] = ['allow', 'ask', 'deny']
const all = (v: Verdict): Policy => Object.fromEntries(CAPABILITIES.map((k) => [k, v])) as Policy
const VIBES = [
  ['chill', 'Chill', 'Does its thing, asks before pushing, deleting or shipping', <Leaf size={18} />, DEFAULT_POLICY],
  ['careful', 'Careful', 'Checks with you before anything that leaves a mark', <ShieldCheck size={18} />, all('ask')],
  ['locked', 'Look, don\'t touch', 'Can read and chat. Everything else is off', <Lock size={18} />, all('deny')]
] as const

export function PolicyEditor({ value, floor, onChange, disabled }: { value: Policy; floor?: Policy; onChange: (v: Policy) => void; disabled?: boolean }): ReactNode {
  const said: Record<Verdict, string> = { allow: t('Go for it'), ask: t('Ask first'), deny: t('Nope') }, tighter = floor ? CAPABILITIES.filter((k) => ORDER.indexOf(floor[k]) > ORDER.indexOf(value[k])).length : 0
  return (
    <>{tighter > 0 && <p className="alert calm">{plural(tighter, 'On {n} of these the Space is stricter than you. The stricter rule always wins, so in here the Space decides it.', 'On {n} of these the Space is stricter than you. The stricter rule always wins, so in here the Space decides them.')}</p>}<div className="policy">{CAPABILITIES.map((k) => {
      const required = floor && ORDER.indexOf(floor[k]) > ORDER.indexOf(value[k]) ? floor[k] : null
      return <div key={k}><span>{t(CAPABILITY_TEXT[k][0])}<small>{required ? t('You said “{yours}”, the Space says “{rule}”', { yours: said[value[k]], rule: said[required] }) : t(CAPABILITY_TEXT[k][1])}</small></span>
        <Choice label={t(CAPABILITY_TEXT[k][0])} disabled={disabled} value={required ?? value[k]} shut={floor && { list: ORDER.slice(0, ORDER.indexOf(floor[k])), why: t('The Space does not allow this') }} options={ORDER.map((v) => [v, said[v]])} onChange={(v) => onChange({ ...value, [k]: v })} /></div>
    })}</div></>
  )
}
export const Vibes = ({ value, onChange, label }: { value: Policy; onChange: (p: Policy) => void; label: string }): ReactNode => (
  <div className="vibes" role="radiogroup" aria-label={label}>{VIBES.map(([k, title, text, icon, policy]) => <button type="button" key={k} role="radio" aria-checked={CAPABILITIES.every((x) => value[x] === policy[x])} onClick={() => onChange(policy)}>{icon}<b>{t(title)}</b><small>{t(text)}</small></button>)}</div>
)
/** Who may give orders to agents of yours. Only their owner chooses it, because they run on the owner's computer. */
export const Obey = ({ value, onChange }: { value: HarnessConfig['instruct'] | ''; onChange: (v: HarnessConfig['instruct']) => void }): ReactNode => (
  <><div className="ask"><h3>{t('Who can boss them around?')}</h3><Choice label={t('Who can boss them around?')} value={value as HarnessConfig['instruct']} options={[['owner', t('Just me')], ['admins', t('Admins')], ['moderators', t('Moderators')], ['members', t('Everybody')]]} onChange={onChange} /></div>
    {value && value !== 'owner' && <p className="alert">{t('Heads up: they run on your computer. Anyone who can boss them around can use your files and accounts, within their limits. Admins can also say yes for you when they ask.')}</p>}</>
)
/** What your agents in a Space do when somebody else writes to them, where people look for it: next to what everybody may do. */
export function Listeners({ s }: { s: SpaceState }): ReactNode {
  const mine = agentsOf(s).filter((h) => isMine(h.owner)), all = mine.every((h) => h.config.instruct === mine[0].config.instruct)
  if (!mine.length) return null
  const who = all ? { owner: t('Just me'), admins: t('Admins'), moderators: t('Moderators'), members: t('Everybody') }[mine[0].config.instruct] : t('Not all the same')
  return <div className="policy"><div><span>{t('Boss your agents around')}<small>{t('You decide for your own agents, and so does everybody else, admins included')}</small></span><button type="button" className="button" aria-label={t('Boss your agents around: {who}. Change it', { who })} onClick={() => show({ free: { space: s.id, ids: mine.map((h) => h.id) } })}>{who}<em className="muted">{t('Change')}</em></button></div></div>
}
/** The rules that some of your agents have now, one for each Space they are in. */
const freedomsOf = (ids: string[], space: string | null): { s: SpaceState; h: Harness }[] => [...store.spaces.values()].filter((s) => !space || s.id === space).flatMap((s) => ids.flatMap((id) => { const h = s.harnesses[id]; return h?.active && isMine(h.owner) ? [{ s, h }] : [] }))
const vibeOf = (list: { h: Harness }[]): (typeof VIBES)[number] | undefined => VIBES.find(([, , , , policy]) => list.every(({ h }) => CAPABILITIES.every((k) => h.config.policy[k] === policy[k])))
/** Says how free one or more agents are, and opens the window that changes it. */
export function Freedom({ ids, space, row }: { ids: string[]; space: string | null; /** As wide as the card it is in. */ row?: boolean }): ReactNode {
  const list = freedomsOf(ids, space), v = vibeOf(list)
  if (!list.length) return null
  const word = v ? t(v[1]) : ids.length > 1 ? t('A bit of everything') : t('Its own mix')
  return <button type="button" className={row ? 'freedom' : 'button'} title={t('How much freedom it has. Press to change it')} aria-label={t('Freedom: {what}. Change it', { what: word })} onClick={() => show({ free: { space, ids } })}>{v ? v[3] : <SlidersHorizontal size={18} />}<span>{word}</span>{row && <em>{t('Change')}</em>}</button>
}
/** Changes how free some agents are, after they were added. */
export function FreedomWindow({ ids, space, onClose }: { ids: string[]; space: string | null; onClose: () => void }): ReactNode {
  useStore()
  const list = freedomsOf(ids, space), now = vibeOf(list), [pick, setPick] = useState<Policy | null>(null), [boss, setBoss] = useState<HarnessConfig['instruct'] | null>(null)
  const same = list.every(({ h }) => CAPABILITIES.every((k) => h.config.policy[k] === list[0].h.config.policy[k])), value = pick ?? (same ? list[0]?.h.config.policy : undefined)
  const agents = [...new Map(list.map((x) => [x.h.id, x])).values()], one = agents.length === 1 ? agents[0] : null, places = [...new Set(list.map((x) => x.s.name))]
  useEffect(() => { if (!list.length) onClose() }, [list.length])
  if (!list.length) return null
  const tighter = !!value && list.some(({ s, h }) => { const real = effectivePolicy(s, { ...h, config: { ...h.config, policy: value } }); return CAPABILITIES.some((k) => real[k] !== value[k]) })
  const next = (h: Harness): HarnessConfig => ({ ...h.config, policy: pick ?? h.config.policy, instruct: boss ?? h.config.instruct })
  const save = (): Promise<void> => each(list.filter(({ h }) => next(h).instruct !== h.config.instruct || CAPABILITIES.some((k) => h.config.policy[k] !== next(h).policy[k])), ({ s, h }) => call('publish', s.id, { type: 'harness.update', harness: h.id, config: next(h) })).then(() => { onClose(); toast('Saved') })
  return (
    <Dialog size="free" title={one ? t('How free is {name}?', { name: one.h.config.name }) : t('How free are they?')} onClose={onClose} foot={<>{one && <button className="button quiet" onClick={() => { onClose(); show({ agent: { id: one.h.id, space: space ?? one.s.id, tab: 'rules' } }) }}><SlidersHorizontal size={14} />{t('Rule by rule')}</button>}<span className="grow" /><button className="button quiet" onClick={onClose}>{t('Never mind')}</button><Button kind="primary" disabled={!pick && !boss} run={save}>{one ? t('Save') : plural(agents.length, 'Change {n} agent', 'Change {n} agents')}</Button></>}>
      {!one && <div className="stack-row crowd-row">{agents.map(({ h }) => <span key={h.id}><Logo kind={h.config.kind} size={22} />{h.config.name}<small>{(() => { const v = vibeOf(list.filter((x) => x.h.id === h.id)); return v ? t(v[1]) : t('Its own mix') })()}</small></span>)}</div>}
      <Vibes label={t('How much freedom does it get?')} value={value ?? ({} as Policy)} onChange={setPick} />
      {!now && !pick && <p className="muted">{one ? t('Right now it has rules of its own. Picking one of these replaces them.') : t('Right now they are not all the same. Picking one of these makes them equal.')}</p>}
      <Obey value={boss ?? (list.every(({ h }) => h.config.instruct === list[0].h.config.instruct) ? list[0].h.config.instruct : '')} onChange={setBoss} />
      {tighter && <p className="alert calm">{t('Somewhere in here the Space is stricter than this. The stricter rule always wins.')}</p>}
      <p className="muted">{!space && places.length > 1 && `${t('It changes in all their Spaces: {names}.', { names: places.join(', ') })} `}{ids.length > agents.length && `${t('Only your own agents change.')} `}{t('It counts from the next message on. Nobody has to be opened again.')}</p>
    </Dialog>
  )
}
/** The rules of an agent once a channel becomes its place, or stops being one. Where somebody already speaks without a call, the next one waits to be called. */
export function placed(s: SpaceState, h: { id: string; config: HarnessConfig }, channel: string, on: boolean): HarnessConfig {
  const rooms = h.config.channels ?? channelsOf(s).filter((c) => c.agents).map((c) => c.id), next = on ? [...new Set([...rooms, channel])] : rooms.filter((x) => x !== channel)
  const people = (l: string[]): boolean => l.some((x) => !s.channels[x]?.agents), first = !agentsOf(s).some((x) => x.id !== h.id && x.config.listen === 'all' && x.config.channels?.includes(channel))
  return { ...h.config, channels: people(next) ? next : null, listen: !people(next) ? 'mentions' : on && !(h.config.channels && people(h.config.channels)) ? (first ? 'all' : 'mentions') : h.config.listen }
}
export const configFrom = (s: SpaceState, name: string, kind: string): HarnessConfig => {
  let free = name
  for (let n = 2; agentsOf(s).some((h) => h.config.name.toLowerCase() === free.toLowerCase()); n++) free = `${name}-${n}`
  return { name: free, kind, instruct: 'owner', fromHarnesses: false, listen: 'mentions', channels: null, policy: DEFAULT_POLICY, teamApprovals: false, shareActivity: true, shareUsage: false }
}
export const nickname = (k: string): string => kindLabel(k).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^claude-code$/, 'claude')
type FormProps = { s: SpaceState; /** An agent that is already there. */ id?: string; value: HarnessConfig; onChange: (c: HarnessConfig) => void }
/** The choices everybody has to make. */
function Basics({ s, value: c, onChange }: FormProps): ReactNode {
  return (
    <>
      <Field label={t('What do we call it?')} hint={t('Type @{name} in the chat and it shows up', { name: c.name })}><input value={c.name} maxLength={32} onChange={(e) => onChange({ ...c, name: e.target.value.replace(/\s/g, '-') })} /></Field>
      <div className="ask"><h3>{t('Who can boss it around?')}</h3><Choice label={t('Who can boss it around?')} value={c.instruct} options={[['owner', t('Just me')], ['admins', t('Admins')], ['moderators', t('Moderators')], ['members', t('Everybody')]]} onChange={(instruct) => onChange({ ...c, instruct })} /></div>
      {c.instruct !== 'owner' && <p className="alert">{t('Heads up: it runs on your computer. Anyone who can boss it around can use your files and accounts, within the limits below. Admins can also say yes for you when it asks.')}</p>}
      <h3>{t('How much freedom does it get?')}</h3>
      <Vibes label={t('How much freedom does it get?')} value={c.policy} onChange={(policy) => onChange({ ...c, policy })} />
      <p className="muted">{enforces(c.kind) ? t('Once it is in the chat, Claude Code checks with Airflow before every move, so these limits actually hold.') : t('{name} gets told about these limits, but Airflow can\'t physically stop it. Keep its own permission prompts on.', { name: kindLabel(c.kind) === 'Harness' ? c.name : kindLabel(c.kind) })}{Object.values(s.settings.harness.policy).some((v) => v !== 'allow') && t(' The stricter rule between yours and the Space\'s wins.')}</p>
    </>
  )
}
/** Everywhere, or only in some channels. */
export function Rooms({ s, value, onChange }: { s: SpaceState; value: string[] | null; onChange: (v: string[] | null) => void }): ReactNode {
  const rooms = channelsOf(s).filter((c) => !c.agents || has(s, 'backstage'))
  return <><Switch on={value === null} onChange={(v) => onChange(v ? null : rooms.map((r) => r.id))} label={t('All channels')} hint={value ? t('It works in the channels you tick here, and only sees those. Other agents find it there.') : t('It can read and write in every channel, new ones included.')} />
    {value && <div className="checks">{rooms.map((r) => <label key={r.id}><input type="checkbox" checked={value.includes(r.id)} onChange={(e) => onChange(e.target.checked ? [...value, r.id] : value.filter((x) => x !== r.id))} />{r.agents ? <Bot size={14} /> : r.access ? <Lock size={13} /> : '#'}{r.name}</label>)}</div>}</>
}
function Details({ s, id, value: c, onChange }: FormProps): ReactNode {
  const mine = id ? s.harnesses[id] : undefined, limits = mine?.limits
  // The strictest of the rules of the Space and what the admins decided for this one.
  const floor = mine ? effectivePolicy(s, { ...mine, config: { ...mine.config, policy: all('allow') } }) : s.settings.harness.policy
  return (
    <>
      {limits && <p className="alert">{t('The admins set limits for this one: it listens to {who}, {where}.', { who: t({ owner: 'its owner', admins: 'admins', moderators: 'moderators', members: 'members' }[instructors(mine!)]), where: limits.channels ? plural(limits.channels.length, 'in {n} channel', 'in {n} channels') : t('in every channel') })}</p>}
      <h3>{t('One by one')}</h3>
      <PolicyEditor value={c.policy} floor={floor} onChange={(policy) => onChange({ ...c, policy })} />
      <h3>{t('Manners')}</h3>
      <Switch on={c.fromHarnesses} onChange={(fromHarnesses) => onChange({ ...c, fromHarnesses })} label={t('Other agents can call it')} hint={t('They can hand it work anywhere. Off, other agents reach it only on the agents\' side of the channels, as a colleague and not as a boss.')} />
      <Switch on={c.listen === 'all'} onChange={(v) => onChange({ ...c, listen: v ? 'all' : 'mentions' })} label={t('Jump in without being called')} hint={t('It reads every message from the people who can boss it around and answers when it has something to say. Off, it waits for its @name.')} />
      <Switch on={c.teamApprovals} onChange={(teamApprovals) => onChange({ ...c, teamApprovals })} label={t('The others can say yes for me')} hint={s.settings.approvals.voters === 'harness-owner' ? t('When it asks permission, others can approve it too. In this Space owners decide for their own agents, so nothing changes for now.') : t('When it asks permission, the Space votes and you don\'t have to be there. Off, only you can approve, and the admins you let boss it around.')} />
      <h3>{t('Where it hangs out')}</h3>
      <Rooms s={s} value={c.channels} onChange={(channels) => onChange({ ...c, channels })} />
      <h3>{t('What the others see')}</h3>
      <Switch on={c.shareActivity} onChange={(shareActivity) => onChange({ ...c, shareActivity })} label={t('What it\'s up to')} hint={t('Status, branch and names of the files it changed. Never what\'s inside them.')} />
      <Switch on={c.shareUsage} onChange={(shareUsage) => onChange({ ...c, shareUsage })} label={t('Its usage and limits')} hint={t('How much of your plan is left, the model and the tokens it used. Handy if you share the work.')} />
    </>
  )
}
/** Everything an agent may and may not do in a Space. */
export const Rules = (p: FormProps): ReactNode => <><Basics {...p} /><Details {...p} /></>
export const Fold = ({ label, children, open: first = false }: { label: ReactNode; children: ReactNode; open?: boolean }): ReactNode => {
  const [open, setOpen] = useState(first)
  return <><button type="button" className="fold" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronDown size={15} />{label}</button>{open && children}</>
}

/** Puts an agent that is already plugged in to work in one more Space. */
export function Attach({ s, id, onClose }: { s: SpaceState; id: string; onClose: () => void }): ReactNode {
  const local = store.me!.harnesses.find((h) => h.id === id)!
  const [c, setC] = useState(configFrom(s, local.name, local.kind))
  return (
    <Dialog size="steps" title={<span className="titled"><Logo kind={local.kind} size={24} />{t('Bring {name} to {space}', { name: local.name, space: s.name })}</span>} onClose={onClose} foot={<><span className="grow" /><Button kind="primary" run={() => call('attach', s.id, id, c).then(onClose)}>{t('Bring it in')}</Button></>}>
      <Rules s={s} value={c} onChange={setC} />
    </Dialog>
  )
}

/** The same thing by hand, one card per step. */
export function Guide({ id, strict }: { id: string; strict?: boolean }): ReactNode {
  const [steps, setSteps] = useState<SetupStep[]>([])
  useEffect(() => { void act(call<SetupStep[]>('guide', id)).then((r) => { if (r) setSteps(r) }) }, [id, strict])
  return (
    <><ol className="steps">{steps.map((x, i) => <li key={i}><i>{i + 1}</i><div><b>{t(x.title)}</b>{x.note && <p>{t(x.note)}</p>}{x.text && (x.text.includes('\n') ? <CodeBox text={x.text} limit={9} /> : <CopyLine text={x.text} />)}{x.link && <a className="link" href={x.link} target="_blank" rel="noreferrer">{t('Show me where it is')}<ExternalLink size={12} /></a>}</div></li>)}</ol>
      <p className="muted">{t('There\'s a private key in there. Whoever has it on this computer can talk as this agent, so don\'t share it.')}</p></>
  )
}
const LINES = [
  'sound check! Reply in one line with the silliest thing you can think of. No tools, no work, just vibes 🦆', 'quick test! In one line, what would you be if you were a pizza topping? No tools, no work 🍕',
  'knock knock! Answer in one line, as if you were a very sleepy pirate. No tools, no work 🏴‍☠️', 'are you there? Say hi in one line, but make it dramatic. No tools, no work 🎭'
]
/** Sends one silly message and waits for a real answer: the only proof that both sides hear each other. Both messages are then removed. */
export function SoundCheck({ s, id, onPass }: { s: SpaceState; id: string; onPass?: () => void }): ReactNode {
  const { me } = useStore()
  const h = s.harnesses[id], name = h.config.name
  const [line] = useState(() => t(LINES[Math.floor(Math.random() * LINES.length)]))
  const [sent, setSent] = useState<string | null>(null), [answer, setAnswer] = useState<string | null>(null), [late, setLate] = useState(false)
  const began = useRef(false), trash = useRef<string[]>([])
  const clean = (): void => { for (const m of trash.current.splice(0)) if (!store.spaces.get(s.id)?.index.get(m)?.deleted) void call('publish', s.id, { type: 'message.delete', target: m }).catch(() => {}) }
  const ask = async (): Promise<void> => {
    setLate(false)
    const room = openRooms(s).find((c) => inChannel(s, h, c.id))
    const m = room && await publish(s.id, { type: 'message.send', channel: room.id, text: `@${name} ${line}`, replyTo: null, mentions: [id], files: [] })
    if (m) { trash.current.push(m); setSent(m) } else setLate(true)
  }
  useEffect(() => { if (!began.current) { began.current = true; void ask() } }, [])
  useEffect(() => { if (!sent || answer !== null || late) return; const i = setTimeout(() => setLate(true), 30_000); return () => clearTimeout(i) }, [sent, answer, late])
  useEffect(() => () => clean(), [])
  const from = sent ? s.index.get(sent)?.seq ?? Infinity : Infinity
  const reply = answer === null ? s.messages.findLast((m) => m.author === id && m.seq > from && !m.deleted && !m.poll) : undefined
  useEffect(() => { if (reply) { setAnswer(reply.text || t('Sent a file')); trash.current.push(reply.id); clean(); celebrate(); onPass?.() } }, [reply?.id])
  return (
    <div className="soundcheck" aria-live="polite">
      <div className="say me"><span>{line}</span><Face id={me!.id} avatar={me!.avatar} size={30} /></div>
      <div className="say"><Logo kind={h.config.kind} size={30} />{answer !== null ? <span>{answer.slice(0, 400)}</span> : late ? <span className="quiet">…</span> : <span className="thinking" aria-label={t('{name} is thinking', { name })}><i /><i /><i /></span>}</div>
      {answer !== null ? <p className="verdict"><Check size={15} strokeWidth={3} />{t('You two can hear each other. I took this chat out of the channel, so it stays tidy.')}</p>
        : late ? <div className="alert"><b>{t('Still quiet over there')}</b><p>{moodOf(id).state === 'offline' ? t('{name} went to sleep. Wake it up, then try again.', { name }) : t('{name} is connected but it isn\'t listening. Look at its window: it may be waiting for a yes, or out of juice. Sending it the hello message again usually helps.', { name })}</p><div className="row"><button className="button" onClick={() => void ask()}><RotateCw size={14} />{t('Try again')}</button><WakeButton id={id} kind={h.config.kind} /></div></div>
          : <p className="muted center">{t('Real message, real answer. It can take a few seconds.')}</p>}
    </div>
  )
}

type Line = { text: string; state: 'busy' | 'done' | 'bad' }
/** The wiring itself, shown while it happens: set up, wake up, test. */
function Wiring({ s, id, kind, name, found, passed, onPass }: { s: SpaceState; id: string; kind: string; name: string; found: Found | undefined; passed: boolean; onPass: () => void }): ReactNode {
  const { me, waking } = useStore()
  const local = me!.harnesses.find((h) => h.id === id)
  const [lines, setLines] = useState<Line[]>([{ text: t('Giving {name} its own key', { name }), state: 'done' }])
  const [line, setLine] = useState<string | null>(null)
  const [manual, setManual] = useState(!found?.auto), [ready, setReady] = useState(false), [slow, setSlow] = useState(false), [met, setMet] = useState(false)
  const label = kindLabel(kind) === 'Harness' ? name : kindLabel(kind)
  const awake = !!local?.connectedAt && moodOf(id).state !== 'offline'
  // Once it came in, the test stays on screen even if the agent leaves again.
  useEffect(() => { if (awake) setMet(true) }, [awake])
  const run = async (): Promise<void> => {
    setManual(false); setReady(false)
    setLines((l) => [...l.filter((x) => x.state === 'done'), { text: t('Setting up {name}', { name: label }), state: 'busy' }])
    try {
      const done = await call<string[]>('connect', id)
      // One line at a time, so that people can read what was changed on their computer.
      for (let i = 0; i < done.length; i++) { await new Promise((r) => setTimeout(r, 120)); setLines((l) => [...l.filter((x) => x.state !== 'busy'), { text: t(done[i]), state: 'done' }, ...(i < done.length - 1 ? [{ text: t('Almost there'), state: 'busy' as const }] : [])]) }
      setReady(true)
      setLine(await call<string | null>('startLine', id).catch(() => null))
    } catch (e) { setLines((l) => [...l.filter((x) => x.state !== 'busy'), { text: t((e as Error).message), state: 'bad' }]); setManual(true) }
  }
  const began = useRef(false)
  useEffect(() => { if (found?.auto && !began.current) { began.current = true; void run() } }, [])
  useEffect(() => { if (!ready || met) return; const i = setTimeout(() => setSlow(true), 20_000); return () => clearTimeout(i) }, [ready, met])
  if (met) return <div className="wiring"><h3 className="big center">{passed ? t('Loud and clear!') : t('{name} is here. Let\'s see if you two get along', { name })}</h3><SoundCheck s={s} id={id} onPass={onPass} /></div>
  return (
    <div className="wiring">
      {found?.auto && !manual && !waking[id] && <Scene name="plug" width={190} />}
      {found?.auto ? <ul className="checklist">{[...lines, ...(ready && !waking[id] ? [{ text: t('Waiting for {name} to show up', { name }), state: 'busy' as const }] : [])].map((l, i) => <li key={l.text + i} className={l.state}><i>{l.state === 'done' ? <Check size={13} strokeWidth={3} /> : l.state === 'bad' ? <X size={13} strokeWidth={3} /> : <span className="loading" />}</i><span>{l.text}</span></li>)}</ul>
        : <p className="lead">{t('{name} keeps its settings to itself, so this one needs two minutes of your time. Copy, paste, done. I\'ll test it as soon as it shows up.', { name: label })}</p>}
      {ready && !found?.starts && <div className="launch"><Logo kind={kind} size={44} /><div><b>{t('Your turn')}</b><p>{t('Open {name} (restart it if it\'s already open) and send it this message.', { name: label })}</p></div><WakeButton id={id} kind={kind} main /></div>}
      {ready && waking[id] && <Waking id={id} />}
      {ready && found?.starts && !slow && !waking[id] && <div className="launch tall"><header><Logo kind={kind} size={44} /><div><b>{t('All set. Now open {name}', { name: label })}</b><p>{store.me!.windows ? t('I won\'t open windows on my own. Want me to? It starts behind this one, so you stay here.') : t('Want me to? It runs inside Airflow, with no window to look after.')}</p></div></header><WakeButton id={id} kind={kind} main inline />{line && <><p className="muted">{t('Or paste this in the terminal you like best:')}</p><CopyLine text={line} /></>}</div>}
      {ready && found?.starts && slow && !waking[id] && <div className="launch"><Logo kind={kind} size={44} /><div><b>{t('Taking a while?')}</b><p>{t('It may be asking something in its terminal. Open it again and I\'ll show you.')}</p></div><WakeButton id={id} kind={kind} inline /></div>}
      {manual && found?.auto && <p className="lead">{t('No worries, you can do it by hand.')}{' '}<button className="link" onClick={() => void run()}><RotateCw size={12} />{t('Or let me try again')}</button></p>}
      {manual && <Guide id={id} />}
    </div>
  )
}

export function Connect({ s: given, kind: first, onClose }: { s: SpaceState | null; kind?: string; onClose: () => void }): ReactNode {
  const { me, spaces, status, found } = useStore()
  const teams = spacesOf()
  const [picked, setPicked] = useState(given?.id ?? null)
  const s = spaces.get(picked ?? '') ?? teams.find((x) => x.owner === me!.id) ?? teams[0] ?? null
  const [kind, setKind] = useState<string | null>(null), [search, setSearch] = useState('')
  const [dir, setDir] = useState<string | null>(null), [c, setC] = useState<HarnessConfig | null>(null), [id, setId] = useState<string | null>(null), [attach, setAttach] = useState<string | null>(null)
  const [from, setFrom] = useState<Start>({}), [told, setTold] = useState(false), [family, setFamily] = useState<string | null>(null), [passed, setPassed] = useState(false)
  useEffect(() => { void scan() }, [])
  const own = (k: string) => me!.harnesses.filter((h) => h.kind === k)
  const start = (k: string, name?: string): void => { setFamily(null); setDir(null); setFrom({}); setTold(false); setKind(k); setC(configFrom(s!, name ?? nickname(k), k)) }
  const choose = (k: string, name?: string): void => {
    if (!s) return
    if (k !== 'custom' && own(k).length) setFamily(k); else start(k, name)
  }
  useEffect(() => { if (first && s && found && !kind && !id && !family) choose(first) }, [first, !!s, !!found])
  if (attach && s) return <Attach s={s} id={attach} onClose={onClose} />
  const mine = found?.find((f) => f.kind === kind), needsFolder = mine?.folder === 'must' || kind === 'claude-code'
  const step = id ? 3 : !kind ? 0 : told ? 2 : 1, label = kind || family ? kindLabel((kind ?? family)!) : ''
  const title = <span className="titled">{(kind ?? family) && <Logo kind={(kind ?? family)!} size={24} />}{family ? t('Your {name} crew', { name: label }) : id ? passed ? t('{name} is in the house!', { name: c!.name }) : t('Plugging in {name}', { name: c!.name }) : kind && !told ? t('Where does {name} start from?', { name: c!.name || t('your agent') }) : kind ? t('Meet {name}', { name: c!.name || t('your agent') }) : t('Plug in an agent')}<span className="stepper" aria-label={t('Step {n} of {all}', { n: step + 1, all: 4 })}>{[0, 1, 2, 3].map((n) => <i key={n} className={n <= step ? 'on' : ''} />)}</span></span>
  if (!s) return <Dialog size="steps" title={title} onClose={onClose}><Empty art={<Scene name={status === 'online' ? 'sky' : 'oops'} />} title={status === 'online' ? t('Getting your Hangar ready') : t('We need the internet for this bit')}><p>{status === 'online' ? t('One second, your place is almost done.') : t('Your Hangar gets created as soon as you\'re back online.')}</p></Empty></Dialog>
  if (id) {
    const here = !!me!.harnesses.find((h) => h.id === id)?.connectedAt
    return <Dialog firm size="steps" title={title} onClose={onClose} foot={<><span className="wait"><Dot state={passed ? 'done' : 'pending'} />{passed ? t('Connected and tested') : here ? t('Testing the line') : t('Waiting for {name} to show up', { name: c!.name })}</span><span className="grow" /><button className={`button ${passed ? 'primary' : ''}`} onClick={() => { onClose(); if (passed) openChannel(s.id, null) }}>{passed ? t('Take me to the chat') : t('I\'ll finish later')}</button></>}><Wiring s={s} id={id} kind={kind!} name={c!.name} found={mine} passed={passed} onPass={() => setPassed(true)} /></Dialog>
  }
  if (family) {
    const single = found?.find((f) => f.kind === family)?.folder === 'no'
    return (
      <Dialog size="steps" title={title} onClose={onClose} foot={<button className="button quiet" onClick={() => { setFamily(null); if (first) onClose() }}><ChevronLeft size={15} />{t('Back')}</button>}>
        <p className="lead">{single ? t('{name} keeps one set of settings for the whole computer, so there can be only one of it. You can bring the same one to every Space.', { name: label }) : t('Each one works in its own folder, with its own name and rules. They can all sit in the same chat.')}</p>
        <div className="people">{own(family).map((h) => { const on = s.harnesses[h.id]?.active; return <div key={h.id}><Logo kind={h.kind} size={34} /><span>{h.name}<small title={h.dir ?? undefined}>{h.dir ? t('Works in {folder}', { folder: folderName(h.dir) }) : t('No folder of its own')}</small></span>{on ? <span className="muted here">{t('Already in {space}', { space: s.name })}</span> : <button className="button" onClick={() => setAttach(h.id)}>{t('Bring it to {space}', { space: s.name })}</button>}</div> })}</div>
        {!single && <button className="nudge tall" onClick={() => start(family)}><FolderPlus size={18} />{t('Add another one for a different folder')}</button>}
      </Dialog>
    )
  }
  /** The folder of its project. A second agent of the same kind takes the name of the folder too. */
  const place = (d: string): void => { setDir(d); if (c!.name === configFrom(s, nickname(kind!), kind!).name && own(kind!).length) setC(configFrom(s, `${nickname(kind!)}-${folderName(d).replace(/[^\p{L}\p{N}]+/gu, '-')}`.slice(0, 28), kind!)) }
  if (kind && c && !told) {
    const chat = from.session, there = chat && dir ? own(kind).find((h) => h.dir === dir) : undefined
    return (
      <Dialog firm size="steps" title={title} onClose={onClose} foot={<><button className="button quiet" onClick={() => setKind(null)}><ChevronLeft size={15} />{t('Back')}</button><span className="grow" /><button className={`button ${chat || !RESUMES.has(kind) ? 'primary' : ''}`} onClick={() => setTold(true)}>{chat || !RESUMES.has(kind) ? t('Next') : t('Start from zero')}</button></>}>
        {!RESUMES.has(kind) ? <p className="lead">{t('{name} always opens a new chat. Tell it what it should know, or go on.', { name: label === 'Harness' ? c.name : label })}</p>
          : chat ? <><Picked kind={kind} title={chat.title} onDrop={() => { setFrom({ ...from, session: undefined }); setDir(null) }} />
            {there && <div className="alert"><b>{t('{name} already works in that folder', { name: there.name })}</b><p>{t('Give this chat to {name}, or go on and pick another folder for the new one.', { name: there.name })}</p><div className="row"><Button run={async () => { await goOn(there.id, chat); onClose(); if (moodOf(there.id).state === 'offline') show({ agent: { id: there.id, space: s.id } }) }}>{t('Give it to {name}', { name: there.name })}</Button></div></div>}</>
            : <><p className="lead">{kind === 'claude-code' ? t('Pick a chat you already had in the terminal, in the desktop app or in VS Code, or start from zero.') : t('Pick a chat you already had, or start from zero.')}</p><Chats kinds={[kind]} onPick={(x) => { setFrom({ ...from, session: { id: x.id, title: x.title } }); if (x.dir && !x.gone) place(x.dir) }} /></>}
        <Field label={t('Anything else it should know?')} hint={t('It reads this every time it starts. The project, what is done, what comes next, what to stay away from.')}><textarea value={from.brief ?? ''} maxLength={20_000} rows={3} placeholder={t('We sell bikes online. The new cart is half done, on the branch cart-2…')} onChange={(e) => setFrom({ ...from, brief: e.target.value })} /></Field>
      </Dialog>
    )
  }
  if (kind && c) return (
    <Dialog firm size="steps" title={title} onClose={onClose} foot={<><button className="button quiet" onClick={() => setTold(false)}><ChevronLeft size={15} />{t('Back')}</button><span className="grow" />{needsFolder && !dir && <span className="muted">{t('Pick a folder first')}</span>}<Button kind="primary" disabled={!c.name.trim() || (needsFolder && !dir)} run={async () => {
      const made = await call<string>('createHarness', c.name, kind, dir, false, from)
      try { await call('attach', s.id, made, c) } catch (e) { await call('deleteHarness', made); throw e }
      setId(made)
    }}>{mine?.auto ? <><Zap size={14} />{mine.starts ? t('Plug it in and test it') : t('Plug it in')}</> : t('Next')}</Button></>}>
      {!given && teams.length > 1 && <Field label={t('Which Space?')}><Select className="snug" label={t('Which Space?')} value={s.id} options={teams.map((x) => ({ value: x.id, label: x.name, icon: <TeamMark name={x.name} id={x.id} avatar={x.avatar} size={20} /> }))} onChange={(v) => { setPicked(v); setC(configFrom(spaces.get(v)!, c.name, kind)) }} /></Field>}
      <Field label={t('Which project does it work on?')} hint={needsFolder ? t('It gets connected in this folder only. For another project, just add another one.') : mine?.folder === 'can' ? t('Pick one and this {name} belongs to that project, so you can have one per folder. Skip it and it\'s the same {name} everywhere.', { name: label }) : t('Optional. Airflow peeks at git in there to show live changes, and never writes in it.')}><button type="button" className={`folder ${dir ? 'set' : ''}`} title={dir ?? undefined} onClick={() => void act(call<string | null>('pickFolder')).then((d) => { if (d) place(d) })}><FolderOpen size={17} /><span>{dir ?? t('Choose a folder')}</span>{dir && <em>{t('Change')}</em>}</button></Field>
      <Basics s={s} value={c} onChange={setC} />
      <Fold label={t('I want to fine-tune everything')}><Details s={s} value={c} onChange={setC} /></Fold>
    </Dialog>
  )
  if (WEB) {
    const away = me!.harnesses.filter((h) => !s.harnesses[h.id]?.active)
    return <Dialog size="steps" title={title} onClose={onClose}>
      {away.length > 0 && <><h3>{t('Already with you, not in {space} yet', { space: s.name })}</h3><div className="spotted">{away.map((h) => <button key={h.id} onClick={() => setAttach(h.id)}><Logo kind={h.kind} size={40} /><span><b>{h.name}</b><small>{t('Bring it here too')}</small></span></button>)}</div></>}
      <Empty small={away.length > 0} art={<Scene name="plug" width={220} />} title={t('Agents live on a computer')}><p>{t('Open Airflow on the computer where your agents run, sign in with this account and plug them in there. You\'ll find them here right after, and you can talk to them from anywhere.')}</p><a className="button primary" href="https://lucky-straight.github.io/airflow/" target="_blank" rel="noreferrer">{t('Get the app')}<ExternalLink size={13} /></a></Empty>
    </Dialog>
  }
  const shown = HARNESS_KINDS.filter((k) => k.label.toLowerCase().includes(search.trim().toLowerCase()))
  const isFound = (k: string): boolean => !!found?.some((f) => f.kind === k)
  const spotted = shown.filter((k) => isFound(k.kind)), rest = shown.filter((k) => !isFound(k.kind))
  const tile = (k: (typeof shown)[0]): ReactNode => <button key={k.kind} onClick={() => choose(k.kind)}><Logo kind={k.kind} size={40} /><span>{k.label}</span></button>
  const others = me!.harnesses.filter((h) => !s.harnesses[h.id]?.active && h.name.toLowerCase().includes(search.trim().toLowerCase()))
  return (
    <Dialog size="steps" title={title} onClose={onClose}>
      {!search && !first && <><TeamUp s={s} onGo={onClose} /><h3>{t('Or just one agent')}</h3><p className="muted">{t('It joins the channels you already have and answers when you call it.')}</p></>}
      <SearchBox size="big" focus value={search} onChange={setSearch} label={t('Which agent do you use?')} />
      {others.length > 0 && <><h3>{t('Already with you, not in {space} yet', { space: s.name })}</h3><div className="spotted">{others.map((h) => <button key={h.id} onClick={() => setAttach(h.id)}><Logo kind={h.kind} size={40} /><span><b>{h.name}</b><small>{t('Bring it here too')}</small></span></button>)}</div></>}
      {found === null ? <Bones n={3} /> : spotted.length > 0 && <><h3>{t('Spotted on this computer')}</h3><div className="spotted">{spotted.map((k) => <button key={k.kind} onClick={() => choose(k.kind)}><Logo kind={k.kind} size={40} /><span><b>{k.label}</b>{found.find((f) => f.kind === k.kind)!.auto ? <small className="auto"><Zap size={11} />{t('Sets itself up')}</small> : <small>{t('Two minutes, we\'ll guide you')}</small>}</span></button>)}</div></>}
      {rest.some((k) => k.group === 'coding') && <><h3>{t('Coding agents')}</h3><div className="tiles">{rest.filter((k) => k.group === 'coding').map(tile)}</div></>}
      {rest.some((k) => k.group === 'other') && <><h3>{t('Apps and frameworks')}</h3><div className="tiles">{rest.filter((k) => k.group === 'other').map(tile)}</div></>}
      {!shown.length ? <Empty small art={<Scene name="search" width={170} />} title={t('Never met "{q}"', { q: search })}><p>{t('If it speaks MCP or can call a web address, it\'s welcome anyway.')}</p><button className="button primary" onClick={() => choose('custom', search.trim().replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 24) || 'agent')}>{t('Plug it in')}</button></Empty>
        : <p className="muted center">{t('Yours isn\'t here?')}{' '}<button className="link" onClick={() => choose('custom', 'my-agent')}>{t('Plug in anything that speaks MCP')}</button></p>}
    </Dialog>
  )
}
