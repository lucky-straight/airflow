// Models that somebody runs or rents on their own, behind an address that speaks like OpenAI. Airflow never calls them:
// it writes them in the settings of the agents that can use them, the way their manuals say.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseDocument } from 'yaml'
import { t } from '../shared/i18n.ts'
import { fileName, MODEL_NAME, read, readJson, setJson, WAYS, which, write, type Machine } from './connect.ts'

export interface Endpoint { id: string; name: string; url: string; key: string; models: string[]; /** The kinds of agents that got it. */ kinds: string[] }
/** The agents that take models like these from a file. The others need somebody at their own settings. */
export const TAKES = ['opencode', 'hermes-agent', 'goose', 'qwen-code']

/** Its name in the settings of an agent. The prefix tells our entries from those of the person. */
export const slug = (name: string, taken: string[] = []): string => {
  const base = `airflow-${name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'models'}`
  let id = base
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`
  return id
}
const variable = (e: Endpoint): string => `${e.id.toUpperCase().replaceAll('-', '_')}_KEY`

/** People paste the address in many shapes. This is the part that every agent wants. */
export function tidyUrl(raw: string): string {
  let u: URL
  try { u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`) } catch { throw new Error('that does not look like an address') }
  if (u.username || u.password) throw new Error('put the key in its own field, not in the address')
  // Without encryption the key and the code would travel in the clear.
  if (u.protocol === 'http:' && !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[^.]+\.local|[^.:]+)$/i.test(u.hostname)) throw new Error('an address on the internet has to start with https://')
  return (u.origin + u.pathname).replace(/\/+$/, '').replace(/\/(chat\/completions|completions|models|responses)$/, '')
}
/** Not everybody answers like OpenAI: some give the bare list, or put it under another name, and call the name of a model in their own way. */
const listed = (got: unknown): unknown[] | null => [got, (got as { data?: unknown } | null)?.data, (got as { models?: unknown } | null)?.models].find((x) => Array.isArray(x)) as unknown[] | undefined ?? null
const called = (m: any): unknown => (typeof m === 'string' ? m : [m?.id, m?.model_id, m?.model, m?.name].find((x) => typeof x === 'string' && MODEL_NAME.test(x)))
/** Asks which models are there. Also finds out if the address was missing its last part. */
export async function ask(raw: string, key: string): Promise<{ url: string; models: string[] }> {
  const first = tidyUrl(raw)
  let problem = ''
  for (const url of /\/v\d+[a-z]*$/.test(first) ? [first] : [first, `${first}/v1`]) {
    const r = await fetch(`${url}/models`, { headers: key ? { authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(12_000) }).catch(() => null)
    if (!r) { problem ||= 'nobody answers at that address'; break }
    if (r.status === 401 || r.status === 403) throw new Error('it answers, but it does not accept that key')
    const got = r.ok ? await r.json().catch(() => null) as unknown : null, list = listed(got)
    if (list) return { url, models: [...new Set(list.map(called).filter((x): x is string => typeof x === 'string' && MODEL_NAME.test(x)))].slice(0, 500) }
    problem = 'it answers, but not with a list of models'
  }
  throw new Error(problem)
}

const newer = new Map<string, boolean>()
/** The second version of OpenCode changed the shape of its settings, and still reads neither of the two for the other. */
function second(m: Machine, data: any): boolean {
  if (data.providers) return true
  const bin = which(m, 'opencode')
  if (!bin) return !data.provider
  if (!newer.has(bin)) try { newer.set(bin, Number(execFileSync(bin, ['--version'], { timeout: 8000, encoding: 'utf8', env: m.env, windowsHide: true, shell: bin.endsWith('.cmd') }).match(/(\d+)\./)?.[1]) >= 2) } catch { newer.set(bin, true) }
  return newer.get(bin)!
}
const each = <T>(list: string[], make: (x: string) => T): Record<string, T> => Object.fromEntries(list.map((x) => [x, make(x)]))

/** Writes it in the settings of one kind of agent or, with `on` false, takes it out. */
export function put(m: Machine, kind: string, e: Endpoint, on: boolean): void {
  const file = WAYS[kind]!.files!(m)[0]
  if (kind === 'goose') {
    const own = join(dirname(file), 'custom_providers', `${e.id}.json`)
    if (!on) { rmSync(own, { force: true }); return }
    mkdirSync(dirname(own), { recursive: true })
    write(m, own, JSON.stringify({ name: e.id, engine: 'openai', display_name: e.name, description: 'Added by Airflow', api_key_env: e.key ? variable(e) : '', base_url: e.url, models: e.models.map((name) => ({ name, context_limit: 128_000 })), supports_streaming: true, requires_auth: !!e.key }, null, 2) + '\n')
    return
  }
  if (!on && !existsSync(file)) return
  if (kind === 'hermes-agent') {
    const doc = parseDocument(read(file))
    if (doc.errors.length) throw new Error(t('{file} has a typo in it, so I left it alone. Fix it and try again.', { file: fileName(m, file) }))
    const list = (doc.toJS()?.custom_providers ?? []) as { name?: string }[]
    if (!Array.isArray(list)) throw new Error(t('{file} has a typo in it, so I left it alone. Fix it and try again.', { file: fileName(m, file) }))
    // From the end, so that the places of the others do not move. The comments around them stay.
    for (let i = list.length - 1; i >= 0; i--) if (list[i]?.name === e.id) doc.deleteIn(['custom_providers', i])
    const entry = { name: e.id, base_url: e.url, ...(e.key ? { api_key: e.key } : {}), models: each(e.models, () => ({})) }
    if (on) { if (list.length) doc.addIn(['custom_providers'], doc.createNode(entry)); else doc.set('custom_providers', doc.createNode([entry])) } else if (list.length && list.every((x) => x?.name === e.id)) doc.delete('custom_providers')
    write(m, file, doc.toString({ lineWidth: 0 }))
    return
  }
  const { text, data } = readJson(m, file)
  if (kind === 'qwen-code') {
    const mine = ((data.modelProviders?.openai ?? []) as { envKey?: string }[]).filter((x) => x.envKey !== variable(e))
    const all = on ? [...mine, ...e.models.map((id) => ({ id, name: `${id} (${e.name})`, envKey: variable(e), baseUrl: e.url }))] : mine
    let next = on || data.modelProviders?.openai ? setJson(text, ['modelProviders', 'openai'], all.length ? all : undefined) : text
    // Servers without a key still want one to be there.
    if (on || data.env?.[variable(e)] !== undefined) next = setJson(next, ['env', variable(e)], on ? e.key || 'none' : undefined)
    write(m, file, next)
    return
  }
  const v2 = second(m, data), path = [v2 ? 'providers' : 'provider', e.id]
  if (!on) { let next = text; for (const p of ['providers', 'provider']) if (data[p]?.[e.id]) next = setJson(next, [p, e.id], undefined); write(m, file, next); return }
  write(m, file, setJson(text, path, v2
    ? { name: e.name, package: '@opencode/ai/providers/openai-compatible', settings: { baseURL: e.url, apiKey: e.key || 'none' }, models: each(e.models, (name) => ({ name, capabilities: { tools: true, input: ['text'], output: ['text'] } })) }
    : { npm: '@ai-sdk/openai-compatible', name: e.name, options: { baseURL: e.url, apiKey: e.key || 'none' }, models: each(e.models, (name) => ({ name })) }))
}
/** goose reads keys only from its environment, so the script that opens it carries them. */
export const extraEnv = (kind: string, list: Endpoint[]): Record<string, string> => (kind === 'goose' ? Object.fromEntries(list.filter((e) => e.key && e.kinds.includes(kind)).map((e) => [variable(e), e.key])) : {})
