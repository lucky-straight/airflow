// Conversations that a person already had with an agent on this computer, so that one can go on in Airflow.
// The records belong to the agents: they are only read, and only their title, folder and date leave this file.
import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Past } from '../shared/ipc.ts'
import { t } from '../shared/i18n.ts'
import type { Machine } from './connect.ts'
import type { LocalHarness } from './keep.ts'
import { codexFiles, peek } from './records.ts'

const MOST = 200, PIECE = 64 * 1024
/** It goes in a command line, so nothing in it can look like an option. */
export const SESSION_ID = /^[A-Za-z0-9][\w.-]{0,99}$/
const tidy = (s: unknown): string => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 160)
/** The first and the last part of a file. A long conversation weighs many megabytes, and what we need is at its two ends. */
function ends(file: string, size: number): [string, string] {
  const f = openSync(file, 'r')
  try {
    const part = (at: number): string => { const b = Buffer.alloc(Math.min(PIECE, size)); return b.toString('utf8', 0, readSync(f, b, 0, b.length, at)) }
    const head = part(0)
    return [head, size > PIECE ? part(size - PIECE) : head]
  } finally { closeSync(f) }
}
/** The last value of a field, wherever it is. The line around it may be cut, so it is not read as JSON. */
const field = (text: string, name: string, last = true): string => {
  const all = [...text.matchAll(new RegExp(`"${name}":("(?:[^"\\\\]|\\\\.)*")`, 'g'))]
  try { return JSON.parse((last ? all.at(-1) : all[0])?.[1] ?? '""') as string } catch { return '' }
}
/** The newest files of a kind, without opening any. */
const newest = (files: string[]): { file: string; at: number; size: number }[] => files.flatMap((file) => { try { const s = statSync(file); return s.size ? [{ file, at: s.mtimeMs, size: s.size }] : [] } catch { return [] } }).sort((a, b) => b.at - a.at).slice(0, MOST)

const claudeHome = (m: Machine): string => join(m.env.CLAUDE_CONFIG_DIR ?? join(m.home, '.claude'), 'projects')
const claudeFiles = (m: Machine): string[] => { const root = claudeHome(m); return existsSync(root) ? readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).flatMap((d) => readdirSync(join(root, d.name)).filter((f) => f.endsWith('.jsonl') && !f.startsWith('agent-')).map((f) => join(root, d.name, f))) : [] }
const FROM: Record<string, string> = { 'claude-vscode': 'VS Code', cli: 'Terminal', 'claude-desktop': 'Desktop app' }
const idOf = (file: string): string => file.split(/[\\/]/).at(-1)!.replace(/\.jsonl$/, '')

// Hermes is not here: an old conversation keeps the folder and the tools it had, so it would never find Airflow.
const lists: Record<string, (m: Machine) => Past[]> = {
  'claude-code': (m) => newest(claudeFiles(m)).flatMap(({ file, at, size }) => {
    const [head, tail] = ends(file, size), both = (n: string): string => field(tail, n) || field(head, n)
    const title = both('customTitle') || both('aiTitle') || both('lastPrompt'), dir = field(head, 'cwd', false) || field(tail, 'cwd')
    return title && dir ? [{ id: idOf(file), title, dir, at, from: FROM[field(head, 'entrypoint', false)] }] : []
  }),
  codex: (m) => newest(codexFiles(m.home)).flatMap(({ file, at, size }) => {
    const [head, tail] = ends(file, size), id = idOf(file).match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)?.[0], said = head.split('\n').find((l) => l.includes('"user_message"')) ?? tail.split('\n').findLast((l) => l.includes('"user_message"')) ?? ''
    return id && said ? [{ id, title: field(said, 'message'), dir: field(head, 'cwd', false), at }] : []
  }),
  opencode: (m) => rows(join(m.home, '.local/share/opencode/opencode.db'), `SELECT id, title, directory dir, time_updated at FROM session_v2 WHERE parent_id IS NULL AND time_archived IS NULL ORDER BY time_updated DESC LIMIT ${MOST}`),
  goose: (m) => rows(join(m.home, '.local/share/goose/sessions/sessions.db'), `SELECT id, COALESCE(NULLIF(name, ''), description) title, working_dir dir, CAST(strftime('%s', updated_at) AS INTEGER) * 1000 at FROM sessions WHERE session_type = 'user' AND archived_at IS NULL AND EXISTS (SELECT 1 FROM messages x WHERE x.session_id = sessions.id) ORDER BY updated_at DESC LIMIT ${MOST}`)
}
const rows = (file: string, sql: string): Past[] => (peek(file, (db) => db.prepare(sql).all()) ?? []) as unknown as Past[]
/** Agents that can go on from an old conversation. */
export const RESUMES = new Set(Object.keys(lists))
export const past = (m: Machine, kind: string): Past[] => (lists[kind]?.(m) ?? []).filter((x) => SESSION_ID.test(x.id)).map((x) => ({ id: x.id, title: tidy(x.title) || tidy(x.id), dir: x.dir || null, at: Math.round(Number(x.at) || 0), ...(x.from ? { from: x.from } : {}) }))
/** False when its record was deleted: opening the agent on it would only show an error. */
export const lives = (m: Machine, kind: string, id: string): boolean => (kind === 'claude-code' ? claudeFiles(m).some((f) => idOf(f) === id) : kind === 'codex' ? codexFiles(m.home).some((f) => f.includes(id)) : past(m, kind).some((x) => x.id === id))
/** The agent that already goes on from a conversation. */
export const holder = (all: LocalHarness[], kind: string, id: string): LocalHarness | undefined => all.find((x) => x.kind === kind && x.session?.id === id)
/** From the next time it opens, the agent goes on from this conversation. */
export function goOn(m: Machine, all: LocalHarness[], h: LocalHarness, s: { id: string; title: string }): void {
  if (!RESUMES.has(h.kind)) throw new Error('this agent cannot go on from an old chat')
  const other = holder(all.filter((x) => x !== h), h.kind, s.id)
  if (other) throw new Error(t('{name} already goes on from that conversation', { name: other.name }))
  if (!lives(m, h.kind, s.id)) throw new Error('that chat is not there any more')
  h.session = { id: s.id, title: s.title, copy: true }
}
