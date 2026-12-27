// Opening your identity on another device, with a name and a password or through GitHub. The password never leaves the device:
// it makes a key that opens the box with the identity, and a proof that the relay asks for before it hands over that box.
import { argon2idAsync } from '@noble/hashes/argon2.js'
import * as c from './crypto.ts'
import type { Engine } from './engine.ts'

/** Memory in KiB, rounds, lanes. A relay that asks for less is trying to make passwords easier to guess. */
const COST = { m: 65_536, t: 2, p: 1 }
export const PASSWORD_MIN = 10
const context = (name: string): string => 'airflow/login/v1|' + name
const tidy = (name: string): string => name.trim().toLowerCase()

export async function ask<T>(http: string, what: string, body: object): Promise<T> {
  const r = await fetch(`${http}/account/${what}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) }).catch(() => { throw new Error('the server does not answer. Check your connection') })
  const out = (await r.json().catch(() => ({}))) as T & { error?: string }
  if (!r.ok) throw new Error(out.error ?? 'the server does not answer. Check your connection')
  return out
}
async function keys(password: string, salt: string, cost: string): Promise<{ proof: string; box: Uint8Array }> {
  const [kind, m, t, p] = cost.split(':'), n = { m: Number(m), t: Number(t), p: Number(p) }
  if (kind !== 'argon2id' || !(n.m >= COST.m && n.m <= 1_048_576) || !(n.t >= COST.t && n.t <= 10) || !(n.p >= 1 && n.p <= 4)) throw new Error('the server asked for something unsafe')
  const root = await argon2idAsync(password.normalize('NFKC'), c.unb64(salt), { ...n, dkLen: 32, asyncTick: 30 })
  return { proof: c.b64(c.derive(root, 'airflow/login-proof')), box: c.derive(root, 'airflow/login-box') }
}

/** Gives your identity a name and a password, or changes them. */
export async function setPassword(engine: Engine, rawName: string, password: string): Promise<void> {
  const name = tidy(rawName), salt = c.newId(), cost = `argon2id:${COST.m}:${COST.t}:${COST.p}`
  if (password.length < PASSWORD_MIN) throw new Error('use at least 10 characters')
  const k = await keys(password, salt, cost)
  await engine.relay.request('account.set', { name, salt, cost, proof: k.proof, box: c.encrypt(k.box, JSON.stringify({ seed: engine.data.seed }), context(name)) })
}
/** Hands back the identity behind a name and a password. */
export async function logIn(http: string, rawName: string, password: string): Promise<string> {
  const name = tidy(rawName), { salt, cost } = await ask<{ salt: string; cost: string }>(http, 'salt', { name }), k = await keys(password, salt, cost)
  const { box, user } = await ask<{ box: string; user: string }>(http, 'open', { name, proof: k.proof })
  const { seed } = JSON.parse(c.text(c.decrypt(k.box, box, context(name)))) as { seed: string }
  if (c.identity(seed).id !== user) throw new Error('the server sent back something else')
  return seed
}

/** `direct`: GitHub sends the browser back to the web app, which shows `confirm` instead of asking to compare a code. */
export interface Trip { id: string; secret: string; code: string; url: string; direct?: boolean; confirm?: string }
export interface Look { sure: boolean; login: string | null; user: string | null; answer: string | null }
export const startGitHub = (http: string, web = false): Promise<Trip> => ask(http, 'github', web ? { web } : {})
export const lookGitHub = (http: string, t: Trip): Promise<Look> => ask(http, 'github/look', { id: t.id, secret: t.secret, ...(t.confirm ? { confirm: t.confirm } : {}) })
/** GitHub tells who you are, but it has no key of yours. One of your devices hands it over, once you press Allow there. */
export async function askDevices(http: string, t: Trip, seed: string): Promise<string> {
  const { boxKey } = c.identity(seed)
  await ask(http, 'github/ask', { id: t.id, secret: t.secret, boxKey })
  return shortCode(boxKey)
}
/** The same letters on both screens mean that the key of the new device was not swapped on the way. */
export const shortCode = (boxKey: string): string => c.sha256('airflow/ask|' + boxKey).replace(/[-_]/g, '').toUpperCase().slice(0, 12).replace(/(.{4})(?=.)/g, '$1 ')
const answerContext = (ask: string): string => 'airflow/answer/v1|' + ask
export const answerDevice = (engine: Engine, id: string, boxKey: string, yes: boolean): Promise<unknown> => engine.relay.request('account.answer', { ask: id, sealed: yes ? c.seal(boxKey, JSON.stringify({ seed: engine.data.seed }), answerContext(id)) : null })
export function takeAnswer(t: Trip, seed: string, answer: string, user: string): string {
  const got = (JSON.parse(c.identity(seed).open(answer, answerContext(t.id))) as { seed: string }).seed
  if (c.identity(got).id !== user) throw new Error('the server sent back something else')
  return got
}
