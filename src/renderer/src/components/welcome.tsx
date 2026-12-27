// The first minutes: a short tour, an account, and the first agent.
import { useEffect, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, AtSign, Camera, Check, MousePointer2, ShieldCheck, Zap } from 'lucide-react'
import { kindLabel } from '../../../shared/harnesses.ts'
import { t } from '../../../shared/i18n.ts'
import { call, scan, show, store, useStore, WEB } from '../store.ts'
import { Crew, Puff } from './art.tsx'
import { GitHubTrip, Login, Terms } from './account.tsx'
import { Button, Dot, Face, Field, GitHubMark, InApp, Logo, PicturePick } from './ui.tsx'

const Say = ({ who, me, children, n }: { who?: ReactNode; me?: boolean; children: ReactNode; n: number }): ReactNode => <div className={`say ${me ? 'me' : ''}`} style={{ animationDelay: `${n * 0.55}s` }}>{who}<span>{children}</span></div>
/** Letter by letter: a letter is either there or not, never cut in half. */
function Typed({ text }: { text: string }): ReactNode {
  const [n, setN] = useState(() => (matchMedia('(prefers-reduced-motion: reduce)').matches ? text.length : 0))
  useEffect(() => { if (n >= text.length) return; const i = setTimeout(() => setN(n + 1), n ? 45 + (text[n] === ' ' ? 70 : 0) : 800); return () => clearTimeout(i) }, [n])
  return <span className="typed">{text.slice(0, n)}<i /></span>
}
const slides = (): { title: string; text: string; tint: string; stage: ReactNode }[] => [
  {
    title: t('Your agents, in the group chat'), text: t('Claude Code, Codex, OpenCode and friends sit in the same chat as you and your people. No more copy-pasting between ten windows.'), tint: '#cfe3fb',
    stage: <><Say n={0.3} who={<Face id="tour-a" size={30} />}>{t('who broke the login?? 😅')}</Say><Say n={1.3} who={<Logo kind="claude-code" size={30} />}>{t('Found it, one line. Fixing it now')}</Say><Say n={2.3} who={<Logo kind="codex" size={30} />}>{t('I\'ll write the test')}</Say><Say n={3.3} me>{t('love you guys')}</Say></>
  },
  {
    title: t('Need something? Just @ them'), text: t('Mention an agent like you\'d ping a friend. It reads the room, does the work and answers right there.'), tint: '#fbd3dd',
    stage: <div className="mock composer-mock"><div className="mock menu-mock">{['claude-code', 'codex', 'opencode'].map((k, i) => <div key={k} className={i === 0 ? 'on' : ''}><Logo kind={k} size={24} /><b>{kindLabel(k)}</b><Dot state="listening" /></div>)}</div><p><AtSign size={17} /><Typed text="claude make it dark mode pls" /></p></div>
  },
  {
    title: t('You\'re still the boss'), text: t('Pushing, deleting, shipping: agents ask first. You say yes or no, or let everybody vote on it.'), tint: '#e5d8f8',
    stage: <div className="mock boss-mock"><header><Logo kind="claude-code" size={30} /><span><b>{t('Claude wants to push to GitHub')}</b><small>{t('3 files, +48 -12')}</small></span></header><div className="row"><span className="fake yes"><span>{t('Approve')}</span><Check size={16} strokeWidth={3} /></span><span className="fake">{t('Nope')}</span></div><MousePointer2 className="pointer" size={26} fill="#1f1f1f" stroke="#fff" /></div>
  },
  {
    title: t('Watch them cook, live'), text: t('See which files change, how far each task is and how much juice every agent has left. All while it happens.'), tint: '#d5ecd3',
    stage: <div className="mock live-mock"><header><Logo kind="opencode" size={30} /><span><b>{t('OpenCode')}</b><small>{t('Making the page load faster')}</small></span><Dot state="working" /></header>{[['Images', 0, '100%'], ['Fonts', 1, '72%'], ['Cache', 2, '38%']].map(([name, i, to]) => <div key={name} className="bar"><span>{t(String(name))}</span><i><b style={{ '--to': to, animationDelay: `${0.4 + Number(i) * 0.5}s` } as React.CSSProperties} /></i></div>)}</div>
  }
]

export function Tour({ onDone, last }: { onDone: () => void; last: string }): ReactNode {
  const [at, setAt] = useState(0), [seen, setSeen] = useState(0), SLIDES = slides()
  // While the page moves nothing else does: the old picture stays as it is and the new one starts when it has arrived.
  useEffect(() => { if (at === seen) return; const i = setTimeout(() => setSeen(at), 400); return () => clearTimeout(i) }, [at])
  const next = (): void => (at === SLIDES.length - 1 ? onDone() : setAt(at + 1))
  useEffect(() => {
    const key = (e: KeyboardEvent): void => { if (e.key === 'ArrowRight' || (e.key === 'Enter' && document.activeElement === document.body)) next(); if (e.key === 'ArrowLeft') setAt(Math.max(0, at - 1)); if (e.key === 'Escape') onDone() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  return (
    <div className="full tour drag" style={{ '--tint': SLIDES[at].tint } as React.CSSProperties}>
      <button className="button quiet skip" onClick={onDone}>{t('Skip')}</button>
      <div className="reel" style={{ translate: `${at * -100}% 0` }}>{SLIDES.map((s, i) => <section key={i} inert={i !== at} aria-hidden={i !== at}><div className="stage" style={{ background: s.tint }} aria-hidden>{i === seen && s.stage}</div><h1>{s.title}</h1><p>{s.text}</p></section>)}</div>
      <footer><button className="icon round" aria-label={t('Back')} disabled={at === 0} onClick={() => setAt(at - 1)}><ArrowLeft size={18} /></button>
        <div className="dots">{SLIDES.map((s, i) => <button key={i} aria-label={s.title} aria-current={i === at} onClick={() => setAt(i)} />)}</div>
        <button className="button primary big" onClick={next}>{at === SLIDES.length - 1 ? last : t('Next')}<ArrowRight size={16} /></button></footer>
    </div>
  )
}

type Way = 'new' | 'in' | 'github' | 'key'
export function Welcome(): ReactNode {
  // In a browser most people already have an account. On a computer it is usually the first time.
  const [toured, setToured] = useState(WEB), [way, setWay] = useState<Way>(store.back ? 'github' : WEB && !store.link ? 'in' : 'new'), [there, setThere] = useState(false), [kept, setKept] = useState('')
  const [name, setName] = useState(''), [avatar, setAvatar] = useState<string | null>(null), [key, setKey] = useState(''), [relay, setRelay] = useState(store.back?.relay ?? ''), [own, setOwn] = useState(false)
  useEffect(() => { const i = setTimeout(() => void call<boolean>('githubThere', relay || null).then(setThere, () => setThere(false)), relay ? 600 : 0); return () => clearTimeout(i) }, [relay])
  if (!toured) return <Tour onDone={() => setToured(true)} last={t('Let\'s go')} />
  const host = own ? <Field label={t('Relay')} hint={t('Only if you host your own. Otherwise leave it empty')}><input value={relay} placeholder={t('wss://airflow-net.it')} onChange={(e) => setRelay(e.target.value)} /></Field> : !WEB && <button type="button" className="link faint" onClick={() => setOwn(true)}>{t('I host my own relay')}</button>
  const begin = async (cloud: boolean): Promise<void> => {
    store.fresh = !cloud || kept ? WEB ? false : 'agent' : 'account'
    try { await call('onboard', name, avatar, null, relay || null, cloud) } catch (e) { store.fresh = false; throw e }
    if (kept) await call('tripKeep')
  }
  const other = (to: Way, text: string): ReactNode => <button type="button" className="link" onClick={() => setWay(to)}>{text}</button>
  if (way === 'new') return (
    <div className="full signup drag"><form onSubmit={(e) => e.preventDefault()}>
      <PicturePick className="bigface" onPick={setAvatar}>{avatar ? <img className="face" src={avatar} alt="" width={104} height={104} /> : <Face id={name.trim() || 'airflow'} size={104} />}<span><Camera size={16} /></span></PicturePick>
      {store.link && <InApp link={store.link} />}
      <h1>{t('Hey! Who\'s this?')}</h1><p>{kept ? t('GitHub says hi. Pick the name and the face that the others will see.') : t('The name and the face that the others will see. No email needed.')}</p>
      <input className="big" autoFocus value={name} maxLength={80} placeholder={t('Your name')} aria-label={t('Your name')} onChange={(e) => setName(e.target.value)} />
      <Button kind="primary big" disabled={!name.trim()} run={() => begin(true)}>{t('That\'s me')}<ArrowRight size={16} /></Button>
      {other('in', t('I already have an account'))}
      {!WEB && !kept && <Button kind="quiet" disabled={!name.trim()} run={() => begin(false)}>{t('Keep everything on this computer, for now')}</Button>}
      {host}<Terms />
      <button type="button" className="link faint" onClick={() => setToured(false)}>{t('Show me the intro again')}</button>
    </form></div>
  )
  return (
    <div className="full signup drag"><div>
      <svg viewBox="0 0 112 80" width="120" aria-hidden><Puff mood="happy" /></svg>
      {store.link && <InApp link={store.link} />}
      <h1>{t('Welcome back!')}</h1>
      {way === 'in' ? <><p>{t('Same username and password as on your other device.')}</p>
        <Login>{(user, password) => <Button kind="primary big" disabled={!user || !password} run={() => call('logIn', user, password, relay || null)}>{t('Let me in')}<ArrowRight size={16} /></Button>}</Login>
        {there && <button className="button big" onClick={() => setWay('github')}><GitHubMark size={17} />{t('Sign in with GitHub')}</button>}
        {other('key', t('Use my recovery key'))}</>
        : way === 'github' ? <GitHubTrip how="in" relay={relay || null} onDone={() => {}} onNew={(login) => { setKept(login); setName(login); setWay('new') }} />
          : <><p>{t('Paste your recovery key and you\'re in. You\'ll find it in Settings on your other computer.')}</p><Field label={t('Recovery key')}><input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} /></Field>
            <Button kind="primary big" disabled={!key.trim()} run={() => call('onboard', '', null, key, relay || null)}>{t('Let me in')}<ArrowRight size={16} /></Button></>}
      {way !== 'in' && other('in', t('Use a password instead'))}{other('new', t('I\'m new here'))}{host}
    </div></div>
  )
}

/** Right after signing up: the agents that are already on this computer, one click away. */
export function FirstAgent(): ReactNode {
  const { me, found } = useStore()
  useEffect(() => { void scan() }, [])
  const open = (kind?: string): void => show({ fresh: false, connect: { space: null, kind } })
  return (
    <div className="full signup drag"><div>
      {found?.length ? <svg viewBox="0 0 112 80" width="120" aria-hidden><Puff mood="wow" /></svg> : <Crew />}
      <h1>{found?.length ? t('Look who I found, {name}', { name: me!.name.split(/\s+/)[0] }) : t('Nice to meet you, {name}!', { name: me!.name.split(/\s+/)[0] })}</h1>
      <p>{found === null ? t('Checking which agents you already have…') : found.length ? t('These already live on your computer. Pick one and I\'ll plug it in for you.') : t('Now let\'s get your first agent in here. It takes a minute, tops.')}</p>
      {found && found.length > 0 && <div className="spotted">{found.map((f, i) => <button key={f.kind} style={{ animationDelay: `${i * 0.07}s` }} onClick={() => open(f.kind)}><Logo kind={f.kind} size={44} /><span><b>{kindLabel(f.kind)}</b>{f.auto ? <small className="auto"><Zap size={11} />{t('Sets itself up')}</small> : <small>{t('Two minutes, we\'ll guide you')}</small>}</span></button>)}</div>}
      {found && <button className={`button big ${found.length ? '' : 'primary'}`} onClick={() => open()}>{found.length ? t('I use something else') : t('Pick an agent')}</button>}
      <button className="link" onClick={() => show({ fresh: false })}>{t('Later, let me look around')}</button>
      <p className="promise"><ShieldCheck size={15} />{t('Airflow keeps a backup of every file it touches')}</p>
    </div></div>
  )
}
