import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'yaml'
import { ask, extraEnv, put, slug, tidyUrl, type Endpoint } from '../src/main/endpoints.ts'
import { addMemory, dropMemory, memories, memoryDir, readMemory, writeMemory } from '../src/main/memory.ts'
import { Terminals } from '../src/main/terminal.ts'
import { isCommand, isLocal, localUrl, ready, tidyLocal } from '../src/shared/commands.ts'
import type { Machine } from '../src/main/connect.ts'
import type { LocalHarness } from '../src/main/keep.ts'

const machine = (): Machine => { const home = realpathSync(mkdtempSync(join(tmpdir(), 'airflow-own-'))); return { home, platform: 'linux', env: { PATH: '' }, data: join(home, 'data') } }
const file = (m: Machine, path: string, text: string): string => { const f = join(m.home, path); mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, text); return f }
const E: Endpoint = { id: 'airflow-lab', name: 'Lab', url: 'http://localhost:11434/v1', key: 'k-1', models: ['qwen3', 'org/big'], kinds: ['goose'] }

test('own models: the settings of each agent get them, keep the rest, and give them back', () => {
  const m = machine()
  const hermes = file(m, '.hermes/config.yaml', '# mine\nmodel:\n  default: x\ncustom_providers:\n  - name: other # keep\n    base_url: https://a.b/v1\n')
  put(m, 'hermes-agent', E, true); put(m, 'hermes-agent', { ...E, models: ['one'] }, true)
  assert.deepEqual(parse(readFileSync(hermes, 'utf8')).custom_providers, [{ name: 'other', base_url: 'https://a.b/v1' }, { name: 'airflow-lab', base_url: E.url, api_key: 'k-1', models: { one: {} } }])
  put(m, 'hermes-agent', E, false)
  assert.match(readFileSync(hermes, 'utf8'), /^# mine\n[\s\S]*other # keep\n/); assert.ok(!readFileSync(hermes, 'utf8').includes('airflow'))

  const open = file(m, '.config/opencode/opencode.jsonc', '{\n  // mine\n  "providers": { "a": {} }\n}\n')
  put(m, 'opencode', E, true)
  assert.match(readFileSync(open, 'utf8'), /\/\/ mine/); assert.match(readFileSync(open, 'utf8'), /"baseURL": "http:\/\/localhost:11434\/v1"/)
  put(m, 'opencode', E, false); assert.ok(!readFileSync(open, 'utf8').includes('airflow-lab'))
  const first = machine(), old = file(first, '.config/opencode/opencode.json', '{ "provider": { "a": {} } }')
  put(first, 'opencode', E, true); assert.equal(JSON.parse(readFileSync(old, 'utf8')).provider['airflow-lab'].npm, '@ai-sdk/openai-compatible')

  put(m, 'goose', E, true)
  const goose = join(m.home, '.config/goose/custom_providers/airflow-lab.json')
  assert.ok(!readFileSync(goose, 'utf8').includes('k-1'), 'goose wants the key in its environment, not in the file')
  assert.deepEqual(extraEnv('goose', [E]), { AIRFLOW_LAB_KEY: 'k-1' }); assert.deepEqual(extraEnv('opencode', [E]), {})
  put(m, 'goose', E, false); assert.ok(!existsSync(goose))

  const qwen = file(m, '.qwen/settings.json', '{ "modelProviders": { "openai": [{ "id": "mine", "envKey": "X" }] }, "env": { "X": "1" } }')
  put(m, 'qwen-code', E, true); assert.equal(JSON.parse(readFileSync(qwen, 'utf8')).modelProviders.openai.length, 3)
  put(m, 'qwen-code', E, false); assert.deepEqual(JSON.parse(readFileSync(qwen, 'utf8')), { modelProviders: { openai: [{ id: 'mine', envKey: 'X' }] }, env: { X: '1' } })
})

test('own models: the address is tidied and the list is read', async () => {
  assert.equal(tidyUrl('https://api.x.dev/v1/chat/completions/'), 'https://api.x.dev/v1')
  assert.equal(tidyUrl('http://192.168.1.4:8000/v1'), 'http://192.168.1.4:8000/v1')
  assert.throws(() => tidyUrl('http://api.x.dev/v1'), /https/); assert.throws(() => tidyUrl('https://a:b@x.dev'), /own field/)
  assert.equal(slug('My Lab!', ['airflow-my-lab']), 'airflow-my-lab-2')
  const srv = createServer((q, r) => { if (q.url !== '/v1/models') { r.writeHead(404).end(); return } if (q.headers.authorization !== 'Bearer good') { r.writeHead(401).end(); return } r.end(JSON.stringify({ data: [{ id: 'a' }, { id: 'b c' }, { id: 'a' }, {}] })) })
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
  const at = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
  try {
    assert.deepEqual(await ask(at, 'good'), { url: `${at}/v1`, models: ['a'] })
    await assert.rejects(ask(at, 'bad'), /does not accept that key/)
  } finally { srv.close() }
})
test('own models: the list is found in every shape that servers give it', async () => {
  let said: unknown
  const srv = createServer((_q, r) => { r.end(JSON.stringify(said)) })
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
  const at = `http://127.0.0.1:${(srv.address() as { port: number }).port}/v1`
  try {
    for (const x of [[{ model_id: 'big', name: 'The Big One' }, { model_id: 'org/small' }], { models: [{ name: 'big' }, { model: 'org/small' }] }, { data: ['big', 'org/small'] }]) { said = x; assert.deepEqual((await ask(at, '')).models, ['big', 'org/small']) }
    said = { hello: 1 }; await assert.rejects(ask(at, ''), /not with a list/)
  } finally { srv.close() }
})

test('memory: only its own files, and never over a version that nobody saw', () => {
  const m = machine(), dir = join(m.home, 'proj'); mkdirSync(join(dir, '.git'), { recursive: true }); mkdirSync(join(dir, 'app'))
  const h = { id: 'h', kind: 'claude-code', dir: join(dir, 'app') } as LocalHarness
  assert.deepEqual(memories(m, h).map((x) => [x.name, x.sort, x.size]), [['CLAUDE.md', 'project', null], ['CLAUDE.md', 'always', null]])
  const note = addMemory(m, h, 'How we test')
  assert.equal(note, join(memoryDir(m, h)!, 'how-we-test.md')); assert.ok(memoryDir(m, h)!.endsWith(join(dir.replace(/[^A-Za-z0-9]/g, '-'), 'memory')))
  const seen = readMemory(m, h, note); assert.equal(seen.text, '# How we test\n')
  const next = writeMemory(m, h, note, 'new', seen.stamp)
  assert.throws(() => writeMemory(m, h, note, 'late', seen.stamp), /changed in the meantime/)
  writeMemory(m, h, note, 'newer', next)
  assert.throws(() => readMemory(m, h, join(m.home, '.ssh/id')), /not one of its files/)
  assert.throws(() => dropMemory(m, h, join(dir, 'app/CLAUDE.md')), /only its notes/)
  dropMemory(m, h, note); assert.ok(!existsSync(note))
})

test('commands: what gets a Run button and what really runs', () => {
  assert.ok(isCommand('bash', 'npm i')); assert.ok(isCommand(null, 'cd app\nnpm run dev')); assert.ok(!isCommand(null, 'hello there\nnpm i')); assert.ok(!isCommand('ts', 'npm i'))
  assert.equal(ready('cd bar-allangolo\nnpm install  # done ✓\nnpm run dev  # http://localhost:5174'), 'cd bar-allangolo && npm install && npm run dev')
  assert.equal(ready('echo "a # b" \'#c\' x#y'), 'echo "a # b" \'#c\' x#y')
  assert.equal(ready('$ npm test\nok 3\n$ git status'), 'npm test && git status')
  assert.equal(ready('npm i\nnpm t', true), 'npm i; npm t')
  assert.equal(ready('cat <<EOF\na\nEOF'), 'cat <<EOF\na\nEOF')
  assert.equal(ready('ls\u001b[2K\u202e x'), 'ls[2K x')
  assert.equal(localUrl('  \u001b[32m➜\u001b[39m  Local: \u001b[36mhttp://localhost:\u001b[1m5174\u001b[22m/\u001b[39m'), 'http://localhost:5174/')
  assert.equal(tidyLocal('5174'), 'http://localhost:5174/'); assert.equal(tidyLocal('http://0.0.0.0:80/x'), 'http://localhost/x'); assert.equal(tidyLocal('evil.com'), null)
  assert.ok(!isLocal('http://localhost.evil.com')); assert.ok(!isLocal('http://localhost@evil.com')); assert.ok(!isLocal('file:///etc'))
})

test('terminal: opens in the folder, answers, and closes', { skip: process.platform === 'win32' }, async () => {
  const m = machine(); let out = '', gone = false
  const all = new Terminals((_id, d) => { if (d === null) gone = true; else out += d })
  assert.throws(() => all.open(join(m.home, 'nope')), /not there/)
  const { id } = all.open(m.home)
  const until = async (f: () => boolean): Promise<void> => { for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 50)); assert.ok(f(), out) }
  all.write(id, 'echo "at=$(pwd)=" ${AIRFLOW_HOME:-clean}\r'); await until(() => out.includes(`at=${m.home}= clean`))
  all.close(id); await until(() => gone)
})
