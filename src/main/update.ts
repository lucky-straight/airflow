// Finds a newer release, downloads the right file for this computer and checks it before anybody opens it.
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

// The number stays the same when the account or the repository changes name, and nobody else can take it.
const REPO = '1509885114', LATEST = `https://api.github.com/repositories/${REPO}/releases/latest`
const PAGE = 'https://github.com/lucky-straight/airflow/releases/latest', TAG = /^https:\/\/github\.com\/[A-Za-z0-9-]+\/airflow\/releases\/tag\/v(\d+\.\d+\.\d+)$/
const HOME = /^https:\/\/github\.com\/[A-Za-z0-9-]+\/airflow\/releases\/download\//
export interface Release { version: string; file: string; url: string; sums: string }

const nameFor = (platform: NodeJS.Platform, arch: string): string => (platform === 'darwin' ? `Airflow-mac-${arch}.dmg` : 'Airflow-win-x64.exe')
/** Compares 1.10.0 and 1.9.2 by number. Anything that is not a plain version counts as not newer. */
export function newer(a: string, b: string): boolean {
  const parts = (v: string): number[] | null => (/^\d+\.\d+\.\d+$/.test(v) ? v.split('.').map(Number) : null)
  const x = parts(a), y = parts(b)
  if (!x || !y) return false
  const i = x.findIndex((n, k) => n !== y[k])
  return i >= 0 && x[i] > y[i]
}
/** The same answer from the public page, which has no limit by the hour. Its address has a name in it, and a name can change hands: the page has to say that it is our repository, by number. */
async function fromPage(get: typeof fetch): Promise<{ version: string; base: string }> {
  const r = await get(PAGE, { headers: { 'user-agent': 'airflow-desktop' }, signal: AbortSignal.timeout(20_000) }), version = r.ok ? TAG.exec(r.url)?.[1] : undefined
  if (!version || !(await r.text()).split('</head>')[0].includes(`<meta name="octolytics-dimension-repository_id" content="${REPO}"`)) throw new Error('GitHub did not say which version is the latest')
  return { version, base: r.url.replace('/tag/', '/download/') + '/' }
}
/** Null: this is the latest one. When nobody could be asked it throws, so that it is tried again soon. GitHub answers 60 times an hour to everybody behind one connection, and many more to somebody who signed in. */
export async function look(current: string, platform: NodeJS.Platform, arch: string, get: typeof fetch = fetch, token?: string | null): Promise<Release | null> {
  const r = await get(LATEST, { headers: { 'user-agent': 'airflow-desktop', ...(token ? { authorization: `Bearer ${token}` } : {}) }, signal: AbortSignal.timeout(15_000) }).catch(() => null)
  if (!r?.ok) {
    const { version, base } = await fromPage(get), file = nameFor(platform, arch)
    return newer(version, current) ? { version, file, url: base + file, sums: base + 'SHA256SUMS.txt' } : null
  }
  const d = (await r.json()) as { tag_name: string; assets: { name: string; browser_download_url: string }[] }
  const version = d.tag_name.replace(/^v/, ''), file = nameFor(platform, arch)
  const link = (n: string): string | undefined => d.assets.find((a) => a.name === n && HOME.test(a.browser_download_url))?.browser_download_url
  const url = link(file), sums = link('SHA256SUMS.txt')
  return newer(version, current) && url && sums ? { version, file, url, sums } : null
}
/** What to download when somebody says yes. The card may have been there for hours, and something newer may be out. If nobody answers, the one on the card is still good. */
export const freshest = async (known: Release | null, again: () => Promise<Release | null>): Promise<Release | null> => (await again().catch(() => null)) ?? known
const hash = async (file: string): Promise<string> => { const h = createHash('sha256'); await pipeline(createReadStream(file), h); return h.digest('hex') }

/** Returns the path of a file whose fingerprint matches the published one. */
export async function download(r: Release, dir: string, progress: (percent: number) => void, get: typeof fetch = fetch): Promise<string> {
  const sums = await get(r.sums, { signal: AbortSignal.timeout(15_000) })
  const want = sums.ok ? (await sums.text()).split('\n').map((l) => l.trim().split(/\s+\*?/)).find(([, name]) => name === r.file)?.[0] : null
  if (!want || !/^[0-9a-f]{64}$/.test(want)) throw new Error('I could not check that download, so I left it alone')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, `${r.version}-${r.file}`), part = file + '.part'
  if (existsSync(file) && (await hash(file)) === want) return file
  for (const old of readdirSync(dir)) rmSync(join(dir, old), { force: true })
  const res = await get(r.url)
  if (!res.ok || !res.body) throw new Error('the download did not start. Try again in a bit')
  const total = Number(res.headers.get('content-length')) || 0, seen = createHash('sha256')
  let got = 0, last = -1
  await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), new Transform({
    transform(chunk: Buffer, _e, next) {
      seen.update(chunk); got += chunk.length
      const p = total ? Math.min(100, Math.floor((got / total) * 100)) : 0
      if (p !== last) { last = p; progress(p) }
      next(null, chunk)
    }
  }), createWriteStream(part, { mode: 0o600 }))
  if (seen.digest('hex') !== want) { rmSync(part, { force: true }); throw new Error('that download arrived broken, so I threw it away. Try again') }
  renameSync(part, file)
  return file
}
