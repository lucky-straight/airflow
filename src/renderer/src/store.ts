import { useEffect, useRef, useSyncExternalStore } from 'react'
import { locale, setLanguage, t } from '../../shared/i18n.ts'
import { FADES, type Body, type HarnessLive, type Presence, type SpaceEvent } from '../../shared/events.ts'
import type { Back, Boot, Me, Push, SpaceDump, WakeStep } from '../../shared/ipc.ts'
import { apply, arranged, emptySpace, eligibleVoters, inOrder, levelIn, placeOf, reads, type Message, type SpaceState } from '../../shared/reducer.ts'
import { hushed, joinMarks, noMarks, type BellMarks } from '../../shared/bell.ts'
import type { Found } from '../../main/connect.ts'
import type { Viewing } from './components/viewer.tsx'

declare global { interface Window { airflow: { /** True in the web app, where there is no computer around. */ web?: boolean; call: (n: string, ...a: unknown[]) => Promise<{ ok?: any; error?: string }>; on: (f: (p: Push) => void) => void } } }

export type View =
  | { at: 'inbox'; filter: 'all' | 'mentions' | 'decisions'; open: { space: string; channel: string | null } | null }
  | { at: 'harnesses' }
  | { at: 'space'; space: string; tab: 'chat' | 'board' | 'repos' | 'harnesses' | 'polls' | 'files' | 'wiki' | 'skills' | 'log'; channel: string | null }

export const WEB = !!window.airflow.web

export const store = {
  ready: false, me: null as Me | null, status: 'offline', spaces: new Map<string, SpaceState>(), errors: {} as Record<string, string | null>,
  /** Messages that have not left this device yet. */
  waiting: new Set<string>(),
  /** Everything that happened in a Space, in order. */
  logs: new Map<string, SpaceEvent[]>(),
  live: {} as Record<string, HarnessLive & { at: number }>, typing: {} as Record<string, { user: string; at: number }[]>,
  /** Friends who are around, on each of their devices. */
  around: {} as Record<string, Record<string, { state: Presence; at: number }>>,
  view: { at: 'inbox', filter: 'all', open: null } as View, link: null as string | null, back: null as Back | null, toast: null as { text: string; bad: boolean } | null,
  device: null as { userCode: string; url: string } | null,
  /** Windows that can be opened from many places. */
  connect: null as { space: string | null; kind?: string } | null, team: null as { space: string; /** The name of a team that is there already, to add one more. */ join?: string } | null, add: false, building: false, settings: false as boolean | 'me' | 'account' | 'github' | 'gifs' | 'models' | 'secrets' | 'wires', tour: false, jump: false, /** The list of what is waiting, from every chat. */ bell: false,
  /** What was seen behind the bell. Only ever joined, so what the main process says late undoes nothing. */
  bellMarks: noMarks(),
  /** Messages from somewhere else, shown for a moment. */
  cards: [] as { space: string; message: string }[],
  agent: null as { id: string; space: string | null; tab?: 'now' | 'rules' | 'memory' | 'home' | 'limits' } | null,
  person: null as { space: string; id: string } | null, room: null as { space: string; id: string } | null,
  /** What the side panel shows: a tab of it, or the agents of the channel when null. */
  dock: null as 'preview' | 'terminal' | null, look: null as { v: Viewing } | { url: string } | null,
  viewer: null as Viewing | null, diff: null as { agent: string; path: string } | null, jumpTo: null as string | null,
  /** Models that each of your agents can be opened with. Null when Airflow cannot choose. */
  models: {} as Record<string, string[] | null>,
  /** Agents that are being opened, and how far they got. */
  waking: {} as Record<string, { steps: { step: WakeStep; at: number }[]; pasted: boolean; at: number; /** Somebody pressed the button here, so a question may come up on the screen. */ asked?: boolean }>, waker: null as string | null,
  /** Teams that were opened together, and the one whose progress is on the screen. */
  rallies: {} as Record<string, { name: string; ids: string[] }>, rally: null as string | null,
  /** Agents whose freedom is being changed, in one Space or in all of theirs. */
  free: null as { space: string | null; ids: string[] } | null,
  /** Agents that live on this computer. Null until somebody looked. */
  found: null as Found[] | null,
  /** A newer Airflow, and how much of it is here. Null percent means that nobody asked for it yet. */
  update: null as { version: string; /** When it was found. */ at: number; percent: number | null; ready: boolean } | null,
  /** Right after an account is created: first a way to get back in, then the first agent. */
  fresh: false as false | 'account' | 'agent',
  /** Another device that wants in. */
  ask: null as { ask: string; boxKey: string; code: string } | null,
  /** On a phone there is room for one thing at a time: the lists, or what was picked in them. */
  nav: true
}
let version = 0
const listeners = new Set<() => void>()
let queued = false
export function changed(): void {
  if (queued) return
  queued = true
  queueMicrotask(() => { queued = false; version++; listeners.forEach((l) => l()) })
}
export const useStore = (): typeof store => { useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => version); return store }

export async function call<T = any>(name: string, ...args: unknown[]): Promise<T> {
  const r = await window.airflow.call(name, ...args)
  if (r.error) throw new Error(r.error)
  return r.ok as T
}
let toastTimer: ReturnType<typeof setTimeout>
export function toast(raw: string, bad = false): void {
  const text = t(raw)
  store.toast = { text: text.charAt(0).toUpperCase() + text.slice(1), bad }
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { store.toast = null; changed() }, bad ? 6000 : 2500)
  changed()
}
/** Runs an action and shows what went wrong, if anything. */
export async function act<T>(work: Promise<T>): Promise<T | undefined> {
  try { return await work } catch (e) { toast((e as Error).message, true); return undefined }
}
export const publish = (space: string, body: Body): Promise<string | undefined> => act(call<string>('publish', space, body))
export const show = (patch: Partial<Pick<typeof store, 'connect' | 'team' | 'agent' | 'person' | 'room' | 'add' | 'settings' | 'tour' | 'fresh' | 'jump' | 'bell' | 'update' | 'viewer' | 'diff' | 'waker' | 'rally' | 'free' | 'building'>>): void => { Object.assign(store, patch); changed() }
export function setDock(tab: typeof store.dock): void { store.dock = tab; changed() }
/** Shows a page of this computer at the side. */
export function openSite(url: string): void { store.look = { url }; setDock('preview') }
/** Small choices about how the window looks. They stay on this computer. */
/** The guide on the website: every feature, with pictures. */
export const GUIDE = 'https://lucky-straight.github.io/airflow/guide.html'
export const pref = (key: string, fallback: boolean): boolean => { const v = localStorage.getItem(key); return v === null ? fallback : v === '1' }
export const prefText = <T extends string>(key: string, fallback: T): T => (localStorage.getItem(key) as T | null) ?? fallback
export function setPrefText(key: string, value: string): void { localStorage.setItem(key, value); changed() }
export function setPref(key: string, on: boolean): void { localStorage.setItem(key, on ? '1' : '0'); changed() }
/** How wide the columns are. The first number is how they start. */
const COLUMNS = { side: [252, 200, 460], convs: [320, 220, 560], nav: [236, 190, 480] } as const
export function columnOf(key: keyof typeof COLUMNS): { width: number; base: number; min: number; max: () => number; onSet: (w: number) => void } {
  const [base, min, top] = COLUMNS[key], max = (): number => Math.max(min, Math.min(top, window.innerWidth - 72 - 380 - (key === 'side' ? 0 : columnOf('side').width)))
  return { base, min, max, width: Math.min(max(), Math.max(min, Number(prefText(`width-${key}`, String(base))) || base)), onSet: (w) => setPrefText(`width-${key}`, String(w)) }
}
/** Looks for agents on this computer. The last answer stays on screen in the meantime. */
export const scan = (): Promise<void> => call<Found[]>('detect').then((f) => { store.found = f }, () => { store.found ??= [] }).then(changed)
/** A bit of paper in the air, for things that went well. */
export function celebrate(): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) return
  const box = document.createElement('div'); box.className = 'paper'; box.setAttribute('aria-hidden', 'true')
  const colors = ['#ff7a45', '#3b82f6', '#f2b705', '#ff5c88', '#2fa36b', '#8b5cf6']
  for (let i = 0; i < 46; i++) { const b = document.createElement('i'); b.style.cssText = `left:${50 + (Math.random() - 0.5) * 26}%;background:${colors[i % 6]};--x:${(Math.random() - 0.5) * 760}px;--y:${-120 - Math.random() * 380}px;--r:${Math.random() * 900 - 450}deg;animation-delay:${Math.random() * 0.12}s`; box.append(b) }
  // A dialog sits above everything else, so the paper has to fly inside it.
  (document.querySelector('dialog[open]') ?? document.body).append(box); setTimeout(() => box.remove(), 2400)
}
export const narrow = matchMedia('(max-width: 760px)')
narrow.addEventListener('change', () => changed())
/** How many steps the screen of a phone is away from the lists. */
const depth = (): number => (store.nav ? 0 : store.view.at === 'inbox' && store.view.open ? 2 : 1)
/** `stay` keeps the lists on screen on a phone, for what only changes the list. */
export function go(view: View, stay = false): void {
  const was = depth()
  store.view = view; store.nav = stay; changed()
  // The back button of the phone takes the same steps.
  if (narrow.matches) for (let i = was; i < depth(); i++) history.pushState({ step: true }, '')
}
function back(): void { if (store.dock) store.dock = null; else if (store.view.at === 'inbox' && store.view.open && !store.nav) store.view = { ...store.view, open: null }; else store.nav = true; changed() }
/** Pages opened inside a page, the last one on top, and steps that were already taken without the back button. */
const inner: (() => void)[] = []
let taken = 0
window.addEventListener('popstate', () => { if (taken) { taken--; return } if (narrow.matches) { const close = inner.pop(); if (close) close(); else back() } })
/** On a phone, `on` is one more step from the lists, and going back undoes it. */
export function useStep(on: boolean, close: () => void): void {
  const last = useRef(close); last.current = close
  useEffect(() => {
    if (!on || !narrow.matches) return
    const f = (): void => last.current()
    inner.push(f); history.pushState({ step: true }, '')
    return () => { const i = inner.indexOf(f); if (i >= 0) { inner.splice(i, 1); taken++; history.back() } }
  }, [on])
}
export const goBack = (): void => { if (history.state?.step) history.back(); else back() }
/** Opens the channel of a message and scrolls to it. */
export function jumpTo(space: string, m: Message): void { store.jumpTo = m.id; openChannel(space, m.channel) }
const drafts = new Map<string, string>()
export const draftOf = (channel: string): string => drafts.get(channel) ?? ''
export const setDraft = (channel: string, text: string): void => { if (text) drafts.set(channel, text); else drafts.delete(channel) }
/** Writes something in the box of a channel, ready to be changed and sent. */
export const prefill = (channel: string, text: string): void => { setDraft(channel, text); window.dispatchEvent(new CustomEvent('draft', { detail: channel })) }
export const findModels = (id: string): void => { if (id in store.models) return; store.models[id] = null; void call<string[] | null>('models', id).then((m) => { store.models[id] = m; changed() }, () => {}) }
let asked = 0
const learn = (me: Me): void => {
  store.me = me; store.bellMarks = joinMarks(store.bellMarks, me.bell); setLanguage(me.language, me.languages)
  // In a browser the agents are found by the computer, which may answer later than everything else.
  if (WEB && me.harnesses.length && !store.found?.length && Date.now() - asked > 10_000) { asked = Date.now(); void scan() }
}

const thumb = matchMedia('(pointer: coarse)')
/** Somebody is in front of this window. A phone shows one app at a time, and does not always say that the page has the focus. */
export const present = (): boolean => !document.hidden && (document.hasFocus() || thumb.matches)
/** On a phone the chat waits behind the lists until somebody opens it. */
export const chatInSight = (): boolean => !(narrow.matches && store.nav)
/** The channel that is on screen right now. */
const looking = (space: string, channel: string): boolean => { if (!chatInSight()) return false; const v = store.view, open = v.at === 'space' ? (v.tab === 'chat' ? v : null) : v.at === 'inbox' ? v.open : null, s = store.spaces.get(space); return !!open && open.space === space && !!s && roomOf(s, open.channel) === channel }
/** In the app, and in this Space or this chat. What happens there is in plain sight, so it does not ring. */
const inside = (s: SpaceState, channel: string | null): boolean => present() && ((store.view.at === 'space' && store.view.space === s.id) || (store.view.at === 'inbox' && store.view.open?.space === s.id && chatInSight() && (s.kind === 'dm' || (channel !== null && looking(s.id, channel)))))
let marking: ReturnType<typeof setTimeout> | undefined, marked: Partial<BellMarks> = {}
/** For this window at once, and for the other devices a moment later. */
export function noteBell(m: Partial<BellMarks>): void {
  store.bellMarks = joinMarks(store.bellMarks, m); marked = joinMarks({ ...noMarks(), ...marked }, m); changed()
  marking ??= setTimeout(() => { const all = marked; marking = undefined; marked = {}; void call('noteBell', all).catch(() => {}) }, 600)
}
/** What somebody wants to hear about, in the corner and behind the bell. */
export const bellMode = (): 'all' | 'me' | 'off' => prefText<'all' | 'me' | 'off'>('cards', 'me')
/** Said to you, about you, or by an agent of yours. */
export const aboutMe = (s: SpaceState, m: Message): boolean => (m.poll ? needsMe(s, m) : s.kind === 'dm' || m.mentions.includes(store.me!.id) || (m.replyTo !== null && isMine(s.index.get(m.replyTo)?.author ?? '')) || isMine(s.harnesses[m.author]?.owner ?? ''))
/** While the app is in front, what matters elsewhere shows up as a card. When it is not, the computer says it. */
function card(s: SpaceState, e: SpaceEvent): void {
  const how = bellMode(), m = s.index.get(e.id), me = store.me?.id
  // Every event, also those that never ring: that way one stay in a Space is one piece.
  if (me && Date.now() - e.ts < 60_000 && inside(s, m?.channel ?? null)) { noteBell({ hush: { [s.id]: [[e.seq, e.seq]] } }); return }
  if (how === 'off' || !m || !me || !present() || Date.now() - e.ts > 60_000 || isMine(m.author) || m.side || s.channels[m.channel]?.agents || looking(s.id, m.channel)) return
  if (how === 'all' || aboutMe(s, m)) store.cards = [...store.cards, { space: s.id, message: m.id }].slice(-3)
}
/** What was written before a channel was closed is on this computer, but it is not for whoever was locked out. */
function sift(s: SpaceState): void {
  const me = store.me?.id
  if (!me || s.kind === 'dm') return
  const shut = new Set(Object.keys(s.channels).filter((c) => s.channels[c].access && !reads(s, me, c)))
  if (shut.size && s.messages.some((m) => shut.has(m.channel))) { for (const m of s.messages) if (shut.has(m.channel)) s.index.delete(m.id); s.messages = s.messages.filter((m) => !shut.has(m.channel)) }
}
/** These change who can see what, so everything is put in order again. */
const DOORS = new Set(['channel.access', 'member.role', 'member.join', 'member.leave', 'member.remove'])
const waitingIn = new Map<string, string[]>()
function waits(space: string, ids: string[]): void { waitingIn.set(space, ids); store.waiting = new Set([...waitingIn.values()].flat()) }
function load(d: SpaceDump): void {
  const s = emptySpace(d.id)
  for (const e of d.events) apply(s, e)
  sift(s); store.spaces.set(d.id, s); store.logs.set(d.id, [...d.events]); store.errors[d.id] = d.error
  waits(d.id, d.waiting)
}
export async function start(): Promise<void> {
  window.airflow.on((p) => {
    if (p.t === 'me') learn(p.me)
    else if (p.t === 'status') store.status = p.status
    else if (p.t === 'space') load(p.space)
    else if (p.t === 'waiting') waits(p.space, p.ids)
    else if (p.t === 'gone') {
      store.spaces.delete(p.space); store.logs.delete(p.space); waits(p.space, [])
      if (store.view.at === 'space' && store.view.space === p.space) store.view = { at: 'inbox', filter: 'all', open: null }
      if (store.view.at === 'inbox' && store.view.open?.space === p.space) store.view = { ...store.view, open: null }
    } else if (p.t === 'event') {
      const s = store.spaces.get(p.space)
      // Applying twice is harmless: the reducer ignores ids it has already seen.
      const b = p.event.body
      if (s) { if (!s.seen.has(p.event.id)) store.logs.get(p.space)?.push(p.event); if (!apply(s, p.event)) { if (DOORS.has(b.type)) load({ id: s.id, events: store.logs.get(p.space) ?? [], error: store.errors[s.id] ?? null, waiting: waitingIn.get(s.id) ?? [] }); else card(s, p.event) } if (p.event.body.type === 'message.send') store.typing[p.event.body.channel] = (store.typing[p.event.body.channel] ?? []).filter((x) => x.user !== p.event.author) }
    } else if (p.t === 'live') {
      if (p.live.type === 'harness') { store.live[p.live.harness] = { ...p.live, at: Date.now() }; heard(p.live) }
      else if (p.live.type === 'presence') { const x = (store.around[p.author] ??= {}); if (p.live.state === 'offline') delete x[p.live.from]; else x[p.live.from] = { state: p.live.state, at: Date.now() } }
      else store.typing[p.live.channel] = [...(store.typing[p.live.channel] ?? []).filter((x) => x.user !== p.author), { user: p.author, at: Date.now() }]
      // People who stopped writing disappear on time, not at the next round.
      if (p.live.type === 'typing') setTimeout(changed, 6100)
    } else if (p.t === 'wake') { if (p.step === 'trust' && store.waking[p.id]?.asked && !store.me?.windows && !followed.has(p.id)) { const team = Object.keys(store.rallies).findLast((k) => store.rallies[k].ids.includes(p.id) && store.rallies[k].ids.some((x) => risen(x) !== 'in')); if (team) store.rally = team; else store.waker = p.id } const w = (store.waking[p.id] ??= { steps: [], pasted: false, at: Date.now() }), was = w.steps.at(-1)?.step; if (was && FIRST.has(p.step) && !FIRST.has(was)) w.steps = []; w.steps = [...w.steps, { step: p.step, at: Date.now() }] } else if (p.t === 'link') store.link = p.link
    // Its window is loaded with the first terminal, so there is somebody to listen by the time one speaks.
    else if (p.t === 'term') { void import('./components/terminal.tsx').then((m) => m.terminalSaid(p.id, p.data)); return }
    else if (p.t === 'peek') { void import('./components/terminal.tsx').then((m) => m.showAgent(p.id)); return }
    else if (p.t === 'device') store.device = p
    else if (p.t === 'ask') store.ask = p
    else if (p.t === 'asked') { if (store.ask?.ask === p.ask) store.ask = null }
    else if (p.t === 'show') openChannel(p.space, p.channel)
    else if (p.t === 'update') { if (store.update) store.update = { ...store.update, version: p.version, percent: p.percent } }
    changed()
  })
  const b = await call<Boot>('boot')
  setLanguage('system', navigator.languages)
  if (b.me) learn(b.me)
  store.status = b.status; store.link = b.link
  // Back from GitHub, to the same place where it started.
  if (b.back) { store.back = b.back; if (b.back.how === 'link' && b.me) { if (b.back.first) store.fresh = 'account'; else store.settings = 'account' } }
  for (const d of b.spaces) if (!store.spaces.has(d.id)) load(d)
  for (const [id, l] of Object.entries(b.live)) store.live[id] ??= { ...l, at: Date.now() }
  store.ready = true
  // Presence and "typing" fade with time, not with events.
  setInterval(changed, 5000)
  changed()
}

// --- reading the state -------------------------------------------------------

export const liveOf = (id: string): HarnessLive | null => {
  const l = store.live[id]
  if (!l) return null
  const mine = store.me?.harnesses.some((h) => h.id === id)
  return mine || Date.now() - l.at < 60_000 ? l : { ...l, state: 'offline', text: '', steps: [] }
}
/** Somebody waits for its answer in this channel: it works on it, or asked other agents first. */
export const cooks = (l: HarnessLive | null, channel: string): boolean => !!l && l.state !== 'offline' && l.state !== 'waiting' && ((l.state === 'working' && !l.side && l.channel === channel) || !!l.owes?.some((o) => o.channel === channel))
/** How long an agent has been at work without a sign of anything new. */
const news: Record<string, { said: string; at: number }> = {}
export const stuckFor = (id: string): number => (liveOf(id)?.state === 'working' && news[id] ? Date.now() - news[id].at : 0)
function heard(l: HarnessLive): void { const said = JSON.stringify([l.state, l.text, l.channel, l.side, l.steps, l.files, l.usage?.tokens]); if (news[l.harness]?.said !== said) news[l.harness] = { said, at: Date.now() } }
/** Agents whose way in is on the screen right now. */
export const followed = new Set<string>()
/** How opening an agent can begin. One that naps goes through it many times. */
const FIRST = new Set(['turn', 'line', 'window', 'trust'])
/** Somebody pressed the button, and it is on its way. */
export const coming = (id: string): boolean => { const w = store.waking[id], step = w?.steps.at(-1)?.step; return !!w && step !== 'in' && step !== 'closed' && step !== 'quiet' }
/** Where an agent is on its way in, when a whole team is opened. One that came in counts, also if it closes again later. */
export type Risen = 'line' | 'up' | 'ask' | 'bad' | 'in'
export const risen = (id: string): Risen => { const step = store.waking[id]?.steps.at(-1)?.step; return step === 'in' || (liveOf(id)?.state ?? 'offline') !== 'offline' ? 'in' : step === 'closed' || step === 'quiet' ? 'bad' : step === 'trust' ? 'ask' : !step || step === 'turn' ? 'line' : 'up' }
/** It is closed, and opens by itself when something arrives. */
export const naps = (id: string): boolean => { const h = store.me?.harnesses.find((x) => x.id === id); return !!h && (!!h.kept || (!!h.alwaysOn && !!h.connectedAt)) && !h.inside && (liveOf(id)?.state ?? 'offline') === 'offline' }
/** One word for what an agent is doing, and what that means in practice. */
export function moodOf(id: string): { state: HarnessLive['state']; label: string; hint: string } {
  const state = liveOf(id)?.state ?? 'offline', mine = store.me?.harnesses.find((h) => h.id === id)
  if (state === 'offline' && mine && !mine.connectedAt) return { state, label: t('Not here yet'), hint: t('It is set up, but it never came in. Wake it up once and it\'s here.') }
  return { state, ...{
    offline: mine?.inside ? { label: t('Asleep'), hint: t('Its program is open but silent. Have a look at its terminal.') } : naps(id) ? { label: t('Napping'), hint: t('It\'s closed, so it takes no memory. It wakes up by itself when something arrives.') } : { label: t('Asleep'), hint: mine ? t('Agents answer only while they\'re open on your computer. This one is closed.') : t('Its owner has it closed right now.') },
    idle: { label: t('Chilling'), hint: t('It\'s open, but not listening right now. It may not notice a new message.') },
    listening: liveOf(id)?.owes?.length ? { label: t('Asked around'), hint: t('It waits for other agents before it answers.') } : { label: t('All ears'), hint: t('It\'s waiting for you to say something.') },
    working: liveOf(id)?.side ? { label: t('Backstage'), hint: t('It\'s working with the other agents, away from the chat.') } : { label: t('Cooking'), hint: t('It\'s busy with a task.') },
    waiting: { label: t('Needs you'), hint: t('It stopped until somebody answers its question.') }
  }[state] }
}
export const folderName = (dir: string | null | undefined): string => dir?.split(/[\\/]/).filter(Boolean).at(-1) ?? ''
export const nameIn = (s: SpaceState, id: string): string => s.harnesses[id]?.config.name ?? s.members[id]?.name ?? (id === store.me?.id ? store.me.name : t('Someone'))
/** What a friend is up to, on whichever device says the most. */
export function aroundOf(id: string): { state: Presence; label: string } {
  const now = Object.values(store.around[id] ?? {}).filter((x) => Date.now() - x.at < FADES).map((x) => x.state), state = (['working', 'online', 'away'] as const).find((x) => now.includes(x)) ?? 'offline'
  return { state, label: { working: t('Working with agents'), online: t('Online'), away: t('Away'), offline: t('Offline') }[state] }
}
export const isMine = (id: string): boolean => id === store.me?.id
export const peerOf = (s: SpaceState): string => s.peers.find((p) => !isMine(p)) ?? s.owner
export const spaceName = (s: SpaceState): string => (s.kind === 'dm' ? s.members[peerOf(s)]?.name ?? t('New friend') : s.name)
export const isRequest = (s: SpaceState): boolean => s.kind === 'dm' && !s.members[store.me!.id]?.active
/** As the person put them. New ones go last. */
export const spacesOf = (): SpaceState[] => {
  const at = new Map(store.me?.order.map((id, i) => [id, i])), place = (s: SpaceState): number => at.get(s.id) ?? at.size
  return [...store.spaces.values()].filter((s) => s.kind === 'team').sort((a, b) => place(a) - place(b))
}
/** The first Space a person made. It does not depend on how they are ordered. */
export const homeOf = (): SpaceState | undefined => [...store.spaces.values()].find((s) => s.kind === 'team' && s.owner === store.me?.id)
/** People you already talk to: both said yes. */
export const friendsOf = (): SpaceState[] => [...store.spaces.values()].filter((s) => s.kind === 'dm' && !isRequest(s) && s.members[peerOf(s)]?.active)
export const orderSpaces = (ids: string[]): void => { store.me!.order = ids; changed(); void act(call('orderSpaces', ids)) }
/** An invite of this relay, written the way the app opens it. */
export const inviteIn = (href: string | undefined): string | null => {
  const m = href?.match(/^https?:\/\/([^/]+)\/join\/?#([A-Za-z0-9_.-]+)$/), relay = store.me?.relay
  return m && relay && m[1] === new URL(relay).host ? `airflow://join/${m[1]}/${m[2]}` : null
}
export const agentsOf = (s: SpaceState): SpaceState['harnesses'][string][] => Object.values(s.harnesses).filter((h) => h.active)
/** Where somebody put them, or in the order in which they were made. */
export const channelsOf = (s: SpaceState): SpaceState['channels'][string][] => inOrder(s).filter((c) => !c.archived)
/** The headings that people gave to their channels, in the order of the first channel under each. */
export const groupsOf = (s: SpaceState): string[] => [...new Set(channelsOf(s).flatMap((c) => c.group ?? []))]
/** The sections of the list at the side, as the admins put them. */
export const sectionsOf = (s: SpaceState, order = s.settings.sections): string[] => arranged(['channels', ...groupsOf(s).map((g) => 'g:' + g), 'agents', 'people'], order)
/** The relay takes only so much in a second, so this waits when it is told to. */
export async function patiently<T>(run: () => Promise<T>): Promise<T> {
  for (let n = 0; ; n++) try { return await run() } catch (e) { if ((e as Error).message !== 'slow down' || n >= 20) throw e; await new Promise((r) => setTimeout(r, 1500)) }
}
/** Does the same thing to many, one at a time. */
export async function each<T>(list: T[], run: (x: T) => Promise<unknown>): Promise<void> {
  let problem: Error | null = null
  for (const x of list) try { await patiently(() => run(x)) } catch (e) { problem = e as Error }
  if (problem) throw problem
}
/** The team an agent was made for. Those made before teams had a name are known by the folder that holds their copies. */
export const squadOf = (h: { id: string; config: { team?: string } }): string | null => (h.config.team !== undefined ? h.config.team || null : store.me!.harnesses.find((x) => x.id === h.id)?.dir?.match(/([^\\/]+)-agents[\\/][^\\/]+[\\/]?$/)?.[1] ?? null)
/** The team of one of your own agents, wherever it works. */
export const teamOf = (id: string): string | null => [...store.spaces.values()].flatMap((s) => (s.harnesses[id]?.active ? squadOf(s.harnesses[id]) ?? [] : []))[0] ?? squadOf({ id, config: {} })
/** Takes agents out of a Space. One of yours that works nowhere else is unplugged as well. */
export const dismiss = (s: SpaceState, ids: string[]): Promise<void> => each(ids, (id) => {
  const own = store.me!.harnesses.some((h) => h.id === id), elsewhere = [...store.spaces.values()].some((x) => x.id !== s.id && x.harnesses[id]?.active)
  return call(own && !elsewhere ? 'deleteHarness' : 'publish', ...(own && !elsewhere ? [id] : [s.id, { type: 'harness.remove', harness: id }]))
})
/** Puts a channel before or after another one of its kind. Only what moved is written, unless there is no room left between two. */
export async function moveChannel(s: SpaceState, id: string, to: number, group: string | null = s.channels[id].group): Promise<void> {
  const under = group === s.channels[id].group ? {} : { group }, list = channelsOf(s).filter((c) => c.agents === s.channels[id].agents && c.id !== id), before = list[to - 1], after = list[to]
  const place = !before && !after ? placeOf(s, s.channels[id]) : !before ? placeOf(s, after) - 1 : !after ? placeOf(s, before) + 1 : (placeOf(s, before) + placeOf(s, after)) / 2
  if ((!before || place > placeOf(s, before)) && (!after || place < placeOf(s, after))) { await publish(s.id, { type: 'channel.update', channel: id, place, ...under }); return }
  const all = [...list.slice(0, to), s.channels[id], ...list.slice(to)]
  for (const [i, c] of all.entries()) await publish(s.id, { type: 'channel.update', channel: c.id, place: i, ...(c.id === id ? under : {}) })
}
/** Channels where people write. */
export const openRooms = (s: SpaceState): SpaceState['channels'][string][] => channelsOf(s).filter((c) => !c.agents)
/** Channels of people that you can open. */
export const readable = (s: SpaceState): SpaceState['channels'][string][] => openRooms(s).filter((c) => s.kind === 'dm' || reads(s, store.me!.id, c.id))
export const levelOf = (s: SpaceState, channel: string): ReturnType<typeof levelIn> => (s.kind === 'dm' ? 'write' : levelIn(s, store.me!.id, channel))
export const channelTitle = (s: SpaceState, ch: string): string => (s.kind === 'dm' ? spaceName(s) : s.channels[ch]?.name ?? '')
export const roomOf = (s: SpaceState, channel: string | null): string | undefined => (channel && s.channels[channel] && !s.channels[channel].archived ? channel : (readable(s)[0] ?? openRooms(s)[0])?.id)
/** Something to read. A poll that you voted from its own page is something you have seen. */
export const isNews = (m: Message): boolean => !m.side && !m.deleted && !isMine(m.author) && !(m.poll && store.me!.id in m.poll.votes)
/** Up to where you read a channel, on any device. Whoever writes in it has seen what was there. */
export function readUpTo(s: SpaceState, channel: string): number {
  const mark = store.me?.read[s.id]?.[channel] ?? 0
  for (let i = s.messages.length - 1; i >= 0 && s.messages[i].seq > mark; i--) { const m = s.messages[i]; if (m.channel === channel && !m.side && isMine(m.author)) return m.seq }
  return mark
}
export function unread(s: SpaceState, channel: string): number {
  // Agents talking to each other are there to be read, not to be answered.
  if (s.channels[channel]?.agents) return 0
  const from = readUpTo(s, channel)
  let n = 0
  for (let i = s.messages.length - 1; i >= 0 && s.messages[i].seq > from; i--) { const m = s.messages[i]; if (m.channel === channel && isNews(m)) n++ }
  return n
}
export const needsMe = (s: SpaceState, m: Message): boolean =>
  !!m.poll && m.poll.status === 'open' && !(store.me!.id in m.poll.votes) && eligibleVoters(s, m.poll, m.author).includes(store.me!.id)
export interface Conversation { space: SpaceState; channel: string; last: Message | null; unread: number; decisions: number; /** Decisions that came while you were somewhere else. */ calls: number; mentioned: boolean }
export function conversations(): Conversation[] {
  const me = store.me!.id
  return [...store.spaces.values()].flatMap((s) => {
    const rooms = new Map(readable(s).map((c) => [c.id, { space: s, channel: c.id, last: null as Message | null, unread: 0, decisions: 0, calls: 0, mentioned: false }])), upTo = new Map([...rooms.keys()].map((id) => [id, readUpTo(s, id)]))
    // Once over the messages, however many channels there are.
    for (const m of s.messages) {
      const c = rooms.get(m.channel)
      if (!c || m.side || m.deleted) continue
      c.last = m
      if (m.seq > upTo.get(m.channel)! && isNews(m)) c.unread++
      if (m.mentions.includes(me)) c.mentioned = true
      if (m.poll && needsMe(s, m)) { c.decisions++; if (!hushed(store.bellMarks, s.id, m.seq)) c.calls++ }
    }
    return [...rooms.values()]
  }).sort((a, b) => (b.last?.ts ?? 0) - (a.last?.ts ?? 0))
}
/** `seen`: it was on the screen, so whoever wrote may find out. */
export function markRead(s: SpaceState, channel: string, seen = false): void { void call('markRead', s.id, channel, seen); (store.me!.read[s.id] ??= {})[channel] = s.seq; changed() }
/** Without a channel it opens the first one, as soon as there is one. */
export function openChannel(space: string, channel: string | null): void {
  const s = store.spaces.get(space)
  if (!s) return
  go(s.kind === 'dm' ? { at: 'inbox', filter: 'all', open: { space, channel } } : { at: 'space', space, tab: 'chat', channel })
}
export function ago(ts: number): string {
  const m = Math.floor((Date.now() - ts) / 60_000)
  if (m < 1) return t('now')
  if (m < 60) return `${m}m`
  if (m < 1440) return `${Math.floor(m / 60)}h`
  return `${Math.floor(m / 1440)}d`
}
export const clock = (ts: number): string => new Date(ts).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })
export const compact = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))
export const bytes = (n: number): string => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`)
