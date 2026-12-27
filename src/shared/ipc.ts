import type { Language } from './i18n.ts'
import type { HarnessLive, Live, SpaceEvent } from './events.ts'
export interface LocalHarnessInfo { id: string; name: string; kind: string; dir: string | null; connectedAt: number | null; auto: boolean; strict: boolean; model: string | null; repo: string | null }
export interface Me {
  id: string; name: string; avatar: string | null; relay: string; contactLink: string; harnesses: LocalHarnessInfo[]
  theme: 'system' | 'light' | 'dark'; notifications: boolean; port: number; hostError: string | null
  language: Language; /** What the computer speaks, best first. */ languages: string[]; giphy: boolean
  /** Your own models. The keys never leave the main process. */ endpoints: { id: string; name: string; url: string; models: string[]; kinds: string[]; locked: boolean }[]
  github: boolean; githubApp: boolean; read: Record<string, Record<string, number>>; version: string; platform: string
}
/** A file that an agent reads: its own notes, what it reads in this project, what it reads everywhere. */
export interface MemoryFile { path: string; name: string; /** The path as people write it. */ place: string; sort: 'memory' | 'project' | 'always'; /** Null when it is not there yet. */ size: number | null; at: number | null }
export interface SpaceDump { id: string; events: SpaceEvent[]; error: string | null }
/** Opening an agent: a new line for its service, the window, the agent starting, its first knock, and then it is in. `closed` and `quiet` are the ways it can go wrong. */
export type WakeStep = 'line' | 'window' | 'trust' | 'boot' | 'hello' | 'in' | 'closed' | 'quiet'
export type Push =
  | { t: 'me'; me: Me } | { t: 'space'; space: SpaceDump } | { t: 'gone'; space: string } | { t: 'event'; space: string; event: SpaceEvent }
  | { t: 'live'; space: string; author: string; live: Live } | { t: 'status'; status: string } | { t: 'link'; link: string }
  | { t: 'wake'; id: string; step: WakeStep } | { t: 'term'; id: string; data: string | null }
  | { t: 'device'; userCode: string; url: string } | { t: 'show'; space: string; channel: string } | { t: 'update'; percent: number }
export interface Boot { me: Me | null; spaces: SpaceDump[]; status: string; live: Record<string, HarnessLive>; link: string | null }
