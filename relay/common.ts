// What every part of the relay uses to read what people send.
import { createHash, timingSafeEqual } from 'node:crypto'
import type { WebSocket } from 'ws'

export class RelayError extends Error {}
export const fail = (m: string): never => { throw new RelayError(m) }
const ID = /^[A-Za-z0-9_-]{16,64}$/
export const str = (v: unknown, max: number, name: string): string => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : fail(`bad ${name}`))
export const ident = (v: unknown, name: string): string => (typeof v === 'string' && ID.test(v) ? v : fail(`bad ${name}`))
export const int = (v: unknown, name: string): number => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : fail(`bad ${name}`))
export const sha = (s: string): string => createHash('sha256').update(s).digest('base64url')
export const same = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

export type Msg = Record<string, unknown>
export interface Client { ws: WebSocket; user: string; token: string; nonce: string; ip: string; budget: number; refilled: number; alive: boolean; /** The address where this browser gets woken up. */ push: string }
