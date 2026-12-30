// Electron shell: window, IPC, notifications, links.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, Notification, powerMonitor, protocol, safeStorage, session, shell } from 'electron'
import { existsSync, writeFileSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { cpus, homedir, hostname, totalmem } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { z } from 'zod'
import { newKey } from './crypto.ts'
import { shortCode } from './account.ts'
import { common, doors, noticeOf, type Api } from './api.ts'
import { answerRemote, showComputer } from './remote.ts'
import { Crowd, hasWork, REST, seatsFor, strain } from './crowd.ts'
import { Engine } from './engine.ts'
import { Files } from './log.ts'
import { GitHub, GITHUB_CLIENT_ID } from './github.ts'
import { HarnessHost } from './harness-host.ts'
import { Monitor } from './monitor.ts'
import { Presence } from './presence.ts'
import { Vault } from './vault.ts'
import { copyChat, settleModel, connect, detect, disconnect, MODEL_NAME, models, projectOf, refresh, seated, starter, eager, which, type Machine } from './connect.ts'
import { desk, project, together } from './desks.ts'
import { ask, extraEnv, put, slug, TAKES, tidyUrl } from './endpoints.ts'
import { addMemory, dropMemory, memories, readMemory, writeMemory } from './memory.ts'
import { dropHelper } from './secrets.ts'
import { goOn, holder, lives, past, RESUMES, SESSION_ID } from './sessions.ts'
import { Terminals } from './terminal.ts'
import { isLocal } from '../shared/commands.ts'
import { fromFolder, fromGitHub, offers, search } from './skills.ts'
import { download, freshest, look, type Release } from './update.ts'
import { wakeUp } from './wake.ts'
import { dropTimer, notesFile } from './agenda.ts'
import type { LocalHarness } from './keep.ts'
import { fileSchema, harnessConfigSchema, type SpaceEvent } from '../shared/events.ts'
import { LANGUAGES, plural, setLanguage, t, type Language } from '../shared/i18n.ts'
import { noMarks } from '../shared/bell.ts'
import { guide, HELLO } from '../shared/harnesses.ts'
import type { Boot, Me, Push, SpaceDump, WakeStep } from '../shared/ipc.ts'

// A second identity on the same machine, for trying a space on your own.
const profile = process.env.AIRFLOW_PROFILE?.replace(/[^\w-]/g, '')
if (profile) app.setPath('userData', join(app.getPath('appData'), `Airflow-${profile}`))
if (!app.requestSingleInstanceLock()) app.exit()
// Pages made by agents are shown in a corner of their own: they may run their scripts, but reach neither the app nor the internet.
protocol.registerSchemesAsPrivileged([{ scheme: 'airflow-page', privileges: { standard: true, secure: true } }])
const pages = new Map<string, string>()
const PAGE_RULES = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'"

let win: BrowserWindow | null = null
let vault: Vault
let engine: Engine | null = null
let monitor: Monitor
let presence: Presence
let github: GitHub
let host: HarnessHost | null = null
let hostError: string | null = null
let pendingLink: string | null = null
let release: Release | null = null
const lookNow = (): Promise<Release | null> => look(app.getVersion(), process.platform, process.arch, fetch, engine?.data.githubToken)
const send = (p: Push): void => { if (win && !win.isDestroyed()) win.webContents.send('push', p) }
const terminals = new Terminals((id, data) => send({ t: 'term', id, data }))
const SEATS = seatsFor(totalmem(), cpus().length)
const crowd = new Crowd({ seats: SEATS, doors: cpus().length > 4 ? 2 : 1, inside: () => terminals.hosted(), free: freeFor, busy: (id) => hasWork(terminals.about(id)?.pid ?? 0), close: (id) => shut(id), strain })
/** How long an agent that runs in here has had nothing to do. Null when it has to stay open: it works, somebody looks at it, or closing it would lose something. */
function freeFor(id: string): number | null {
  const h = engine?.data.harnesses.find((x) => x.id === id), at = terminals.about(id), since = monitor.free(id)
  if (!h || !at || at.watched || since === null || h.inbox?.length || h.doing) return null
  // One that listens is free. Of the others we only know what their screen says: when it stands still, nothing is going on.
  const quiet = Date.now() - Math.max(since, at.at), ms = monitor.snapshot(id).state === 'listening' ? quiet : Math.min(quiet, at.still)
  if (ms < REST.wanted) return null
  // There is no point in closing it just before a timer. And without its conversation it would come back as somebody who remembers nothing.
  if (h.timers?.some((x) => x.next < Date.now() + 10 * 60_000)) return null
  if (!h.session && Date.now() - (sought.get(id) ?? 0) < 5 * 60_000) return null
  sought.set(id, Date.now())
  return conversation(h, at.at) ? ms : null
}
/** When we last looked for the conversation of an agent. That reads many files, so it does not happen at every round. */
const sought = new Map<string, number>()
/** The conversation it goes on from when it opens again. Claude Code tells us which one it is in. For the others it is the only one that began in its folder since it was opened. */
function conversation(h: LocalHarness, since: number): LocalHarness['session'] {
  if (h.session || h.kind === 'claude-code' || !h.dir || !RESUMES.has(h.kind)) return h.session
  const now = past(machine(), h.kind).filter((x) => x.dir === h.dir && x.at >= since && !holder(E().data.harnesses, h.kind, x.id))
  if (now.length === 1) { h.session = { id: now[0].id, title: '' }; vault.save() }
  return h.session
}
/** Closes an agent that runs in here. It keeps its place: what arrives opens it again. */
async function shut(id: string): Promise<void> { waking.get(id)?.abort(); await terminals.end(id) }
/** Runs an agent inside the app. `mark` is where its start script says how it goes. */
function seat(id: string, script: { file: string; mark: string }): void {
  terminals.host(id, script.file, () => {
    // Killed or gone by itself, the script had no time to say so.
    try { writeFileSync(script.mark, 'closed\n') } catch { /* the folder was wiped */ }
    pushMe()
    // Its last call to us ends a moment after its program does.
    setTimeout(() => { if (engine?.data.harnesses.some((h) => h.id === id) && !terminals.hosts(id)) monitor.gone(id) }, 1500)
  })
  pushMe()
}

function me(): Me | null {
  if (!engine) return null
  const d = engine.data
  return {
    id: engine.me.id, name: d.name, avatar: d.avatar, relay: d.relay, contactLink: engine.contactLink, theme: d.theme, notifications: d.notifications, presence: d.presence !== false, port: d.port, hostError,
    harnesses: d.harnesses.map(({ id, name, kind, dir, connectedAt, auto, strict, model, ran, repo, alwaysOn, kept, timers, session, brief }) => ({ stale: ran !== undefined && (ran ?? null) !== (model ?? null), inside: terminals.hosts(id), kept: !!kept, session: session?.title ?? null, briefed: !!brief, alwaysOn: !!alwaysOn, timers: (timers ?? []).map(({ space: _, channel: __, ...x }) => x), id, name, kind, dir, connectedAt, auto: !!auto, strict: !!strict, model: model ?? null, repo: repo ?? null })),
    language: d.language ?? 'system', languages: app.getPreferredSystemLanguages(), giphy: !!d.giphyKey,
    endpoints: (d.endpoints ?? []).map(({ key, ...x }) => ({ ...x, locked: !!key })),
    secrets: (d.secrets ?? []).map(({ value: _, ...x }) => ({ ...x, usedAt: x.usedAt ?? null })),
    github: !!d.githubToken, githubApp: !!GITHUB_CLIENT_ID, read: Object.fromEntries(Object.entries(d.spaces).map(([k, v]) => [k, v.read])), version: app.getVersion(), platform: process.platform,
    cloud: d.cloud !== false, order: d.order ?? [], bell: d.bell ?? noMarks(), account: d.account ?? { name: null, github: null }, remote: d.remote !== false, windows: !!d.windows, seats: SEATS
  }
}
/** Your other devices see which agents live here. */
const showHere = (): void => { const m = me(); if (m && engine?.relay.status === 'online') showComputer(engine, hostname().replace(/\.local$/, ''), m.harnesses) }
const pushMe = (): void => { const m = me(); if (m) send({ t: 'me', me: m }) }
const dump = (id: string): SpaceDump => { const s = engine!.space(id); return { id, events: s.events, error: s.error, waiting: s.pending.map((p) => p.id) } }

const speak = (): void => setLanguage(engine?.data.language ?? 'system', app.getPreferredSystemLanguages())
async function openDoor(): Promise<void> {
  host?.close()
  host = new HarnessHost(engine!, monitor, github, app.getPath('userData'), (id) => void stir(id).catch(() => { /* it cannot be opened from here, or its port is taken: its things wait for it */ }))
  try { await host.listen(engine!.data.port); hostError = null } catch (e) { hostError = (e as Error).message; host = null }
}
async function startEngine(): Promise<void> {
  const e = (engine = new Engine(vault, new Files(vault.dir)))
  github = new GitHub(vault)
  monitor = new Monitor(e)
  presence = new Presence(e, () => (e.data.harnesses.some((h) => monitor.snapshot(h.id).state === 'working') ? 'working' : powerMonitor.getSystemIdleTime() > 600 ? 'away' : 'online'))
  e.on('status', (status) => send({ t: 'status', status }))
  e.on('space', (s) => send({ t: 'space', space: dump(s.id) }))
  e.on('waiting', (space, ids) => send({ t: 'waiting', space, ids }))
  e.on('gone', (space) => send({ t: 'gone', space }))
  e.on('live', (space, author, live) => send({ t: 'live', space, author, live }))
  e.on('local', () => { pushMe(); showHere() })
  e.on('asked', (ask) => send({ t: 'asked', ask }))
  e.on('ask', ({ ask, boxKey }) => { send({ t: 'ask', ask, boxKey, code: shortCode(boxKey) }); if (!win?.isFocused()) new Notification({ title: t('Is it you?'), body: t('A new device wants to open your Airflow.') }).show() })
  e.on('erased', () => { void wipe() })
  answerRemote(e, async (name, args) => { const out = await api[name](...args); pushMe(); return out }, () => e.data.remote !== false)
  e.on('event', (s, event, fresh) => { send({ t: 'event', space: s.id, event }); if (fresh) notify(s.id, event) })
  await openDoor()
  speak()
  if (e.data.version !== app.getVersion()) {
    for (const h of e.data.harnesses) try { refresh(machine(), h, base()) } catch { /* its file has a typo: it keeps the checks it has */ }
    // Two in one repository used to take the seat from each other.
    const claudes = e.data.harnesses.filter((h) => h.kind === 'claude-code' && h.auto && h.dir)
    // One after the other: each one opens a program, and a team can be large.
    void (async () => { for (const h of claudes) if (claudes.some((x) => x !== h && projectOf(x.dir!) === projectOf(h.dir!))) await wire(h.id).catch(() => {}) })()
    e.data.version = app.getVersion(); vault.save()
  }
  e.start()
}

function notify(space: string, ev: SpaceEvent): void {
  if (!engine || win?.isFocused()) return
  const about = noticeOf(engine, space, ev)
  if (!about) return
  const n = new Notification({ title: about.title, subtitle: about.where, body: about.body })
  n.on('click', () => { win?.show(); win?.focus(); send({ t: 'show', space, channel: about.channel }) })
  n.show()
}

function takeLink(link: string | undefined): void {
  if (!link?.startsWith('airflow://')) return
  pendingLink = link
  if (win) { win.show(); win.focus(); send({ t: 'link', link }) }
}

const E = (): Engine => { if (!engine) throw new Error('not ready'); return engine }
const text = z.string()
/** Scripts that take pictures run hidden: they must not open terminals or installers on somebody's screen. */
const openFile = (file: string): Promise<string> => (process.env.AIRFLOW_HIDDEN ? Promise.resolve('') : shell.openPath(file))
/** Opens a terminal behind the window: whoever is writing here keeps writing here. */
async function openBehind(file: string, front = false): Promise<void> {
  if (process.env.AIRFLOW_HIDDEN) return
  if (process.platform === 'darwin') await promisify(execFile)('/usr/bin/open', front ? [file] : ['-g', file])
  else if (process.platform === 'win32') await promisify(execFile)('cmd.exe', ['/d', '/c', 'start', ...(front ? [] : ['/min']), '', file], { windowsHide: true })
  else throw new Error('open it yourself and send it the hello message')
}
const base = (): string => `http://127.0.0.1:${E().data.port}`
const machine = (): Machine => ({ home: process.env.AIRFLOW_HOME ?? homedir(), platform: process.platform, env: process.env, data: app.getPath('userData') })
async function wire(id: string): Promise<string[]> {
  const h = E().harness(id)
  const done = await connect(machine(), h, base(), !!h.strict, E().data.harnesses)
  h.auto = true; vault.save(); pushMe()
  return done
}
/** Claude Code asks what to do with a long conversation before it goes on, and in here nobody would see the question. */
const NO_QUESTIONS = { CLAUDE_CODE_RESUME_THRESHOLD_MINUTES: '10000000', CLAUDE_CODE_RESUME_TOKEN_THRESHOLD: '1000000000' }
const waking = new Map<string, AbortController>(), rising = new Map<string, Promise<boolean>>()
/** A script that takes pictures or a test starts no real agents, unless it says so. */
const inHere = (): boolean => !E().data.windows && (!process.env.AIRFLOW_HIDDEN || process.env.AIRFLOW_HIDDEN === 'agents')
/** Something arrived for a closed agent. One that seems closed but still writes on its screen is only busy with something long. */
async function stir(id: string): Promise<void> {
  const at = terminals.about(id)
  if (at && (at.watched || at.still < 120_000)) return
  // One that is open but does not listen starts again only in here, where we can close it, and when nothing runs under it.
  if (monitor.snapshot(id).state === 'idle' && (!at || await hasWork(at.pid))) return
  await rouse(id)
}
/** Opens an agent and tells the window how it goes. Returns true when its hello message has to be pasted by hand. Two calls at once open it once. */
function rouse(id: string, again = false, fresh = false): Promise<boolean> {
  const now = rising.get(id) ?? raise(id, again, fresh).finally(() => rising.delete(id))
  rising.set(id, now)
  return now
}
async function raise(id: string, again: boolean, fresh: boolean): Promise<boolean> {
  const h = E().harness(id)
  if (crowd.waits(id)) return false
  if (hostError) throw new Error(hostError)
  if (terminals.hosts(id) && !fresh) conversation(h, terminals.about(id)!.at)
  if (h.session && !lives(machine(), h.kind, h.session.id)) { h.session = undefined; vault.save(); pushMe() }
  // Only now, because OpenCode reads the settings of a folder the first time it hears of it, and Airflow has to be in them.
  if (h.kind === 'opencode' && h.session?.copy) {
    const old = h.session, now = await copyChat(machine(), old.id, h.dir)
    if (h.session === old) { h.session = { id: now, title: old.title }; vault.save() }
  }
  const model = h.model ?? null, talk = h.session, set = await settleModel(machine(), h)
  if (h.session === talk && set !== talk) { h.session = set; vault.save() }
  // What can go wrong is behind us, so only now the one that is open has to go.
  if (terminals.hosts(id)) await shut(id); else if (again) {
    // It is open in a window of its own, where we cannot close it: it gets told to stop, and the new one goes on in a copy.
    monitor.replace(h.id)
    if (h.kind === 'claude-code' && h.session) h.session.copy = true
  }
  const s = starter(machine(), h, { ...extraEnv(h.kind, E().data.endpoints ?? []), ...(inHere() && h.kind === 'claude-code' ? NO_QUESTIONS : {}) })
  // Where somebody has to paste the first message, a window is what they expect to find.
  const inside = inHere() && !!s && !s.pasted
  if (!s || (again && s.pasted)) throw new Error(again ? 'close it and open it again yourself' : 'open it yourself and send it the hello message')
  if (inside !== !!h.kept) { h.kept = inside || undefined; vault.save(); pushMe() }
  if (s.pasted) clipboard.writeText(HELLO)
  waking.get(id)?.abort()
  const stop = new AbortController(); waking.set(id, stop)
  const tell = (step: WakeStep): void => {
    if (stop.signal.aborted) return
    if (step === 'in' && h.ran !== model) { h.ran = model; vault.save(); pushMe() }
    send({ t: 'wake', id, step })
    if (inside && ['in', 'closed', 'quiet'].includes(step)) crowd.settled(id)
    if (inside && step === 'quiet') beckon(h)
  }
  const open = async (file: string): Promise<void> => {
    // Nobody asked for windows, so a failure in here never opens one: a Mac would bring back all the old ones with it.
    if (inside) seat(id, { file, mark: s.mark }); else await openBehind(file, s.asks)
  }
  void (inside ? crowd.turn(id, stop.signal, () => tell('turn')) : Promise.resolve()).then(() => stop.signal.aborted ? undefined : wakeUp(h, { machine: machine(), base: base(), watch: { seen: (x) => monitor.seen(x), state: (x) => monitor.snapshot(x).state }, script: s, open, tell, signal: stop.signal }))
    .catch(() => tell('closed')).finally(() => { if (waking.get(id) === stop) { waking.delete(id); crowd.settled(id) } })
  return s.pasted
}
/** An agent without a window cannot show that it waits for an answer, so we say it. */
function beckon(h: LocalHarness): void {
  if (process.env.AIRFLOW_HIDDEN || win?.isFocused() || !Notification.isSupported()) return
  const n = new Notification({ title: t('{name} needs a look', { name: h.name }), body: t('It opened but it does not come in. Maybe its terminal is asking something.') })
  n.on('click', () => { if (!win) openWindow(); win?.show(); win?.focus(); send({ t: 'peek', id: h.id }) })
  n.show()
}
/** Takes Airflow off this computer: out of the agents' settings first, then its own data. The app starts again as if it was new. */
async function wipe(): Promise<void> {
  const e = E()
  for (const h of [...e.data.harnesses]) if (h.auto) await disconnect(machine(), h, e.data.harnesses).catch(() => {})
  crowd.stop(); terminals.stop(true); host?.close(); monitor.stop(); presence.stop(); e.stop()
  await Promise.all([vault.dir, join(app.getPath('userData'), 'secrets'), dirname(notesFile(app.getPath('userData'), 'x'))].map((d) => rm(d, { recursive: true, force: true })))
  send({ t: 'erased' })
  if (!process.env.AIRFLOW_HIDDEN) app.relaunch()
  setTimeout(() => app.exit(), 300)
}
const briefText = z.string().trim().max(20_000), sessionSchema = z.object({ id: z.string().regex(SESSION_ID), title: z.string().max(200) }), startSchema = z.object({ brief: briefText.optional(), session: sessionSchema.optional() })
/** Everything the window can ask for. Nothing else crosses the bridge. */
const api: Api = {
  ...common({ engine: () => E(), github: () => github, changed: () => pushMe(), wipe }),
  ...doors({ taken: () => !!vault.data, begin: async (d) => { vault.create(d); await startEngine(); pushMe(); return E() } }),
  boot: (): Boot => ({
    me: me(), spaces: engine ? [...engine.spaces.keys()].map(dump) : [], status: engine?.relay.status ?? 'offline', link: pendingLink,
    live: engine ? Object.fromEntries(engine.data.harnesses.map((h) => [h.id, monitor.snapshot(h.id)])) : {}
  }),
  linkSeen: () => { pendingLink = null },
  skillsIn: (repo) => offers(text.parse(repo), E().data.githubToken),
  findSkills: (query) => search(text.min(2).parse(query)),
  addSkill: (space, repo, path, agents) => fromGitHub(E(), text.parse(space), text.parse(repo), text.parse(path), z.array(text).nullable().parse(agents), E().data.githubToken),
  addSkillFolder: async (space, agents) => { const dir = (await dialog.showOpenDialog(win!, { properties: ['openDirectory'] })).filePaths[0]; return dir ? fromFolder(E(), text.parse(space), dir, z.array(text).nullable().parse(agents)) : null },
  badge: (n) => { app.setBadgeCount(z.number().int().min(0).parse(n)) },

  saveFile: async (input) => {
    const ref = fileSchema.parse(input)
    const r = await dialog.showSaveDialog(win!, { defaultPath: join(app.getPath('downloads'), basename(ref.name)) })
    if (r.filePath) await writeFile(r.filePath, await E().download(ref))
  },

  pickFolder: async () => (await dialog.showOpenDialog(win!, { properties: ['openDirectory'] })).filePaths[0] ?? null,
  createHarness: (name, kind, dir: string | null, strict, start) => {
    const from = startSchema.parse(start ?? {}), going = from.session && holder(E().data.harnesses, text.parse(kind), from.session.id)
    if (going) throw new Error(t('{name} already goes on from that conversation', { name: going.name }))
    const folder = dir && existsSync(dir) ? dir : null, there = seated(machine(), text.parse(kind), folder, E().data.harnesses)
    if (there) throw new Error(folder ? t('{name} already works in that folder. Pick another one', { name: there.name }) : t('{name} already has that seat. Pick a project folder for this one', { name: there.name }))
    return E().createHarness(text.parse(name), text.parse(kind), folder, strict === true, { alwaysOn: eager(text.parse(kind)), ...(from.brief ? { brief: from.brief } : {}), ...(from.session ? { session: { ...from.session, copy: true } } : {}) }).id
  },
  // Conversations that took place on this computer, for an agent that should not start from zero.
  past: (kind) => (RESUMES.has(text.parse(kind)) ? past(machine(), text.parse(kind)).map((x) => { const by = holder(E().data.harnesses, text.parse(kind), x.id)?.name; return { ...x, ...(x.dir && !existsSync(x.dir) ? { gone: true } : {}), ...(by ? { by } : {}) } }) : null),
  goOn: (id, from) => { goOn(machine(), E().data.harnesses, E().harness(text.parse(id)), sessionSchema.parse(from)); vault.save(); pushMe() },
  brief: (id) => E().harness(text.parse(id)).brief ?? '',
  setBrief: (id, value) => { E().harness(text.parse(id)).brief = briefText.parse(value) || undefined; vault.save(); pushMe() },
  forgetSession: (id) => { E().harness(text.parse(id)).session = undefined; vault.save(); pushMe() },
  saveSecret: (input) => {
    const p = z.object({ id: text.nullable(), name: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/, 'use capital letters, numbers and _ in the name'), note: z.string().trim().max(200), value: z.string().min(1).max(20_000).refine((x) => !x.includes('\0')).nullable(), agents: z.array(text) }).parse(input)
    const all = (E().data.secrets ??= []), old = all.find((x) => x.id === p.id), agents = p.agents.filter((x) => E().data.harnesses.some((h) => h.id === x))
    if (/^(PATH|HOME|SHELL|IFS|ENV|BASH_ENV|LD_.*|DYLD_.*|NODE_OPTIONS)$/.test(p.name)) throw new Error('the system already uses that name. Pick another one')
    if (all.some((x) => x !== old && x.name === p.name)) throw new Error('there is already a secret with that name')
    if (!old && !p.value) throw new Error('write its value')
    if (old) Object.assign(old, { name: p.name, note: p.note, agents, value: p.value ?? old.value }); else all.push({ id: newKey().slice(0, 12), name: p.name, note: p.note, value: p.value!, agents })
    vault.save(); pushMe()
  },
  dropSecrets: (ids) => { const gone = z.array(text).parse(ids); E().data.secrets = (E().data.secrets ?? []).filter((x) => !gone.includes(x.id)); vault.save(); pushMe() },
  // A team: what is in its project, and a place in it for each agent.
  project: (dir) => project(machine(), text.parse(dir)),
  together: (dirs) => { const at = z.array(text).min(1).max(200).parse(dirs).filter((d) => existsSync(d)); return at.length ? project(machine(), together(machine(), at)) : null },
  desk: (dir, name, kind, stay) => desk(machine(), text.parse(dir), z.string().regex(/^[\p{L}\p{N}][\p{L}\p{N}-]{0,40}$/u).parse(name), text.parse(kind), E().data.harnesses, stay === true),
  detect: () => detect(machine()),
  connect: (id) => wire(text.parse(id)),
  strict: async (id, on) => { const h = E().harness(text.parse(id)); h.strict = on === true; vault.save(); if (h.auto) await wire(h.id); pushMe() },
  startHarness: (id) => rouse(text.parse(id)),
  startLine: (id) => starter(machine(), E().harness(text.parse(id)))?.line ?? null,
  models: (id) => models(machine(), E().harness(text.parse(id))),
  // A model is chosen when an agent opens. One that is already open keeps its own until it is opened again.
  askModels: (url, key: string | null, id: string | null) => ask(text.parse(url), key?.trim() || (id && E().data.endpoints?.find((x) => x.id === id)?.key) || ''),
  // Writes it for the agents that should have it and takes it out of the others. What could not be written is told at the end.
  saveEndpoint: (input) => {
    const p = z.object({ id: text.nullable(), name: text.trim().min(1).max(60), url: text, key: text.max(4000).regex(/^[\x21-\x7e]*$/, 'that key has odd characters in it').nullable(), models: z.array(text.regex(MODEL_NAME, 'that does not look like the name of a model')).min(1, 'pick at least one model').max(500), kinds: z.array(z.enum(TAKES as [string, ...string[]])) }).parse(input)
    const all = (E().data.endpoints ??= []), old = all.find((x) => x.id === p.id), wrong: string[] = []
    const e = { id: old?.id ?? slug(p.name, all.map((x) => x.id)), name: p.name, url: tidyUrl(p.url), key: p.key ?? old?.key ?? '', models: p.models, kinds: [] as string[] }
    for (const kind of TAKES) { const on = p.kinds.includes(kind); if (on || old?.kinds.includes(kind)) try { put(machine(), kind, e, on); if (on) e.kinds.push(kind) } catch (x) { if (old?.kinds.includes(kind)) e.kinds.push(kind); wrong.push((x as Error).message) } }
    if (old) Object.assign(old, e); else all.push(e)
    vault.save(); pushMe()
    if (wrong.length) throw new Error(wrong[0])
  },
  deleteEndpoint: (id) => {
    const all = E().data.endpoints ?? [], e = all.find((x) => x.id === id)
    if (!e) return
    for (const kind of [...e.kinds]) { put(machine(), kind, e, false); e.kinds = e.kinds.filter((k) => k !== kind) }
    E().data.endpoints = all.filter((x) => x !== e); vault.save(); pushMe()
  },
  memories: (id) => memories(machine(), E().harness(text.parse(id))),
  readMemory: (id, path) => readMemory(machine(), E().harness(text.parse(id)), text.parse(path)),
  writeMemory: (id, path, next, seen) => writeMemory(machine(), E().harness(text.parse(id)), text.parse(path), text.max(512 * 1024).parse(next), text.parse(seen)),
  addMemory: (id, name) => addMemory(machine(), E().harness(text.parse(id)), text.parse(name)),
  dropMemory: (id, path) => { dropMemory(machine(), E().harness(text.parse(id)), text.parse(path)) },

  // Terminals of the side panel. They start in the folder of one of your agents, or in one that you pick.
  openTerminal: async (id: string | null, pick) => {
    const dir = id ? E().harness(text.parse(id)).dir : pick ? (await dialog.showOpenDialog(win!, { properties: ['openDirectory'] })).filePaths[0] ?? null : homedir()
    return dir ? { ...terminals.open(dir), dir: basename(dir) } : null
  },
  writeTerminal: (id, data) => { terminals.write(text.parse(id), text.max(1_000_000).parse(data)) },
  sizeTerminal: (id, cols, rows) => { terminals.size(text.parse(id), z.number().int().min(2).max(1000).parse(cols), z.number().int().min(1).max(1000).parse(rows)) },
  closeTerminal: (id) => { terminals.close(text.parse(id)) },
  // The terminal of an agent that runs in here. Closing its tab only stops looking.
  watchAgent: (id) => terminals.watch(E().harness(text.parse(id)).id),
  leaveAgent: (id) => { terminals.leave(text.parse(id)) },
  // It stays closed until its owner opens it, or turned on Always on.
  closeAgent: async (id) => { const h = E().harness(text.parse(id)), at = terminals.about(h.id); if (at) conversation(h, at.at); h.kept = undefined; vault.save(); if (waking.has(h.id)) send({ t: 'wake', id: h.id, step: 'closed' }); await shut(h.id); pushMe() },
  openLocal: async (url) => { if (!isLocal(text.parse(url))) throw new Error('that page is not on this computer'); if (!process.env.AIRFLOW_HIDDEN) await shell.openExternal(url) },
  setModel: (id, model: string | null) => {
    const h = E().harness(text.parse(id)), next = z.string().regex(MODEL_NAME, 'that does not look like the name of a model').nullable().parse(model)
    // Opened before we kept track of it: it has the one that was chosen until now.
    if (h.ran === undefined) h.ran = h.model ?? null
    h.model = next; vault.save(); pushMe()
  },
  // `fresh` leaves behind the conversation it was going on from.
  reopen: async (id, fresh) => { const h = E().harness(text.parse(id)); if (fresh === true && h.session) { h.session = undefined; vault.save(); pushMe() } await rouse(h.id, true, fresh === true) },
  alwaysOn: (id, on) => { E().harness(text.parse(id)).alwaysOn = on === true; vault.save(); pushMe() },
  dropTimer: (id, timer) => dropTimer(E(), E().harness(text.parse(id)), text.parse(timer)),
  halt: (id) => { monitor.halt(E().harness(text.parse(id)).id) },
  // Same agent, same name, same rules: only the place where it works changes.
  moveHarness: async (id, dir) => {
    const h = E().harness(text.parse(id)), to = text.parse(dir), from = h.dir, all = E().data.harnesses
    if (!existsSync(to)) throw new Error('that folder is not there any more')
    if (to === from) return
    const there = seated(machine(), h.kind, to, all.filter((x) => x !== h))
    if (there) throw new Error(t('{name} already works in that folder. Pick another one', { name: there.name }))
    if (h.auto) await disconnect(machine(), h, all)
    h.dir = to
    try { if (h.auto) await wire(h.id) } catch (e) { h.dir = from; if (h.auto) await wire(h.id).catch(() => {}); throw e }
    h.repo = null; monitor.moved(h.id); vault.save(); pushMe()
  },
  attach: (space, id, config) => E().attach(text.parse(space), text.parse(id), harnessConfigSchema.parse(config)),
  deleteHarness: async (id) => {
    const h = E().harness(text.parse(id))
    // Its token stops working in any case, even when its settings file cannot be cleaned.
    const left = h.auto ? await disconnect(machine(), h, E().data.harnesses).then(() => null, (e: Error) => e.message) : null
    await E().deleteHarness(h.id)
    await shut(h.id); await rm(notesFile(app.getPath('userData'), h.id), { force: true }); dropHelper(app.getPath('userData'), h.id)
    if (left) throw new Error(t('unplugged, but its settings still mention Airflow: {files}', { files: left }))
  },
  guide: (id) => { const h = E().harness(text.parse(id)); return guide(h.kind, base(), h.token, !!h.strict) },
  peek: (id, path) => monitor.peek(text.parse(id), text.parse(path)),
  page: (html) => { const id = newKey().replace(/[^A-Za-z0-9]/g, '').toLowerCase(); if (pages.size > 20) pages.delete(pages.keys().next().value!); pages.set(id, z.string().max(26_214_400).parse(html)); return `airflow-page://${id}/` },
  diff: (id, path) => monitor.diff(text.parse(id), text.parse(path)),
  // Shows a changed file, or the project folder, in Finder or Explorer. It never opens the file itself.
  reveal: async (id, path: string | null) => {
    const h = E().harness(text.parse(id))
    if (!h.dir) throw new Error('it has no project folder')
    if (path !== null && !monitor.snapshot(h.id).files.some((f) => f.path === path)) throw new Error('this file has no changes')
    shell.showItemInFolder(path === null ? h.dir : await monitor.place(h.id, path))
  },

  githubLogin: async () => { const login = await github.deviceLogin((c) => { send({ t: 'device', ...c }); void shell.openExternal('https://github.com/login/device') }); pushMe(); return login },

  // The login of GitHub's own command line tool, if it is here. Read only when somebody presses the button.
  githubCli: async () => {
    const gh = which(machine(), 'gh')
    if (!gh) throw new Error('GitHub\'s command line tool is not on this computer')
    const token = await promisify(execFile)(gh, ['auth', 'token'], { timeout: 10_000, windowsHide: true }).then((r) => r.stdout.trim(), () => '')
    if (!token) throw new Error('GitHub\'s command line tool is here, but nobody signed in to it')
    const login = await github.setToken(token); pushMe(); return login
  },
  hasGithubCli: () => !!which(machine(), 'gh'),

  settings: async (patch) => {
    const p = z.object({ theme: z.enum(['system', 'light', 'dark']), notifications: z.boolean(), presence: z.boolean(), remote: z.boolean(), windows: z.boolean(), port: z.number().int().min(1024).max(65535), language: z.enum(['system', ...(Object.keys(LANGUAGES) as [Language])]) }).partial().parse(patch)
    const moved = p.port !== undefined && p.port !== E().data.port
    const { presence: seen, ...rest } = p
    Object.assign(E().data, rest); vault.save(); speak()
    if (seen !== undefined) { E().showPresence(seen); presence.changed() }
    if (moved) {
      await openDoor()
      // Their configuration carries the old address.
      for (const h of E().data.harnesses) if (h.auto) await wire(h.id).catch(() => {})
    }
    pushMe()
  },
  checkUpdate: async () => { release = await lookNow(); return release?.version ?? null },
  getUpdate: async () => {
    const next = await freshest(release, lookNow)
    if (!next) throw new Error('you already have the latest one')
    release = next
    const file = await download(next, join(app.getPath('userData'), 'updates'), (percent) => send({ t: 'update', version: next.version, percent }))
    const problem = await openFile(file)
    if (problem) throw new Error(problem)
    // The Windows installer replaces the app on its own. On a Mac people drag it, and that needs the app to be closed.
    if (process.platform === 'win32') setTimeout(() => app.quit(), 800)
  },
  quit: () => { setTimeout(() => app.quit(), 100) }
}
ipcMain.handle('call', async (e, name: string, ...args: unknown[]) => {
  if (e.senderFrame !== win?.webContents.mainFrame) return { error: 'not allowed' }
  try {
    if (!Object.hasOwn(api, name)) throw new Error('unknown call')
    return { ok: await api[name](...args) }
  } catch (err) { return { error: err instanceof z.ZodError ? z.prettifyError(err) : (err as Error).message } }
})

function openWindow(): void {
  const mac = process.platform === 'darwin'
  win = new BrowserWindow({
    width: 1320, height: 860, minWidth: 900, minHeight: 600, show: false, backgroundColor: nativeTheme.shouldUseDarkColors ? '#151515' : '#fafafa',
    ...(mac ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 14, y: 12 } } : { autoHideMenuBar: true }),
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  // The screenshot script runs in the background, without taking the keyboard from whoever is at the computer.
  if (process.env.AIRFLOW_HIDDEN) app.dock?.hide(); else win.once('ready-to-show', () => win?.show())
  win.on('closed', () => { win = null; terminals.stop() })
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) void shell.openExternal(url); return { action: 'deny' } })
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  // The preview shows pages of agents and what runs on this computer. What such a site embeds is its own business.
  win.webContents.on('will-frame-navigate', (e) => { const up = e.frame?.parent; if (!e.url.startsWith('airflow-page://') && !isLocal(e.url) && !(up && up !== win?.webContents.mainFrame)) e.preventDefault() })
  // A page that reloads leaves its terminals behind, with nobody to look at them.
  win.webContents.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) terminals.stop() })
  if (process.env.ELECTRON_RENDERER_URL && !app.isPackaged) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'))
}

app.setAsDefaultProtocolClient('airflow')
app.on('open-url', (e, url) => { e.preventDefault(); takeLink(url) })
app.on('second-instance', (_e, argv) => { win?.show(); win?.focus(); takeLink(argv.find((a) => a.startsWith('airflow://'))) })
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
app.on('activate', () => { if (!win && app.isReady()) openWindow() })
let leaving = false
app.on('before-quit', (e) => {
  // Agents that run in here close with the app, so nobody should lose a job by pressing the wrong keys.
  const busy = leaving || !engine || process.env.AIRFLOW_HIDDEN ? [] : terminals.hosted().filter((id) => monitor.snapshot(id).state === 'working')
  if (busy.length && dialog.showMessageBoxSync({ type: 'question', message: plural(busy.length, '{n} agent is still working', '{n} agents are still working'), detail: t('Agents close together with Airflow. Next time they go on from the same conversation, when something arrives for them.'), buttons: [t('Stay open'), t('Quit anyway')], defaultId: 0, cancelId: 0 }) === 0) { e.preventDefault(); if (!win) openWindow(); return }
  if (!leaving && engine) for (const id of terminals.hosted()) { const h = engine.data.harnesses.find((x) => x.id === id); if (h) conversation(h, terminals.about(id)!.at) }
  leaving = true
  crowd.stop(); terminals.stop(true); host?.close(); monitor?.stop(); presence?.stop(); engine?.stop()
})

void app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_w, permission, done) => done(permission === 'clipboard-sanitized-write'))
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null)
  protocol.handle('airflow-page', (req) => { const html = pages.get(new URL(req.url).hostname); return new Response(html ?? '', { status: html === undefined ? 404 : 200, headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': PAGE_RULES } }) })
  setLanguage('system', app.getPreferredSystemLanguages())
  try {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('This system offers no secure storage, so your keys cannot be protected.')
    vault = new Vault(join(app.getPath('userData'), 'data'), { encrypt: (s) => safeStorage.encryptString(s), decrypt: (b) => safeStorage.decryptString(b) })
    if (vault.data) await startEngine()
  } catch (e) {
    dialog.showErrorBox('Airflow cannot open your keys', `${(e as Error).message}\n\nNothing was changed. Your data is in ${app.getPath('userData')}.`)
    app.exit(1); return
  }
  takeLink(process.argv.find((a) => a.startsWith('airflow://')))
  openWindow()
})
