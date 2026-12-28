// Your phone and your computer, talking to each other. Agents live on a computer, so whatever has to do with them is asked there.
// It travels through the relay, closed with a key that only your own devices have.
import type { Engine } from './engine.ts'
import type { Computer, LocalHarnessInfo } from '../shared/ipc.ts'

/** What another device of yours may ask of a computer. Nothing here opens a terminal, picks a folder or shows a key. */
export const REACHABLE = new Set(['detect', 'models', 'setModel', 'startHarness', 'startLine', 'reopen', 'halt', 'strict', 'diff', 'peek', 'memories', 'readMemory', 'writeMemory', 'addMemory', 'dropMemory', 'brief', 'setBrief', 'attach', 'deleteHarness', 'repo', 'repoPage', 'myRepos', 'gifs', 'skillsIn', 'findSkills', 'addSkill'])
/** These begin with the id of an agent, so only the computer where it lives answers. */
const OF_AGENT = new Set(['models', 'setModel', 'startHarness', 'startLine', 'reopen', 'halt', 'strict', 'diff', 'peek', 'memories', 'readMemory', 'writeMemory', 'addMemory', 'dropMemory', 'brief', 'setBrief', 'deleteHarness'])
type Note = { is: 'ask'; n: string; name: string; args: unknown[] } | { is: 'answer'; n: string; ok?: unknown; error?: string }

/** The computer's side. */
export function answerRemote(engine: Engine, run: (name: string, args: unknown[]) => Promise<unknown>, allowed: () => boolean): void {
  const done = new Set<string>()
  engine.on('self', (raw) => {
    const q = raw as Note
    if (q?.is !== 'ask' || typeof q.name !== 'string' || !Array.isArray(q.args) || !REACHABLE.has(q.name) || done.has(q.n)) return
    const about = q.name === 'attach' ? q.args[1] : OF_AGENT.has(q.name) ? q.args[0] : null
    if (about && !engine.data.harnesses.some((h) => h.id === about)) return
    done.add(q.n); if (done.size > 1000) done.delete(done.values().next().value!)
    const reply = (x: { ok?: unknown; error?: string }): void => { void engine.tell({ is: 'answer', n: q.n, ...x } satisfies Note).catch(() => {}) }
    if (!allowed()) return reply({ error: 'this computer does not take requests from your other devices. You can change that in its settings' })
    run(q.name, q.args).then((ok) => reply({ ok }), (e: Error) => reply({ error: e.message }))
  })
}
/** The other side. */
export function askRemote(engine: Engine): (name: string, args: unknown[]) => Promise<unknown> {
  const waiting = new Map<string, (x: { ok?: unknown; error?: string }) => void>()
  engine.on('self', (raw) => { const a = raw as Note; if (a?.is === 'answer') waiting.get(a.n)?.(a) })
  const asleep = 'your computer is not reachable. Open Airflow there and try again'
  return (name, args) => new Promise((resolve, reject) => {
    const n = crypto.randomUUID(), end = (f: () => void): void => { clearTimeout(late); waiting.delete(n); f() }, late = setTimeout(() => end(() => reject(new Error(asleep))), 20_000)
    waiting.set(n, (a) => end(() => (a.error ? reject(new Error(a.error)) : resolve(a.ok))))
    engine.tell({ is: 'ask', n, name, args } satisfies Note).then((heard) => { if (!heard) end(() => reject(new Error(asleep))) }, (e: Error) => end(() => reject(e)))
  })
}

const KEY = 'computer:'
/** Tells the other devices which agents live here. */
export const showComputer = (engine: Engine, name: string, harnesses: LocalHarnessInfo[]): void => engine.store(KEY + engine.device, { id: engine.device, name: name.slice(0, 80), at: Date.now(), harnesses } satisfies Computer, 3000)
/** Keeps the list of computers that the others told about. */
export function computersOf(engine: Engine, changed: () => void): Map<string, Computer> {
  const all = new Map<string, Computer>()
  engine.on('stored', (key, value) => {
    if (!key.startsWith(KEY) || key === KEY + engine.device) return
    if (value) all.set(key, value as Computer); else all.delete(key)
    changed()
  })
  return all
}
