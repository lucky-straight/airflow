// The small part of node:events that the engine uses.
type Fn = (...a: never[]) => void
export class EventEmitter {
  private all = new Map<string, Set<Fn>>()
  setMaxListeners(): void { /* there is no limit here */ }
  on(name: string, fn: Fn): this { if (!this.all.has(name)) this.all.set(name, new Set()); this.all.get(name)!.add(fn); return this }
  off(name: string, fn: Fn): this { this.all.get(name)?.delete(fn); return this }
  once(name: string, fn: Fn): this { const one = ((...a: never[]) => { this.off(name, one); fn(...a) }) as Fn; return this.on(name, one) }
  emit(name: string, ...a: unknown[]): boolean { const set = this.all.get(name); for (const fn of [...(set ?? [])]) fn(...(a as never[])); return !!set?.size }
}
