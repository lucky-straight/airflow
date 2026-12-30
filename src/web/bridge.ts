// Stands where the desktop app has its bridge to the main process: the same calls, answered by the worker.
import type { Back, Boot, Push } from '../shared/ipc.ts'
import { t } from '../shared/i18n.ts'
import { placeIn } from './place.ts'

type Answer = { ok?: unknown; error?: string }
const waiting = new Map<number, (a: Answer) => void>()
let n = 0, hear: (p: Push) => void = () => {}
const early: Push[] = []
const together = 'SharedWorker' in window
const port: MessagePort | Worker = together
  ? new SharedWorker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'airflow' }).port
  : new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'airflow' })
port.onmessage = (e: MessageEvent<{ n: number } & Answer | { push: Push }>) => { if ('push' in e.data) pushed(e.data.push); else { waiting.get(e.data.n)?.(e.data); waiting.delete(e.data.n) } }
window.addEventListener('pagehide', (e) => { if (!e.persisted) port.postMessage('bye') })
const ask = (name: string, ...args: unknown[]): Promise<Answer> => new Promise((done) => { waiting.set(++n, done); port.postMessage({ n, name, args }) })

const sw = 'serviceWorker' in navigator && import.meta.env.PROD ? navigator.serviceWorker.register('/sw.js').catch(() => null) : Promise.resolve(null)
function pushed(p: Push): void {
  if (p.t === 'erased' || p.t === 'moved') { location.replace(p.t === 'moved' && !together ? '/?resting' : '/'); return }
  // A page in the background says it through the system. One in front shows a card, which the app does by itself.
  if (p.t === 'notice') { if (document.hidden && 'Notification' in window && Notification.permission === 'granted') void sw.then((r) => r?.showNotification(p.title, { body: [p.where, p.body].filter(Boolean).join('\n'), icon: '/icon-192.png', tag: p.channel, data: { space: p.space, channel: p.channel } })); return }
  if (hear === nobody) early.push(p); else hear(p)
}
const nobody = hear
navigator.serviceWorker?.addEventListener('message', (e: MessageEvent<{ show?: { space: string; channel: string } }>) => { if (e.data?.show) hear({ t: 'show', ...e.data.show }) })
/** Notices about what is on the screen by now go away by themselves. The one that comes with the app closed says nothing about where. */
const clear = (tag: string): void => { void sw.then((r) => r?.getNotifications?.({ tag })).then((l) => l?.forEach((n) => n.close())).catch(() => {}) }
const wake = (): void => { if (!document.hidden) { clear('airflow'); void ask('nudge') } void ask('attend', !document.hidden) }
document.addEventListener('visibilitychange', wake); window.addEventListener('online', wake); window.addEventListener('pageshow', (e) => { if (e.persisted) wake() })

/** What only a page can do: it has a screen, files to save and a permission to ask for. */
const here: Record<string, (...a: any[]) => unknown> = {
  boot: async () => {
    const { hash } = location, from = await returned(), r = await ask('boot', [...navigator.languages]), b = r.ok as Boot | undefined, to = b?.me ? placeIn(hash, b.spaces) : null
    clear('airflow')
    // Opened from a notice: straight to its channel, as soon as the page knows its Spaces.
    if (to) setTimeout(() => hear({ t: 'show', ...to }))
    if (b) { b.link = takeLink(); b.back = from; if (b.me) stay() }
    return r
  },
  markRead: (space: string, channel: string, seen?: boolean) => { clear(channel); return ask('markRead', space, channel, seen) },
  linkSeen: () => { sessionStorage.removeItem('link'); return {} },
  tripStart: (relay: string | null) => leave('in', relay, false),
  linkStart: (relay: string | null, first: boolean) => leave('link', relay, first),
  tripLook: async () => { const r = await ask('tripLook'); if ((r.ok as { in?: boolean } | undefined)?.in) stay(); return r },
  logIn: async (...a: unknown[]) => { const r = await ask('logIn', ...a); if (!r.error) stay(); return r },
  onboard: async (...a: unknown[]) => { const r = await ask('onboard', ...a); if (!r.error) stay(); return r },
  saveFile: async (ref: { name: string; mime: string }) => {
    const r = await ask('file', ref); if (r.error) return r
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([r.ok as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' })); a.download = ref.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
    return {}
  },
  page: () => ({ ok: '/frame.html' }),
  badge: (count: number) => { void (count ? navigator.setAppBadge?.(count) : navigator.clearAppBadge?.())?.catch(() => {}); return {} },
  /** Turns on the notices that arrive with the app closed. It has to follow a tap. */
  pushOn: async () => {
    if (!('PushManager' in window) || !('Notification' in window)) return { error: t('this browser shows notifications only when Airflow is on the home screen') }
    if ((await Notification.requestPermission()) !== 'granted') return { error: t('your browser said no to notifications. You can allow them in its settings') }
    const reg = await sw, key = (await ask('pushKey')).ok as string
    if (!reg || !key) return { error: t('notifications are not ready yet. Try again in a moment') }
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }))
    return ask('pushTo', sub.endpoint)
  },
  pushOff: async () => { const sub = await (await sw)?.pushManager.getSubscription(); await sub?.unsubscribe(); return ask('pushTo', null) },
  pushIs: async () => ({ ok: 'Notification' in window && Notification.permission === 'granted' && !!(await (await sw)?.pushManager?.getSubscription()) })
}
/** Browsers throw away what a page keeps when they need room, unless it asked them not to. Firefox would open a question about it, and it hardly ever cleans up. */
const stay = (): void => { if (!navigator.userAgent.includes('Firefox')) void navigator.storage?.persist?.().catch(() => {}) }
/** An invite or a friend's link, opened in the browser: its secret comes after "#" and is taken out of the address at once. This tab remembers it until it is answered, also while the person signs in. */
function takeLink(): string | null {
  const m = location.hash.match(/^#(join|add)\/([^/]+)\/([A-Za-z0-9_.-]+)$/)
  if (location.hash || location.search) history.replaceState(null, '', '/')
  if (m) sessionStorage.setItem('link', `airflow://${m[1]}/${m[2]}/${m[3]}`)
  return sessionStorage.getItem('link')
}
/** Goes to GitHub in this same tab. What the relay needs to recognise us stays here, so an address with somebody else's sign-in in it opens nothing. */
async function leave(how: Back['how'], relay: string | null, first: boolean): Promise<Answer> {
  const r = await ask(how === 'in' ? 'tripStart' : 'linkStart', relay), x = r.ok as { url: string; keep?: string } | undefined
  if (x?.keep) { sessionStorage.setItem('trip', JSON.stringify({ how, relay, first, keep: x.keep })); location.assign(x.url) }
  return r
}
async function returned(): Promise<Back | undefined> {
  const m = location.hash.match(/^#github\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)$/), kept = sessionStorage.getItem('trip')
  if (!m) return undefined
  sessionStorage.removeItem('trip')
  const { how, relay, first, keep } = JSON.parse(kept ?? '{}') as { how?: Back['how']; relay: string | null; first: boolean; keep: string }
  if (!how || (JSON.parse(keep) as { id: string }).id !== m[1]) return undefined
  const no = m[2] === 'no' || !!(await ask(how === 'in' ? 'tripBack' : 'linkBack', keep, m[2])).error
  return { how, relay, first, no }
}
window.airflow = {
  web: true,
  call: async (name, ...args) => { try { return (Object.hasOwn(here, name) ? await here[name](...args) : await ask(name, ...args)) as { ok?: unknown; error?: string } } catch (e) { return { error: (e as Error).message } } },
  on: (fn) => { hear = fn; early.splice(0).forEach(fn) }
}
