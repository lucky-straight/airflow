// Being the same person on every device: a name with a password, GitHub, or the recovery key.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, ExternalLink, FileDown, KeyRound, LogOut } from 'lucide-react'
import { t } from '../../../shared/i18n.ts'
import { act, call, celebrate, changed, show, store, toast, useStore, WEB } from '../store.ts'
import { Scene } from './art.tsx'
import { Button, Dialog, Empty, Field, GitHubMark, Switch } from './ui.tsx'

export const SITE = 'https://lucky-straight.github.io/airflow/'
export const Terms = (): ReactNode => <small className="terms">{t('By going on you agree to the')} <a href={SITE + 'terms.html'} target="_blank" rel="noreferrer">{t('terms')}</a> {t('and the')} <a href={SITE + 'privacy.html'} target="_blank" rel="noreferrer">{t('privacy notice')}</a></small>
/** A name that the relay takes, out of the one that people see. */
export const handleOf = (name: string): string => name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+|-+$/g, '').slice(0, 32)

/** The two boxes. Password managers look for a real form with these names in it. */
export function Login({ first = '', fresh, children }: { first?: string; /** Choosing a password, not typing the old one. */ fresh?: boolean; children: (name: string, password: string) => ReactNode }): ReactNode {
  const [name, setName] = useState(first), [password, setPassword] = useState(''), [seen, setSeen] = useState(false)
  return (
    <form className="login" onSubmit={(e) => { e.preventDefault(); e.currentTarget.querySelector<HTMLButtonElement>('button.primary')?.click() }}>
      <Field label={t('Username')}><input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={32} value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/\s/g, '-'))} /></Field>
      <Field label={t('Password')} hint={fresh ? t('At least 10 characters. A few random words work great') : undefined}><span className="secret"><input name="password" type={seen ? 'text' : 'password'} autoComplete={fresh ? 'new-password' : 'current-password'} maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} /><button type="button" className="link" onClick={() => setSeen(!seen)}>{seen ? t('Hide') : t('Show')}</button></span></Field>
      {children(name, password)}
    </form>
  )
}

interface Look { in: boolean; sure?: boolean; login?: string | null; known?: boolean; /** It opens another Airflow already. */ taken?: boolean }
/** Through GitHub, and then either you are in or one of your devices has to say yes. An app shows a code that GitHub's page has to repeat. In a browser this page goes to GitHub and comes back, so there is nothing to compare. */
export function GitHubTrip({ how, relay = null, onDone, onNew, onStop }: { how: 'in' | 'link'; relay?: string | null; onDone: (login: string) => void; onStop?: () => void; /** GitHub knows you, Airflow does not yet. */ onNew?: (login: string) => void }): ReactNode {
  const [trip, setTrip] = useState<{ url: string; code: string; direct?: boolean } | null>(null), [taken, setTaken] = useState(''), [ask, setAsk] = useState(''), [problem, setProblem] = useState(''), [turn, setTurn] = useState(0)
  useEffect(() => {
    let live = true, asked = false
    setTrip(null); setAsk(''); setProblem(''); setTaken('')
    const look = async (): Promise<void> => {
      if (!live) return
      try {
        const l = await call<Look>(how === 'in' ? 'tripLook' : 'linkLook')
        if (!live) return
        if (l.in) return onDone(l.login ?? '')
        if (l.taken) return setTaken(l.login ?? 'GitHub')
        if (l.sure && !l.known && onNew) return onNew(l.login ?? '')
        if (l.sure && !asked) { asked = true; setAsk(await call<string>('tripAsk')) }
      } catch (e) { if (live) setProblem((e as Error).message); return }
      setTimeout(() => void look(), 2000)
    }
    const b = store.back
    if (b?.how === how) { store.back = null; if (b.no) setProblem('GitHub did not let you through. Nothing changed'); else void look() }
    else call<{ url: string; code: string; direct?: boolean }>(how === 'in' ? 'tripStart' : 'linkStart', relay, store.fresh === 'account').then((x) => { if (live) { setTrip(x); if (!x.direct) setTimeout(() => void look(), 2000) } }, (e: Error) => { if (live) setProblem(e.message) })
    return () => { live = false }
  }, [turn])
  if (taken) return <div className="trip"><h3>{t('{name} already opens another Airflow', { name: taken })}</h3><p>{t('One GitHub account opens one Airflow. You can bring it here: the other one keeps its chats, but from then on it opens only with its password or its recovery key.')}</p>
    <div className="row"><button type="button" className="button" onClick={onStop}>{t('Leave it there')}</button><Button kind="primary" run={() => call<Look>('linkMove').then((l) => onDone(l.login ?? taken))}>{t('Bring it here')}</Button></div></div>
  if (problem) return <div className="trip"><p className="alert">{t(problem)}</p><button type="button" className="button" onClick={() => setTurn(turn + 1)}>{t('Try again')}</button></div>
  if (ask) return <div className="trip"><h3>{t('One last check')}</h3><p>{t('Open Airflow on a device where you\'re already in. It asks if this is you: say yes only if it shows these letters.')}</p><b className="big-code">{ask}</b><p className="wait"><span className="loading" />{t('Waiting for your other device')}</p><small>{t('No other device at hand? Go back and use your password or your recovery key.')}</small></div>
  if (!trip || trip.direct) return <div className="trip"><p className="wait"><span className="loading" />{t('One moment, GitHub is on its way')}</p></div>
  return <div className="trip"><p>{t('GitHub opens in the browser. When it\'s done, it shows a code. It has to be this one:')}</p><b className="big-code">{trip.code}</b><a className="button primary big" href={trip.url} target="_blank" rel="noreferrer"><GitHubMark size={17} />{t('Open GitHub')}<ExternalLink size={14} /></a><p className="wait"><span className="loading" />{t('Waiting for GitHub')}</p></div>
}

/** Right after picking a name: how you get in from your phone, or from another computer. */
export function SignUp(): ReactNode {
  const { me, status } = useStore(), [how, setHow] = useState<'' | 'github'>(store.back ? 'github' : ''), [there, setThere] = useState(false)
  const next = (): void => show({ fresh: WEB ? false : 'agent' })
  useEffect(() => { void call<boolean>('githubThere', me!.relay).then(setThere, () => {}) }, [])
  const online = status === 'online'
  return (
    <div className="full signup drag"><div>
      <Scene name="mail" width={170} />
      <h1>{t('Take it everywhere')}</h1><p>{t('With a username and a password you open Airflow on your phone, in a browser and on your other computers.')}</p>
      {how === 'github' ? <><GitHubTrip how="link" onDone={(l) => { celebrate(); toast(t('Hey {name}, you\'re in', { name: l })); next() }} onStop={() => setHow('')} /><button className="link" onClick={() => setHow('')}>{t('Use a password instead')}</button></> : <>
        <Login first={handleOf(me!.name)} fresh>{(name, password) => <Button kind="primary big" disabled={!online || !name || password.length < 10} run={async () => { await call('setPassword', name, password); toast('All set'); next() }}>{online ? t('Save it') : t('Connecting…')}<ArrowRight size={16} /></Button>}</Login>
        {there && <button className="button big" disabled={!online} onClick={() => setHow('github')}><GitHubMark size={17} />{t('Use my GitHub account')}</button>}
        <small className="terms">{t('Nobody can reset this password, not even us: it unlocks your messages. Your recovery key in Settings is the spare one.')}</small></>}
      <button className="link" onClick={next}>{t('Later')}</button>
    </div></div>
  )
}

/** Somebody signed in with your GitHub on another device and wants your key. */
export function AskWindow(): ReactNode {
  const { ask: x } = useStore()
  if (!x) return null
  const end = (): void => { store.ask = null; changed() }
  const answer = (yes: boolean): Promise<unknown> => call('letIn', x.ask, x.boxKey, yes).then(() => { end(); toast(yes ? 'It\'s in' : 'Kept out') })
  return <Dialog title={t('Is this you?')} onClose={end} foot={<><Button kind="danger" run={() => answer(false)}>{t('No, keep it out')}</Button><span className="grow" /><Button kind="primary" run={() => answer(true)}>{t('Yes, let it in')}</Button></>}>
    <Empty small art={<Scene name="mention" width={180} />} title={t('Another device wants to open your Airflow')}><p>{t('It signed in with your GitHub. Say yes only if you\'re doing this right now, and it shows these letters:')}</p><b className="big-code">{x.code}</b><p className="muted">{t('It gets everything: your chats, your Spaces and your agents.')}</p></Empty>
  </Dialog>
}

function download(name: string, text: string): void {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
}
/** Everything about the account, in Settings. */
export function Account(): ReactNode {
  const { me: m, status } = useStore(), me = m!, online = status === 'online'
  const [open, setOpen] = useState<'' | 'password' | 'github'>(store.back ? 'github' : ''), [there, setThere] = useState(false), [sure, setSure] = useState<string | null>(null), [bye, setBye] = useState(false)
  useEffect(() => { void call<boolean>('githubThere', me.relay).then(setThere, () => {}) }, [online])
  const word = t('delete')
  return (
    <>
      {!me.cloud ? <p className="alert">{t('Airflow works only on this computer right now. Switch the cloud on to get a login, invite people and use your phone.')}</p> : <>
        <div className="place words"><KeyRound size={20} /><div><b>{me.account.name ?? t('No password yet')}</b><p>{me.account.name ? t('Opens your Airflow anywhere, with your password') : t('Pick one, and Airflow opens on your phone too')}</p></div>{open !== 'password' && <button className={`button ${me.account.name ? '' : 'primary'}`} disabled={!online} onClick={() => setOpen('password')}>{me.account.name ? t('Change') : t('Choose a password')}</button>}</div>
        {open === 'password' && <Login first={me.account.name ?? handleOf(me.name)} fresh>{(name, password) => <div className="row end"><button type="button" className="button quiet" onClick={() => setOpen('')}>{t('Never mind')}</button><Button kind="primary" disabled={!name || password.length < 10} run={() => call('setPassword', name, password).then(() => { setOpen(''); toast('Saved') })}>{t('Save')}</Button></div>}</Login>}
        {(there || me.account.github) && <div className="place words"><GitHubMark size={20} /><div><b>{me.account.github ?? 'GitHub'}</b><p>{me.account.github ? t('Opens your Airflow with GitHub, once another device of yours says yes') : me.github ? t('Your repos are connected. This is something else: use GitHub also to sign in on your other devices') : t('Sign in with it on your other devices')}</p></div>{me.account.github ? <Button run={() => call('unlink')}>{t('Disconnect')}</Button> : open !== 'github' && <button className="button" disabled={!online} onClick={() => setOpen('github')}>{me.github ? t('Use it to sign in') : t('Connect')}</button>}</div>}
        {open === 'github' && <GitHubTrip how="link" onDone={(l) => { setOpen(''); toast(t('Hey {name}, you\'re in', { name: l })) }} onStop={() => setOpen('')} />}</>}
      {!WEB && <><Switch on={me.cloud} onChange={(on) => void act(call('cloud', on))} label={t('Cloud')} hint={me.cloud ? t('Encrypted messages go through the relay, to your friends and your other devices.') : t('Nothing leaves this computer. What you write now goes up as soon as you switch this on.')} />
        <Switch on={me.remote} disabled={!me.cloud} onChange={(remote) => void act(call('settings', { remote }))} label={t('Reach my agents from my other devices')} hint={t('Your phone can open them, stop them and read what they changed, while Airflow is open here.')} /></>}
      <div className="place words"><FileDown size={20} /><div><b>{t('Your data')}</b><p>{t('Every message this device can read, in one JSON file')}</p></div><Button run={async () => download(`airflow-${new Date().toISOString().slice(0, 10)}.json`, await call<string>('exportData'))}>{t('Download it')}</Button></div>
      {WEB && <div className="place words"><LogOut size={20} /><div><b>{t('Log out')}</b><p>{me.account.name || me.account.github ? t('Takes everything off this browser. It\'s still there when you come back.') : t('You have no password yet. Without one, only the recovery key gets you back in.')}</p></div>{bye ? <Button kind="danger" run={() => call('logOut')}>{t('Yes, log out')}</Button> : <button className="button" onClick={() => setBye(true)}>{t('Log out')}</button>}</div>}
      <div className="danger-zone"><h3>{t('Delete my account')}</h3><p className="muted">{t('Your login, the Spaces you own and your place in the others go away from the relay, and everything on this device with them. What you wrote in the Spaces of others stays on their devices. There\'s no undo.')}</p>
        {sure === null ? <button className="button danger" onClick={() => setSure('')}>{t('Delete it')}</button> : <form className="inline" onSubmit={(e) => e.preventDefault()}><input autoFocus placeholder={t('Type {name} to confirm', { name: word })} aria-label={t('Type {name} to confirm', { name: word })} value={sure} onChange={(e) => setSure(e.target.value)} /><Button kind="danger" disabled={sure.trim().toLowerCase() !== word.toLowerCase()} run={() => call('eraseAccount')}>{t('Delete for good')}</Button></form>}</div>
    </>
  )
}
/** Notices on a browser: they need a permission, and on an iPhone also a place on the home screen. */
export function WebPings(): ReactNode {
  const [on, setOn] = useState<boolean | null>(null), busy = useRef(false)
  useEffect(() => { void call<boolean>('pushIs').then(setOn, () => setOn(false)) }, [])
  const flip = (want: boolean): void => { if (busy.current) return; busy.current = true; void act(call(want ? 'pushOn' : 'pushOff')).then(() => call<boolean>('pushIs')).then(setOn).finally(() => { busy.current = false }) }
  return <Switch on={!!on} disabled={on === null} onChange={flip} label={t('Also when Airflow is closed')} hint={t('The notice says only that something arrived: who wrote and what stay encrypted. On an iPhone, add Airflow to the home screen first.')} />
}
