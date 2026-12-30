import { useEffect, useState, type ReactNode } from 'react'
import { ArrowDownToLine, X } from 'lucide-react'
import { t } from '../../../shared/i18n.ts'
import { act, call, show, store, useStore } from '../store.ts'
import { Puff } from './art.tsx'

/** Milliseconds until the next look. Shorter when nobody answered: no network yet, or GitHub had enough of us for this hour. */
const EVERY = 3_600_000, SOON = 5 * 60_000
const look = async (): Promise<number> => {
  const busy = (): boolean => store.update?.percent != null
  if (busy()) return SOON
  // Also when the card is there already: two versions can come out one after the other.
  try { const version = await call<string | null>('checkUpdate'); if (version && version !== store.update?.version && !busy()) show({ update: { version, at: Date.now(), percent: null, ready: false } }); return EVERY } catch { return SOON }
}

/** Shows up above your name only when there really is something newer. */
export function UpdateCard(): ReactNode {
  const { update: u, me } = useStore()
  const [hidden, setHidden] = useState('')
  useEffect(() => { let on = true, timer = 0; const go = (): void => void look().then((ms) => { if (on) timer = window.setTimeout(go, ms) }); go(); return () => { on = false; clearTimeout(timer) } }, [])
  if (!u || hidden === u.version) return null
  const get = async (): Promise<void> => {
    show({ update: { ...u, percent: 0 } })
    const ok = await act(call('getUpdate').then(() => true))
    show({ update: { version: store.update?.version ?? u.version, at: u.at, percent: null, ready: !!ok } })
  }
  const busy = u.percent !== null
  return (
    <section className="update" aria-label={t('Update available')}>
      <svg viewBox="0 0 112 80" width="74" aria-hidden><Puff mood={busy ? 'wow' : 'happy'} className={busy ? 'hop' : 'bob'} /></svg>
      {!busy && <button className="icon small" aria-label={t('Not now')} title={t('Not now')} onClick={() => setHidden(u.version)}><X size={14} /></button>}
      <b>{u.ready ? t('Almost there!') : busy ? t('Grabbing it…') : t('Fresh Airflow just landed')}</b>
      <p>{u.ready ? (me!.platform === 'darwin' ? t('Close Airflow, drag the new one into Applications and open it again.') : t('The installer takes it from here.')) : busy ? t('{n}% of version {version}', { n: u.percent!, version: u.version }) : <>{t('Version {version} is ready.', { version: u.version })} <a href="https://github.com/lucky-straight/airflow/releases/latest" target="_blank" rel="noreferrer">{t('What\'s new?')}</a></>}</p>
      {busy ? <i className="bar" role="progressbar" aria-valuenow={u.percent!} aria-valuemin={0} aria-valuemax={100} aria-label={t('Download')}><b style={{ width: `${u.percent}%` }} /></i>
        : u.ready ? <button className="button primary" onClick={() => void call('quit')}>{t('Close Airflow')}</button>
          : <button className="button primary" onClick={() => void get()}><ArrowDownToLine size={15} />{t('Update now')}</button>}
    </section>
  )
}
