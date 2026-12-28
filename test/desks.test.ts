import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import { projectOf, type Machine } from '../src/main/connect.ts'
import { desk, project } from '../src/main/desks.ts'
import type { LocalHarness } from '../src/main/keep.ts'
import { tmp } from './helpers.ts'

const machine = (platform: NodeJS.Platform = 'linux'): Machine => ({ home: tmp(), platform, env: { ...process.env, GIT_CONFIG_GLOBAL: join(tmp(), 'none'), GIT_CONFIG_NOSYSTEM: '1' }, data: tmp() })
const git = (cwd: string, ...a: string[]): string => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
function repo(...files: string[]): string {
  const dir = join(realpathSync.native(tmp()), 'shop'); mkdirSync(dir)
  git(dir, 'init', '-b', 'main'); git(dir, 'config', 'user.email', 'a@example.com'); git(dir, 'config', 'user.name', 'A'); git(dir, 'config', 'core.autocrlf', 'false')
  for (const f of files) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), 'one\n') }
  git(dir, 'add', '.'); git(dir, 'commit', '-m', 'first')
  return dir
}
const sits = (dir: string): LocalHarness => ({ id: 'x', seed: '', token: 'af_x', name: 'x', kind: 'codex', dir, cursors: {}, connectedAt: null })

test('a project is read from any folder of it, with the parts that it has', async () => {
  const dir = repo('apps/web/a.ts', 'apps/api/a.ts', 'packages/ui/a.ts', 'docs/a.md', '.github/x.yml'), m = machine()
  const p = await project(m, join(dir, 'apps/web'))
  assert.equal(basename(p.root), 'shop'); assert.equal(p.branch, 'main'); assert.equal(p.changes, false)
  assert.deepEqual(p.parts, ['apps/api', 'apps/web', 'packages/ui'])
  assert.deepEqual((await project(m, repo('src/a.ts', 'docs/a.md'))).parts, ['docs', 'src'], 'without packages, the folders at the top')
  writeFileSync(join(dir, 'docs/a.md'), 'two\n')
  assert.equal((await project(m, dir)).changes, true)
})

test('a folder without git, or without a commit, is refused with a reason', async () => {
  const m = machine(), empty = tmp(); await assert.rejects(project(m, empty), /not a git repository/)
  git(empty, 'init'); await assert.rejects(project(m, empty), /no commits yet/)
})

test('each agent gets a copy on a branch of its own, and the project is not touched', async () => {
  const dir = repo('src/a.ts'), m = machine()
  writeFileSync(join(dir, 'src/a.ts'), 'not committed\n')
  const a = await desk(m, dir, 'frontend', 'codex', []), b = await desk(m, dir, 'backend', 'claude-code', [])
  assert.equal(a, join(dirname(dir), 'shop-agents', 'frontend')); assert.notEqual(a, b)
  assert.equal(git(a, 'branch', '--show-current'), 'airflow/frontend'); assert.equal(git(b, 'branch', '--show-current'), 'airflow/backend')
  assert.equal(readFileSync(join(a, 'src/a.ts'), 'utf8'), 'one\n'); assert.equal(readFileSync(join(dir, 'src/a.ts'), 'utf8'), 'not committed\n')
  assert.equal(git(dir, 'branch', '--show-current'), 'main'); assert.equal(projectOf(a), projectOf(dir))
  // Somebody sits there: the next one gets another copy. Nobody does: the same one is used again, with the work that was in it.
  assert.equal(basename(await desk(m, dir, 'frontend', 'codex', [sits(a)])), 'frontend-2')
  writeFileSync(join(a, 'mine.txt'), 'x'); assert.equal(await desk(m, dir, 'frontend', 'codex', []), a); assert.ok(existsSync(join(a, 'mine.txt')))
})

test('from a copy, the next one is still next to the project', async () => {
  const dir = repo('a.ts'), m = machine(), a = await desk(m, dir, 'one', 'codex', [])
  assert.equal(await desk(m, a, 'two', 'codex', [sits(a)]), join(dirname(dir), 'shop-agents', 'two'))
})

test('on Windows every Claude Code gets a repository of its own, that still knows where to push', async () => {
  const dir = repo('a.ts'), m = machine('win32')
  git(dir, 'remote', 'add', 'origin', 'https://git.example.com/shop.git')
  const a = await desk(m, dir, 'frontend', 'claude-code', []), b = await desk(m, dir, 'backend', 'claude-code', [])
  assert.notEqual(projectOf(a), projectOf(b)); assert.notEqual(projectOf(a), projectOf(dir))
  assert.equal(git(a, 'remote', 'get-url', 'origin'), 'https://git.example.com/shop.git'); assert.equal(git(a, 'branch', '--show-current'), 'airflow/frontend')
})

test('files that git ignores are never copied', async () => {
  const dir = repo('a.ts', '.gitignore'), m = machine()
  writeFileSync(join(dir, '.gitignore'), '.env\n'); git(dir, 'commit', '-am', 'ignore'); writeFileSync(join(dir, '.env'), 'SECRET=1')
  const a = await desk(m, dir, 'one', 'codex', []); assert.equal(existsSync(join(a, '.env')), false)
  rmSync(dirname(dir), { recursive: true, force: true })
})
