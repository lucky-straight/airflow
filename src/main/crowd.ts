// How many agents this computer runs at once. They open a few at a time, those with nothing to do close when room is needed,
// and when the computer is short of memory nobody new comes in. A closed one opens again when something arrives for it, see agenda.ts.
import { execFile } from 'node:child_process'
import { freemem, totalmem } from 'node:os'
import { promisify } from 'node:util'

const run = promisify(execFile), GB = 1024 ** 3, MIN = 60_000
/** An open agent takes from 60 MB to half a GB, and what it starts can take more. Four GB are for everything else. */
export const seatsFor = (memory: number, cores: number): number => Math.max(3, Math.min(60, cores * 3, Math.floor((memory / GB - 4) * 2)))
/** How long an agent has nothing to do before it may close: normally, when the memory is tight, and when another one waits for its place. */
export const REST = { calm: 30 * MIN, tight: 5 * MIN, wanted: 2 * MIN }

/** 0: all is well. 1: memory is tight. 2: the computer is about to slow down for everybody. */
export async function strain(): Promise<0 | 1 | 2> {
  if (process.platform === 'darwin') try { const n = Number((await run('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], { timeout: 3000 })).stdout); return n >= 4 ? 2 : n >= 2 ? 1 : 0 } catch { return 0 }
  const free = freemem() / totalmem()
  return free < 0.06 ? 2 : free < 0.15 ? 1 : 0
}

interface Proc { pid: number; up: number; age: number; name: string }
/** Seconds, from the way ps writes them: 2-03:04:05. */
const seconds = (s: string): number => { const [d, t] = s.includes('-') ? s.split('-') : ['0', s]; return Number(d) * 86_400 + t.split(':').reduce((n, x) => n * 60 + Number(x), 0) }
/** True when something that the agent started later is still going, like a server or a build. Its own helpers start with it, and do not count. */
export function busyUnder(list: Proc[], root: number): boolean {
  const top = list.find((p) => p.pid === root)
  if (!top) return true
  const down = new Map<number, Proc[]>()
  for (const p of list) down.set(p.up, [...(down.get(p.up) ?? []), p])
  const under = (id: number): Proc[] => (down.get(id) ?? []).flatMap((p) => (p.pid === root ? [] : [p, ...under(p.pid)]))
  // Claude Code keeps a Mac awake with caffeinate, and starts it again every few minutes.
  return under(root).some((p) => p.age < top.age - 120 && !/caffeinate/.test(p.name))
}
/** Not knowing counts as busy: an agent that stays open does less harm than a server that disappears. */
export async function hasWork(pid: number): Promise<boolean> {
  try {
    const { stdout } = process.platform === 'win32'
      ? await run('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $([int]((Get-Date) - $_.CreationDate).TotalSeconds) $($_.Name)" }'], { timeout: 20_000, windowsHide: true, maxBuffer: 8 << 20 })
      : await run('/bin/ps', ['-axo', 'pid=,ppid=,etime=,comm='], { timeout: 5000, maxBuffer: 8 << 20 })
    return busyUnder(stdout.split('\n').flatMap((l) => { const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/); return m ? [{ pid: +m[1], up: +m[2], age: seconds(m[3]), name: m[4] }] : [] }), pid)
  } catch { return true }
}

export interface House {
  seats: number; /** How many may be starting at the same time. */ doors: number
  /** Agents that run in here now. */ inside: () => string[]
  /** How long it has had nothing to do. Null when it has to stay. */ free: (id: string) => number | null
  /** The last check before it closes. */ busy: (id: string) => Promise<boolean>
  close: (id: string) => Promise<void>; strain: () => Promise<0 | 1 | 2>
}
export class Crowd {
  private o: House
  private line: { id: string; go: () => void }[] = []
  private starting = new Set<string>()
  /** Those that were found with something running, and when. They are not asked again at every round. */
  private kept = new Map<string, number>()
  private now: Promise<void> | null = null
  private more = false
  private timer: NodeJS.Timeout
  constructor(o: House, every = 10_000) { this.o = o; this.timer = setInterval(() => void this.look(), every); this.timer.unref() }
  stop(): void { clearInterval(this.timer); for (const x of this.line.splice(0)) x.go() }
  waits(id: string): boolean { return this.line.some((x) => x.id === id) }
  /** Resolves when it is its turn to open, or at once when `signal` says that nobody wants it any more. */
  async turn(id: string, signal: AbortSignal, waiting: () => void): Promise<void> {
    const mine = new Promise<void>((ok) => { const x = { id, go: ok }; this.line.push(x); signal.addEventListener('abort', () => { this.line = this.line.filter((y) => y !== x); ok() }, { once: true }) })
    await this.look()
    if (this.waits(id)) waiting()
    return mine
  }
  /** It is in, or it will not come: the next one can start. */
  settled(id: string): void { if (this.starting.delete(id)) void this.look() }
  private async rest(than: number, most: number): Promise<number> {
    const list = this.o.inside().filter((id) => !this.starting.has(id) && Date.now() - (this.kept.get(id) ?? 0) > 5 * MIN).map((id) => ({ id, ms: this.o.free(id) })).filter((x): x is { id: string; ms: number } => x.ms !== null && x.ms >= than).sort((a, b) => b.ms - a.ms)
    let closed = 0
    for (const { id } of list) {
      if (closed >= most) break
      if (await this.o.busy(id)) { this.kept.set(id, Date.now()); continue }
      // Something may have arrived while we asked.
      if ((this.o.free(id) ?? -1) < than) continue
      this.kept.delete(id); await this.o.close(id); closed++
    }
    return closed
  }
  /** One round at a time. What changes during a round gets another one right after it. */
  look(): Promise<void> {
    this.more = true
    return (this.now ??= (async () => { try { while (this.more) { this.more = false; await this.round() } } finally { this.now = null } })())
  }
  private async round(): Promise<void> {
    if (!this.line.length && !this.o.inside().length) return
    const hard = await this.o.strain()
    await this.rest(hard ? REST.tight : REST.calm, Infinity)
    while (this.line.length) {
      const all = new Set([...this.o.inside(), ...this.starting]).size
      // Under strain they come in one by one, and not at all when it is serious. The first one always can.
      if (this.starting.size >= (hard ? 1 : this.o.doors) || (hard === 2 && all > 0)) break
      if (all >= this.o.seats && !(await this.rest(REST.wanted, 1))) break
      const next = this.line.shift()
      if (!next) break
      this.starting.add(next.id); next.go()
    }
  }
}
