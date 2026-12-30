// What the window can ask for wherever Airflow runs. The computer adds agents, folders and terminals to this, see index.ts. A browser uses it as it is, see src/web.
import { z } from 'zod'
import { answerDevice, askDevices, logIn, lookGitHub, setPassword, shortCode, startGitHub, takeAnswer, type Trip } from './account.ts'
import { b64, identity, newKey, safetyNumber, unb64 } from './crypto.ts'
import type { Engine } from './engine.ts'
import type { GhPages, GitHub } from './github.ts'
import { gifs } from './giphy.ts'
import { DEFAULT_RELAY, type VaultData } from './keep.ts'
import { bellSchema } from '../shared/bell.ts'
import { accessSchema, bodySchema, fileSchema, spacePlanSchema, type SpaceEvent } from '../shared/events.ts'
import { t } from '../shared/i18n.ts'
import { mimeOf } from '../shared/mime.ts'
import { eligibleVoters } from '../shared/reducer.ts'

export type Api = Record<string, (...a: any[]) => unknown>
const text = z.string()
const nameSchema = z.string().trim().min(1).max(80)
/** Turns what somebody typed into the address of a relay. */
export function relayOf(typed: string | null | undefined): string {
  if (!typed?.trim()) return DEFAULT_RELAY
  const url = new URL(typed.trim())
  if (url.protocol !== 'wss:' && !['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('the relay address must start with wss://')
  return `${url.protocol}//${url.host}`
}
const httpOf = (relay: string | null | undefined): string => relayOf(relay).replace(/^ws/, 'http')
const seedOf = (typed: string): string => {
  const raw = typed.replace(/\s/g, '')
  if (!/^[A-Za-z0-9_-]{43}$/.test(raw) || unb64(raw).length !== 32) throw new Error('that is not a recovery key')
  return b64(unb64(raw))
}
type Begin = (d: Pick<VaultData, 'seed' | 'name' | 'avatar' | 'relay'> & Partial<VaultData>) => Promise<Engine>

/** In the browser the page itself goes to GitHub and comes back. Meanwhile the page keeps the sign-in, because the worker may be gone by then. */
const tripSchema = z.object({ id: z.string().max(64), secret: z.string().max(64), code: z.string().max(20), url: z.string().max(1000), confirm: z.string().max(64), relay: z.string().max(200).optional(), seed: z.string().max(64).optional() })
const away = (t: Trip): object => ({ url: t.url, code: t.code, ...(t.direct ? { direct: true, keep: JSON.stringify(t) } : {}) })
const back = (keep: unknown, confirm: unknown): z.infer<typeof tripSchema> => tripSchema.parse({ ...(JSON.parse(text.parse(keep)) as object), confirm })

/** Before there is an identity: making one, or fetching yours from another device. */
export function doors(o: { taken: () => boolean; begin: Begin; web?: boolean }): Api {
  /** The way through GitHub, and the throwaway identity that takes the answer of your other device. */
  let trip: (Trip & { relay: string; seed: string }) | null = null, made: Engine | null = null
  const enter = async (seed: string, relay: string, name = '', avatar: string | null = null): Promise<void> => {
    if (o.taken()) throw new Error('there is already an identity here')
    identity(seed)
    const e = await o.begin({ seed, name, avatar, relay })
    // Give the name and the chats a moment to arrive, so that nobody lands in an empty house.
    for (const end = Date.now() + 8000; Date.now() < end && (e.relay.status !== 'online' || !e.data.name); ) await new Promise((r) => setTimeout(r, 80))
    if (!e.data.name) { e.data.name = [...e.spaces.values()].map((s) => s.state.members[e.me.id]?.name).find(Boolean) ?? e.data.account?.name ?? e.data.account?.github ?? 'Me'; e.vault.save(); e.emit('local') }
  }
  return {
    onboard: async (name: string, avatar: string | null, recovery: string | null, relay: string | null, cloud: boolean | undefined) => {
      if (o.taken()) throw new Error('there is already an identity here')
      if (recovery) return enter(seedOf(recovery), relayOf(relay), name.trim(), avatar)
      made = await o.begin({ seed: newKey(), name: nameSchema.parse(name), avatar, relay: relayOf(relay), fresh: true, ...(cloud === false ? { cloud: false } : {}) })
    },
    logIn: async (name: string, password: string, relay: string | null) => enter(await logIn(httpOf(relay), text.parse(name), text.parse(password)), relayOf(relay)),
    githubThere: async (relay: string | null) => (await (await fetch(`${httpOf(relay)}/account/github`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"look":true}', signal: AbortSignal.timeout(10_000) })).json() as { on?: boolean }).on === true,
    tripStart: async (relay: string | null) => { const http = httpOf(relay); trip = { ...(await startGitHub(http, o.web)), relay: relayOf(relay), seed: newKey() }; return away(trip) },
    tripBack: (keep, confirm) => { const x = back(keep, confirm); trip = { ...x, relay: relayOf(x.relay), seed: seedOf(x.seed ?? '') } },
    // One look at how it is going. The window asks again every couple of seconds.
    tripLook: async () => {
      if (!trip) throw new Error('this sign-in is over. Start again')
      const t = trip, l = await lookGitHub(httpOf(t.relay), t)
      if (l.answer === 'no') { trip = null; throw new Error('your other device said no') }
      if (l.answer && l.user) { const seed = takeAnswer(t, t.seed, l.answer, l.user); trip = null; await enter(seed, t.relay); return { in: true, login: l.login, known: true } }
      return { in: false, sure: l.sure, login: l.login, known: !!l.user }
    },
    // Somebody new came through GitHub: the account that was just made keeps that way in, without a second trip.
    tripKeep: async () => {
      if (!trip || !made) throw new Error('this sign-in is over. Start again')
      await made.relay.online()
      await made.relay.request('account.github', { id: trip.id, secret: trip.secret }); trip = null
    },
    tripAsk: async () => { if (!trip) throw new Error('this sign-in is over. Start again'); return askDevices(httpOf(trip.relay), trip, trip.seed) }
  }
}

export function common(o: { engine: () => Engine; github: () => GitHub; changed: () => void; /** Deletes what is on this device and starts over. */ wipe: () => Promise<void> | void; web?: boolean }): Api {
  const E = o.engine
  let trip: Trip | null = null
  /** `move` takes the GitHub account away from the other Airflow that it opened until now. */
  const link = async (move: boolean): Promise<object> => {
    if (!trip) throw new Error('this sign-in is over. Start again')
    await E().relay.online()
    const x = trip, l = await lookGitHub(E().relay.httpUrl, x)
    if (!l.sure) return { in: false }
    if (l.user && l.user !== E().me.id && !move) return { in: false, taken: true, login: l.login }
    trip = null; await E().relay.request('account.github', { id: x.id, secret: x.secret, ...(move ? { move } : {}) })
    return { in: true, login: l.login }
  }
  return {
    publish: (space, body) => E().publish(text.parse(space), bodySchema.parse(body)),
    createSpace: (input) => { const plan = spacePlanSchema.parse(input); return E().createSpace(plan.name, plan) },
    openLink: (link) => E().openLink(text.parse(link)),
    acceptDirect: (id) => E().join(text.parse(id)),
    leave: (id) => E().leave(text.parse(id)),
    invite: (id, hours, uses, open) => E().createInvite(text.parse(id), z.number().parse(hours), z.number().parse(uses), open === true),
    inviteFriend: (id, direct) => E().inviteFriend(text.parse(id), text.parse(direct)),
    orderSpaces: (ids) => { E().orderSpaces(z.array(z.string().max(64)).max(1000).parse(ids)) },
    setAccess: (id, channel, access) => E().setAccess(text.parse(id), text.parse(channel), accessSchema.nullable().parse(access)),
    removeMember: (id, user) => E().removeMember(text.parse(id), text.parse(user)),
    setRole: (id, user, role) => E().setRole(text.parse(id), text.parse(user), z.enum(['admin', 'moderator', 'member', 'guest']).parse(role)),
    markRead: (id, channel, seen) => { E().markRead(text.parse(id), text.parse(channel), seen === true) },
    noteBell: (marks) => { E().noteBell(bellSchema.partial().parse(marks)) },
    typing: (id, channel) => E().cast(text.parse(id), { type: 'typing', channel: text.parse(channel) }),
    upload: (space, name, data: ArrayBuffer) => E().upload(text.parse(space), text.parse(name), mimeOf(text.parse(name)), new Uint8Array(data)),
    file: (ref) => E().download(fileSchema.parse(ref)),
    repo: (repo, force) => o.github().load(text.parse(repo), force === true),
    repoPage: (repo, what, ask) => o.github().page(text.parse(repo), text.parse(what) as keyof GhPages, z.object({ at: z.string().max(250), path: z.string().max(2000), id: z.string().regex(/^[0-9a-f]{1,40}$/) }).partial().parse(ask)),
    githubToken: async (token: string | null) => { const login = await o.github().setToken(token?.trim() || null); o.changed(); return login },
    myRepos: () => o.github().mine(),
    giphyKey: async (key: string | null) => { const k = key?.trim() || null; if (k) await gifs(k, ''); E().data.giphyKey = k; E().vault.save(); o.changed() },
    gifs: (query) => { const k = E().data.giphyKey; if (!k) throw new Error('add your Giphy key in Settings first'); return gifs(k, text.parse(query)) },
    profile: (name, avatar) => E().updateProfile(z.string().trim().min(1).max(80).parse(name), avatar),
    recoveryKey: () => E().data.seed.match(/.{1,6}/g)!.join(' '),
    safetyNumber: (id) => safetyNumber(E().me.id, text.parse(id)),
    setPassword: async (name, password) => { await setPassword(E(), text.parse(name), text.parse(password)) },
    linkStart: async () => { trip = await startGitHub(E().relay.httpUrl, o.web); return away(trip) },
    linkBack: (keep, confirm) => { trip = back(keep, confirm) },
    linkLook: () => link(false),
    linkMove: () => link(true),
    unlink: () => E().relay.request('account.github', { off: true }),
    letIn: (ask, boxKey, yes) => answerDevice(E(), text.parse(ask), text.parse(boxKey), yes === true),
    askCode: (boxKey) => shortCode(text.parse(boxKey)),
    cloud: (on) => { const e = E(); e.data.cloud = on === true; e.vault.save(); if (on) e.relay.connect(); else e.relay.close(); o.changed() },
    nudge: () => { E().relay.nudge() },
    /** Everything this device can read, in a form that other programs can read too. */
    exportData: () => {
      const e = E(), d = e.data
      return JSON.stringify({ made: new Date().toISOString(), profile: { id: e.me.id, name: d.name, avatar: d.avatar, account: d.account ?? null, relay: d.relay }, spaces: [...e.spaces.values()].map((s) => ({ id: s.id, name: s.state.name, kind: s.state.kind, events: s.events })) }, null, 1)
    },
    eraseAccount: async () => {
      const e = E()
      if (e.data.cloud !== false) {
        await e.relay.online()
        for (const s of [...e.spaces.values()]) if (!s.local && s.state.owner !== e.me.id && s.state.members[e.me.id]?.active) await e.publish(s.id, { type: 'member.leave' }).catch(() => {})
        await e.relay.request('erase', {})
      }
      await o.wipe()
    }
  }
}

/** What is worth disturbing somebody for, and the words for it. */
export function noticeOf(engine: Engine, space: string, ev: SpaceEvent): { title: string; where?: string; body: string; channel: string } | null {
  if (!engine.data.notifications || Date.now() - ev.ts > 60_000) return null
  const s = engine.space(space).state, b = ev.body, mine = (id: string): boolean => id === engine.me.id
  if (mine(ev.author) || (b.type !== 'message.send' && b.type !== 'poll.create')) return null
  const m = s.index.get(ev.id)
  if (!m) return null
  const wanted = m.poll ? eligibleVoters(s, m.poll, m.author).includes(engine.me.id)
    : s.kind === 'dm' || m.mentions.includes(engine.me.id) || s.harnesses[m.author]?.owner === engine.me.id || (m.replyTo !== null && mine(s.index.get(m.replyTo)?.author ?? ''))
  // What agents say to each other never disturbs anybody.
  if (!wanted || m.side || s.channels[m.channel].agents) return null
  const who = s.harnesses[ev.author]?.config.name ?? s.members[ev.author]?.name ?? 'Airflow'
  return { title: m.poll ? t('{name} needs a decision', { name: who }) : who, where: s.kind === 'dm' ? undefined : `${s.name} / #${s.channels[m.channel].name}`, body: m.text.slice(0, 200) || t('Sent a file'), channel: m.channel }
}
