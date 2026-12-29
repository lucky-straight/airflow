import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import { projectOf, type Machine } from '../src/main/connect.ts'
import { desk, project, projectAround, together } from '../src/main/desks.ts'
import type { LocalHarness } from '../src/main/keep.ts'
import { areaNames } from '../src/shared/names.ts'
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
const copy = async (...a: Parameters<typeof desk>): Promise<string> => { const d = await desk(...a); assert.equal(d.sort, 'copy'); return d.dir }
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

test('a folder without git, or without a commit, is fine too, and says why there are no copies', async () => {
  const m = machine(), plain = tmp(); for (const d of ['web', 'api', 'node_modules', '.cache']) mkdirSync(join(plain, d))
  const p = await project(m, plain); assert.deepEqual([p.git, p.why, p.branch, p.parts], [false, 'plain', null, ['api', 'web']])
  git(plain, 'init'); assert.deepEqual([(await project(m, plain)).git, (await project(m, plain)).why], [false, 'empty'])
  await assert.rejects(project(m, join(plain, 'gone')), /not there any more/)
})

test('the .git folder means the project around it, and an odd answer of git is told as it is', async () => {
  const dir = repo('a.ts'), m = machine()
  assert.equal((await project(m, join(dir, '.git'))).git, true)
  writeFileSync(join(dir, '.git/config'), '[core\n'); const p = await project(m, dir)
  assert.deepEqual([p.git, p.why], [false, 'broken']); assert.match(p.said!, /config/)
})

test('without git the first one works in the folder, and the next one of its kind gets a place inside it', async () => {
  const m = machine(), dir = realpathSync.native(tmp()), at = (h: LocalHarness, file: string): void => { mkdirSync(dirname(join(h.dir!, file)), { recursive: true }); writeFileSync(join(h.dir!, file), h.token) }
  assert.deepEqual(await desk(m, dir, 'one', 'claude-code', []), { dir, sort: 'folder' })
  const one = { ...sits(dir), kind: 'claude-code' }; at(one, '.claude/settings.local.json')
  assert.equal((await desk(m, dir, 'other', 'opencode', [one])).sort, 'folder', 'another kind keeps its settings somewhere else')
  const two = await desk(m, dir, 'two', 'claude-code', [one]); assert.deepEqual(two, { dir: join(dir, '.airflow/two'), sort: 'room' })
  assert.equal(projectAround(two.dir), dir); assert.equal(projectAround(dir), null)
  assert.deepEqual(JSON.parse(readFileSync(join(two.dir, '.claude/settings.local.json'), 'utf8')).permissions.additionalDirectories, [dir])
  assert.equal((await desk(m, dir, 'two', 'claude-code', [one, { ...one, dir: two.dir }])).dir, join(dir, '.airflow/two-2'))
  git(dir, 'init'); git(dir, 'add', '.'); assert.ok(!git(dir, 'ls-files').includes('.airflow'), 'it never ends up in a repository')
})

test('an agent that goes on from a chat stays in its folder, unless somebody else works there', async () => {
  const dir = repo('src/a.ts'), m = machine()
  assert.deepEqual(await desk(m, dir, 'one', 'claude-code', [], true), { dir, sort: 'folder' })
  const two = await desk(m, join(dir, 'src'), 'two', 'opencode', [sits(dir)], true); assert.deepEqual(two, { dir: join(dirname(dir), 'shop-agents', 'two'), sort: 'copy' })
  assert.equal((await desk(m, dir, 'three', 'codex', [sits(two.dir)], true)).sort, 'folder', 'an agent in a copy does not take the project')
  assert.equal((await desk(machine('win32'), dir, 'four', 'claude-code', [{ ...sits(two.dir), kind: 'claude-code' }], true)).sort, 'copy', 'there is room for one Claude Code per repository there')
})

test('the project of several chats is the folder that holds them, but never the home of a person', () => {
  const home = realpathSync.native(tmp()), m = { ...machine(), home }, dirs = ['work/shop', 'work/api', 'notes'].map((x) => join(home, x)); for (const d of dirs) mkdirSync(d, { recursive: true })
  assert.equal(together(m, dirs.slice(0, 2)), join(home, 'work')); assert.equal(together(m, [dirs[0]]), dirs[0])
  assert.equal(together(m, [dirs[2], dirs[1], dirs[1]]), dirs[1])
  // A place inside a project that has no git stands for the project.
  const rooms = ['one', 'two'].map((x) => join(dirs[1], '.airflow', x)); for (const d of rooms) mkdirSync(d, { recursive: true })
  assert.equal(together(m, rooms), dirs[1])
})

test('names come from the folder of a chat, or from its title when the folder is the same', () => {
  const chat = (title: string, dir: string | null): { title: string; dir: string | null } => ({ title, dir })
  assert.deepEqual(areaNames([chat('Fix the login bug in the cart', '/w/shop'), chat('Fix the login page', '/w/shop'), chat('Anything', '/w/My API')], ['coord']), ['fix-the-login', 'fix-the-login-2', 'my-api'])
  assert.deepEqual(areaNames([chat('Hello', '/w/shop'), chat('???', null)], ['shop']), ['shop-2', 'chat'])
  assert.deepEqual(areaNames([chat('C:', 'C:\\work\\site')], []), ['site'])
})

test('each agent gets a copy on a branch of its own, and the project is not touched', async () => {
  const dir = repo('src/a.ts'), m = machine()
  writeFileSync(join(dir, 'src/a.ts'), 'not committed\n')
  const a = await copy(m, dir, 'frontend', 'codex', []), b = await copy(m, dir, 'backend', 'claude-code', [])
  assert.equal(a, join(dirname(dir), 'shop-agents', 'frontend')); assert.notEqual(a, b)
  assert.equal(git(a, 'branch', '--show-current'), 'airflow/frontend'); assert.equal(git(b, 'branch', '--show-current'), 'airflow/backend')
  assert.equal(readFileSync(join(a, 'src/a.ts'), 'utf8'), 'one\n'); assert.equal(readFileSync(join(dir, 'src/a.ts'), 'utf8'), 'not committed\n')
  assert.equal(git(dir, 'branch', '--show-current'), 'main'); assert.equal(projectOf(a), projectOf(dir))
  // Somebody sits there: the next one gets another copy. Nobody does: the same one is used again, with the work that was in it.
  assert.equal(basename(await copy(m, dir, 'frontend', 'codex', [sits(a)])), 'frontend-2')
  writeFileSync(join(a, 'mine.txt'), 'x'); assert.equal(await copy(m, dir, 'frontend', 'codex', []), a); assert.ok(existsSync(join(a, 'mine.txt')))
})

test('from a copy, the next one is still next to the project', async () => {
  const dir = repo('a.ts'), m = machine(), a = await copy(m, dir, 'one', 'codex', [])
  assert.equal(await copy(m, a, 'two', 'codex', [sits(a)]), join(dirname(dir), 'shop-agents', 'two'))
})

test('on Windows every Claude Code gets a repository of its own, that still knows where to push', async () => {
  const dir = repo('a.ts'), m = machine('win32')
  git(dir, 'remote', 'add', 'origin', 'https://git.example.com/shop.git')
  const a = await copy(m, dir, 'frontend', 'claude-code', []), b = await copy(m, dir, 'backend', 'claude-code', [])
  assert.notEqual(projectOf(a), projectOf(b)); assert.notEqual(projectOf(a), projectOf(dir))
  assert.equal(git(a, 'remote', 'get-url', 'origin'), 'https://git.example.com/shop.git'); assert.equal(git(a, 'branch', '--show-current'), 'airflow/frontend')
})

test('files that git ignores are never copied', async () => {
  const dir = repo('a.ts', '.gitignore'), m = machine()
  writeFileSync(join(dir, '.gitignore'), '.env\n'); git(dir, 'commit', '-am', 'ignore'); writeFileSync(join(dir, '.env'), 'SECRET=1')
  const a = await copy(m, dir, 'one', 'codex', []); assert.equal(existsSync(join(a, '.env')), false)
  rmSync(dirname(dir), { recursive: true, force: true })
})
