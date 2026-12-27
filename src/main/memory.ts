// What an agent remembers, and what it reads every time it starts. These are its own files, in its own places:
// Airflow only shows them and saves what a person changes.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { notesFile } from './agenda.ts'
import { fileName, projectOf, write, type Machine } from './connect.ts'
import type { LocalHarness } from './keep.ts'
import type { MemoryFile } from '../shared/ipc.ts'

const LIMIT = 512 * 1024
interface Spot { file: string; sort: MemoryFile['sort']; /** Listed even when it is not there yet. */ offer?: boolean }
const inside = (dir: string, end = /\.md$/): string[] => { try { return readdirSync(dir).filter((f) => end.test(f)).sort().map((f) => join(dir, f)) } catch { return [] } }
/** Claude Code names the folder of a project after its path. */
const mangled = (dir: string): string => dir.replace(/[^A-Za-z0-9]/g, '-')
export function memoryDir(m: Machine, h: Pick<LocalHarness, 'kind' | 'dir'>): string | null {
  if (h.kind === 'hermes-agent') return join(m.home, '.hermes/memories')
  if (h.kind !== 'claude-code' || !h.dir) return null
  const root = join(m.env.CLAUDE_CONFIG_DIR ?? join(m.home, '.claude'), 'projects'), real = existsSync(h.dir) ? realpathSync(h.dir) : h.dir
  // One memory for a repository, whatever folder of it the agent works in.
  const all = [...new Set([projectOf(real), real, h.dir])].map((d) => join(root, mangled(d), 'memory'))
  return all.find(existsSync) ?? all[0]
}
function spots(m: Machine, h: Pick<LocalHarness, 'kind' | 'dir'> & { id?: string }): Spot[] {
  const claude = m.env.CLAUDE_CONFIG_DIR ?? join(m.home, '.claude'), dir = memoryDir(m, h)
  const here = (...names: string[]): Spot[] => (h.dir ? names.map((n, i): Spot => ({ file: join(h.dir!, n), sort: 'project', offer: i === 0 })) : [])
  const always = (file: string): Spot => ({ file, sort: 'always', offer: true })
  const kept = dir ? inside(dir).map((file): Spot => ({ file, sort: 'memory' })) : []
  const own: Record<string, () => Spot[]> = {
    'claude-code': () => [...here('CLAUDE.md', '.claude/CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md'), always(join(claude, 'CLAUDE.md'))],
    codex: () => [...here('AGENTS.md', 'AGENTS.override.md'), always(join(m.home, '.codex/AGENTS.md'))],
    opencode: () => [...here('AGENTS.md'), always(join(m.home, '.config/opencode/AGENTS.md'))],
    'hermes-agent': () => [...here('AGENTS.md', '.hermes.md'), always(join(m.home, '.hermes/SOUL.md'))],
    goose: () => [...here('.goosehints', 'AGENTS.md'), always(join(m.home, '.config/goose/.goosehints'))],
    'qwen-code': () => [...here('QWEN.md', 'AGENTS.md'), always(join(m.home, '.qwen/QWEN.md'))],
    crush: () => here('CRUSH.md', 'AGENTS.md'),
    cursor: () => [...here('AGENTS.md', '.cursorrules'), ...(h.dir ? inside(join(h.dir, '.cursor/rules'), /\.mdc?$/).map((file): Spot => ({ file, sort: 'project' })) : [])]
  }
  // What it asked Airflow to remember for it.
  const notes = h.id && existsSync(notesFile(m.data, h.id)) ? [{ file: notesFile(m.data, h.id), sort: 'memory' as const }] : []
  return [...(own[h.kind] ?? (() => here('AGENTS.md')))(), ...notes, ...kept]
}
const stamp = (text: string): string => createHash('sha256').update(text).digest('base64url').slice(0, 22)
const text = (file: string): string => readFileSync(file, 'utf8')

export function memories(m: Machine, h: Pick<LocalHarness, 'kind' | 'dir'> & { id?: string }): MemoryFile[] {
  return spots(m, h).flatMap(({ file, sort, offer }): MemoryFile[] => {
    const s = existsSync(file) ? statSync(file) : null
    if (s ? !s.isFile() : !offer) return []
    return [{ path: file, name: h.id && file === notesFile(m.data, h.id) ? 'Airflow notes.md' : basename(file), place: fileName(m, file), sort, size: s?.size ?? null, at: s?.mtimeMs ?? null }]
  })
}
/** Only the files of the list: the window never gets to choose a path of its own. */
function known(m: Machine, h: LocalHarness, path: string): Spot {
  const spot = spots(m, h).find((x) => x.file === path)
  if (!spot) throw new Error('that is not one of its files')
  return spot
}
export function readMemory(m: Machine, h: LocalHarness, path: string): { text: string; stamp: string } {
  const { file } = known(m, h, path)
  if (!existsSync(file)) return { text: '', stamp: '' }
  if (statSync(file).size > LIMIT) throw new Error('this file is too big to open here')
  const x = text(file)
  return { text: x, stamp: stamp(x) }
}
/** Agents write in these files as well, so a version that nobody saw is never overwritten. */
export function writeMemory(m: Machine, h: LocalHarness, path: string, next: string, seen: string): string {
  const { file } = known(m, h, path)
  if ((existsSync(file) ? stamp(text(file)) : '') !== seen) throw new Error('it changed in the meantime. Open it again to see the new version')
  write(m, file, next)
  return stamp(next)
}
/** A new note for the agents that keep theirs in a folder. */
export function addMemory(m: Machine, h: LocalHarness, name: string): string {
  const dir = memoryDir(m, h), clean = name.trim().toLowerCase().replace(/\.md$/, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  if (!dir) throw new Error('this one keeps no notes of its own')
  if (!clean) throw new Error('give it a name')
  const file = join(dir, `${clean}.md`)
  if (existsSync(file)) throw new Error('there is already one with that name')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  write(m, file, `# ${name.trim()}\n`)
  return file
}
/** Notes can go. A copy stays with the backups. */
export function dropMemory(m: Machine, h: LocalHarness, path: string): void {
  const { file, sort } = known(m, h, path)
  if (sort !== 'memory' || dirname(file) !== memoryDir(m, h)) throw new Error('only its notes can be deleted from here')
  if (!existsSync(file)) return
  write(m, file, ' '); rmSync(file, { force: true })
}
