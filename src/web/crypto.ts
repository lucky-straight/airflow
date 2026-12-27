// The same functions as src/main/crypto.ts, for a browser. Whatever one of them closes, the other one opens: test/web.test.ts holds them together.
import { ed25519, x25519 } from '@noble/curves/ed25519.js'
import { gcm } from '@noble/ciphers/aes.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 as hash } from '@noble/hashes/sha2.js'
import { bodySchema, eventSchema, type Body, type SpaceEvent } from '../shared/events.ts'
import type { Identity } from '../main/crypto.ts'
export type { Identity }

const enc = new TextEncoder()
const bytes = (x: Uint8Array | string): Uint8Array => (typeof x === 'string' ? enc.encode(x) : x)
const random = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n))
const join = (...parts: Uint8Array[]): Uint8Array => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length } return out }
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_', VALUE = new Uint8Array(128)
for (let i = 0; i < 64; i++) VALUE[LETTERS.charCodeAt(i)] = i
export const text = (b: Uint8Array): string => new TextDecoder().decode(b)
export function b64(b: Uint8Array): string {
  let out = ''
  const part: string[] = []
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0)
    out += LETTERS[n >> 18] + LETTERS[(n >> 12) & 63] + (i + 1 < b.length ? LETTERS[(n >> 6) & 63] : '') + (i + 2 < b.length ? LETTERS[n & 63] : '')
    if (out.length > 8192) { part.push(out); out = '' }
  }
  return part.join('') + out
}
export function unb64(s: string): Uint8Array {
  const n = s.length, out = new Uint8Array(Math.floor((n * 3) / 4))
  let at = 0
  for (let i = 0; i < n; i += 4) {
    const v = (VALUE[s.charCodeAt(i) & 127] << 18) | (VALUE[s.charCodeAt(i + 1) & 127] << 12) | ((i + 2 < n ? VALUE[s.charCodeAt(i + 2) & 127] : 0) << 6) | (i + 3 < n ? VALUE[s.charCodeAt(i + 3) & 127] : 0)
    out[at++] = v >> 16; if (at < out.length) out[at++] = v >> 8; if (at < out.length) out[at++] = v
  }
  return out
}
export const newId = (): string => b64(random(16))
export const newKey = (): string => b64(random(32))
export const sha256 = (b: Uint8Array | string): string => b64(hash(bytes(b)))
export const derive = (secret: Uint8Array, info: string, salt: Uint8Array = new Uint8Array(0)): Uint8Array => hkdf(hash, secret, salt, enc.encode(info), 32)

export function identity(seed: string): Identity {
  const signing = derive(unb64(seed), 'airflow/sign'), box = derive(unb64(seed), 'airflow/box'), own = derive(unb64(seed), 'airflow/own')
  const boxKey = b64(x25519.getPublicKey(box))
  return {
    id: b64(ed25519.getPublicKey(signing)), boxKey,
    lock: (plain, context) => encrypt(own, plain, 'airflow/own/v1|' + context),
    unlock: (data, context) => text(decrypt(own, data, 'airflow/own/v1|' + context)),
    sign: (plain) => b64(ed25519.sign(enc.encode(plain), signing)),
    open: (sealed, context) => { const [eph, ct] = sealed.split('.'); return text(decrypt(derive(x25519.getSharedSecret(box, unb64(eph)), 'airflow/seal', join(unb64(eph), unb64(boxKey))), ct, context)) }
  }
}
export function verify(id: string, plain: string, sig: string): boolean { try { return ed25519.verify(unb64(sig), enc.encode(plain), unb64(id), { zip215: false }) } catch { return false } }

export const encrypt = (key: Uint8Array, plain: Uint8Array | string, context: string): string => b64(encryptBytes(key, plain, context))
export function encryptBytes(key: Uint8Array, plain: Uint8Array | string, context: string): Uint8Array { const nonce = random(12); return join(nonce, gcm(key, nonce, enc.encode(context)).encrypt(bytes(plain))) }
export function decrypt(key: Uint8Array, data: string | Uint8Array, context: string): Uint8Array {
  const raw = bytes(typeof data === 'string' ? unb64(data) : data)
  if (raw.length < 28) throw new Error('ciphertext too short')
  return gcm(key, raw.subarray(0, 12), enc.encode(context)).decrypt(raw.subarray(12))
}
export function seal(boxKey: string, plain: string, context: string): string {
  const eph = random(32), pub = x25519.getPublicKey(eph)
  return b64(pub) + '.' + encrypt(derive(x25519.getSharedSecret(eph, unb64(boxKey)), 'airflow/seal', join(pub, unb64(boxKey))), plain, context)
}

const boxProof = (id: string, boxKey: string): string => `airflow/box-key/v1|${id}|${boxKey}`
export const signBoxKey = (me: Identity): string => me.sign(boxProof(me.id, me.boxKey))
export const checkBoxKey = (id: string, boxKey: string, sig: string): boolean => verify(id, boxProof(id, boxKey), sig)

const eventContext = (space: string, epoch: number, kind: string): string => `airflow/${kind}/v1|${space}|${epoch}`
type Kind = 'event' | 'live'
interface Signed { author: string; content: unknown }
export function sealEvent(key: string, author: Identity, space: string, epoch: number, content: unknown, kind: Kind = 'event'): string {
  const plain = JSON.stringify(content), ctx = eventContext(space, epoch, kind)
  return encrypt(unb64(key), JSON.stringify({ a: author.id, s: author.sign(`${ctx}|${plain}`), b: plain }), ctx)
}
export function openSigned(key: string, space: string, epoch: number, data: string, kind: Kind): Signed {
  const ctx = eventContext(space, epoch, kind), ready = kind === 'event' ? opened.get(ctx + data) : undefined
  if (ready) { opened.delete(ctx + data); return ready }
  const { a, s, b } = JSON.parse(text(decrypt(unb64(key), data, ctx))) as { a: string; s: string; b: string }
  if (!verify(a, `${ctx}|${b}`, s)) throw new Error('bad signature')
  return { author: a, content: JSON.parse(b) }
}
export function openEvent(key: string, space: string, epoch: number, seq: number, data: string): SpaceEvent {
  const { author, content } = openSigned(key, space, epoch, data, 'event')
  return { ...eventSchema.parse(content), author, seq, epoch }
}

/** Events that were already opened and checked, waiting for their turn. */
const opened = new Map<string, Signed>()
/** Opens and checks many events at once with the functions of the browser itself, which are far quicker but only answer later.
 *  Whatever fails here is simply tried again one by one, so this can only save time. */
export async function prepare(space: string, list: { epoch: number; data: string }[], ring: string[]): Promise<void> {
  if (list.length < 8) return
  opened.clear()
  const locks = new Map<number, Promise<CryptoKey>>(), authors = new Map<string, Promise<CryptoKey>>()
  for (let i = 0; i < list.length; i += 1000) await Promise.all(list.slice(i, i + 1000).map(async ({ epoch, data }) => {
    try {
      const key = ring[epoch - 1], ctx = eventContext(space, epoch, 'event'), raw = unb64(data) as Uint8Array<ArrayBuffer>
      if (!key) return
      if (!locks.has(epoch)) locks.set(epoch, crypto.subtle.importKey('raw', unb64(key) as Uint8Array<ArrayBuffer>, 'AES-GCM', false, ['decrypt']))
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12), additionalData: enc.encode(ctx) }, await locks.get(epoch)!, raw.subarray(12))
      const { a, s, b } = JSON.parse(text(new Uint8Array(plain))) as { a: string; s: string; b: string }
      if (!authors.has(a)) authors.set(a, crypto.subtle.importKey('raw', unb64(a) as Uint8Array<ArrayBuffer>, { name: 'Ed25519' }, false, ['verify']))
      if (await crypto.subtle.verify({ name: 'Ed25519' }, await authors.get(a)!, unb64(s) as Uint8Array<ArrayBuffer>, enc.encode(`${ctx}|${b}`))) opened.set(ctx + data, { author: a, content: JSON.parse(b) })
    } catch { /* openSigned decides */ }
  }))
}

const roomContext = (space: string, channel: string, n: number, author: string): string => `airflow/room/v1|${space}|${channel}|${n}|${author}`
export const sealRoom = (key: string, space: string, channel: string, n: number, author: string, body: Body): string => encrypt(unb64(key), JSON.stringify(body), roomContext(space, channel, n, author))
export const openRoom = (key: string, space: string, channel: string, n: number, author: string, data: string): Body => bodySchema.parse(JSON.parse(text(decrypt(unb64(key), data, roomContext(space, channel, n, author)))))

export const inviteKeys = (secret: string): { proof: string; key: Uint8Array } => ({ proof: b64(derive(unb64(secret), 'airflow/invite-proof')), key: derive(unb64(secret), 'airflow/invite-key') })
export const keyHash = (key: string): string => sha256('airflow/key-hash|' + key)
export function safetyNumber(a: string, b: string): string {
  const h = hash(enc.encode('airflow/safety|' + [a, b].sort().join('|'))), v = new DataView(h.buffer, h.byteOffset)
  return Array.from({ length: 6 }, (_, i) => String(v.getUint32(i * 4) % 100000).padStart(5, '0')).join(' ')
}
