// A place for each agent of a team. In a git repository it is a copy on a branch of its own, so that several can work without stepping on each other's files.
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { projectOf, seated, which, type Machine } from './connect.ts'
import type { Desk } from '../shared/ipc.ts'
import type { LocalHarness } from './keep.ts'
import { t } from '../shared/i18n.ts'

/** `git`: copies can be made of it. When they cannot, `why` says what is missing: git, the first commit, or an answer from git, which is in `said`.
 *  `parts`: folders that look like a piece of the project each. `changes`: something is not committed, and a copy starts without it. */
export interface Project { root: string; name: string; git: boolean; why?: 'plain' | 'empty' | 'broken'; said?: string; branch: string | null; parts: string[]; changes: boolean }
/** Where a repository usually keeps its packages. */
const SHELVES = ['apps', 'packages', 'services', 'libs', 'crates', 'modules']
const MOST = 40

/** What is in a folder and is not a part of the project. */
const NOISE = /^(node_modules|dist|build|out|target|vendor|venv|__pycache__)$/
/** The places of agents that share a folder without git. */
const ROOMS = '.airflow'

/** Its own words are read below, so they are asked for in English. */
const git = (m: Machine, cwd: string, ...args: string[]): Promise<string> => new Promise((ok, no) =>
  execFile(which(m, 'git') ?? 'git', args, { cwd, timeout: 120_000, maxBuffer: 16_000_000, env: { ...m.env, LC_ALL: 'C' }, windowsHide: true }, (e, out, err) => { const said = (err || e?.message || '').trim().split('\n'); return e ? no(new Error(said.find((x) => x.startsWith('fatal:')) ?? said.at(-1))) : ok(out.trim()) }))

/** Any folder is fine. Only one that is gone is refused. */
export async function project(m: Machine, dir: string): Promise<Project> {
  // The folder with the data of git is hidden inside the project, and somebody looking for "the .git" picks that one.
  const at = basename(dir) === '.git' ? dirname(dir) : dir
  if (!existsSync(at)) throw new Error('that folder is not there any more')
  const plain = (root: string, why: Project['why'], said?: string): Project => {
    let parts: string[] = []
    // A folder that the system keeps closed has no parts to show.
    try { parts = readdirSync(root, { withFileTypes: true }).filter((x) => x.isDirectory() && !x.name.startsWith('.') && !NOISE.test(x.name)).map((x) => x.name).sort() } catch { /* */ }
    return { root, name: basename(root) || root, git: false, why, ...(said ? { said } : {}), branch: null, parts: parts.slice(0, MOST), changes: false }
  }
  let root: string
  try { root = await git(m, at, 'rev-parse', '--show-toplevel') } catch (e) { const said = (e as Error).message; return /not a git repository/.test(said) ? plain(at, 'plain') : plain(at, 'broken', said.replace(/^fatal: /, '').slice(0, 300)) }
  if (!(await git(m, root, 'rev-parse', '--verify', 'HEAD').catch(() => ''))) return plain(root, 'empty')
  const folders = async (...where: string[]): Promise<string[]> => (await git(m, root, '-c', 'core.quotePath=false', 'ls-tree', '-d', '--name-only', 'HEAD', ...where)).split('\n').filter((x) => x && !basename(x).startsWith('.'))
  const top = await folders(), shelves = top.filter((x) => SHELVES.includes(x)), inside = shelves.length ? await folders(...shelves.map((x) => x + '/')) : []
  return {
    root, name: basename(projectOf(root)), git: true, branch: (await git(m, root, 'branch', '--show-current')) || null, parts: (inside.length > 1 ? inside : top).slice(0, MOST),
    changes: !!(await git(m, root, 'status', '--porcelain', '--untracked-files=no'))
  }
}

const real = (dir: string): string => (existsSync(dir) ? realpathSync(dir) : resolve(dir))
/** The working copy that a folder belongs to: the repository, one of its copies, or the folder itself. */
function topOf(dir: string): string {
  for (let at = real(dir); ; at = dirname(at)) { if (existsSync(join(at, '.git'))) return at; if (dirname(at) === at) return real(dir) }
}
/** The folder that all of them are in, when it says something. The home of a person does not, so then it is the one that comes up most. */
export function together(m: Machine, dirs: string[]): string {
  const all = dirs.map((d) => projectOf(topOf(projectAround(d) ?? d))), paths = all.map((d) => d.split(sep))
  const shared = paths[0].slice(0, paths[0].findIndex((x, i) => paths.some((l) => l[i] !== x)) >>> 0).join(sep), home = real(m.home)
  return shared && shared !== home && !home.startsWith(shared + sep) && dirname(shared) !== shared ? shared : all.toSorted((a, b) => all.filter((x) => x === b).length - all.filter((x) => x === a).length)[0]
}
/** The project of an agent that has a place inside it, see `room`. */
export const projectAround = (dir: string | null): string | null => (dir && basename(dirname(dir)) === ROOMS ? dirname(dirname(dir)) : null)

/** Where an agent works. With `stay` it is the folder itself while nobody else works there: it goes on from a chat that took place in it. */
export async function desk(m: Machine, dir: string, name: string, kind: string, others: LocalHarness[], stay = false): Promise<Desk> {
  const p = await project(m, dir)
  if (!p.git) return seated(m, kind, dir, others) ? { dir: room(p.root, name, others), sort: 'room' } : { dir, sort: 'folder' }
  if (stay && !others.some((h) => h.dir && topOf(h.dir) === topOf(dir)) && !(m.platform === 'win32' && kind === 'claude-code' && others.some((h) => h.kind === kind && h.dir && projectOf(h.dir) === projectOf(dir)))) return { dir, sort: 'folder' }
  return { dir: await copy(m, p.root, name, kind, others), sort: 'copy' }
}
const free = (dir: string, others: LocalHarness[]): boolean => !others.some((h) => h.dir && real(h.dir) === real(dir))

/** Without git there is nothing to copy, and most agents keep their settings by folder. So the next one gets a small folder inside the project, and works on the project from there. */
function room(root: string, name: string, others: LocalHarness[]): string {
  const home = projectAround(root) ?? root, shelf = join(home, ROOMS)
  for (let n = 1; n < 100; n++) {
    const dir = join(shelf, n > 1 ? `${name}-${n}` : name), file = join(dir, '.claude/settings.local.json')
    if (!free(dir, others)) continue
    if (existsSync(dir)) return dir
    mkdirSync(dirname(file), { recursive: true })
    // Whoever turns the project into a repository one day should not find these in it.
    writeFileSync(join(shelf, '.gitignore'), '*\n')
    // Claude Code asks before every file out of its folder, unless the settings name the place.
    writeFileSync(file, JSON.stringify({ permissions: { additionalDirectories: [home] } }, null, 2) + '\n', { mode: 0o600 })
    return dir
  }
  throw new Error(t('There are too many copies in {folder}', { folder: ROOMS }))
}

/** Makes the copy, next to the project, and says where it is. One that was left there by an agent that is gone is used again. */
async function copy(m: Machine, root: string, name: string, kind: string, others: LocalHarness[]): Promise<string> {
  const home = projectOf(root), shelf = join(dirname(home), basename(home) + '-agents')
  for (let n = 1; n < 100; n++) {
    const own = n > 1 ? `${name}-${n}` : name, dir = join(shelf, own), branch = `airflow/${own}`
    if (existsSync(dir)) { if (projectOf(dir) === home && free(dir, others)) return dir; continue }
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
