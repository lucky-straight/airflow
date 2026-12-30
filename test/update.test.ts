import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { download, freshest, look, newer } from '../src/main/update.ts'
import { tmp } from './helpers.ts'

const HOME = 'https://github.com/lucky-straight/airflow/releases/download/v0.10.0/'
const names = ['Airflow-mac-arm64.dmg', 'Airflow-mac-x64.dmg', 'Airflow-win-x64.exe', 'SHA256SUMS.txt']
const release = (home = HOME): typeof fetch => async () => Response.json({ tag_name: 'v0.10.0', assets: names.map((name) => ({ name, browser_download_url: home + name })) })

test('only a higher version is an update', () => {
  assert.ok(newer('0.10.0', '0.9.9')); assert.ok(newer('1.0.0', '0.99.0')); assert.ok(newer('0.2.1', '0.2.0'))
  for (const [a, b] of [['0.1.0', '0.2.0'], ['0.2.0', '0.2.0'], ['0.3.0-beta', '0.2.0'], ['', '0.2.0'], ['nope', '0.2.0']]) assert.equal(newer(a, b), false, `${a} over ${b}`)
})
test('picks the file for this computer, and only from our releases', async () => {
  assert.equal((await look('0.2.0', 'darwin', 'arm64', release()))?.file, 'Airflow-mac-arm64.dmg')
  assert.equal((await look('0.2.0', 'win32', 'x64', release()))?.file, 'Airflow-win-x64.exe')
  assert.equal(await look('0.10.0', 'darwin', 'arm64', release()), null)
  assert.equal(await look('0.2.0', 'darwin', 'arm64', release('https://example.com/')), null)
  for (const home of ['https://github.com/lucky-straight/other/releases/download/v0.10.0/', 'https://github.com.example.com/lucky-straight/airflow/releases/download/v0.10.0/', 'http://github.com/lucky-straight/airflow/releases/download/v0.10.0/', 'https://example.com/https://github.com/lucky-straight/airflow/releases/download/v0.10.0/']) assert.equal(await look('0.2.0', 'darwin', 'arm64', release(home)), null, home)
})
test('updates keep coming when the account changes name', async () => {
  const asked: string[] = [], home = 'https://github.com/some-new-name/airflow/releases/download/v0.10.0/'
  const r = await look('0.2.0', 'darwin', 'arm64', async (url, init) => { asked.push(String(url)); return release(home)(url, init) })
  assert.equal(r?.url, home + 'Airflow-mac-arm64.dmg')
  assert.deepEqual(asked, ['https://api.github.com/repositories/1509885114/releases/latest'], 'asked by number, not by name')
})
test('when GitHub has enough of us for this hour, the public page says it', async () => {
  const page = (id = '1509885114', url = 'https://github.com/some-new-name/airflow/releases/tag/v0.10.0', body = ''): typeof fetch => async (u) => {
    if (String(u).startsWith('https://api.')) return new Response('rate limit', { status: 403 })
    return Object.defineProperty(new Response(`<head><meta name="octolytics-dimension-repository_id" content="${id}" /></head>${body}`), 'url', { value: url })
  }
  const r = await look('0.2.0', 'darwin', 'arm64', page()), base = 'https://github.com/some-new-name/airflow/releases/download/v0.10.0/'
  assert.deepEqual(r, { version: '0.10.0', file: 'Airflow-mac-arm64.dmg', url: base + 'Airflow-mac-arm64.dmg', sums: base + 'SHA256SUMS.txt' })
  assert.equal(await look('0.10.0', 'darwin', 'arm64', page()), null)
  // Somebody else took the name, says our number in a text of theirs, or the page is another one: no answer, and the window tries again soon.
  for (const [what, get] of Object.entries({ other: page('1'), text: page('1', undefined, '<meta name="octolytics-dimension-repository_id" content="1509885114" />'), place: page(undefined, 'https://github.com.example.com/x/airflow/releases/tag/v0.10.0'), none: page(undefined, 'https://github.com/x/airflow/releases'), offline: (async () => { throw new TypeError('fetch failed') }) as typeof fetch })) await assert.rejects(look('0.2.0', 'darwin', 'arm64', get), Error, what)
})
test('somebody who signed in to GitHub asks with their own limit', async () => {
  const seen: (string | null)[] = [], get: typeof fetch = async (u, init) => { seen.push(new Headers(init?.headers).get('authorization')); return release()(u, init) }
  await look('0.2.0', 'darwin', 'arm64', get, 'mine'); await look('0.2.0', 'darwin', 'arm64', get); assert.deepEqual(seen, ['Bearer mine', null])
})
test('the one that is downloaded is the latest of that moment, not the one found hours before', async () => {
  const known = (await look('0.2.0', 'darwin', 'arm64', release()))!, next = { ...known, version: '0.11.0' }
  assert.equal((await freshest(known, async () => next))?.version, '0.11.0')
  assert.equal(await freshest(known, async () => { throw new Error('no network') }), known)
  assert.equal(await freshest(null, async () => null), null)
})
test('a download that does not match its fingerprint is thrown away', async () => {
  const dir = tmp(), good = Buffer.from('new version'), r = (await look('0.2.0', 'win32', 'x64', release()))!
  const server = (body: Buffer): typeof fetch => async (url) => String(url).endsWith('SHA256SUMS.txt') ? new Response(`${createHash('sha256').update(good).digest('hex')}  Airflow-win-x64.exe\n`) : new Response(new Uint8Array(body), { headers: { 'content-length': String(body.length) } })
  await assert.rejects(download(r, dir, () => {}, server(Buffer.from('something else'))), /broken/)
  assert.deepEqual(readdirSync(dir), [])
  const seen: number[] = [], file = await download(r, dir, (p) => seen.push(p), server(good))
  assert.deepEqual(readFileSync(file), good); assert.equal(seen.at(-1), 100); assert.ok(existsSync(file))
})
test('without a published fingerprint nothing is downloaded', async () => {
  const r = (await look('0.2.0', 'win32', 'x64', release()))!
  const lists: [string, () => Response][] = [['missing', () => new Response('Not Found', { status: 404 })], ['without our file', () => new Response(`${'a'.repeat(64)}  Airflow-mac-arm64.dmg\n`)], ['not a fingerprint', () => new Response('nothing here  Airflow-win-x64.exe\n')]]
  for (const [what, list] of lists) {
    const dir = tmp(), asked: string[] = []
    await assert.rejects(download(r, dir, () => {}, async (url) => { asked.push(String(url)); return String(url).endsWith('SHA256SUMS.txt') ? list() : new Response('a program') }), /could not check/, what)
    assert.deepEqual(asked, [r.sums], what); assert.deepEqual(readdirSync(dir), [], what)
  }
  const bare: typeof fetch = async () => Response.json({ tag_name: 'v0.10.0', assets: names.slice(0, 3).map((name) => ({ name, browser_download_url: HOME + name })) })
  assert.equal(await look('0.2.0', 'win32', 'x64', bare), null, 'a release without the list is not offered')
})
