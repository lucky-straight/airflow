// Tells your friends whether you are around. Nothing about it is kept: the relay passes it on to who is connected, locked like a message.
import type { Engine } from './engine.ts'
import type { Live, Presence as State } from '../shared/events.ts'
import { FADES } from '../shared/events.ts'

type Around = Exclude<State, 'offline'>
const RANK: Record<Around, number> = { away: 0, online: 1, working: 2 }

export class Presence {
  /** A person can be on more than one device, and each one speaks for itself. */
  private from = Math.random().toString(36).slice(2, 12)
  private said: Around | null = null
  private heard = new Map<string, number>()
  private timer = setInterval(() => this.tell(), FADES / 3)
  private engine: Engine
  private now: () => Around
  constructor(engine: Engine, now: () => Around) {
    this.engine = engine; this.now = now
    engine.on('status', (s) => { if (s === 'online') this.tell() })
    engine.on('stored', (key) => { if (key === 'presence') this.changed() })
    engine.on('live', (space, author, l) => {
      if (l.type === 'harness') this.look()
      else if (l.type === 'presence' && author !== engine.me.id) {
        const back = Date.now() - (this.heard.get(author) ?? 0) > FADES
        if (l.state === 'offline') this.heard.delete(author); else this.heard.set(author, Date.now())
        // They just arrived and do not know about you yet.
        if (back && l.state !== 'offline' && this.shown) this.cast(space, this.now())
      }
    })
  }
  private get shown(): boolean { return this.engine.data.presence !== false }
  private cast(space: string, state: State): void { this.engine.cast(space, { type: 'presence', state, from: this.from } satisfies Live) }
  private friends(): string[] { return [...this.engine.spaces.values()].filter((s) => s.state.kind === 'dm' && Object.values(s.state.members).filter((m) => m.active).length > 1).map((s) => s.id) }
  /** Good news travels at once. That you left your desk can wait for the next round. */
  look(): void { const now = this.now(); if (this.said && RANK[now] > RANK[this.said]) this.tell() }
  tell(): void {
    if (!this.shown || this.engine.relay.status !== 'online') return
    const state = (this.said = this.now())
    // A few at a time, so that the relay never thinks that somebody is in a hurry.
    this.friends().forEach((id, i) => (i < 20 ? this.cast(id, state) : setTimeout(() => { if (this.said) this.cast(id, state) }, i * 50)))
  }
  leave(): void { if (!this.said) return; this.said = null; for (const id of this.friends()) this.cast(id, 'offline') }
  /** After the person decided whether friends see it. */
  changed(): void { if (this.shown) this.tell(); else this.leave() }
  stop(): void { clearInterval(this.timer); this.leave() }
}
