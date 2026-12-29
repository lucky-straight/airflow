import type { SpaceDump } from '../shared/ipc.ts'

/** The channel that a notice opens, from the address of the page. Anybody can write an address, so what comes out is a Space and a channel that this person already has, or nothing. */
export function placeIn(hash: string, spaces: SpaceDump[]): { space: string; channel: string } | null {
  const [, space, channel] = hash.match(/^#show\/([\w-]+)\/([\w-]+)$/) ?? []
  const s = spaces.find((x) => x.id === space), made = s?.events.find((e) => e.body.type === 'channel.create' && e.id === channel)
  return s && made ? { space: s.id, channel: made.id } : null
}
