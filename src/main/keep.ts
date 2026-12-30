// What Airflow remembers about you on this device: identity seed, space keys, agent tokens. How it is locked away depends on the place.
import type { Endpoint } from './endpoints.ts'
import type { Body } from '../shared/events.ts'
import type { BellMarks } from '../shared/bell.ts'
import type { Language } from '../shared/i18n.ts'

/** Something an agent asked to be reminded of: once, every some minutes, or every day at a time of this computer. */
export interface Timer { id: string; name: string; note: string; space: string; channel: string; next: number; every?: number; daily?: string; days?: number[] }
/** Something that waits for an agent and is not a message. */
export interface Due { id: string; kind: 'timer' | 'unsent' | 'lead'; at: number; space: string; channel: string; title: string; text: string; timer?: string }
/** A value that some agents may use. It never leaves this device. */
export interface Secret { id: string; name: string; note: string; value: string; /** Who may use it. */ agents: string[]; usedAt?: number }
export interface LocalHarness { id: string; seed: string; token: string; name: string; kind: string; dir: string | null; cursors: Record<string, number>; connectedAt: number | null; /** Its configuration was edited by Airflow, which will also clean it up. */ auto?: boolean; strict?: boolean; /** Model to open it with. */ model?: string | null; /** The model it was opened with the last time it came in. Missing: not known. */ ran?: string | null; repo?: string | null; /** Changed files that are its own work. */ own?: string[]
  timers?: Timer[]; inbox?: Due[]; /** Messages it wrote to go out at a certain time. */ later?: { id: string; at: number; space: string; channel: string; text: string }[]
  /** What it was handed and has not answered yet. If it is closed halfway, it gets it again. */ doing?: { at: number; messages: { space: string; id: string }[]; due: Due[]; again?: boolean }
  /** Whether it opens by itself when something arrives and it is closed. Missing: no. Until 0.1.17 that was also how a switch turned off was written, so it can never come to mean yes. */ alwaysOn?: boolean
  /** Its owner opened it inside Airflow and has not closed it since. Airflow may close it to save memory, and opens it when something arrives. */ kept?: boolean
  /** The latest sessions of Claude Code that came into the chat. Kept, so that a restart of the app does not free them from their limits. */ sessions?: string[]
  /** What its owner wants it to know from the start. */ brief?: string
  /** The conversation it goes on from. `copy`: it was made elsewhere and stays as it is, so the first time the agent works on a copy. */ session?: { id: string; title: string; copy?: boolean } }
/** Something written without a connection. It keeps its id, so sending it twice does no harm. */
export interface Pending { id: string; ts: number; author: string; body: Body }
export interface SpaceKeys { keys: string[]; read: Record<string, number>; /** It lives only here so far. */ local?: boolean; pending?: Pending[]; /** Files still to be sent. */ files?: string[] }
export interface VaultData {
  seed: string; name: string; avatar: string | null; relay: string; port: number; theme: 'system' | 'light' | 'dark'; notifications: boolean
  endpoints?: Endpoint[]; secrets?: Secret[]; githubToken: string | null; giphyKey?: string | null; language?: Language; version?: string; spaces: Record<string, SpaceKeys>; harnesses: LocalHarness[]
  /** False: everything stays on this computer until the person decides otherwise. */
  cloud?: boolean
  /** A new identity, whose first space can be made without asking anybody. */
  fresh?: boolean
  /** The address where this browser gets woken up. */
  pushAt?: string
  /** Spaces as this person put them, from the top. Those that are missing come after. */
  order?: string[]; orderAt?: number
  /** What this person already saw behind the bell. */
  bell?: BellMarks
  /** True: agents open in windows of the terminal. */
  windows?: boolean
  /** False: the other devices of this person cannot ask anything of this computer. */
  remote?: boolean
  /** False: friends do not see whether this person is around. */
  presence?: boolean; presenceAt?: number
  /** When the name or the picture last changed, so that the newest one wins on every device. */
  profileAt?: number
  account?: { name: string | null; github: string | null }
  /** Names this device among those of the same person. */
  device?: string
}
/** What the engine needs from wherever the secrets are kept. */
export interface Keep { data: VaultData | null; save: () => void }
export const blank = (d: Pick<VaultData, 'seed' | 'name' | 'avatar' | 'relay'> & Partial<VaultData>): VaultData => ({ port: 47800, theme: 'system', notifications: true, githubToken: null, spaces: {}, harnesses: [], ...d })
export const DEFAULT_RELAY = process.env.AIRFLOW_WEB_RELAY ?? 'wss://airflow-net.it'
