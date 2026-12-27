// Skills are folders with a SKILL.md: instructions that an agent reads when it needs them. They come from GitHub, from a folder here, or are written by hand.
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join, relative } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { parse } from 'yaml'
import type { Engine } from './engine.ts'
import { mimeOf } from '../shared/mime.ts'
import { secret } from './policy.ts'

export interface Offer { path: string; name: string; description: string; files: number; size: number }
/** Something found in the public directory. `installs` is what the directory says. */
export interface Hit { repo: string; name: string; installs: number }
interface Parcel { at: number; files: Map<string, Buffer> }

const REPO = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/
const MAX_ARCHIVE = 60 * 1024 * 1024, MAX_OPEN = 300 * 1024 * 1024, MAX_SKILL = 10 * 1024 * 1024
const parcels = new Map<string, Parcel>()

/** The files of a tar archive, without the folder that GitHub puts around them. Links are left out: they could point anywhere. */
export function untar(tar: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>()
  const word = (from: number, n: number): string => { const b = tar.subarray(from, from + n), end = b.indexOf(0); return b.subarray(0, end < 0 ? n : end).toString() }
  let long = ''
  for (let i = 0; i + 512 <= tar.length; ) {
    if (!tar[i]) break
    const size = parseInt(word(i + 124, 12).trim(), 8) || 0, kind = String.fromCharCode(tar[i + 156]), body = tar.subarray(i + 512, i + 512 + size)
    const name = long || [word(i + 345, 155), word(i, 100)].filter(Boolean).join('/')
    if (kind === 'x') long = body.toString().match(/(?:^|\n)\d+ path=([^\n]*)\n/)?.[1] ?? ''
    else if (kind === 'L') long = body.toString().replace(/\0+$/, '')
    else { if ((kind === '0' || kind === '\0') && !name.split('/').includes('..')) out.set(name.split('/').slice(1).join('/'), Buffer.from(body)); if (kind !== 'g') long = '' }
    i += 512 + Math.ceil(size / 512) * 512
  }
  return out
}
/** What a SKILL.md says about itself, and the instructions below it. */
export function readSkill(text: string, fallback: string): { name: string; description: string; text: string } {
  const m = text.replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  let head: Record<string, unknown> = {}
  try { head = (m && (parse(m[1]) as Record<string, unknown>)) || {} } catch { /* a colon in the wrong place: the name of the folder will do */ }
  const name = String(head.name ?? fallback).replace(/[^\p{L}\p{N} ._-]+/gu, '-').replace(/^[^\p{L}\p{N}]+/u, '').slice(0, 64) || 'skill'
  return { name, description: String(head.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 1000), text: (m ? m[2] : text).trim() }
}
/** Accepts `owner/name` and any address inside a repository. */
export const repoName = (x: string): string => { const m = x.trim().replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\.git$/, '').split(/[?#]/)[0].split('/').slice(0, 2).join('/'); if (!REPO.test(m)) throw new Error('write it like owner/name, or paste its GitHub address'); return m }

async function fetchRepo(repo: string, token: string | null): Promise<Map<string, Buffer>> {
  const known = parcels.get(repo)
  if (known && Date.now() - known.at < 10 * 60_000) return known.files
  const get = (url: string, headers: Record<string, string> = {}): Promise<Response> => fetch(url, { signal: AbortSignal.timeout(60_000), headers: { 'user-agent': 'airflow-desktop', ...headers } })
  let r = await get(`https://codeload.github.com/${repo}/tar.gz/HEAD`)
  // A private one needs the token, which goes to GitHub's own door and nowhere else.
  if (r.status === 404 && token) r = await get(`https://api.github.com/repos/${repo}/tarball`, { authorization: `Bearer ${token}` })
  if (!r.ok || !r.body) throw new Error('there is no such repository, or it is private')
  const parts: Uint8Array[] = []; let size = 0
  for await (const p of r.body as unknown as AsyncIterable<Uint8Array>) { if ((size += p.length) > MAX_ARCHIVE) throw new Error('that repository is too big to look inside'); parts.push(p) }
  const files = untar(gunzipSync(Buffer.concat(parts), { maxOutputLength: MAX_OPEN }))
  if (parcels.size > 4) parcels.delete(parcels.keys().next().value!)
  parcels.set(repo, { at: Date.now(), files })
  return files
}
const within = (files: Map<string, Buffer>, dir: string): [string, Buffer][] => [...files].filter(([p]) => (dir ? p.startsWith(dir + '/') : true)).map(([p, b]) => [dir ? p.slice(dir.length + 1) : p, b])
/** Every skill inside a repository. */
export async function offers(repo: string, token: string | null): Promise<Offer[]> {
  const files = await fetchRepo(repoName(repo), token), out: Offer[] = []
  for (const [path, body] of files) if (/(^|\/)SKILL\.md$/i.test(path)) {
    const dir = path.split('/').slice(0, -1).join('/'), mine = dir ? within(files, dir) : [[path, body] as [string, Buffer]]
    const { name, description } = readSkill(body.toString(), basename(dir) || repo.split('/')[1])
    out.push({ path: dir, name, description, files: mine.length - 1, size: mine.reduce((n, [, b]) => n + b.length, 0) })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}
/** Looks in skills.sh, a public directory. Only what was typed is sent. */
export async function search(query: string): Promise<Hit[]> {
  const r = await fetch(`https://skills.sh/api/search?limit=30&q=${encodeURIComponent(query.slice(0, 80))}`, { signal: AbortSignal.timeout(12_000), headers: { 'user-agent': 'airflow-desktop' } }).catch(() => null)
  if (!r?.ok) throw new Error('the directory does not answer right now')
  const list = ((await r.json()) as { skills?: { source?: string; name?: string; installs?: number }[] }).skills ?? []
  return list.filter((x) => REPO.test(x.source ?? '') && x.name).map((x) => ({ repo: x.source!, name: String(x.name).slice(0, 80), installs: Number(x.installs) || 0 }))
}

async function put(engine: Engine, space: string, files: [string, Buffer][], fallback: string, source: string | null, agents: string[] | null): Promise<string> {
  const main = files.find(([p]) => /^SKILL\.md$/i.test(p))
  if (!main) throw new Error('there is no SKILL.md in there')
  const { name, description, text } = readSkill(main[1].toString(), fallback), rest = files.filter(([p]) => p !== main[0] && !secret(p) && !/[\\:]/.test(p))
  if (text.length > 60_000 || rest.length > 100 || rest.reduce((n, [, b]) => n + b.length, 0) > MAX_SKILL) throw new Error('that skill is too big to share here')
  const old = Object.values(engine.space(space).state.skills).find((x) => x.name.toLowerCase() === name.toLowerCase())
  const sent: { path: string; file: Awaited<ReturnType<Engine['upload']>> }[] = []
  // A few at a time: the relay is shared with everybody.
  for (let i = 0; i < rest.length; i += 6) sent.push(...await Promise.all(rest.slice(i, i + 6).map(async ([path, data]) => ({ path, file: await engine.upload(space, basename(path), mimeOf(path), data) }))))
  await engine.publish(space, { type: 'skill.put', skill: old?.id ?? null, name, kind: 'skill', description, text, files: sent, agents: old ? old.agents : agents, source })
  return name
}
export async function fromGitHub(engine: Engine, space: string, repo: string, path: string, agents: string[] | null, token: string | null): Promise<string> {
  const name = repoName(repo), files = await fetchRepo(name, token)
  const mine = path ? within(files, path) : [...files].filter(([p]) => /^SKILL\.md$/i.test(p))
  return put(engine, space, mine, basename(path) || name.split('/')[1], `https://github.com/${name}${path ? `/tree/HEAD/${path}` : ''}`, agents)
}
export async function fromFolder(engine: Engine, space: string, dir: string, agents: string[] | null): Promise<string> {
  if (!await stat(join(dir, 'SKILL.md')).catch(() => null)) throw new Error('there is no SKILL.md in there')
  const out: [string, Buffer][] = []; let size = 0
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) {
    const full = join(e.parentPath, e.name), path = relative(dir, full).replaceAll('\\', '/')
    if (!e.isFile() || /(^|\/)(\.git|node_modules|\.DS_Store)(\/|$)/.test(path) || secret(path)) continue
    if (out.length > 101 || (size += (await stat(full)).size) > MAX_SKILL) throw new Error('that skill is too big to share here')
    out.push([path, await readFile(full)])
  }
  return put(engine, space, out, basename(dir), null, agents)
}
