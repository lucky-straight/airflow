// What each of your harnesses is doing: state, working tree, usage. Shared with a Space only if you chose to.
import { open, readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import type { HarnessLive, Step, Usage, Work } from '../shared/events.ts'
import type { Engine } from './engine.ts'
import { secret } from './policy.ts'
import { codexSession, readCodex, readRecord, recorded, type Mark, type Reading } from './records.ts'
import { git, Tree, type Hand } from './tree.ts'
import type { LocalHarness } from './keep.ts'

const OFFLINE_AFTER = 15 * 60_000
const TELL_EVERY = 500
/** How long people go on seeing that an agent waits for the others, when nobody works on it any more, and at most. */
const PATIENCE = 180_000, GIVE_UP = 1_800_000
/** Nobody works there, so its files are looked at less often. */
const CALM = 20_000
/** `owner/name` of a GitHub address, in any of the ways git writes it. */
export const repoOf = (url: string): string | null => url.trim().match(/^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/git@|git@)github\.com[/:]([A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/)?.[1] ?? null

interface Runtime {
  /** Everything since the last message it sent, and how the files looked when the job began. */
  trace: Step[]; before: Map<string, string>; touched: Set<string>
  /** Files it changed and that are still changed, every file its tools ever named, and whether it ran a command in this job. */
  own: Set<string>; hands: Set<string>; ran: boolean
  /** How far its own record was read. */
  mark: Mark | null; readAt: number; log: string | null; logAt: number
  halted: boolean; session: string | null; replaced: Set<string>; repoAt: number; treeAt: number; /** The last time it had something to do. */ busyAt: number
  /** People who still wait for its answer, by channel. `asked`: when it last wrote to other agents about it, and `on` is who. */
  owes: Map<string, { since: number; said: boolean; asked: number; on: string[] }>
  /** It made room in its memory, and nobody was told yet. */ fresh: boolean
  live: HarnessLive; seen: number; waits: number; asks: number; sent: string; sentAt: number; toldAt: number; telling?: NodeJS.Timeout; transcript: { path: string; offset: number; lastId: string; last: number } | null
}
const sign = (f: HarnessLive['files'][number]): string => `${f.status} ${f.add} ${f.del}`

export class Monitor {
  private engine: Engine
  /** Agents of other people, as they said last. */
  private others = new Map<string, { live: HarnessLive; at: number }>()
  private map = new Map<string, Runtime>()
  private timer: NodeJS.Timeout
  private quick: NodeJS.Timeout
  private reading = false
  private trees = new Map<string, Tree>()
  private roots = new Map<string, { root: string | null; at: number }>()
  private looking = new Map<string, Promise<void>>()
  private busy = false
  private stopped = false

  constructor(engine: Engine) {
    this.engine = engine
    engine.on('live', (_space, author, l) => { if (l.type === 'harness') this.others.set(author, { live: l, at: Date.now() }) })
    this.timer = setInterval(() => void this.tick(), 4000)
    this.quick = setInterval(() => void this.follow(), 1200)
  }
  stop(): void { this.stopped = true; clearInterval(this.timer); clearInterval(this.quick); for (const r of this.map.values()) clearTimeout(r.telling); for (const t of this.trees.values()) t.close() }
  /** It works somewhere else now, so nothing of the old folder is its own. */
  moved(id: string): void { const r = this.rt(id); r.own.clear(); r.hands.clear(); r.before.clear(); r.live.files = []; r.live.branch = null; r.live.usage = null; r.mark = null; r.log = null; r.transcript = null; r.repoAt = 0; r.treeAt = 0; this.engine.harness(id).own = []; void this.tick() }

  private rt(id: string): Runtime {
    let r = this.map.get(id)
    if (!r) {
      r = { live: { type: 'harness', harness: id, state: 'offline', text: '', channel: null, branch: null, files: [], usage: null, steps: [], since: null }, trace: [], before: new Map(), touched: new Set(), own: new Set(this.engine.data.harnesses.find((h) => h.id === id)?.own), hands: new Set(), ran: false, mark: null, readAt: 0, log: null, logAt: 0, halted: false, session: null, replaced: new Set(), repoAt: 0, treeAt: 0, busyAt: Date.now(), seen: 0, waits: 0, asks: 0, owes: new Map(), fresh: false, sent: '', sentAt: 0, toldAt: 0, transcript: null }
      this.map.set(id, r)
    }
    return r
  }
  snapshot(id: string): HarnessLive { return this.rt(id).live }
  /** What we know of any agent, ours or not. */
  whereabouts(id: string): HarnessLive | null { if (this.engine.data.harnesses.some((h) => h.id === id)) return this.rt(id).live; const o = this.others.get(id); return o && Date.now() - o.at < 60_000 ? o.live : null }
  /** Here, and going to read what is written to it. */
  awake(id: string): boolean { return ['listening', 'working', 'waiting'].includes(this.whereabouts(id)?.state ?? 'offline') }
  /** Since when it has had nothing to do, whether it listens or not. Null while it works or waits for a decision. */
  free(id: string): number | null { const r = this.rt(id); return r.live.state === 'working' || r.live.state === 'waiting' || r.owes.size ? null : r.busyAt }
  /** Its program was closed, and we know it for sure. */
  gone(id: string): void { const r = this.rt(id); if (!r.waits && !r.asks) { r.seen = Math.min(r.seen, Date.now() - OFFLINE_AFTER); this.set(id, { state: 'offline', text: '' }) } }
  /** When it last talked to us since the app was opened. Zero if it never did. */
  seen(id: string): number { return this.rt(id).seen }
  touch(id: string): void {
    const r = this.rt(id)
    const wasOffline = r.live.state === 'offline'
    r.seen = Date.now()
    if (wasOffline) { r.busyAt = Date.now(); r.live.state = 'idle'; this.flush(id); void this.tick() }
  }
  /** A job begins: from here on, what it does is remembered for its answer. */
  begin(id: string, channel: string, side: string | null = null): void {
    const r = this.rt(id)
    r.treeAt = 0; r.halted = false; r.ran = false; r.trace = []; r.touched.clear(); r.before = new Map(r.live.files.map((f) => [f.path, sign(f)])); r.live.steps = []
    this.set(id, { state: 'working', text: '', channel, side }, Date.now())
  }
  /** Somebody waits for an answer in this channel. It stays so while the agent asks its colleagues, or does something else first. */
  owe(id: string, channel: string): void { const { owes } = this.rt(id); owes.set(channel, { since: owes.get(channel)?.since ?? Date.now(), said: false, asked: 0, on: [] }) }
  /** It wrote to the people of a channel, or to other agents. Whoever asks its colleagues is not done yet, also after an "on it". */
  spoke(id: string, to: string | { agents: string[] }): void {
    const owes = this.rt(id).owes
    if (typeof to === 'string') { const o = owes.get(to); if (o) { o.said = true; o.asked = 0 } } else for (const o of owes.values()) { o.said = false; o.asked = Date.now(); o.on = to.agents }
  }
  /** It comes back to listen: only what it asked other agents about is still open. */
  rest(id: string): void { const { owes } = this.rt(id); for (const [c, o] of owes) if (o.said || !o.asked) owes.delete(c) }
  /** The turn is over. A call of ours that is still open somewhere means that it listens. */
  idle(id: string): void { this.set(id, { state: this.rt(id).waits ? 'listening' : 'idle', text: '' }) }
  /** Nobody waits forever: an answer that does not come is forgotten once the others have stopped working on it. */
  private forgive(id: string): void {
    const r = this.rt(id), now = Date.now()
    if (r.live.state === 'working' || r.live.state === 'waiting') return
    for (const [c, o] of r.owes) { const quiet = now - Math.max(o.asked, r.busyAt); if (o.asked ? now - o.asked > GIVE_UP || (quiet > PATIENCE && !o.on.some((x) => ['working', 'waiting'].includes(this.whereabouts(x)?.state ?? 'offline'))) : quiet > 60_000) r.owes.delete(c) }
  }
  step(id: string, s: Step, path?: string): void {
    const r = this.rt(id)
    r.live.since ??= Date.now()
    if (path) { r.touched.add(path); r.hands.add(path) }
    if (s.kind === 'run') r.ran = true
    const last = r.trace.at(-1)
    if (last?.label !== s.label) { r.trace = [...r.trace, s].slice(-40); r.live.steps = [...r.live.steps, s].slice(-40) }
    this.set(id, { state: 'working', text: s.label })
  }
  /** What was done since the last answer. The next one starts from a clean sheet. */
  async takeWork(id: string): Promise<Work | undefined> {
    const h = this.engine.harness(id), r = this.rt(id)
    // Git usually answers in a few milliseconds. In a huge repository the last look is good enough: nobody waits for this.
    if (h.dir) await Promise.race([this.readTree(h).catch(() => {}), new Promise((ok) => setTimeout(ok, 150))])
    const files = r.live.files.filter((f) => r.before.get(f.path) !== sign(f) || [...r.touched].some((p) => p.replaceAll('\\', '/').endsWith('/' + f.path))).slice(0, 50)
    const w = { steps: r.trace.map((s) => ({ ...s })), files, ms: r.live.since ? Math.max(0, Date.now() - r.live.since) : 0 }
    r.trace = []; r.touched.clear(); r.before = new Map(r.live.files.map((f) => [f.path, sign(f)]))
    return w.steps.length || w.files.length ? w : undefined
  }
  halt(id: string): void { const r = this.rt(id); r.halted = true; r.owes.clear(); this.set(id, { text: '' }) }
  halted(id: string): boolean { return this.rt(id).halted }
  /** Notes which session is talking. False when another one took its place. */
  session(id: string, session: unknown): boolean {
    const r = this.rt(id)
    if (typeof session !== 'string') return true
    if (r.replaced.has(session)) return false
    r.session = session
    return true
  }
  /** A new session takes over: the old one is told to stop as soon as it talks to us. */
  replace(id: string): void {
    const r = this.rt(id)
    if (r.session) r.replaced.add(r.session)
    r.session = null; r.owes.clear()
    this.engine.emit('replaced', id)
  }
  /** The program hung up while it was listening. If it does not come back soon, it was closed. */
  left(id: string): void { this.rt(id).seen = Date.now() - OFFLINE_AFTER + 45_000 }
  set(id: string, patch: Partial<Pick<HarnessLive, 'state' | 'text' | 'channel' | 'side'>>, since?: number): void {
    const r = this.rt(id)
    if (patch.text !== undefined) patch.text = patch.text.slice(0, 300)
    if ([r.live.state, patch.state].some((x) => x === 'working' || x === 'waiting')) r.busyAt = Date.now()
    Object.assign(r.live, patch)
    if (patch.state === 'offline') r.owes.clear()
    if (since) r.live.since = since; else if (patch.state && patch.state !== 'working' && patch.state !== 'waiting') { r.live.since = null; r.live.steps = [] }
    this.flush(id)
  }
  /** Marks the harness as listening (or waiting for a decision) while a call is parked here. */
  async during<T>(id: string, kind: 'waits' | 'asks', work: () => Promise<T>): Promise<T> {
    const r = this.rt(id)
    const before = r.live.state
    r[kind]++
    this.set(id, kind === 'waits' ? { state: 'listening', text: '' } : { state: 'waiting' })
    try { return await work() } finally {
      r[kind]--
      r.seen = Date.now()
      if (!r.waits && !r.asks) this.set(id, { state: kind === 'asks' && before === 'working' ? 'working' : 'idle' })
    }
  }
  usage(id: string, u: Partial<Usage>): void {
    const r = this.rt(id), had = r.live.usage?.context
    // Whatever program it is, this much of its memory is freed only when it is summed up or started over.
    if (typeof had === 'number' && typeof u.context === 'number' && had >= 50 && u.context <= had / 2) r.fresh = true
    r.live.usage = { tokens: 0, model: null, context: null, limits: [], ...r.live.usage, ...u }
    this.flush(id)
  }
  /** Whether it has forgotten the details of what came before. Told once. */
  startsFresh(id: string): boolean { const r = this.rt(id), was = r.fresh; r.fresh = false; return was }
  private flush(id: string): void {
    const r = this.rt(id)
    r.live.owes = r.owes.size ? [...r.owes].slice(-10).map(([channel, o]) => ({ channel, since: o.since })) : undefined
    const text = JSON.stringify(r.live)
    if (text === r.sent && Date.now() - r.sentAt < 20_000) return
    r.sent = text; r.sentAt = Date.now()
    for (const { space } of this.engine.homes(id)) this.engine.emit('live', space.id, id, structuredClone(r.live))
    // Your own window follows every step. The others get them together: a team that works fast must not use up the messages that the relay lets through.
    if (this.stopped) return
    r.telling ??= setTimeout(() => { r.telling = undefined; r.toldAt = Date.now(); this.tell(id) }, Math.max(0, r.toldAt + TELL_EVERY - Date.now())).unref()
  }
  private tell(id: string): void {
    const r = this.rt(id)
    // What happens in a channel that is not for everybody is not told to everybody.
    const homes = this.engine.homes(id), hush = homes.some(({ space }) => [r.live.channel, r.live.side, ...r.owes.keys()].some((c) => space.state.channels[c ?? '']?.access))
    for (const { space } of homes) {
      const cfg = space.state.harnesses[id].config
      this.engine.cast(space.id, {
        // Your own window shows all of it. The others get the last few steps.
        ...r.live, steps: r.live.steps.slice(-8),
        ...(cfg.shareActivity && !hush ? {} : { text: '', branch: null, files: [], steps: [] }),
        usage: cfg.shareUsage ? r.live.usage : null
      }, id)
    }
  }

  private async tick(): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      const looked = new Set<string>()
      for (const h of this.engine.data.harnesses) {
        const r = this.rt(h.id)
        if (h.dir && Date.now() - r.repoAt > 60_000) { r.repoAt = Date.now(); await this.readRepo(h) }
        if (r.live.state === 'offline') continue
        if (!r.waits && !r.asks && Date.now() - r.seen > OFFLINE_AFTER) { this.set(h.id, { state: 'offline', text: '' }); continue }
        // A repository that is slow to read is read less often, so that the agent working in it keeps the disk for itself.
        // Those in the same repository were all looked at with the first one.
        const root = h.dir ? this.roots.get(h.dir)?.root : null
        if (h.dir && Date.now() >= r.treeAt && !(root && looked.has(root))) { const from = Date.now(); await this.readTree(h).catch(() => { r.live.branch = null; r.live.files = [] }); r.treeAt = Date.now() + Math.max(r.live.state === 'working' ? 0 : CALM, Math.min(60_000, (Date.now() - from) * 20)); const now = this.roots.get(h.dir)?.root; if (now) looked.add(now) }
        this.forgive(h.id); this.flush(h.id)
      }
    } finally { this.busy = false }
  }
  /** The Space sees which repository an agent is on, if its owner shares what it does. */
  private async readRepo(h: LocalHarness): Promise<void> {
    const repo = repoOf(await git(h.dir!, 'remote', 'get-url', 'origin').catch(() => ''))
    if (h.repo !== repo) { h.repo = repo; this.engine.vault.save(); this.engine.emit('local') }
    if (this.engine.relay.status !== 'online') return
    for (const { space } of this.engine.homes(h.id)) {
      const there = space.state.harnesses[h.id], shown = there.config.shareActivity ? repo : null
      if (there.repo !== shown) await this.engine.publish(space.id, { type: 'harness.repo', repo: shown }, h.id).catch(() => {})
    }
  }
  /** Agents that work in the same repository are looked at together: that is how we know who changed what. */
  private async readTree(h: LocalHarness): Promise<void> {
    const root = await this.root(h)
    if (!root) { const r = this.rt(h.id); r.live.branch = null; r.live.files = []; return }
    const tree = this.trees.get(root) ?? new Tree(root); this.trees.set(root, tree)
    const before = this.looking.get(root) ?? Promise.resolve()
    const work = before.then(async () => {
      const here = this.engine.data.harnesses.filter((x) => this.roots.get(x.dir ?? '')?.root === root)
      await tree.look(here.map((x): Hand => { const r = this.rt(x.id); return { id: x.id, own: r.own, touched: r.hands, working: r.live.state === 'working', loose: r.ran || !(x.kind === 'claude-code' || recorded(x.kind)) } }))
      for (const x of here) {
        const r = this.rt(x.id)
        r.live.branch = tree.branch; r.live.files = await tree.files(r.own)
        const own = [...r.own].slice(0, 300)
        if (own.join('\n') !== (x.own ?? []).join('\n')) { x.own = own; this.engine.vault.save() }
      }
    })
    this.looking.set(root, work.catch(() => {}))
    await work
  }
  private async root(h: LocalHarness): Promise<string | null> {
    if (!h.dir) return null
    const known = this.roots.get(h.dir)
    if (known && Date.now() - known.at < 60_000) return known.root
    const root = (await git(h.dir, 'rev-parse', '--show-toplevel').catch(() => '')).trim() || null
    this.roots.set(h.dir, { root, at: Date.now() })
    return root
  }
  /** A changed file as it is now, to look at it. Like the patch, it never leaves this machine. */
  async peek(id: string, path: string): Promise<string> {
    const h = this.engine.harness(id)
    if (!h.dir) throw new Error('it has no project folder')
    const root = await realpath(await this.root(h) ?? h.dir), file = await realpath(join(root, path)).catch(() => { throw new Error('that file is not there any more') })
    if (!file.startsWith(root + sep) || secret(file)) throw new Error('that file may hold secrets, so I will not open it')
    if ((await stat(file)).size > 3_000_000) throw new Error('that file is too big to show here')
    return readFile(file, 'utf8')
  }
  /** The patch of one changed file. Only for your own harnesses, it never leaves this machine. */
  async diff(id: string, path: string): Promise<string> {
    const root = await this.root(this.engine.harness(id)), tree = root && this.trees.get(root)
    if (!tree || !this.rt(id).live.files.some((f) => f.path === path)) throw new Error('this file has no changes')
    return tree.patch(path)
  }
  /** Where a changed file is on this computer. */
  async place(id: string, path: string): Promise<string> { const h = this.engine.harness(id); return join(await this.root(h) ?? h.dir ?? '', path) }

  /** Claude Code hooks tell us where the session transcript is: count the tokens of the new lines. */
  async readTranscript(id: string, path: string): Promise<void> {
    if (!resolve(path).startsWith(join(homedir(), '.claude')) || !path.endsWith('.jsonl')) return
    const r = this.rt(id)
    if (r.transcript?.path !== path) r.transcript = { path, offset: 0, lastId: '', last: 0 }
    const t = r.transcript
    const size = (await stat(path).catch(() => null))?.size ?? 0
    if (size <= t.offset) return
    const f = await open(path)
    try {
      const buf = Buffer.alloc(Math.min(size - t.offset, 64 * 1024 * 1024))
      await f.read(buf, 0, buf.length, t.offset)
      const end = buf.lastIndexOf(10) + 1
      t.offset += end
      let tokens = r.live.usage?.tokens ?? 0
      for (const line of buf.subarray(0, end).toString().split('\n')) {
        if (!line.includes('"usage"')) continue
        try {
          const m = (JSON.parse(line) as { message?: { id?: string; usage?: Record<string, number> } }).message
          if (!m?.usage || !m.id) continue
          const n = (m.usage.input_tokens ?? 0) + (m.usage.cache_creation_input_tokens ?? 0) + (m.usage.output_tokens ?? 0)
          // One reply is written on several lines with the same id and the same counters.
          tokens += m.id === t.lastId ? n - t.last : n
          t.lastId = m.id; t.last = n
        } catch { /* not a message */ }
      }
      this.usage(id, { tokens })
    } finally { await f.close() }
  }
  /** Agents without hooks keep a record of what they do. Reading it is how people can watch them work. */
  private async follow(): Promise<void> {
    if (this.reading) return
    this.reading = true
    try {
      for (const h of this.engine.data.harnesses) {
        const r = this.rt(h.id)
        if (!recorded(h.kind) || r.live.state === 'offline' || (r.live.state !== 'working' && Date.now() - r.readAt < 10_000)) continue
        r.readAt = Date.now()
        const got = await this.record(h, r).catch(() => null)
        if (!got) continue
        r.mark = got.mark
        if (got.usage) this.usage(h.id, got.usage)
        if (r.live.state === 'working') for (const { path, ...s } of got.did) this.step(h.id, s, path)
      }
    } finally { this.reading = false }
  }
  private async record(h: LocalHarness, r: Runtime): Promise<Reading | null> {
    if (h.kind !== 'codex') return readRecord(h.kind, homedir(), h.dir, r.mark)
    if (!h.dir) return null
    if (!r.log || Date.now() - r.logAt > 30_000) { r.log = codexSession(homedir(), h.dir); r.logAt = Date.now() }
    return r.log ? readCodex(r.log, r.mark) : null
  }
}
