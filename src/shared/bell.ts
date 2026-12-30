// What a person already saw behind the bell. It follows them on their devices, and two devices can say different things at the same time: joining what both know is always right.
import { z } from 'zod'

const mark = z.number().int().min(0), marks = z.record(z.string().max(64), mark)
export const bellSchema = z.object({
  /** Up to where somebody looked at the list, Space by Space: what came later still rings. */
  seen: marks,
  /** Up to where news that are not messages were cleared away. */
  done: marks,
  /** What arrived while the person was in that Space, or was put aside one by one: from here to there. */
  hush: z.record(z.string().max(64), z.array(z.tuple([mark, mark])).max(400))
})
export type BellMarks = z.infer<typeof bellSchema>
export const noMarks = (): BellMarks => ({ seen: {}, done: {}, hush: {} })
/** The oldest pieces go first: what is that old has been read by now. */
const PIECES = 100

function join(list: [number, number][]): [number, number][] {
  const out: [number, number][] = []
  for (const [a, b] of [...list].sort((x, y) => x[0] - y[0])) { const last = out.at(-1); if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b); else out.push([a, b]) }
  return out.slice(-PIECES)
}
const highest = (a: Record<string, number>, b: Record<string, number>): Record<string, number> => { const out = { ...a }; for (const [k, n] of Object.entries(b)) out[k] = Math.max(out[k] ?? 0, n); return out }
export function joinMarks(a: BellMarks, b: Partial<BellMarks>): BellMarks {
  const hush = { ...a.hush }
  for (const [k, list] of Object.entries(b.hush ?? {})) hush[k] = join([...(hush[k] ?? []), ...list])
  return { seen: highest(a.seen, b.seen ?? {}), done: highest(a.done, b.done ?? {}), hush }
}
export const hushed = (m: BellMarks, space: string, seq: number): boolean => !!m.hush[space]?.some(([a, b]) => seq >= a && seq <= b)
