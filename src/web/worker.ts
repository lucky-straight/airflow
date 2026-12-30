// The engine of the web app. It runs away from the page, so that opening ten thousand messages never holds up a finger on the screen.
// Where the browser allows it, all the open tabs share one.
import './safe.ts'
import { common, doors, noticeOf, type Api } from '../main/api.ts'
import { shortCode } from '../main/account.ts'
import { Engine } from '../main/engine.ts'
import { GitHub } from '../main/github.ts'
import { Presence } from '../main/presence.ts'
import { askRemote, computersOf, REACHABLE } from '../main/remote.ts'
import type { Boot, Computer, Me, Push, SpaceDump } from '../shared/ipc.ts'
import { LANGUAGES, setLanguage, type Language } from '../shared/i18n.ts'
import { noMarks } from '../shared/bell.ts'
import type { HarnessLive } from '../shared/events.ts'
import { Drawer } from './shelf.ts'

interface Port { postMessage: (m: unknown) => void; onmessage: ((e: MessageEvent) => unknown) | null }
const ports = new Set<Port>(), shared = 'onconnect' in globalThis
const send = (push: Push): void => ports.forEach((p) => p.postMessage({ push }))

let drawer: Drawer, engine: Engine | null = null, github: GitHub, languages = ['en'], vapid = ''
let computers = new Map<string, Computer>(), away: (name: string, args: unknown[]) => Promise<unknown> = () => Promise.reject(new Error('not ready'))
const live = new Map<string, HarnessLive>()
/** Whether somebody looks at a page of ours, and when they last did. */
let presence: Presence | null = null, watching = true, watched = Date.now()
const E = (): Engine => { if (!engine) throw new Error('not ready'); return engine }

function me(): Me | null {
  if (!engine) return null
  const d = engine.data
  return {
    id: engine.me.id, name: d.name, avatar: d.avatar, relay: d.relay, contactLink: engine.contactLink, theme: d.theme, notifications: d.notifications, presence: d.presence !== false, port: d.port, hostError: null,
    harnesses: [...computers.values()].flatMap((c) => c.harnesses.map((h) => ({ ...h, on: c.name }))), language: d.language ?? 'system', languages, giphy: !!d.giphyKey || computers.size > 0, gifsAway: !d.giphyKey && computers.size > 0, endpoints: [], secrets: [],
    github: !!d.githubToken, githubApp: false, read: Object.fromEntries(Object.entries(d.spaces).map(([k, v]) => [k, v.read])), version: __VERSION__, platform: 'web',
    cloud: true, order: d.order ?? [], bell: d.bell ?? noMarks(), account: d.account ?? { name: null, github: null }, remote: false
  }
}
const pushMe = (): void => { const m = me(); if (m) send({ t: 'me', me: m }) }
const dump = (id: string): SpaceDump => { const s = E().space(id); return { id, events: s.events, error: s.error, waiting: s.pending.map((p) => p.id) } }

async function begin(): Promise<Engine> {
  const { prepare } = await import('../main/crypto.ts')
  // Everything that is already here is opened and checked at once, and then put in order.
  for (const [id, k] of Object.entries(drawer.data!.spaces)) await prepare(id, drawer.read(id), k.keys)
  const e = (engine = new Engine(drawer, drawer))
  github = new GitHub(drawer); away = askRemote(e); computers = computersOf(e, pushMe)
  presence = new Presence(e, () => (watching || Date.now() - watched < 600_000 ? 'online' : 'away'))
  e.on('status', (status) => send({ t: 'status', status })); e.on('space', (s) => send({ t: 'space', space: dump(s.id) })); e.on('gone', (space) => send({ t: 'gone', space }))
  e.on('live', (space, author, l) => { if (l.type === 'harness') live.set(l.harness, l); send({ t: 'live', space, author, live: l }) })
  e.on('waiting', (space, ids) => send({ t: 'waiting', space, ids })); e.on('local', pushMe); e.on('asked', (ask) => send({ t: 'asked', ask })); e.on('ask', ({ ask, boxKey }) => send({ t: 'ask', ask, boxKey, code: shortCode(boxKey) })); e.on('erased', () => void wipe())
  e.on('event', (s, event, fresh) => {
    send({ t: 'event', space: s.id, event })
    const about = fresh ? noticeOf(e, s.id, event) : null
    if (about) send({ t: 'notice', space: s.id, ...about })
  })
  e.relay.on('ready', (r) => { vapid = r.vapid ?? ''; if (e.data.pushAt) void e.relay.request('push.add', { endpoint: e.data.pushAt }).catch(() => {}) })
  setLanguage(e.data.language ?? 'system', languages)
  e.start()
  return e
}
async function wipe(): Promise<void> { presence?.stop(); engine?.stop(); engine = null; await drawer.wipe(); live.clear(); drawer = await Drawer.open(); send({ t: 'erased' }) }
/** Asks the computer first, and does it here when there is none to ask. */
const either = (name: string, here: (...a: any[]) => unknown, mine: () => boolean) => async (...a: unknown[]): Promise<unknown> => (mine() || !computers.size ? here(...a) : away(name, a).catch(() => here(...a)))

const own = common({ engine: E, github: () => github, changed: pushMe, wipe, web: true })
const api: Api = {
  ...Object.fromEntries([...REACHABLE].map((name) => [name, (...a: unknown[]) => away(name, a)])),
  ...own,
  ...doors({ web: true, taken: () => !!drawer.data, begin: async (d) => { drawer.create(d); await drawer.settled(); const e = await begin(); pushMe(); return e } }),
  boot: (l: string[]): Boot => { languages = l; return { me: me(), spaces: engine ? [...engine.spaces.keys()].map(dump) : [], status: engine?.relay.status ?? 'offline', link: null, live: Object.fromEntries(live) } },
  repo: either('repo', own.repo, () => !!E().data.githubToken), repoPage: either('repoPage', own.repoPage, () => !!E().data.githubToken), myRepos: either('myRepos', own.myRepos, () => !!E().data.githubToken),
  gifs: (q: string) => (E().data.giphyKey ? own.gifs(q) : away('gifs', [q])),
  detect: () => (engine && computers.size ? away('detect', []) : []),
  settings: (p: { theme?: 'system' | 'light' | 'dark'; notifications?: boolean; presence?: boolean; language?: Language | 'system' }) => {
    const d = E().data
    if (p.theme && ['system', 'light', 'dark'].includes(p.theme)) d.theme = p.theme
    if (typeof p.notifications === 'boolean') d.notifications = p.notifications
    if (typeof p.presence === 'boolean') { E().showPresence(p.presence); presence?.changed() }
    if (p.language && (p.language === 'system' || p.language in LANGUAGES)) { d.language = p.language as Language; setLanguage(d.language, languages) }
    drawer.save(); pushMe()
  },
  attend: (here: unknown) => { watching = here === true; watched = Date.now(); presence?.look() },
  pushKey: () => vapid,
  pushTo: async (endpoint: string | null) => { const d = E().data, old = d.pushAt; d.pushAt = endpoint ?? undefined; drawer.save(); if (endpoint) await E().relay.request('push.add', { endpoint }); else if (old) await E().relay.request('push.drop', { endpoint: old }) },
  logOut: async () => { const e = E(); if (e.data.pushAt && e.relay.status === 'online') await e.relay.request('push.drop', { endpoint: e.data.pushAt }).catch(() => {}); await wipe() },
  hasGithubCli: () => false, checkUpdate: () => null, linkSeen: () => {}, badge: () => {}
}

let ready: Promise<void>

function start(): Promise<void> {
  // Two engines writing the same database would step on each other. The newest one wins, and the pages of the old one start again.
  void navigator.locks.request('airflow', { steal: true }, () => new Promise(() => {})).catch(() => { engine?.stop(); send({ t: 'moved' }) })
  return Drawer.open().then(async (d) => { drawer = d; if (d.data) await begin() })
}
function listen(port: Port): void {
  ports.add(port)
  port.onmessage = async (e: MessageEvent<{ n: number; name: string; args: unknown[] } | 'bye'>) => {
    if (e.data === 'bye') { ports.delete(port); if (!ports.size) presence?.leave(); return }
    const { n, name, args } = e.data
    try {
      await ready
      if (!Object.hasOwn(api, name)) throw new Error('this works only in the app on your computer')
      port.postMessage({ n, ok: await api[name](...args) })
    } catch (err) { port.postMessage({ n, error: err instanceof Error ? (err.name === 'ZodError' ? 'something in there is not right' : err.message) : String(err) }) }
  }
}
ready = start()
if (shared) (globalThis as unknown as { onconnect: (e: MessageEvent) => void }).onconnect = (e) => listen(e.ports[0]); else listen(globalThis as unknown as Port)
