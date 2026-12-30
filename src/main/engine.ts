// Spaces, keys and events. Everything the UI and the harnesses do ends up here.
import { t } from '../shared/i18n.ts'
import { EventEmitter } from 'node:events'
import * as c from './crypto.ts'
import { RelayClient, type Ready, type RelayStatus, type SpaceInfo } from './relay-client.ts'
import type { Envelope, Shelf } from './log.ts'
import type { Keep, LocalHarness, Pending, Secret, VaultData, SpaceKeys } from './keep.ts'
import { bellSchema, joinMarks, noMarks, type BellMarks } from '../shared/bell.ts'
import { bodySchema, id as idSchema, liveSchema, type Access, type Body, type FileRef, type HarnessConfig, type Live, type SpaceEvent, type SpacePlan } from '../shared/events.ts'
import { activeMembers, apply, atLeast, backstages, eligibleVoters, emptySpace, has, inChannel, levelIn, reads, type SpaceState } from '../shared/reducer.ts'

export interface Space {
  id: string; state: SpaceState; events: SpaceEvent[]; ring: string[]; seq: number; error: string | null; busy: Promise<void>
  /** Keys of the channels that not everybody may read, the channels with something we could not open, and whether to read it all again. */
  rooms: Map<string, string[]>; shut: Set<string>; again: boolean
  /** It exists only here: this computer keeps the order, until the relay takes over. */
  local: boolean
  /** Written without a connection, already on screen, still to be sent. They come after everything else. */
  pending: Pending[]
}
interface Events {
  status: [RelayStatus]
  space: [Space]
  gone: [string]
  event: [Space, SpaceEvent, boolean]
  live: [string, string, Live]
  local: []
  replaced: [string]
  /** Something came from another device of the same person. */
  stored: [string, unknown]
  self: [unknown]
  account: [Account]
  ask: [{ ask: string; boxKey: string }]
  erased: []
}
export interface Account { name: string | null; github: string | null }
/** These decide who is in and who has which keys. They need everybody's order, so they cannot wait in a queue. */
const NOW_ONLY = new Set<Body['type']>(['space.create', 'member.join', 'member.leave', 'member.remove', 'member.role', 'member.perms', 'key.rotate', 'channel.access'])
const LOST = /^(you are offline|connection to the relay was lost)$/
/** The room where agents talk to each other. Every space has one. */
const backstage = (): { name: string; topic: string } => ({ name: 'backstage', topic: t('Agents sort things out with each other in here') })
const roomRing = (space: string, channel: string, n: number): string => `airflow/room-ring/v1|${space}|${channel}|${n}`
/** The channel of something that must stay between its readers. */
const privateTo = (s: SpaceState, b: Body): string | undefined => (b.type === 'message.send' || b.type === 'poll.create' ? b.channel : b.type === 'message.edit' ? s.index.get(b.target)?.channel : undefined)
const STALE = 'the keys of this channel changed, send it again'
const ringContext = (space: string, epoch: number): string => `airflow/ring/v1|${space}|${epoch}`

export class Engine extends EventEmitter<Events> {
  readonly vault: Keep
  private shelf: Shelf
  readonly me: c.Identity
  readonly relay: RelayClient
  readonly spaces = new Map<string, Space>()
  private identities = new Map<string, c.Identity>()
  private dropped = new Map<string, string>()
  private homing = false
  /** Tells the devices of one person apart. */
  readonly device: string
  /** Spaces that are still being put together. */
  private making = new Set<string>()

  constructor(vault: Keep, shelf: Shelf) {
    super()
    if (!vault.data) throw new Error('no identity yet')
    this.setMaxListeners(200)
    this.vault = vault
    this.me = c.identity(vault.data.seed)
    this.identities.set(this.me.id, this.me)
    this.shelf = shelf
    this.device = vault.data.device ??= c.newId()
    for (const h of vault.data.harnesses) this.identities.set(h.id, c.identity(h.seed))
    for (const id of Object.keys(vault.data.spaces)) this.loadCache(id)
    this.relay = new RelayClient(vault.data.relay, this.me)
    this.relay.on('status', (s) => this.emit('status', s))
    this.relay.on('ready', (list) => void this.onReady(list))
    this.relay.on('push', (m) => this.onPush(m))
  }
  get data(): VaultData { return this.vault.data! }
  start(): void {
    // The first place of a new person is ready at once. It does not wait for a server.
    if (this.data.fresh) { this.data.fresh = false; this.vault.save(); void this.ensureHome().catch(() => {}) }
    if (this.data.cloud !== false) this.relay.connect()
  }
  stop(): void { for (const x of this.telling.values()) clearTimeout(x); this.telling.clear(); this.relay.close() }
  space(id: string): Space { const s = this.spaces.get(id); if (!s) throw new Error('unknown space'); return s }

  // --- log -----------------------------------------------------------------

  private loadCache(id: string): void { this.replay(this.addSpace(id, this.data.spaces[id].keys)) }
  /** Reads the log on this computer from the start, and then what still has to be sent. */
  private replay(s: Space): void {
    for (const e of this.shelf.read(s.id)) this.ingest(s, e, false)
    for (const p of s.pending) this.preview(s, p)
    this.reread(s)
  }
  private kept(id: string): SpaceKeys { if (!Object.hasOwn(this.data.spaces, id)) throw new Error('no such space'); return this.data.spaces[id] }
  private noteWaiting(s: Space): void { this.kept(s.id).pending = s.pending; this.vault.save(); this.emit('waiting', s.id, s.pending.map((p) => p.id)) }
  /** Shows something before it has a place in the log. */
  private preview(s: Space, p: Pending): string | null {
    const ev: SpaceEvent = { id: p.id, ts: p.ts, author: p.author, body: p.body, seq: s.state.seq + 1, epoch: s.ring.length }, why = apply(s.state, ev)
    if (!why) { s.events.push(ev); this.emit('event', s, ev, false) }
    return why
  }
  /** Keys that arrived later open what was written before them, so everything is put in order again. */
  private reread(s: Space): boolean {
    if (!s.again) return false
    // Others wrote before what was waiting here. Positions move, so marks that pointed past the confirmed part go back to it.
    if (s.pending.length) {
      const wait = new Set(s.pending.map((p) => p.id)), base = Math.min(...s.state.messages.filter((m) => wait.has(m.id)).map((m) => m.seq), Infinity) - 1
      const back = (marks: Record<string, number>, key: string): void => { if (marks[key] > base) marks[key] = base }
      for (const h of this.data.harnesses) back(h.cursors, s.id)
      const read = this.data.spaces[s.id].read; for (const k of Object.keys(read)) back(read, k)
    }
    s.state = emptySpace(s.id); s.events = []; s.seq = 0; s.again = false; s.shut.clear()
    this.replay(s)
    return true
  }
  private addSpace(id: string, ring: string[]): Space {
    const s: Space = { id, state: emptySpace(id), events: [], ring: [...ring], seq: 0, error: null, busy: Promise.resolve(), rooms: new Map(), shut: new Set(), again: false, local: this.data.spaces[id]?.local === true, pending: this.data.spaces[id]?.pending ?? [] }
    this.spaces.set(id, s)
    return s
  }
  /** A key for a later epoch counts only if an admin announced its hash in the epoch before. */
  private key(s: Space, epoch: number): string {
    const key = s.ring[epoch - 1]
    if (!key) throw new Error('missing key')
    if (epoch > 1 && !s.state.rotations[epoch]?.includes(c.keyHash(key))) throw new Error('this key was not announced by an admin')
    return key
  }
  private ingest(s: Space, e: Envelope, fresh: boolean): void {
    const key = this.key(s, e.epoch)
    s.seq = e.seq
    let ev: SpaceEvent
    // Anything malformed or forged is skipped, it cannot stop the log.
    try { ev = c.openEvent(key, s.id, e.epoch, e.seq, e.data) } catch { return }
    let late = false
    if (ev.body.type === 'sealed') {
      const { channel, n, data } = ev.body, key = s.rooms.get(channel)?.[n - 1]
      if (!key) s.shut.add(channel)
      // Written with keys that somebody had just lost the right to: nobody reads it.
      else if (n !== s.state.channels[channel]?.n) late = true
      else try { const body = c.openRoom(key, s.id, channel, n, ev.author, data); if (privateTo(s.state, body) === channel) ev = { ...ev, body } } catch { /* it stays locked */ }
    }
    const waited = s.pending.findIndex((p) => p.id === ev.id)
    if (waited >= 0) {
      // It has its place now. If that is where it was shown, there is nothing to do.
      s.pending.splice(waited, 1); this.noteWaiting(s)
      const at = s.events.find((x) => x.id === ev.id)
      if (waited === 0 && at?.seq === e.seq) { s.state.epoch = Math.max(s.state.epoch, e.epoch); return }
      if (at) { s.again = true; return }
    } else if (s.pending.length && fresh) s.again = true
    const why = late ? STALE : apply(s.state, ev)
    s.state.epoch = Math.max(s.state.epoch, e.epoch)
    if (why) { if (fresh && this.identities.has(ev.author)) this.dropped.set(ev.id, why); return }
    if (ev.body.type === 'channel.access') this.takeRoom(s, ev.body)
    s.events.push(ev)
    this.emit('event', s, ev, fresh)
  }
  private takeRoom(s: Space, b: Extract<Body, { type: 'channel.access' }>): void {
    const sealed = b.keys[this.me.id], had = s.rooms.get(b.channel)?.length ?? 0
    if (!sealed || had >= b.n) return
    try {
      const ring = JSON.parse(this.me.open(sealed, roomRing(s.id, b.channel, b.n))) as string[]
      if (ring.length !== b.n || c.keyHash(ring[b.n - 1]) !== b.hash) return
      s.rooms.set(b.channel, ring)
      if (s.shut.has(b.channel)) s.again = true
    } catch { /* not for this identity */ }
  }
  private receive(s: Space, list: Envelope[], fresh: boolean): void {
    const taken: Envelope[] = []
    try {
      for (const e of list) {
        if (e.seq !== s.seq + 1) continue
        this.ingest(s, e, fresh)
        taken.push(e)
      }
    } catch (err) { s.error = (err as Error).message }
    if (taken.length) this.shelf.append(s.id, taken)
    if (this.reread(s)) this.emit('space', s)
  }
  private sync(s: Space): Promise<void> {
    s.busy = s.busy.then(async () => {
      if (s.local) return
      for (;;) {
        const before = s.seq
        const r = await this.relay.request<{ events: Envelope[]; head: number }>('sync', { space: s.id, after: s.seq })
        await c.prepare(s.id, r.events, s.ring)
        this.receive(s, r.events, true)
        if (s.seq >= r.head || s.seq === before) break
      }
      this.tidy(s)
    }).catch(() => {})
    return s.busy
  }
  private takeKeys(info: SpaceInfo, ring?: string[]): Space | null {
    // The relay is not trusted: a name that is not an id must never reach what is kept here.
    if (!idSchema.safeParse(info.space).success) return null
    let s = this.spaces.get(info.space)
    const have = s?.ring ?? []
    if (have.length < info.epoch) {
      if (!ring) {
        if (!info.sealed) return s ?? null
        try { ring = JSON.parse(this.me.open(info.sealed, ringContext(info.space, info.epoch))) as string[] } catch { return s ?? null }
      }
      if (ring.length !== info.epoch || have.some((k, i) => k !== ring![i])) { if (s) s.error = 'the relay sent keys that do not match'; return s ?? null }
      this.data.spaces[info.space] = { keys: ring, read: this.data.spaces[info.space]?.read ?? {} }
      this.vault.save()
      if (s) { s.ring = ring; s.error = null } else { s = this.addSpace(info.space, ring); this.emit('space', s) }
    }
    return s ?? null
  }
  private async onReady({ spaces: list, stored, account }: Ready): Promise<void> {
    this.setAccount(account)
    // The Spaces come first: on a new device the marks of what was read have nowhere to go without them.
    for (const i of list) this.takeKeys(i)
    for (const [key, data] of Object.entries(stored ?? {})) this.takeStored(key, data)
    if (stored && !stored.profile && this.data.name) this.keepProfile()
    const mine = new Set(list.map((i) => i.space))
    for (const id of [...this.spaces.keys()]) if (!mine.has(id) && !this.spaces.get(id)!.local) this.forget(id)
    await Promise.all(list.map(async (i) => { const s = this.takeKeys(i); if (s) { await this.sync(s); void this.flush(s) } }))
    this.emit('local')
    for (const s of this.spaces.values()) if (s.local) await this.adopt(s).catch(() => {})
    await this.ensureHome().catch(() => {})
    for (const s of this.spaces.values()) await this.ensureBackstage(s).catch(() => {})
  }
  /** What was written without a connection goes out in order, one after the other. */
  private async flush(s: Space): Promise<void> {
    if (this.flushing.has(s.id) || s.local) return
    this.flushing.add(s.id)
    try {
      await this.sendFiles(s)
      for (let p = s.pending[0]; p && this.relay.status === 'online'; p = s.pending[0]) {
        try { await this.append(s, p); await s.busy } catch (e) { if (LOST.test((e as Error).message)) return; this.unqueue(s, p) }
        // The order of everybody said no, for example because the channel was closed in the meantime.
        if (s.pending[0] === p) this.unqueue(s, p)
      }
    } catch { /* it goes on with the next connection */ } finally { this.flushing.delete(s.id) }
  }
  private unqueue(s: Space, p: Pending): void {
    s.pending = s.pending.filter((x) => x !== p); this.noteWaiting(s)
    s.again = true; this.reread(s); this.emit('space', s)
  }
  private async sendFiles(s: Space): Promise<void> {
    const keys = this.kept(s.id)
    for (const blob of [...(keys.files ?? [])]) {
      const data = await this.shelf.getFile(blob)
      if (data) await this.relay.putBlob(s.id, blob, data).catch((e: Error) => { if (e.message !== 'blob exists') throw e })
      keys.files = keys.files!.filter((x) => x !== blob); this.vault.save(); this.shelf.dropFile(blob)
    }
  }
  /** Hands a space that was born here to the relay, history included. It can stop anywhere and go on later. */
  private async adopt(s: Space): Promise<void> {
    if (this.adopting.has(s.id) || !s.seq) return
    this.adopting.add(s.id)
    try {
      const all = this.shelf.read(s.id), sealed = { [this.me.id]: c.seal(this.me.boxKey, JSON.stringify(s.ring), ringContext(s.id, s.ring.length)) }
      await this.relay.request('create', { space: s.id, sealed, equals: false, data: all[0].data }).catch((e: Error) => { if (e.message !== 'space exists') throw e })
      let at = 1
      for (;;) {
        const list = this.shelf.read(s.id).slice(at), part: Envelope[] = []
        for (let size = 0; part.length < list.length && part.length < 400 && size < 4_000_000;) size += list[part.length].data.length + part.push(list[part.length]) * 0
        // Nothing left, and nothing can come in between: from here on the relay keeps the order.
        if (!part.length) { s.local = false; delete this.data.spaces[s.id].local; this.vault.save(); break }
        const { head } = await this.relay.request<{ head: number }>('import', { space: s.id, from: at, events: part.map(({ epoch, data }) => ({ epoch, data })) })
        at = Math.min(head, at + part.length)
      }
      this.emit('space', s)
      await this.sync(s); void this.flush(s)
    } finally { this.adopting.delete(s.id) }
  }
  private flushing = new Set<string>()
  private adopting = new Set<string>()

  // --- the other devices of the same person --------------------------------

  private setAccount(a?: Account): void {
    if (!a || (this.data.account?.name === a.name && this.data.account?.github === a.github)) return
    this.data.account = { name: a.name, github: a.github }; this.vault.save(); this.emit('account', this.data.account); this.emit('local')
  }
  /** Keeps something for your other devices, a moment later so that many small changes travel as one. */
  store(key: string, value: unknown, wait = 1500): void {
    clearTimeout(this.saving.get(key))
    this.saving.set(key, setTimeout(() => { this.saving.delete(key); void this.relay.request('store', { key, data: value === null ? null : this.me.lock(JSON.stringify(value), 'store|' + key) }).catch(() => {}) }, wait))
  }
  private saving = new Map<string, NodeJS.Timeout>()
  private takeStored(key: string, data: string | null): void {
    let value: unknown = null
    try { if (data !== null) value = JSON.parse(this.me.unlock(data, 'store|' + key)) } catch { return }
    if (key === 'profile' && value) {
      const p = value as { name: string; avatar: string | null; at: number }
      if (p.at > (this.data.profileAt ?? 0)) { Object.assign(this.data, { name: String(p.name).slice(0, 80), avatar: p.avatar, profileAt: p.at }); this.vault.save(); this.emit('local') }
    } else if (key === 'read' && value) {
      let moved = false
      for (const [space, marks] of Object.entries(value as Record<string, Record<string, number>>)) for (const [ch, seq] of Object.entries(marks)) {
        const k = this.data.spaces[space]
        if (k && Number.isSafeInteger(seq) && seq > (k.read[ch] ?? 0)) { k.read[ch] = seq; moved = true }
      }
      if (moved) { this.vault.save(); this.emit('local') }
    } else if (key === 'order' && value) {
      const { ids, at } = value as { ids: unknown; at: number }
      if (Array.isArray(ids) && at > (this.data.orderAt ?? 0)) { Object.assign(this.data, { order: ids.filter((x) => typeof x === 'string').slice(0, 1000), orderAt: at }); this.vault.save(); this.emit('local') }
    } else if (key === 'bell' && value) {
      const p = bellSchema.safeParse(value)
      if (p.success) { this.data.bell = joinMarks(this.data.bell ?? noMarks(), p.data); this.vault.save(); this.emit('local') }
    } else if (key === 'presence' && value) {
      const { on, at } = value as { on: unknown; at: number }
      if (typeof on === 'boolean' && at > (this.data.presenceAt ?? 0)) { Object.assign(this.data, { presence: on, presenceAt: at }); this.vault.save(); this.emit('local') }
    }
    this.emit('stored', key, value)
  }
  /** Something for the other devices that are open right now. Says how many heard it. */
  async tell(value: unknown): Promise<number> { return (await this.relay.request<{ heard: number }>('self', { data: this.me.lock(JSON.stringify({ at: Date.now(), value }), 'self') })).heard }

  /** Spaces made before agents had a room of their own get one, from their owner. */
  private async ensureBackstage(s: Space): Promise<void> {
    if (!this.making.has(s.id) && s.state.kind === 'team' && s.state.owner === this.me.id && has(s.state, 'backstage') && Object.keys(s.state.channels).length && !backstages(s.state).length) await this.publish(s.id, { type: 'channel.create', ...backstage(), agents: true })
  }
  /** Everybody has a space of their own from the first minute, so there is always somewhere to work alone. */
  private async ensureHome(): Promise<void> {
    // A space that could not be read yet may well be the one we look for.
    if (this.homing || [...this.spaces.values()].some((s) => !s.state.owner || (s.state.kind === 'team' && s.state.owner === this.me.id))) return
    this.homing = true
    try { await this.createSpace(`${this.data.name.trim().split(/\s+/)[0].slice(0, 60)}'s Hangar`) } finally { this.homing = false }
  }
  private onPush(m: Record<string, unknown>): void {
    if (m.t === 'stored') return this.takeStored(m.key as string, m.data as string | null)
    if (m.t === 'account') return this.setAccount(m as unknown as Account)
    if (m.t === 'asked') { this.emit('asked', String(m.ask)); return }
    if (m.t === 'ask') { this.emit('ask', { ask: String(m.ask), boxKey: String(m.boxKey) }); return }
    if (m.t === 'erased') { this.emit('erased'); return }
    if (m.t === 'self') {
      try { const { at, value } = JSON.parse(this.me.unlock(m.data as string, 'self')) as { at: number; value: unknown }; if (Math.abs(Date.now() - at) < 60_000) this.emit('self', value) } catch { /* not ours */ }
      return
    }
    if (m.t === 'space' || m.t === 'rotated') {
      const s = this.takeKeys(m as unknown as SpaceInfo)
      if (s) void this.sync(s)
      return
    }
    const s = this.spaces.get(m.space as string)
    if (!s) return
    if (m.t === 'removed') this.forget(s.id)
    if (m.t === 'event') {
      const e = m as unknown as Envelope
      if (e.seq === s.seq + 1) { this.receive(s, [e], true); this.tidy(s) } else if (e.seq > s.seq) void this.sync(s)
    }
    if (m.t === 'cast') {
      try {
        const { author, content } = c.openSigned(this.key(s, m.epoch as number), s.id, m.epoch as number, m.data as string, 'live')
        const { ts, live } = content as { ts: number; live: unknown }
        if (Math.abs(Date.now() - ts) > 120_000) return
        const l = liveSchema.parse(live)
        const h = s.state.harnesses[author]
        if (l.type === 'harness' ? author === l.harness && h?.active : s.state.members[author]?.active) this.emit('live', s.id, author, l)
      } catch { /* not for us or not valid */ }
    }
  }
  /** After somebody left or was removed the key must change. The first admin online does it. */
  private tidy(s: Space): void {
    const stale = (): boolean => this.spaces.has(s.id) && s.state.kind === 'team' && !s.state.settings.open && atLeast(s.state, this.me.id, 'admin') &&
      s.events.findLast((e) => e.body.type === 'member.leave' || e.body.type === 'member.remove')?.epoch === s.ring.length
    if (stale()) setTimeout(() => { if (stale()) void this.rotate(s.id).catch(() => {}) }, 2000 + Math.random() * 3000)
    const uneven = (): string[] => (this.spaces.has(s.id) && atLeast(s.state, this.me.id, 'admin') ? [...s.rooms.keys()].filter((ch) => s.state.channels[ch] && this.keysFor(s, ch, s.state.channels[ch].access)) : [])
    if (uneven().length) setTimeout(() => { for (const ch of uneven()) void this.setAccess(s.id, ch, s.state.channels[ch].access).catch(() => {}) }, 1000 + Math.random() * 2000)
  }
  /** Who should get which keys of a channel. Null when everybody has the right ones already. */
  private keysFor(s: Space, channel: string, access: Access | null): { fresh: boolean; people: string[] } | null {
    const ch = s.state.channels[channel], after = { ...s.state, channels: { ...s.state.channels, [channel]: { ...ch, access } } }
    const readers = activeMembers(s.state).map((m) => m.id).filter((u) => reads(after, u, channel))
    const fresh = !!access && (ch.n === 0 || ch.holders.some((u) => s.state.members[u]?.active && !readers.includes(u)))
    const people = fresh ? readers : ch.n ? readers.filter((u) => !ch.holders.includes(u)) : []
    return people.length ? { fresh, people } : null
  }
  /** Decides who reads and writes in a channel. Whoever may not read it does not get its keys, and whoever stops reading it is left with old ones. */
  async setAccess(id: string, channel: string, access: Access | null): Promise<void> {
    const s = this.space(id), ch = s.state.channels[channel]
    if (!ch) throw new Error('that channel is not there any more')
    const old = s.rooms.get(channel) ?? [], need = this.keysFor(s, channel, access)
    if (ch.n && old.length !== ch.n) throw new Error('you do not have the keys of this channel yet')
    if (!ch.n && !access) return
    const ring = need?.fresh ? [...old, c.newKey()] : old, n = ring.length
    const keys = Object.fromEntries((need?.people ?? []).map((u) => [u, c.seal(s.state.members[u].boxKey, JSON.stringify(ring), roomRing(id, channel, n))]))
    await this.publish(id, { type: 'channel.access', channel, access, n, hash: c.keyHash(ring[n - 1]), keys })
  }
  private forget(id: string): void {
    this.spaces.delete(id)
    delete this.data.spaces[id]
    for (const h of this.data.harnesses) delete h.cursors[id]
    this.vault.save()
    this.shelf.drop(id)
    this.emit('gone', id)
  }

  // --- publishing ----------------------------------------------------------

  /** Signs as `author` (you or one of your harnesses), encrypts, and waits until it is in the log. */
  async publish(spaceId: string, input: Body, author: string = this.me.id): Promise<string> {
    const plain = this.hush(bodySchema.parse(input), author)
    const s = this.space(spaceId)
    if (!s.local && (s.pending.length || this.relay.status !== 'online') && this.queue(s, plain, author)) return s.pending.at(-1)!.id
    // The keys of a channel can change while something is being sent: then it goes out once more, with the new ones.
    try { return await this.put(spaceId, plain, author) } catch (e) { if ((e as Error).message !== STALE) throw e; return this.put(spaceId, plain, author) }
  }
  /** The value of a secret that an agent repeats is replaced by its name before it goes anywhere. */
  private hush<T>(x: T, author: string): T {
    const all = author === this.me.id || !this.data.secrets?.length ? [] : this.leaks(JSON.stringify(x))
    const clean = (v: unknown): unknown => (typeof v === 'string' ? all.reduce((out, s) => out.replaceAll(s.value, `[${s.name}]`), v) : Array.isArray(v) ? v.map(clean) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, y]) => [k, clean(y)])) : v)
    return all.length ? clean(x) as T : x
  }
  /** Secrets whose value is in a text, or in a text written as JSON. A very short one would match by chance. */
  leaks(text: string): Secret[] { return (this.data.secrets ?? []).filter((s) => s.value.length >= 6 && (text.includes(s.value) || text.includes(JSON.stringify(s.value).slice(1, -1)))).sort((a, b) => b.value.length - a.value.length) }
  /** Without a connection things are shown at once and sent later. Says no when it cannot wait. */
  private queue(s: Space, body: Body, author: string): boolean {
    if (NOW_ONLY.has(body.type) || !this.identities.has(author)) return false
    if (s.pending.length >= 2000) throw new Error('too much is waiting to be sent already')
    const p: Pending = { id: c.newId(), ts: Date.now(), author, body }, why = this.preview(s, p)
    if (why) throw new Error(why)
    s.pending.push(p); this.noteWaiting(s)
    if (this.relay.status === 'online') void this.flush(s)
    return true
  }
  /** Signs, encrypts and hands over one event. When the key changes in the meantime it does it again with the new one. */
  private async append(s: Space, p: Pending): Promise<void> {
    const who = this.identities.get(p.author)
    if (!who) throw new Error('unknown author')
    for (let attempt = 0; ; attempt++) {
      const epoch = s.ring.length, data = c.sealEvent(this.key(s, epoch), who, s.id, epoch, { id: p.id, ts: p.ts, body: this.close(s, p.body, p.author) }), ping = this.whom(s, p.body, p.author)
      try { await this.relay.request('append', { space: s.id, epoch, data, ...(ping.length ? { ping } : {}) }); return } catch (e) {
        if ((e as Error).message !== 'stale epoch' || attempt >= 5) throw e
        await new Promise((r) => setTimeout(r, 200 * (attempt + 1)))
      }
    }
  }
  /** Who should hear about it even with the app closed: whoever is called, asked or answered. The relay reads these names, not the message. */
  private whom(s: Space, b: Body, author: string): string[] {
    const st = s.state
    if ((b.type !== 'message.send' && b.type !== 'poll.create') || st.channels[b.channel]?.agents || (b.type === 'message.send' && b.side)) return []
    const list = st.kind === 'dm' ? st.peers : b.type === 'poll.create' ? eligibleVoters(st, { rule: b.approval ? st.settings.approvals : st.settings.polls, channel: b.channel }, author) : [...b.mentions, ...(b.replyTo ? [st.index.get(b.replyTo)?.author ?? ''] : [])]
    return [...new Set(list)].filter((u) => u !== this.me.id && st.members[u]?.active && (st.kind === 'dm' || reads(st, u, b.channel))).slice(0, 200)
  }
  /** What is written in a locked channel leaves this computer with a second lock, for its readers only. */
  private close(s: Space, body: Body, author: string): Body {
    const channel = privateTo(s.state, body), room = channel ? s.state.channels[channel] : undefined
    if (!channel || !room?.access) return body
    const ring = s.rooms.get(channel)
    if (levelIn(s.state, this.me.id, channel) !== 'write') throw new Error('not allowed')
    if (ring?.length !== room.n) throw new Error('the keys of this channel are on their way. Try again when one of the admins is online')
    return { type: 'sealed', channel, n: room.n, data: c.sealRoom(ring[room.n - 1], s.id, channel, room.n, author, body) }
  }
  private async put(spaceId: string, plain: Body, author: string): Promise<string> {
    const s = this.space(spaceId), who = this.identities.get(author)
    if (!who) throw new Error('unknown author')
    const p: Pending = { id: c.newId(), ts: Date.now(), author, body: plain }
    if (s.local) {
      const epoch = s.ring.length
      this.receive(s, [{ seq: s.seq + 1, epoch, data: c.sealEvent(this.key(s, epoch), who, s.id, epoch, { id: p.id, ts: p.ts, body: this.close(s, plain, author) }) }], true)
    } else {
      try { await this.append(s, p) } catch (e) {
        // Nobody knows whether it arrived. It goes out again with the same id, so it cannot appear twice.
        if (!LOST.test((e as Error).message) || !this.queue(s, plain, author)) throw e
        return s.pending.at(-1)!.id
      }
      await s.busy
    }
    const why = this.dropped.get(p.id)
    if (why) { this.dropped.delete(p.id); throw new Error(why) }
    return p.id
  }
  cast(spaceId: string, live: Live, author: string = this.me.id): void {
    const s = this.spaces.get(spaceId)
    const who = this.identities.get(author)
    if (!s || !who) return
    if (this.relay.status !== 'online') return
    try {
      const epoch = s.ring.length
      void this.relay.request('cast', { space: s.id, epoch, data: c.sealEvent(this.key(s, epoch), who, s.id, epoch, { ts: Date.now(), live: this.hush(live, author) }, 'live') }).catch(() => {})
    } catch { /* key change in progress */ }
  }

  // --- spaces --------------------------------------------------------------

  private async create(kind: 'team' | 'dm', name: string, peer?: { id: string; boxKey: string }, plan?: SpacePlan): Promise<string> {
    const id = c.newId()
    const ring = [c.newKey()]
    const sealed: Record<string, string> = { [this.me.id]: c.seal(this.me.boxKey, JSON.stringify(ring), ringContext(id, 1)) }
    if (peer) sealed[peer.id] = c.seal(peer.boxKey, JSON.stringify(ring), ringContext(id, 1))
    const body = bodySchema.parse({ type: 'space.create', kind, name, peers: peer ? [this.me.id, peer.id] : [] })
    const data = c.sealEvent(ring[0], this.me, id, 1, { id: c.newId(), ts: Date.now(), body })
    this.making.add(id)
    try {
      if (this.relay.status !== 'online') {
        if (kind === 'dm') throw new Error('you are offline')
        this.data.spaces[id] = { keys: ring, read: {}, local: true }; this.vault.save()
        const s = this.addSpace(id, ring); this.receive(s, [{ seq: 1, epoch: 1, data }], true); this.emit('space', s)
      } else {
      await this.relay.request('create', { space: id, sealed, equals: kind === 'dm', data })
      const s = this.takeKeys({ space: id, epoch: 1, head: 1, sealed: null }, ring)!
      await this.sync(s)
      }
      await this.join(id)
      for (const x of plan?.channels ?? [{ name: kind === 'dm' ? 'direct' : 'general', topic: '' }]) await this.publish(id, { type: 'channel.create', name: x.name, topic: x.topic })
      if (kind === 'team' && plan?.settings?.features?.backstage !== false) await this.publish(id, { type: 'channel.create', ...(plan?.backstage ?? backstage()), agents: true })
      if (plan?.settings || plan?.avatar) await this.publish(id, { type: 'space.update', ...(plan.avatar ? { avatar: plan.avatar } : {}), ...(plan.settings ? { settings: plan.settings } : {}) })
    } finally { this.making.delete(id) }
    // The connection came back while it was being built.
    if (this.spaces.get(id)?.local && this.relay.status === 'online') void this.adopt(this.space(id)).catch(() => {})
    return id
  }
  createSpace(name: string, plan?: SpacePlan): Promise<string> { return this.create('team', name, undefined, plan) }
  async startDirect(user: string): Promise<string> {
    if (user === this.me.id) throw new Error('that is your own code')
    const known = [...this.spaces.values()].find((s) => s.state.kind === 'dm' && s.state.peers.includes(user))
    if (known) return known.id
    const found = await this.relay.request<{ boxKey: string; sig: string }>('lookup', { user: idSchema.parse(user) })
    if (!c.checkBoxKey(user, found.boxKey, found.sig)) throw new Error('the relay returned a key that does not belong to this person')
    return this.create('dm', 'direct', { id: user, boxKey: found.boxKey })
  }
  /** Introduces you in a space. For a direct chat this is what "accept" does. */
  async join(id: string): Promise<void> { await this.publish(id, { type: 'member.join', name: this.data.name, avatar: this.data.avatar, boxKey: this.me.boxKey }) }

  async createInvite(id: string, hours: number, uses: number, open = false): Promise<string> {
    const s = this.space(id)
    if (s.local) throw new Error(this.data.cloud === false ? 'this Space is only on your computer. Switch the cloud on to invite people' : 'you are offline')
    const invite = c.newId(), secret = c.newKey()
    const { proof, key } = c.inviteKeys(secret)
    const epoch = s.ring.length
    this.key(s, epoch)
    await this.relay.request('invite', { space: id, epoch, invite, proof, hours, uses, ...(open ? { open } : {}), keys: c.encrypt(key, JSON.stringify(s.ring), ringContext(id, epoch)) })
    return `${this.relay.httpUrl}/join#${invite}.${secret}`
  }
  get contactLink(): string { return `${this.relay.httpUrl}/add#${this.me.id}` }

  /** Accepts https links, airflow:// links and bare contact codes. */
  async openLink(link: string): Promise<string> {
    const text = link.trim()
    const m = text.match(/^(?:airflow:\/\/(join|add)\/([^/]+)\/|https?:\/\/([^/]+)\/(join|add)\/?#)([A-Za-z0-9_.-]+)$/)
    if (!m) { if (idSchema.safeParse(text).success) return this.startDirect(text); throw new Error('this does not look like an Airflow link') }
    const kind = m[1] ?? m[4], host = m[2] ?? m[3], payload = m[5]
    if (host !== new URL(this.relay.httpUrl).host) throw new Error(t('this link belongs to another relay ({host})', { host }))
    if (this.data.cloud !== false) await this.relay.online()
    if (kind === 'add') return this.startDirect(payload)
    const [invite, secret] = payload.split('.')
    const { proof, key } = c.inviteKeys(secret ?? '')
    const r = await this.relay.request<SpaceInfo & { keys: string }>('join', { invite, proof })
    if (!this.spaces.has(r.space)) {
      const ring = JSON.parse(c.text(c.decrypt(key, r.keys, ringContext(r.space, r.epoch)))) as string[]
      const s = this.takeKeys(r, ring)
      if (!s) throw new Error('the invite does not match this space')
      await this.relay.request('seal', { space: r.space, epoch: r.epoch, sealed: c.seal(this.me.boxKey, JSON.stringify(ring), ringContext(r.space, r.epoch)) })
      await this.sync(s)
    }
    if (!this.space(r.space).state.members[this.me.id]?.active) await this.join(r.space)
    return r.space
  }
  /** Asks a friend into a Space: a link for one person, sent where the two of you already talk. */
  async inviteFriend(id: string, direct: string): Promise<void> {
    const d = this.space(direct).state, peer = d.peers.find((p) => p !== this.me.id), room = Object.keys(d.channels)[0]
    if (d.kind !== 'dm' || !peer || !d.members[peer]?.active || !room) throw new Error('you two are not friends yet')
    if (this.space(id).state.members[peer]?.active) throw new Error('already in this Space')
    const link = await this.createInvite(id, 168, 1)
    await this.publish(direct, { type: 'message.send', channel: room, text: `${t('Come and join me in {name}', { name: this.space(id).state.name })} ${link}`, replyTo: null, mentions: [], files: [] })
  }
  /** Fresh key for the current members. */
  async rotate(id: string): Promise<void> {
    const s = this.space(id)
    const epoch = s.ring.length + 1
    const ring = [...s.ring, c.newKey()]
    await this.publish(id, { type: 'key.rotate', epoch, keyHash: c.keyHash(ring[epoch - 1]) })
    const sealed: Record<string, string> = {}
    for (const m of activeMembers(s.state)) sealed[m.id] = c.seal(m.boxKey, JSON.stringify(ring), ringContext(id, epoch))
    await this.relay.request('rotate', { space: id, epoch, sealed })
  }
  async removeMember(id: string, user: string): Promise<void> {
    await this.publish(id, { type: 'member.remove', user })
    if (this.space(id).state.settings.open) await this.relay.request('kick', { space: id, user }); else await this.rotate(id)
  }
  async setRole(id: string, user: string, role: 'admin' | 'moderator' | 'member' | 'guest'): Promise<void> {
    const was = this.space(id).state.members[user]?.role
    await this.publish(id, { type: 'member.role', user, role })
    // The relay only needs to know who may change the keys.
    if ((was === 'admin') !== (role === 'admin')) await this.relay.request('admin', { space: id, user, admin: role === 'admin' })
  }
  async leave(id: string): Promise<void> {
    const s = this.space(id)
    if (s.local) { this.forget(id); await this.ensureHome().catch(() => {}); return }
    if (s.state.kind === 'team' && s.state.owner === this.me.id) { await this.relay.request('destroy', { space: id }); if (this.spaces.has(id)) this.forget(id); await this.ensureHome().catch(() => {}); return }
    if (s.state.members[this.me.id]?.active) await this.publish(id, { type: 'member.leave' })
    await this.relay.request('leave', { space: id })
    this.forget(id)
  }
  /** What was seen behind the bell, for all the devices of this person. */
  noteBell(marks: Partial<BellMarks>): void {
    this.data.bell = joinMarks(this.data.bell ?? noMarks(), marks); this.vault.save()
    this.store('bell', this.data.bell, 400)
  }
  private telling = new Map<string, NodeJS.Timeout>()
  /** Where the Space wants it, whoever wrote finds out that it was read. A moment later, so that ten messages in a row are one answer. */
  private tellRead(id: string, channel: string): void {
    const key = id + channel
    if (!this.space(id).state.settings.receipts || this.telling.has(key)) return
    this.telling.set(key, setTimeout(() => {
      this.telling.delete(key)
      const s = this.spaces.get(id)?.state, last = s?.messages.findLast((m) => m.channel === channel && !m.side && !m.deleted && m.author !== this.me.id && !!s.members[m.author])
      if (s?.settings.receipts && last && last.seq > Math.max(s.receiptsFrom, s.receipts[channel]?.[this.me.id]?.at(-1)?.seq ?? 0)) void this.publish(id, { type: 'message.read', target: last.id }).catch(() => { /* another device said it first */ })
    }, 1500))
  }
  /** `seen`: the messages were on the screen, and not only marked in a list. */
  markRead(id: string, channel: string, seen = false): void {
    if (seen) this.tellRead(id, channel)
    const k = this.data.spaces[id]
    if (!k || k.read[channel] === this.space(id).state.seq) return
    k.read[channel] = this.space(id).state.seq
    this.vault.save()
    this.store('read', Object.fromEntries(Object.entries(this.data.spaces).filter(([, v]) => !v.local && !v.pending?.length).map(([i, v]) => [i, v.read])), 400)
  }
  async updateProfile(name: string, avatar: string | null): Promise<void> {
    Object.assign(this.data, { name, avatar, profileAt: Date.now() })
    this.vault.save()
    this.keepProfile()
    for (const s of this.spaces.values()) if (s.state.members[this.me.id]?.active) await this.publish(s.id, { type: 'member.update', name, avatar })
    this.emit('local')
  }

  /** The order of the Spaces belongs to a person, not to the Spaces. It follows them on their devices. */
  orderSpaces(ids: string[]): void {
    Object.assign(this.data, { order: ids, orderAt: Date.now() }); this.vault.save()
    this.store('order', { ids, at: this.data.orderAt }); this.emit('local')
  }
  /** Whether friends see that you are around. Hidden on one device means hidden on all of them. */
  showPresence(on: boolean): void {
    Object.assign(this.data, { presence: on, presenceAt: Date.now() }); this.vault.save()
    this.store('presence', { on, at: this.data.presenceAt }, 0)
  }
  /** So that a new device knows who you are before it has read anything. */
  keepProfile(): void { this.store('profile', { name: this.data.name, avatar: this.data.avatar, at: (this.data.profileAt ??= Date.now()) }, 0) }

  // --- files ---------------------------------------------------------------

  async upload(spaceId: string, name: string, mime: string, data: Uint8Array): Promise<FileRef> {
    if (data.length > 26_214_400) throw new Error('files can be up to 25 MB')
    const blob = c.newId(), key = c.newKey()
    const s = this.space(spaceId), locked = c.encryptBytes(c.unb64(key), data, `airflow/file/v1|${blob}`)
    const later = async (): Promise<void> => { await this.shelf.putFile(blob, locked); const k = this.data.spaces[spaceId]; k.files = [...(k.files ?? []), blob]; this.vault.save() }
    if (s.local || this.relay.status !== 'online') await later()
    else await this.relay.putBlob(spaceId, blob, locked).catch((e: Error) => { if (this.relay.status === 'online') throw e; return later() })
    return { blob, key, name: name.replace(/[/\\\0]/g, '_').slice(-200), mime, size: data.length, hash: c.sha256(data) }
  }
  async download(f: FileRef): Promise<Uint8Array> {
    const plain = c.decrypt(c.unb64(f.key), (await this.shelf.getFile(f.blob)) ?? (await this.relay.getBlob(f.blob)), `airflow/file/v1|${f.blob}`)
    if (c.sha256(plain) !== f.hash) throw new Error('file does not match its fingerprint')
    return plain
  }

  // --- your harnesses ------------------------------------------------------

  createHarness(name: string, kind: string, dir: string | null, strict = false, start: Pick<LocalHarness, 'brief' | 'session' | 'alwaysOn'> = {}): LocalHarness {
    const seed = c.newKey()
    const who = c.identity(seed)
    const h: LocalHarness = { id: who.id, seed, token: 'af_' + c.newKey(), name, kind, dir, cursors: {}, connectedAt: null, strict, ...start }
    this.identities.set(h.id, who)
    this.data.harnesses.push(h)
    this.vault.save()
    this.emit('local')
    return h
  }
  harness(id: string): LocalHarness { const h = this.data.harnesses.find((x) => x.id === id); if (!h) throw new Error('unknown harness'); return h }
  async attach(spaceId: string, id: string, config: HarnessConfig): Promise<void> {
    const h = this.harness(id)
    const there = this.space(spaceId).state.harnesses[id]
    await this.publish(spaceId, { type: there?.active ? 'harness.update' : 'harness.add', harness: id, config })
    // It starts from now: old messages are context, not instructions.
    if (!there?.active) h.cursors[spaceId] = this.space(spaceId).state.seq
    this.vault.save()
    this.emit('local')
  }
  async deleteHarness(id: string): Promise<void> {
    for (const s of this.spaces.values()) if (s.state.harnesses[id]?.active) await this.publish(s.id, { type: 'harness.remove', harness: id })
    this.data.harnesses = this.data.harnesses.filter((h) => h.id !== id)
    for (const s of this.data.secrets ?? []) s.agents = s.agents.filter((x) => x !== id)
    this.identities.delete(id)
    this.vault.save()
    this.emit('local')
  }
  /** Spaces and rooms this harness is allowed in. */
  homes(id: string): { space: Space; channels: string[] }[] {
    return [...this.spaces.values()].flatMap((space) => {
      const h = space.state.harnesses[id]
      if (!h?.active) return []
      return [{ space, channels: Object.values(space.state.channels).filter((ch) => !ch.archived && inChannel(space.state, h, ch.id)).map((ch) => ch.id) }]
    })
  }
}
