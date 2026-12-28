// What an agent writes down about itself while it works: the model, the tokens and the tools it uses.
// Agents without hooks do not tell us anything, but they keep a record on this computer. It is only read, never written.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Step, Usage } from '../shared/events.ts'
import { classify } from './policy.ts'

export interface Did extends Step { path?: string }
/** `mark` is how far the record was read. The first look only finds the place: what happened before is not news. */
export interface Reading { usage: Partial<Usage> | null; did: Did[]; mark: Mark }
export interface Mark { session: string; at: number }
type Args = Record<string, unknown>

const OURS = /airflow|wait_for_messages|send_message|update_board|get_context|read_messages/
const NAMES: [RegExp, string][] = [
  [/^(developer__)?(terminal|bash|shell|shell_command|exec_command|local_shell|execute_code|process|unified_exec)$/, 'Bash'], [/^(developer__)?(write_file|write|create_file)$/, 'Write'],
  [/^(developer__)?(patch|edit|multiedit|apply_patch|str_replace|text_editor|edit_file)$/, 'Edit'], [/^(developer__)?(read_file|read|view|list|ls|tree|analyze)$/, 'Read'],
  [/^(search_files|grep|glob|codesearch|find)$/, 'Grep'], [/^(web_search|websearch|search_web)$/, 'WebSearch'], [/^(web_extract|webfetch|web_fetch|fetch|browser_navigate)$/, 'WebFetch'], [/^(delegate_task|task|subagent|delegate)$/, 'Agent']
]
const text = (v: unknown): string => (Array.isArray(v) ? v.map(String).at(-1) ?? '' : typeof v === 'string' ? v : '')
/** The same tool has another name in every agent. */
export function did(name: string, raw: unknown): Did | null {
  if (OURS.test(name) || /^tool_(search|describe)$/.test(name)) return null
  let a: Args = {}
  if (typeof raw === 'string') { try { a = JSON.parse(raw) as Args } catch { a = { input: raw } } } else if (raw && typeof raw === 'object') a = raw as Args
  // Hermes reaches the tools of others through one of its own.
  if (name === 'tool_call') { const x = (Array.isArray(a.calls) ? a.calls[0] : a) as { name?: unknown; arguments?: unknown } | undefined; return x?.name && x.name !== name ? did(String(x.name), x.arguments) : null }
  const known = NAMES.find(([re]) => re.test(name))?.[1] ?? name
  const patch = text(a.input ?? a.patch).match(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/m)?.[1]
  const path = text(a.path ?? a.file_path ?? a.filePath ?? a.file ?? a.filename) || patch || ''
  const { kind, label } = classify(known, { command: text(a.command ?? a.cmd ?? a.code), file_path: path, pattern: text(a.pattern ?? a.query ?? a.glob), url: text(a.url ?? a.urls), query: text(a.query), description: text(a.description ?? a.goal ?? a.task ?? a.prompt) })
  return { kind, label: label.slice(0, 200), ...((kind === 'edit' || kind === 'create') && path ? { path } : {}) }
}

/** Runs some queries on the record of an agent that may be writing it right now. */
export function peek<T>(file: string, look: (db: DatabaseSync) => T): T | null {
  if (!existsSync(file)) return null
  const db = new DatabaseSync(file, { readOnly: true, timeout: 200 })
  try { return look(db) } finally { db.close() }
}
const num = (v: unknown): number => Number(v) || 0
const parse = (s: unknown): any => { try { return JSON.parse(String(s)) } catch { return null } }

/** Only the session that talks to Airflow is looked at: whatever else runs in the same program is nobody's business here. */
const readers: Record<string, (home: string, dir: string | null, mark: Mark | null) => Reading | null> = {
  'hermes-agent': (home, _dir, mark) => peek(join(home, '.hermes/state.db'), (db) => {
    const s = db.prepare(`SELECT s.id, s.model, s.input_tokens i, s.output_tokens o, s.cache_write_tokens w FROM sessions s WHERE COALESCE(s.last_activity_at, s.started_at) > ? AND EXISTS (SELECT 1 FROM messages m WHERE m.session_id = s.id AND m.role = 'assistant' AND m.tool_calls LIKE '%wait_for_messages%') ORDER BY COALESCE(s.last_activity_at, s.started_at) DESC LIMIT 1`).get(Date.now() / 1000 - 86_400) as any
    if (!s) return null
    const usage = { model: s.model ? String(s.model).slice(0, 80) : null, tokens: num(s.i) + num(s.o) + num(s.w) }
    if (mark?.session !== s.id) return { usage, did: [], mark: { session: s.id, at: num((db.prepare('SELECT MAX(id) n FROM messages WHERE session_id = ?').get(s.id) as any)?.n) } }
    const rows = db.prepare(`SELECT id, tool_calls t FROM messages WHERE session_id = ? AND id > ? AND role = 'assistant' AND tool_calls IS NOT NULL ORDER BY id LIMIT 60`).all(s.id, mark!.at) as any[]
    return { usage, did: rows.flatMap((r) => (parse(r.t) as any[] | null ?? []).map((c) => did(String(c?.function?.name ?? c?.name ?? ''), c?.function?.arguments ?? c?.arguments))).filter((x) => x !== null), mark: { session: s.id, at: num(rows.at(-1)?.id ?? mark!.at) } }
  }),
  opencode: (home, dir, mark) => peek(join(home, '.local/share/opencode/opencode.db'), (db) => {
    const s = db.prepare(`SELECT s.id, s.model, s.tokens_input i, s.tokens_output o, s.tokens_reasoning r, s.tokens_cache_write w FROM session_v2 s WHERE s.time_updated > ? AND (? IS NULL OR s.directory = ?) AND EXISTS (SELECT 1 FROM session_part p WHERE p.session_id = s.id AND p.type = 'tool' AND p.data LIKE '%wait_for_messages%') ORDER BY s.time_updated DESC LIMIT 1`).get(Date.now() - 86_400_000, dir, dir) as any
    if (!s) return null
    const m = parse(s.model), usage = { model: String(m?.modelID ?? m?.id ?? (m ? '' : s.model ?? '')).slice(0, 80) || null, tokens: num(s.i) + num(s.o) + num(s.r) + num(s.w) }
    if (mark?.session !== s.id) return { usage, did: [], mark: { session: s.id, at: num((db.prepare('SELECT MAX(rowid) n FROM session_part WHERE session_id = ?').get(s.id) as any)?.n) } }
    const out: Did[] = []
    let at = mark!.at
    for (const r of db.prepare(`SELECT rowid n, data d FROM session_part WHERE session_id = ? AND rowid > ? AND type = 'tool' ORDER BY rowid LIMIT 60`).all(s.id, at) as any[]) {
      const p = parse(r.d)
      // Its arguments are still being written: next time.
      if (p?.state?.status === 'pending' || p?.state?.status === 'streaming') break
      at = num(r.n)
      const x = did(String(p?.name ?? p?.tool ?? ''), p?.state?.input)
      if (x) out.push(x)
    }
    return { usage, did: out, mark: { session: s.id, at } }
  }),
  goose: (home, dir, mark) => peek(join(home, '.local/share/goose/sessions/sessions.db'), (db) => {
    const s = db.prepare(`SELECT s.id, s.model_config_json m, s.accumulated_total_tokens t, s.total_tokens l FROM sessions s WHERE s.updated_at > datetime('now', '-1 day') AND (? IS NULL OR s.working_dir = ?) AND EXISTS (SELECT 1 FROM messages m WHERE m.session_id = s.id AND m.content_json LIKE '%wait_for_messages%') ORDER BY s.updated_at DESC LIMIT 1`).get(dir, dir) as any
    if (!s) return null
    const m = parse(s.m), size = num(m?.context_limit), usage = { model: m?.model_name ? String(m.model_name).slice(0, 80) : null, tokens: num(s.t), ...(size && s.l ? { context: Math.min(100, Math.round((num(s.l) / size) * 100)) } : {}) }
    if (mark?.session !== s.id) return { usage, did: [], mark: { session: s.id, at: num((db.prepare('SELECT MAX(id) n FROM messages WHERE session_id = ?').get(s.id) as any)?.n) } }
    const rows = db.prepare(`SELECT id, content_json c FROM messages WHERE session_id = ? AND id > ? AND role = 'assistant' ORDER BY id LIMIT 60`).all(s.id, mark!.at) as any[]
    return { usage, did: rows.flatMap((r) => (parse(r.c) as any[] | null ?? []).filter((c) => c?.toolCall?.value).map((c) => did(String(c.toolCall.value.name), c.toolCall.value.arguments))).filter((x) => x !== null), mark: { session: s.id, at: num(rows.at(-1)?.id ?? mark!.at) } }
  })
}
export const recorded = (kind: string): boolean => kind === 'codex' || kind in readers
export const readRecord = (kind: string, home: string, dir: string | null, mark: Mark | null): Reading | null => readers[kind]?.(home, dir, mark) ?? null

// --- Codex keeps one file per session ---------------------------------------------------

/** All its sessions, in folders by year, month and day. */
export const codexFiles = (home: string): string[] => { const at = join(home, '.codex/sessions'); return existsSync(at) ? readdirSync(at, { recursive: true }).map(String).filter((f) => f.endsWith('.jsonl')).map((f) => join(at, f)) : [] }
/** The session of today or yesterday that works in this folder and talks to Airflow. */
export function codexSession(home: string, dir: string): string | null {
  for (const ago of [0, 1]) {
    const d = new Date(Date.now() - ago * 86_400_000), two = (n: number): string => String(n).padStart(2, '0')
    const at = join(home, '.codex/sessions', String(d.getFullYear()), two(d.getMonth() + 1), two(d.getDate()))
    if (!existsSync(at)) continue
    for (const name of readdirSync(at).filter((f) => f.endsWith('.jsonl')).sort().reverse().slice(0, 10)) {
      const all = readFileSync(join(at, name), 'utf8')
      if (all.slice(0, all.indexOf('\n')).includes(JSON.stringify(dir)) && all.includes('wait_for_messages')) return join(at, name)
    }
  }
  return null
}
export async function readCodex(file: string, mark: Mark | null): Promise<Reading | null> {
  const size = (await stat(file).catch(() => null))?.size ?? 0, first = mark?.session !== file, from = first ? 0 : mark!.at
  if (size <= from) return null
  const f = await open(file)
  try {
    const buf = Buffer.alloc(Math.min(size - from, 64 * 1024 * 1024))
    await f.read(buf, 0, buf.length, from)
    const end = buf.lastIndexOf(10) + 1, lines = buf.subarray(0, end).toString().split('\n'), last = lines.findLast((l) => l.includes('"token_count"')), model = lines.findLast((l) => l.includes('"turn_context"'))
    const usage: Partial<Usage> = { ...(last ? codexUsage(last) : {}) }
    if (model) usage.model = parse(model)?.payload?.model ?? null; else delete usage.model
    return {
      usage, mark: { session: file, at: from + end },
      did: first ? [] : lines.filter((l) => l.includes('_call"')).map((l) => parse(l)?.payload).filter((p) => p?.type === 'function_call' || p?.type === 'custom_tool_call').map((p) => did(String(p.name), p.arguments ?? p.input)).filter((x) => x !== null)
    }
  } finally { await f.close() }
}

interface CodexWindow { used_percent: number; window_minutes?: number; resets_at?: number }
export function codexUsage(line: string): Usage | null {
  const p = (JSON.parse(line) as { payload?: { type?: string; info?: { total_token_usage?: { total_tokens?: number }; last_token_usage?: { total_tokens?: number }; model_context_window?: number }; rate_limits?: { primary?: CodexWindow; secondary?: CodexWindow } } }).payload
  if (p?.type !== 'token_count') return null
  const window = p.info?.model_context_window, used = p.info?.last_token_usage?.total_tokens
  return {
    tokens: p.info?.total_token_usage?.total_tokens ?? 0, model: null,
    context: window && used ? Math.round((used / window) * 100) : null,
    limits: [p.rate_limits?.primary, p.rate_limits?.secondary].filter((w) => !!w).map((w) => ({
      label: !w.window_minutes ? 'limit' : w.window_minutes >= 1440 ? `${Math.round(w.window_minutes / 1440)}d` : `${Math.round(w.window_minutes / 60)}h`,
      used: w.used_percent, resetsAt: w.resets_at ? w.resets_at * 1000 : null
    }))
  }
}
