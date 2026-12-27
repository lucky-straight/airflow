import './safe.ts'
import { setLanguage, t } from '../shared/i18n.ts'

const go = (): void => { void import('./bridge.ts').then(() => import('../renderer/src/main.tsx')) }
// Where tabs cannot share one engine, only one of them works. This one gave way to another, and goes on when somebody comes back to it.
if (new URLSearchParams(location.search).has('resting')) {
  setLanguage('system', navigator.languages)
  const root = document.getElementById('root')!, p = document.createElement('button')
  p.textContent = t('Airflow is open in another tab. Tap to go on here.')
  p.style.cssText = 'all:unset;position:fixed;inset:0;display:grid;place-items:center;padding:24px;box-sizing:border-box;text-align:center;font:16px/1.5 system-ui,sans-serif;color:#8a8882;cursor:pointer'
  const on = (): void => { document.removeEventListener('visibilitychange', seen); p.remove(); go() }, seen = (): void => { if (!document.hidden) on() }
  p.onclick = on; root.append(p); document.addEventListener('visibilitychange', seen)
} else go()
