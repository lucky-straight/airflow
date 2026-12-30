import type { BellMarks } from './bell.ts'
import type { Language } from './i18n.ts'
import type { HarnessLive, Live, SpaceEvent } from './events.ts'
export interface LocalHarnessInfo { id: string; name: string; kind: string; dir: string | null; connectedAt: number | null; auto: boolean; strict: boolean; model: string | null; /** It still works with the model it had before. */ stale?: boolean; repo: string | null; /** The computer where it lives, when that is not this one. */ on?: string
  /** The title of the conversation it goes on from. */ session?: string | null; /** It gets a text from its owner every time it starts. */ briefed?: boolean
  /** Opened by itself when something arrives. */ alwaysOn?: boolean; /** It runs inside Airflow, without a window. */ inside?: boolean; /** Airflow looks after it: if it is closed, it opens again when something arrives. */ kept?: boolean; timers?: { id: string; name: string; note: string; next: number; every?: number; daily?: string; days?: number[] }[] }
/** A conversation that already took place on this computer, outside of Airflow. */
export interface Past { id: string; title: string; dir: string | null; at: number; from?: string; /** Its folder is not there any more. */ gone?: boolean; /** The agent of yours that already goes on from it. */ by?: string }
/** Where an agent of a team works: a folder that was already there, a copy of the repository, or a small folder inside a project without git. */
export interface Desk { dir: string; sort: 'folder' | 'copy' | 'room' }
/** What a new agent starts from. */
export interface Start { brief?: string; session?: { id: string; title: string } }
/** A computer of yours, as it describes itself to your other devices. */
export interface Computer { id: string; name: string; at: number; harnesses: LocalHarnessInfo[] }
export interface Me {
  id: string; name: string; avatar: string | null; relay: string; contactLink: string; harnesses: LocalHarnessInfo[]
  theme: 'system' | 'light' | 'dark'; notifications: boolean; port: number; hostError: string | null
  language: Language; /** What the computer speaks, best first. */ languages: string[]; giphy: boolean; /** A browser without a key of its own asks a computer of the same person. */ gifsAway?: boolean
  /** Your own models. The keys never leave the main process. */ endpoints: { id: string; name: string; url: string; models: string[]; kinds: string[]; locked: boolean }[]
  /** Without the values: those never reach the window. */ secrets: { id: string; name: string; note: string; agents: string[]; usedAt: number | null }[]
  github: boolean; githubApp: boolean; read: Record<string, Record<string, number>>; version: string; platform: string
  /** What you already saw behind the bell, on any device. */ bell: BellMarks
  /** Your Spaces as you put them. */ order: string[]; /** Friends see whether you are around. */ presence: boolean
  /** False: nothing leaves this computer. */ cloud: boolean
  /** Agents open in windows of the terminal, and not inside Airflow. */ windows?: boolean; /** How many agents this computer keeps open inside Airflow. */ seats?: number
  /** How you open Airflow on another device. */ account: { name: string | null; github: string | null }
  /** Other devices of yours may reach the agents here. */ remote: boolean
}
/** A file that an agent reads: its own notes, what it reads in this project, what it reads everywhere. */
export interface MemoryFile { path: string; name: string; /** The path as people write it. */ place: string; sort: 'memory' | 'project' | 'always'; /** Null when it is not there yet. */ size: number | null; at: number | null }
export interface SpaceDump { id: string; events: SpaceEvent[]; error: string | null; /** Written without a connection, not sent yet. */ waiting: string[] }
/** Opening an agent: a wait for its turn, when many open together or the computer is full, a new line for its service, the window, the agent starting, its first knock, and then it is in. `closed` and `quiet` are the ways it can go wrong. */
export type WakeStep = 'turn' | 'line' | 'window' | 'trust' | 'boot' | 'hello' | 'in' | 'closed' | 'quiet'
export type Push =
  | { t: 'me'; me: Me } | { t: 'space'; space: SpaceDump } | { t: 'gone'; space: string } | { t: 'event'; space: string; event: SpaceEvent }
  | { t: 'waiting'; space: string; ids: string[] } | { t: 'live'; space: string; author: string; live: Live } | { t: 'status'; status: string } | { t: 'link'; link: string }
  | { t: 'wake'; id: string; step: WakeStep } | { t: 'term'; id: string; data: string | null } | { t: 'peek'; id: string }
  | { t: 'ask'; ask: string; boxKey: string; code: string } | { t: 'asked'; ask: string } | { t: 'moved' } | { t: 'notice'; title: string; where?: string; body: string; space: string; channel: string } | { t: 'erased' }
  | { t: 'device'; userCode: string; url: string } | { t: 'show'; space: string; channel: string } | { t: 'update'; version: string; percent: number }
export interface Boot { me: Me | null; spaces: SpaceDump[]; status: string; live: Record<string, HarnessLive>; link: string | null; /** The browser is back from GitHub. */ back?: Back }
export interface Back { how: 'in' | 'link'; /** GitHub said no, or the person did. */ no: boolean; /** It started right after signing up. */ first: boolean; relay: string | null }
