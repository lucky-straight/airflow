import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { did, readRecord } from '../src/main/records.ts'
import { retitle, Tree, type Hand } from '../src/main/tree.ts'
import { tmp } from './helpers.ts'

const hand = (id: string, more: Partial<Hand> = {}): Hand => ({ id, own: new Set(), touched: new Set(), working: false, loose: false, ...more })
function repo(): { dir: string; put: (f: string, text: string) => void; git: (...a: string[]) => void } {
  const dir = realpathSync(tmp()), git = (...a: string[]): void => { execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a]) }
  const put = (f: string, text: string): void => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text) }
  git('init', '-q'); put('a.txt', 'one\n'); put('b.txt', 'one\n'); put('c.txt', 'one\n'); git('add', '.'); git('commit', '-qm', 'x')
  return { dir, put, git }
}

test('every agent shows its own changes, not the ones that were there or that others made', async () => {
  const { dir, put, git } = repo(), tree = new Tree(dir), ann = hand('ann'), bob = hand('bob')
  put('a.txt', 'one\nmine from before\n'); put('old.txt', 'x\n')
  await tree.look([ann, bob])
  assert.deepEqual([await tree.files(ann.own), await tree.files(bob.own)], [[], []], 'what was already changed belongs to nobody')
  ann.working = bob.working = true
  ann.touched.add(join(dir, 'b.txt')); put('b.txt', 'one\ntwo\n'); bob.touched.add(join(dir, 'a.txt')); put('a.txt', 'one\nmine from before\nbob\n'); put('c.txt', 'who knows\n')
  await tree.look([ann, bob])
  assert.deepEqual((await tree.files(ann.own)).map((f) => [f.path, f.add, f.del]), [['b.txt', 1, 0]])
  assert.deepEqual((await tree.files(bob.own)).map((f) => [f.path, f.add, f.del]), [['a.txt', 1, 0]], 'only the line it added')
  const patch = await tree.patch('a.txt')
  assert.match(patch, /^\+bob$/m); assert.doesNotMatch(patch, /^\+mine/m); assert.doesNotMatch(patch, /airflow-before/)
  git('commit', '-qam', 'y'); await tree.look([ann, bob])
  assert.deepEqual([ann.own.size, bob.own.size], [0, 0], 'nothing is left after a commit')
  tree.close()
})
test('a diff names the file, whatever git wrote about the copy it was compared with', () => {
  const windows = 'diff --git "a/C:\\\\Users\\\\Ann B\\\\Temp\\\\airflow-before-x1\\\\1" "b/caff\\303\\250 nero.txt"\nindex 1..2 100644\n--- "a/C:\\\\Users\\\\Ann B\\\\Temp\\\\airflow-before-x1\\\\1"\n+++ "b/caff\\303\\250 nero.txt"\n@@ -1 +1 @@\n--- a line of the file\n+++ another $& one\n'
  assert.equal(retitle(windows, 'caffè nero.txt'), 'diff --git a/caffè nero.txt b/caffè nero.txt\nindex 1..2 100644\n--- a/caffè nero.txt\n+++ b/caffè nero.txt\n@@ -1 +1 @@\n--- a line of the file\n+++ another $& one\n')
  assert.equal(retitle('diff --git a/tmp/x b/p.png\nindex 1..2\nBinary files a/tmp/x and b/p.png differ\n', 'p.png'), 'diff --git a/p.png b/p.png\nindex 1..2\nBinary files a/p.png and b/p.png differ\n')
})
test('a change without a name goes to the only agent that could have made it', async () => {
  const { dir, put } = repo(), tree = new Tree(dir), quiet = hand('quiet', { working: true }), loud = hand('loud', { working: true, loose: true })
  await tree.look([quiet]); put('b.txt', 'two\n'); await tree.look([quiet])
  assert.equal(quiet.own.size, 0, 'it tells which files it changes, and it did not name this one')
  put('c.txt', 'two\n'); await tree.look([loud]); assert.deepEqual([...loud.own], ['c.txt'])
  put('b.txt', 'three\n'); await tree.look([loud, quiet]); assert.deepEqual([...loud.own], ['c.txt'], 'with two at work nobody guesses')
  tree.close()
})
test('the record of an agent: only the session that is in Airflow, only what is new', () => {
  const home = tmp(); mkdirSync(join(home, '.hermes'))
  const db = new DatabaseSync(join(home, '.hermes/state.db')), now = Date.now() / 1000
  db.exec('CREATE TABLE sessions (id TEXT, model TEXT, input_tokens INT, output_tokens INT, cache_write_tokens INT, last_activity_at REAL, started_at REAL); CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, tool_calls TEXT)')
  const session = db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?)'), call = (s: string, name: string, args: object): void => { db.prepare('INSERT INTO messages (session_id, role, tool_calls) VALUES (?, ?, ?)').run(s, 'assistant', JSON.stringify([{ function: { name, arguments: JSON.stringify(args) } }])) }
  session.run('private', 'other', 9, 9, 9, now + 5, now); call('private', 'terminal', { command: 'cat diary' })
  assert.equal(readRecord('hermes-agent', home, null, null), null)
  session.run('chat', 'big-model', 100, 20, 3, now, now); call('chat', 'mcp_airflow_wait_for_messages', {}); call('chat', 'terminal', { command: 'old' })
  const first = readRecord('hermes-agent', home, null, null)!
  assert.deepEqual([first.usage, first.did], [{ model: 'big-model', tokens: 123 }, []])
  call('chat', 'terminal', { command: 'npm test' }); call('chat', 'write_file', { path: '/x/src/a.ts' }); call('chat', 'mcp_airflow_send_message', { text: 'hi' }); call('private', 'terminal', { command: 'cat diary' })
  const next = readRecord('hermes-agent', home, null, first.mark)!
  assert.deepEqual(next.did, [{ kind: 'run', label: 'Running npm test' }, { kind: 'create', label: 'Writing src/a.ts', path: '/x/src/a.ts' }])
  assert.deepEqual(readRecord('hermes-agent', home, null, next.mark)!.did, [])
  db.close()
})
test('tools have different names, and mean the same', () => {
  assert.deepEqual(did('apply_patch', '*** Begin Patch\n*** Update File: src/b.ts\n@@'), { kind: 'edit', label: 'Editing src/b.ts', path: 'src/b.ts' })
  assert.deepEqual(did('shell', { command: ['bash', '-lc', 'ls'] }), { kind: 'run', label: 'Running ls' })
  assert.deepEqual(did('tool_call', { calls: [{ name: 'terminal', arguments: { command: 'ls' } }] }), { kind: 'run', label: 'Running ls' }); assert.equal(did('tool_call', { calls: [{ name: 'mcp__airflow__send_message', arguments: {} }] }), null)
  assert.deepEqual(did('edit', { filePath: '/r/x/y.css' }), { kind: 'edit', label: 'Editing x/y.css', path: '/r/x/y.css' })
  assert.equal(did('developer__shell', { command: 'pwd' })!.label, 'Running pwd'); assert.equal(did('something_new', {})!.kind, 'note')
})
