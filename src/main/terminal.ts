// Every terminal that the app holds: those that a person opens in the side panel, and those where agents run without a window of their own.
// Only the window of the app can write in them. Agents have no way in, not even in the one they run in.
import { accessSync, chmodSync, constants, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { constants as os, homedir, setPriority } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type { IPty } from 'node-pty'

interface Term { id: string; pty: IPty; at: number
  /** An agent runs in it. Its output is only kept, in a small piece, until somebody looks. */ agent?: { tail: string; watched: boolean; last: number; over: Promise<void> } }
const KEEP = 24, TAIL = 96 * 1024
/** The app's own variables stay in the app. */
const cleanEnv = (env: NodeJS.ProcessEnv): Record<string, string> => Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined && !/^(AIRFLOW_|ELECTRON_|VITE_|NODE_ENV$|npm_)/.test(e[0])))
/** Questions that a program asks to its terminal: where the cursor is, what it can do, its colours. */
const ASKS = /\x1b\[(?:\?)?6n|\x1b\[5n|\x1b\[0?c|\x1b\]1[01];\?(?:\x07|\x1b\\)/g
/** Some agents do not start until their terminal answers. While nobody looks there is no screen to do it, so these are the answers of a plain one. */
export const answers = (data: string): string => (data.match(ASKS) ?? []).map((q) => (q.endsWith('6n') ? `\x1b[${q.includes('?') ? '?' : ''}1;1R` : q.endsWith('5n') ? '\x1b[0n' : q.endsWith('c') ? '\x1b[?62;22c' : q.startsWith('\x1b]10') ? '\x1b]10;rgb:cccc/cccc/cccc\x1b\\' : '\x1b]11;rgb:1515/1515/1515\x1b\\')).join('')
/** What the screen is given when somebody starts to look: whole sequences only, and no question that was answered already. */
export const replay = (tail: string): string => (tail.length < TAIL ? tail : tail.slice(Math.max(0, tail.search(/[\n\x1b]/)))).replace(ASKS, '')
export const seatOf = (agent: string): string => `agent:${agent}`

export class Terminals {
  private all = new Map<string, Term>()
  private next = 1
  private say: (id: string, data: string | null) => void
  /** `say` gets what a terminal writes, and null when it closes. */
  constructor(say: (id: string, data: string | null) => void) { this.say = say }
  private load(): typeof import('node-pty') {
    const require = createRequire(import.meta.url)
    // Its helper loses the permission to run on the way through npm.
    if (process.platform === 'darwin') {
      const helper = join(dirname(require.resolve('node-pty')), `../prebuilds/darwin-${process.arch}/spawn-helper`).replace(/app\.asar(?!\.unpacked)/, 'app.asar.unpacked')
      if (existsSync(helper)) try { accessSync(helper, constants.X_OK) } catch { try { chmodSync(helper, 0o755) } catch { /* the error comes from opening the terminal */ } }
    }
    return require('node-pty') as typeof import('node-pty')
  }
  private spawn(id: string, file: string, args: string[], dir: string, cols: number, rows: number, agent = false): Term {
    const pty = this.load().spawn(file, args, { name: 'xterm-256color', cwd: dir, cols, rows, env: { ...cleanEnv(process.env), TERM_PROGRAM: 'Airflow', COLORTERM: 'truecolor', LANG: process.env.LANG ?? 'en_US.UTF-8' } })
    let over = (): void => {}
    const x: Term = { id, pty, at: Date.now(), ...(agent ? { agent: { tail: '', watched: false, last: Date.now(), over: new Promise<void>((ok) => { over = ok }) } } : {}) }
    this.all.set(id, x)
    // Fast output arrives in crumbs: it goes to the window in one piece per frame.
    let wait = '', timer: NodeJS.Timeout | null = null
    const flush = (): void => { if (timer) clearTimeout(timer); timer = null; if (wait) this.say(id, wait); wait = '' }
    pty.onData((d) => {
      if (x.agent) {
        x.agent.last = Date.now(); x.agent.tail += d
        if (x.agent.tail.length > TAIL * 2) x.agent.tail = x.agent.tail.slice(-TAIL)
        if (!x.agent.watched) { if (d.includes('\x1b')) { const a = answers(d); if (a) pty.write(a) } return }
      }
      wait += d; if (wait.length > 65_536) flush(); else timer ??= setTimeout(flush, 12)
    })
    pty.onExit(() => { flush(); if (this.all.get(id) === x) this.all.delete(id); if (!x.agent || x.agent.watched) this.say(id, null); over() })
    return x
  }
  open(dir: string, cols = 80, rows = 24): { id: string; shell: string } {
    if ([...this.all.values()].filter((x) => !x.agent).length >= KEEP) throw new Error('too many terminals are open. Close one first')
    if (!existsSync(dir)) throw new Error('that folder is not there any more')
    const win = process.platform === 'win32', shell = win ? 'powershell.exe' : process.env.SHELL && existsSync(process.env.SHELL) ? process.env.SHELL : '/bin/zsh'
    // A login shell, because an app opened from the Dock knows nothing of the person's PATH.
    const { id } = this.spawn(`t${this.next++}`, shell, win ? ['-NoLogo'] : ['-l'], dir, cols, rows)
    return { id, shell: basename(shell).replace(/\.exe$/, '') }
  }

  /** Runs the start script of an agent in a terminal without a window. `over` is called when it closes, whatever the reason. */
  host(agent: string, file: string, over: () => void): void {
    const id = seatOf(agent), own = process.env.SHELL ?? ''
    if (this.all.has(id)) throw new Error('it is open already')
    // The same kind of shell that a terminal window would start, so that the agent finds the same programs.
    const shell = /\/(zsh|bash|fish)$/.test(own) && existsSync(own) ? own : '/bin/zsh'
    const x = process.platform === 'win32' ? this.spawn(id, 'cmd.exe', ['/d', '/c', file], homedir(), 100, 30, true) : this.spawn(id, shell, ['-l', '-i', '-c', `exec '${file.replaceAll("'", "'\\''")}'`], homedir(), 100, 30, true)
    // What an agent starts is as patient as the agent: the person at the computer comes first.
    try { setPriority(x.pty.pid, os.priority.PRIORITY_BELOW_NORMAL) } catch { /* it runs like everything else */ }
    void x.agent!.over.then(over)
  }
  /** Agents that run here now. */
  hosted(): string[] { return [...this.all.values()].filter((x) => x.agent).map((x) => x.id.slice(seatOf('').length)) }
  hosts(agent: string): boolean { return this.all.has(seatOf(agent)) }
  /** Its process, when it was opened, how long it has written nothing, and if somebody is looking. */
  about(agent: string): { pid: number; at: number; still: number; watched: boolean } | null { const x = this.all.get(seatOf(agent)); return x?.agent ? { pid: x.pty.pid, at: x.at, still: Date.now() - x.agent.last, watched: x.agent.watched } : null }
  /** From now on its output goes to the window. Returns what is on its screen. */
  watch(agent: string): { id: string; tail: string } | null { const x = this.all.get(seatOf(agent)); if (!x?.agent) return null; x.agent.watched = true; return { id: x.id, tail: replay(x.agent.tail) } }
  leave(agent: string): void { const x = this.all.get(seatOf(agent)); if (x?.agent) x.agent.watched = false }
  /** Closes an agent, and waits until it is really gone. */
  async end(agent: string): Promise<void> {
    const x = this.all.get(seatOf(agent))
    if (!x?.agent) return
    this.close(x.id)
    const late = setTimeout(() => { try { if (process.platform !== 'win32') x.pty.kill('SIGKILL') } catch { /* already gone */ } }, 4000)
    await x.agent.over
    clearTimeout(late)
  }

  write(id: string, data: string): void { this.all.get(id)?.pty.write(data) }
  size(id: string, cols: number, rows: number): void { try { this.all.get(id)?.pty.resize(cols, rows) } catch { /* it closed a moment ago */ } }
  /** Closing a terminal closes what runs in it, like closing its window. */
  close(id: string): void { const x = this.all.get(id); if (!x) return; try { x.pty.kill() } catch { /* already gone */ } }
  /** The window is gone: nobody looks any more, and its terminals close. Agents go on, unless `all` of them have to stop. */
  stop(all = false): void { for (const x of [...this.all.values()]) if (x.agent && !all) x.agent.watched = false; else this.close(x.id) }
}
