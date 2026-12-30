// Opening an agent takes a while, and people should see what is going on. Every line here is something that really happened.
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { Check, ChevronRight, RotateCw, X } from 'lucide-react'
import type { WakeStep } from '../../../shared/ipc.ts'
import { kindLabel } from '../../../shared/harnesses.ts'
import { plural, t } from '../../../shared/i18n.ts'
import { call, celebrate, changed, followed, moodOf, openChannel, risen, show, type Risen, spacesOf, useStore } from '../store.ts'
import { Puff } from './art.tsx'
import { reopen, wake } from './harness.tsx'
import { Button, CopyLine, Dialog, Logo } from './ui.tsx'

const FAR: Record<WakeStep, number> = { turn: 4, line: 8, window: 40, trust: 44, boot: 56, hello: 80, in: 100, closed: 56, quiet: 80 }
/** Said while nothing new happens. They are jokes, and they look like it. */
const QUIPS = ['Five more minutes, it says', 'Looking for its slippers', 'Coffee is on', 'Stretching a bit', 'It hit snooze once. Classic', 'Combing its pixels']

let Seen: ComponentType<{ agent: string }> | null = null
/** What the agent shows in its terminal, loaded only when there is something to answer. */
function Look({ id }: { id: string }): ReactNode {
  const [, tick] = useState(0)
  useEffect(() => { if (!Seen) void import('./terminal.tsx').then((m) => { Seen = m.AgentScreen; tick(1) }) }, [])
  return Seen ? <Seen agent={id} /> : null
}
export function Waking({ id }: { id: string }): ReactNode {
  const { me, waking } = useStore()
  const h = me!.harnesses.find((x) => x.id === id), w = waking[id]
  useEffect(() => { followed.add(id); return () => { followed.delete(id) } }, [id])
  const [tick, setTick] = useState(0), [line, setLine] = useState<string | null>(null), [patience, setPatience] = useState(0)
  const last = w?.steps.at(-1), step = last?.step, over = step === 'in' || step === 'closed' || step === 'quiet'
  useEffect(() => { if (over) return; const i = setInterval(() => setTick((n) => n + 1), 1000); return () => clearInterval(i) }, [over])
  useEffect(() => { if (step === 'in') celebrate(); if (step === 'closed' || step === 'quiet') void call<string | null>('startLine', id).then(setLine, () => {}) }, [step])
  if (!h || !w) return null
  const label = kindLabel(h.kind) === 'Harness' ? h.name : kindLabel(h.kind), name = h.name
  const say: Record<WakeStep, string> = {
    turn: t('Waiting in line. A few at a time, so your computer keeps up'),
    line: t('The line between us went dead while Airflow was closed. Pulling a new one'), window: me!.windows ? t('Opening its window behind this one') : t('Starting it in here, no windows'), boot: t('{name} is getting out of bed', { name }),
    hello: t('Knock knock. It found our door'), in: t('{name} is in, and it\'s all ears', { name }), closed: t('It opened and closed again'), quiet: h?.inside ? t('Still not a word. Its terminal may be waiting for you') : t('Still not a word. Its window may be waiting for you'),
    trust: h?.kind === 'goose' ? t('That chat was in another folder, and goose asks if you want to go back there. Pick No to work in its own folder') : !me!.windows ? t('First time in this folder: it asks if you trust it. Answer here, picking Yes with the arrows, then press Enter') : t('First time in this folder: its window asks if you trust it. Pick Yes with the arrows, because Enter alone closes it')
  }
  const began = w.steps[0]?.at ?? Date.now(), since = last ? Math.floor((Date.now() - last.at) / 1000) : 0
  const bad = step === 'closed' || step === 'quiet'
  // It started and then nothing: what it shows says more than any guess of ours.
  const slow = h.inside && (step === 'quiet' || (!over && step !== 'trust' && step !== 'turn' && since > Math.max(45, patience)))
  return (
    <div className={`waking at-${step ?? 'start'}`} aria-live="polite">
      <div className="dawn" aria-hidden><i className="sun" /><i className="hill" /><span className="stars"><i /><i /><i /><i /></span>
        <svg viewBox="0 0 112 80" width="120"><Puff mood={step === 'in' ? 'happy' : bad ? 'wow' : step === 'hello' || step === 'boot' ? 'wink' : 'sleepy'} className={step === 'in' ? 'hop' : 'bob'} /></svg>
        {!over && step !== 'hello' && <svg className="zs" viewBox="0 0 60 50" width="54"><g className="zzz" fill="currentColor" fontSize="17" fontWeight="700"><text x="4" y="44">z</text><text x="20" y="30">z</text><text x="38" y="14">z</text></g></svg>}
        <span className="sleeper"><Logo kind={h.kind} size={58} /></span></div>
      <div className="way" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={step ? FAR[step] : 2} aria-label={t('Waking up {name}', { name })}><b style={{ width: `${step ? FAR[step] : 2}%` }} /></div>
      <ul className="checklist">{w.steps.map((x, i) => {
        const now = i === w.steps.length - 1, state = x.step === 'in' ? 'done' : x.step === 'closed' || x.step === 'quiet' ? 'bad' : now ? 'busy' : 'done'
        return <li key={x.step + x.at} className={state}><i>{state === 'done' ? <Check size={13} strokeWidth={3} /> : state === 'bad' ? <X size={13} strokeWidth={3} /> : <span className="loading" />}</i><span>{say[x.step]}{x.step === 'line' && now && <small>{t('{name} looks for new lines once a minute, so this can take that long', { name: label })}</small>}</span><time>{Math.max(0, Math.round((x.at - began) / 1000))}s</time></li>
      })}</ul>
      {h.inside && (step === 'trust' || slow || step === 'quiet') && <Look id={id} />}
      {slow && !(step === 'quiet' && patience) && <div className="alert stuck"><span>{t('This takes longer than usual. Its screen is right here: if it asks something, answer. Or start it again.')}</span><div className="row"><button className="button small" onClick={() => setPatience(since + 60)}>{t('Keep waiting')}</button><Button kind="primary small" run={() => { setPatience(0); delete waking[id]; return reopen(id) }}><RotateCw size={13} />{t('Start it again')}</Button></div></div>}
      {w.pasted && !over && <p className="alert">{t('Its hello message is copied. Paste it in its window and hit Enter.')}</p>}
      {!over && <p className="quip" key={Math.floor(tick / 6)}>{since > 4 ? t(QUIPS[Math.floor(tick / 6) % QUIPS.length]) : ''}</p>}
      {bad && <div className="alert"><p>{step === 'closed' ? t('Start it yourself once with this line: the terminal usually says what is bothering it.') : h.inside ? t('If it asks to trust the folder or to allow Airflow, say yes right here. I keep listening in the meantime.') : t('Look at its window. If it asks to trust the folder or to allow Airflow, say yes. I keep listening in the meantime.')}</p>{line && <CopyLine text={line} />}</div>}
    </div>
  )
}
/** A team on its way in: how many are awake, how many are missing, and who needs a hand. In brief it is one line that opens the rest. */
export function Roll({ id, brief }: { id: string; brief?: boolean }): ReactNode {
  const { me, waking, rallies } = useStore(), ids = (rallies[id]?.ids ?? []).filter((x) => me!.harnesses.some((h) => h.id === x))
  const list = ids.map((x) => ({ h: me!.harnesses.find((h) => h.id === x)!, at: risen(x) })), n = (...k: Risen[]): number => list.filter((x) => k.includes(x.at)).length
  const awake = n('in'), left = n('line', 'up', 'ask'), bad = n('bad'), all = list.length, over = left === 0
  // The questions of these agents are answered in here, so they do not open a window each.
  useEffect(() => { if (brief) return; for (const x of ids) followed.add(x); return () => { for (const x of ids) followed.delete(x) } }, [ids.join(), brief])
  const party = !brief && over && !bad && all > 0, before = useRef(party)
  useEffect(() => { if (party && !before.current) celebrate(); before.current = party }, [party])
  if (!all || (brief && over && !bad)) return null
  const count = t('{n} of {all} awake', { n: awake, all }), rest = left ? plural(left, '{n} agent to go', '{n} agents to go') : bad ? plural(bad, '{n} agent overslept', '{n} agents overslept') : t('Everybody is here')
  const bar = <div className="heads" role="progressbar" aria-valuemin={0} aria-valuemax={all} aria-valuenow={awake} aria-valuetext={`${count}, ${rest}`} aria-label={t('Waking up {name}', { name: rallies[id].name })}>{(['in', 'up', 'ask', 'line', 'bad'] as const).flatMap((k) => list.filter((x) => x.at === k)).map((x) => <i key={x.h.id} className={x.at} />)}</div>
  if (brief) return <button className="roll-line" title={t('See who is missing')} onClick={() => show({ rally: id })}><b>{count}</b>{bar}<span>{rest}</span><ChevronRight size={15} /></button>
  const up = awake / all, sky = up === 1 ? 'in' : up > 0.6 ? 'hello' : up > 0.25 ? 'boot' : up > 0 ? 'window' : 'start', rank: Record<Risen, number> = { ask: 0, bad: 1, up: 2, line: 3, in: 4 }
  const word = (x: string, at: Risen): string => (at === 'in' ? t('Awake') : at === 'line' ? t('In line') : at === 'ask' ? t('Asks you something') : at === 'bad' ? t('Overslept') : waking[x]?.steps.at(-1)?.step === 'hello' ? t('At the door') : waking[x]?.steps.at(-1)?.step === 'boot' ? t('Getting out of bed') : t('Opening'))
  const asks = list.find((x) => x.at === 'ask')
  return (
    <div className={`waking roll at-${sky}`}>
      <div className="dawn" aria-hidden><i className="sun" /><i className="hill" /><span className="stars"><i /><i /><i /><i /></span>
        <div className="bunks">{list.slice(0, 9).map((x, i) => <span key={x.h.id} className={x.at} style={{ '--i': i } as React.CSSProperties}><Logo kind={x.h.kind} size={38} /></span>)}{all > 9 && <em>+{all - 9}</em>}</div></div>
      <div className="score"><b>{count}</b><span aria-live="polite">{rest}</span></div>{bar}
      {asks && <><p className="alert">{t('{name} asks if you trust its folder. Pick Yes with the arrows, then press Enter.', { name: asks.h.name })}</p>{asks.h.inside && <Look key={asks.h.id} id={asks.h.id} />}</>}
      <ul className="sleepers">{[...list].sort((a, b) => rank[a.at] - rank[b.at]).map(({ h, at }) => <li key={h.id} className={at}><Logo kind={h.kind} size={26} /><b>{h.name}</b>{at === 'bad' && <><button className="button small" onClick={() => show({ waker: h.id })}>{t('See why')}</button><Button kind="small" run={() => { delete waking[h.id]; changed(); return wake(h.id, h.kind, true) }}>{t('Try again')}</Button></>}<span>{word(h.id, at)}</span><i>{at === 'in' ? <Check size={13} strokeWidth={3} /> : at === 'bad' ? <X size={13} strokeWidth={3} /> : at === 'up' ? <span className="loading" /> : null}</i></li>)}</ul>
      {n('line') > 0 && <p className="quip">{t('A few at a time, so your computer keeps up')}</p>}
    </div>
  )
}
export function RollWindow({ id }: { id: string }): ReactNode {
  const { rallies } = useStore(), r = rallies[id], close = (): void => show({ rally: null }), done = !!r && r.ids.every((x) => risen(x) === 'in')
  if (!r) return null
  return <Dialog title={done ? t('Good morning, everybody!') : t('Waking up {name}', { name: r.name })} onClose={close} foot={<><span className="grow" /><button className={`button ${done ? 'primary' : ''}`} onClick={close}>{done ? t('Let\'s go') : t('Go on without me')}</button></>}><Roll id={id} /></Dialog>
}
/** The same thing in a window of its own. Closing it does not stop anything. */
export function WakeWindow({ id }: { id: string }): ReactNode {
  const { me, waking, view } = useStore()
  const h = me!.harnesses.find((x) => x.id === id), step = waking[id]?.steps.at(-1)?.step, close = (): void => show({ waker: null })
  useEffect(() => { if (!h) close() }, [!!h])
  if (!h) return null
  const bad = step === 'closed' || step === 'quiet', home = spacesOf().find((s) => s.harnesses[id]?.active)
  return (
    <Dialog title={step === 'in' ? t('Good morning, {name}!', { name: h.name }) : bad ? t('{name} overslept', { name: h.name }) : t('Waking up {name}', { name: h.name })} onClose={close} foot={<>
      <span className="grow" />{bad && moodOf(id).state === 'offline' && <Button run={() => { delete waking[id]; changed(); return wake(id, h.kind) }}>{t('Try again')}</Button>}
      {step === 'in' && home && view.at !== 'space' ? <><button className="button" onClick={close}>{t('Done')}</button><button className="button primary" onClick={() => { close(); openChannel(home.id, null) }}>{t('Take me to the chat')}</button></> : <button className={`button ${step === 'in' ? 'primary' : ''}`} onClick={close}>{step === 'in' ? t('Let\'s go') : t('Go on without me')}</button>}</>}>
      <Waking id={id} /></Dialog>
  )
}
