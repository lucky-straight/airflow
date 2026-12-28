// A copy of the project for each agent of a team, on a branch of its own, so that several can work on one repository without stepping on each other's files.
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { projectOf, which, type Machine } from './connect.ts'
import type { LocalHarness } from './keep.ts'
import { t } from '../shared/i18n.ts'

/** `parts`: folders that look like a piece of the project each. `changes`: something is not committed, and a copy starts without it. */
export interface Project { root: string; name: string; branch: string | null; parts: string[]; changes: boolean }
/** Where a repository usually keeps its packages. */
const SHELVES = ['apps', 'packages', 'services', 'libs', 'crates', 'modules']
const MOST = 8

const git = (m: Machine, cwd: string, ...args: string[]): Promise<string> => new Promise((ok, no) =>
  execFile(which(m, 'git') ?? 'git', args, { cwd, timeout: 120_000, maxBuffer: 16_000_000, env: m.env, windowsHide: true }, (e, out, err) => (e ? no(new Error((err || e.message).trim().split('\n').at(-1))) : ok(out.trim()))))

export async function project(m: Machine, dir: string): Promise<Project> {
  const root = await git(m, dir, 'rev-parse', '--show-toplevel').catch(() => { throw new Error('that folder is not a git repository. A team needs one, so that everybody gets a copy') })
  await git(m, root, 'rev-parse', '--verify', 'HEAD').catch(() => { throw new Error('that repository has no commits yet. Make the first one, then come back') })
  const folders = async (...at: string[]): Promise<string[]> => (await git(m, root, '-c', 'core.quotePath=false', 'ls-tree', '-d', '--name-only', 'HEAD', ...at)).split('\n').filter((x) => x && !basename(x).startsWith('.'))
  const top = await folders(), shelves = top.filter((x) => SHELVES.includes(x)), inside = shelves.length ? await folders(...shelves.map((x) => x + '/')) : []
  return {
    root, name: basename(projectOf(root)), branch: (await git(m, root, 'branch', '--show-current')) || null, parts: (inside.length > 1 ? inside : top).slice(0, MOST),
    changes: !!(await git(m, root, 'status', '--porcelain', '--untracked-files=no'))
  }
}

/** Makes the copy, next to the project, and says where it is. One that was left there by an agent that is gone is used again. */
export async function desk(m: Machine, root: string, name: string, kind: string, others: LocalHarness[]): Promise<string> {
  const home = projectOf(root), shelf = join(dirname(home), basename(home) + '-agents')
  for (let n = 1; n < 100; n++) {
    const own = n > 1 ? `${name}-${n}` : name, dir = join(shelf, own), branch = `airflow/${own}`
    if (existsSync(dir)) { if (projectOf(dir) === home && !others.some((h) => h.dir && resolve(h.dir) === resolve(dir))) return dir; continue }
    mkdirSync(shelf, { recursive: true })
    if (m.platform === 'win32' && kind === 'claude-code') {
      // There Claude Code has room for one agent per repository, so each one gets a whole repository.
      const origin = await git(m, root, 'remote', 'get-url', 'origin').catch(() => null)
      await git(m, root, 'clone', '--quiet', '--origin', 'local', root, dir)
      if (origin) await git(m, dir, 'remote', 'add', 'origin', origin)
      await git(m, dir, 'checkout', '--quiet', '-b', branch)
      return dir
    }
    const there = await git(m, root, 'show-ref', '--verify', '--quiet', 'refs/heads/' + branch).then(() => true, () => false)
    await git(m, root, 'worktree', 'add', ...(there ? [dir, branch] : ['-b', branch, dir, 'HEAD']))
    return dir
  }
  throw new Error(t('There are too many copies in {folder}', { folder: basename(shelf) }))
}
