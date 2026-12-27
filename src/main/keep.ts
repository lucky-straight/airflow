// What Airflow remembers about you on this device: identity seed, space keys, agent tokens. How it is locked away depends on the place.
import type { Endpoint } from './endpoints.ts'
import type { Body } from '../shared/events.ts'
import type { Language } from '../shared/i18n.ts'

export interface LocalHarness { id: string; seed: string; token: string; name: string; kind: string; dir: string | null; cursors: Record<string, number>; connectedAt: number | null; /** Its configuration was edited by Airflow, which will also clean it up. */ auto?: boolean; strict?: boolean; /** Model to open it with. */ model?: string | null; repo?: string | null; /** Changed files that are its own work. */ own?: string[] }
/** Something written without a connection. It keeps its id, so sending it twice does no harm. */
export interface Pending { id: string; ts: number; author: string; body: Body }
export interface SpaceKeys { keys: string[]; read: Record<string, number>; /** It lives only here so far. */ local?: boolean; pending?: Pending[]; /** Files still to be sent. */ files?: string[] }
export interface VaultData {
  seed: string; name: string; avatar: string | null; relay: string; port: number; theme: 'system' | 'light' | 'dark'; notifications: boolean
  endpoints?: Endpoint[]; githubToken: string | null; giphyKey?: string | null; language?: Language; version?: string; spaces: Record<string, SpaceKeys>; harnesses: LocalHarness[]
  /** False: everything stays on this computer until the person decides otherwise. */
  cloud?: boolean
  /** A new identity, whose first space can be made without asking anybody. */
  fresh?: boolean
  /** The address where this browser gets woken up. */
  pushAt?: string
  /** False: the other devices of this person cannot ask anything of this computer. */
  remote?: boolean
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
