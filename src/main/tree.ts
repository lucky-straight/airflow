// Who changed what. Several agents can work in one repository, and people work there too:
// git only knows what is different, so we keep note of whose hands were on each file.
import { execFile } from 'node:child_process'
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { lstat, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Change } from '../shared/events.ts'
import { secret } from './policy.ts'

const run = promisify(execFile)
// The folder may belong to a repository somebody else wrote: no hooks, no fsmonitor, no external diff programs.
export const git = async (dir: string, ...args: string[]): Promise<string> =>
  (await run('git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.quotepath=false', '-C', dir, ...args], { timeout: 15_000, maxBuffer: 20 * 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } })).stdout
/** Comparing two files outside of git exits with 1 when they differ, which is what we expect. */
const compare = (dir: string, ...args: string[]): Promise<string> => git(dir, 'diff', '--no-ext-diff', '--no-textconv', '--no-renames', ...args).catch((e: { stdout?: string }) => e.stdout ?? '')

/** Puts the name of the file where git wrote those of the two files it compared. One of them is a copy of ours, in a folder that nobody should see. */
export function retitle(patch: string, path: string): string {
  const at = patch.search(/^(?:@@|Binary files )/m), head = at < 0 ? patch : patch.slice(0, at), rest = at < 0 ? '' : patch.slice(at)
  return head.replace(/^diff --git .*$/m, () => `diff --git a/${path} b/${path}`).replace(/^--- .*$/m, () => `--- a/${path}`).replace(/^\+\+\+ .*$/m, () => `+++ b/${path}`) + rest.replace(/^Binary files .*$/m, (l) => (at >= 0 && rest.startsWith(l) ? `Binary files a/${path} and b/${path} differ` : l))
}

/** An agent as the tree sees it. `touched` are the files its own tools named; `loose` means that it may change files without telling which. */
export interface Hand { id: string; own: Set<string>; touched: Set<string>; working: boolean; loose: boolean }
interface Seen extends Change { sign: string }

/** Git does not count the lines of files it does not track yet. */
async function countLines(path: string): Promise<number> {
  const s = await lstat(path).catch(() => null)
  if (!s?.isFile() || s.size > 1_000_000) return 0
  const b = await readFile(path).catch(() => Buffer.alloc(0))
  return b.includes(0) ? 0 : b.toString().split('\n').length - (b.at(-1) === 10 ? 1 : 0)
}

export class Tree {
  readonly root: string
  branch: string | null = null
  private seen: Map<string, Seen> | null = null
  /** How a file looked before an agent got to it, when it was already changed by then. */
  private before = new Map<string, string>()
  private box: string | null = null
  private n = 0
  private counts = new Map<string, { sign: string; add: number; del: number }>()
  constructor(root: string) { this.root = root }
  close(): void { if (this.box) rmSync(this.box, { recursive: true, force: true }); this.box = null }

  /** Looks at the folder and gives every new change to the agent that made it. A change that nobody can explain belongs to nobody. */
  async look(hands: Hand[]): Promise<void> {
    const status = (await git(this.root, 'status', '--porcelain=v1', '--branch', '--untracked-files=all', '--no-renames', '-z')).split('\0').filter(Boolean)
    this.branch = (status.shift() ?? '').replace(/^## (No commits yet on )?/, '').split('...')[0].slice(0, 200) || null
    const lines = new Map<string, [number, number]>()
    for (const l of (await git(this.root, 'diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--numstat', '-z', 'HEAD').catch(() => '')).split('\0')) { const [a, d, p] = l.split('\t'); if (p) lines.set(p, [Number(a) || 0, Number(d) || 0]) }
    const now = new Map<string, Seen>()
    await Promise.all(status.slice(0, 2000).map(async (l) => {
      const path = l.slice(3), code = l.slice(0, 2).trim(), [add, del] = lines.get(path) ?? [0, 0], s = await lstat(join(this.root, path)).catch(() => null)
      now.set(path, { path, status: code, add, del, sign: `${code} ${add} ${del} ${s?.size ?? 0} ${s?.mtimeMs ?? 0}` })
    }))
    const first = !this.seen, busy = hands.filter((h) => h.working)
    for (const [path, f] of now) {
      const named = hands.filter((h) => [...h.touched].some((p) => { const x = p.replaceAll('\\', '/'); return x === path || x.endsWith('/' + path) }))
      for (const h of named) h.own.add(path)
      const changed = !first && this.seen!.get(path)?.sign !== f.sign
      // Only when a single agent could have done it.
      if (changed && !named.length && busy.length === 1 && busy[0].loose) busy[0].own.add(path)
      if ((first || (changed && !busy.length)) && !hands.some((h) => h.own.has(path))) this.keep(path, f)
    }
    // Committed or put back as it was: there is nothing left to show.
    for (const h of hands) for (const p of h.own) if (!now.has(p)) h.own.delete(p)
    for (const p of this.before.keys()) if (!now.has(p)) this.before.delete(p)
    this.seen = now
  }
  private keep(path: string, f: Seen): void {
    if (secret(path) || this.before.size > 300 || Number(f.sign.split(' ').at(-2)) > 1_000_000) return
    try { this.box ??= mkdtempSync(join(tmpdir(), 'airflow-before-')); const to = this.before.get(path) ?? join(this.box, String(++this.n)); copyFileSync(join(this.root, path), to); this.before.set(path, to) } catch { /* it was deleted: there is no before */ }
  }
  async files(own: Set<string>): Promise<Change[]> {
    const mine = [...own].map((p) => this.seen?.get(p)).filter((f) => !!f).slice(0, 200)
    return Promise.all(mine.map(async (f) => {
      const known = this.counts.get(f.path), old = this.before.get(f.path)
      if (known?.sign !== f.sign && (old || f.status === '??')) {
        const [add, del] = old ? (await compare(this.root, '--numstat', '--no-index', '--', old, f.path)).split('\t').map((x) => Number(x) || 0) : [await countLines(join(this.root, f.path)), 0]
        this.counts.set(f.path, { sign: f.sign, add: add ?? 0, del: del ?? 0 })
      }
      const n = this.counts.get(f.path)
      return { path: f.path.slice(0, 500), status: f.status, add: n?.sign === f.sign ? n.add : f.add, del: n?.sign === f.sign ? n.del : f.del }
    }))
  }
  /** What an agent changed in one file: from how it found it to how it is now. */
  async patch(path: string): Promise<string> {
    const f = this.seen?.get(path), old = this.before.get(path)
    if (!f) throw new Error('this file has no changes')
    if (old) return retitle(await compare(this.root, '--no-index', '--', old, path), path)
    if (f.status !== '??') return git(this.root, 'diff', '--no-ext-diff', '--no-textconv', '--no-renames', 'HEAD', '--', path)
    return compare(this.root, '--no-index', '--', process.platform === 'win32' ? 'NUL' : '/dev/null', path)
  }
}
