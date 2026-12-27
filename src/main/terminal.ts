// The terminals in the side panel. A person opens them, and only the window of the app can write in them: agents have no way in.
import { accessSync, chmodSync, constants, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join } from 'node:path'
import type { IPty } from 'node-pty'

export interface Term { id: string; pty: IPty; dir: string }
const KEEP = 24
/** The app's own variables stay in the app. */
const cleanEnv = (env: NodeJS.ProcessEnv): Record<string, string> => Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined && !/^(AIRFLOW_|ELECTRON_|VITE_|NODE_ENV$|npm_)/.test(e[0])))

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
  open(dir: string, cols = 80, rows = 24): { id: string; shell: string } {
    if (this.all.size >= KEEP) throw new Error('too many terminals are open. Close one first')
    if (!existsSync(dir)) throw new Error('that folder is not there any more')
    const win = process.platform === 'win32', shell = win ? 'powershell.exe' : process.env.SHELL && existsSync(process.env.SHELL) ? process.env.SHELL : '/bin/zsh'
    // A login shell, because an app opened from the Dock knows nothing of the person's PATH.
    const pty = this.load().spawn(shell, win ? ['-NoLogo'] : ['-l'], { name: 'xterm-256color', cwd: dir, cols, rows, env: { ...cleanEnv(process.env), TERM_PROGRAM: 'Airflow', COLORTERM: 'truecolor', LANG: process.env.LANG ?? 'en_US.UTF-8' } })
    const id = `t${this.next++}`
    this.all.set(id, { id, pty, dir })
    // Fast output arrives in crumbs: it goes to the window in one piece per frame.
    let wait = '', timer: NodeJS.Timeout | null = null
    const flush = (): void => { if (timer) clearTimeout(timer); timer = null; if (wait) this.say(id, wait); wait = '' }
    pty.onData((d) => { wait += d; if (wait.length > 65_536) flush(); else timer ??= setTimeout(flush, 12) })
    pty.onExit(() => { flush(); this.all.delete(id); this.say(id, null) })
    return { id, shell: basename(shell).replace(/\.exe$/, '') }
  }
  write(id: string, data: string): void { this.all.get(id)?.pty.write(data) }
  size(id: string, cols: number, rows: number): void { try { this.all.get(id)?.pty.resize(cols, rows) } catch { /* it closed a moment ago */ } }
  /** Closing a terminal closes what runs in it, like closing its window. */
  close(id: string): void { const x = this.all.get(id); if (!x) return; try { x.pty.kill() } catch { /* already gone */ } }
  stop(): void { for (const id of this.all.keys()) this.close(id) }
}
