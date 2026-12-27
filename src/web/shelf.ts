// The database of the browser. Messages are kept as they arrived, encrypted. The keys are locked with one that the browser
// holds and does not show, where it can: a shared worker of Safari cannot keep such a key, so there its bytes are kept.
import type { Envelope, Shelf } from '../main/log.ts'
import { blank, type Keep, type VaultData } from '../main/keep.ts'

const ask = <T>(r: IDBRequest<T>): Promise<T> => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
const open = (): Promise<IDBDatabase> => new Promise((ok, no) => {
  const r = indexedDB.open('airflow', 1)
  r.onupgradeneeded = () => { r.result.createObjectStore('meta'); r.result.createObjectStore('log'); r.result.createObjectStore('files') }
  // Another worker that wants to delete everything does not have to wait for this one.
  r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(r.result) }; r.onerror = () => no(r.error)
})
const whole = (space: string): IDBKeyRange => IDBKeyRange.bound([space, 0], [space, Infinity])

export class Drawer implements Keep, Shelf {
  data: VaultData | null = null
  private logs = new Map<string, Envelope[]>()
  private writing: Promise<void> | null = null
  private again = false
  private db: IDBDatabase
  private lock: CryptoKey
  private constructor(db: IDBDatabase, lock: CryptoKey) { this.db = db; this.lock = lock }

  static async open(): Promise<Drawer> {
    const db = await open(), use = (raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
    const raw = crypto.getRandomValues(new Uint8Array(32)), fresh = await use(raw)
    let clones = true
    try { structuredClone(fresh) } catch { clones = false }
    // Looking for the lock and making one is a single step. Two workers that start together would otherwise make two, and what one writes the other could not open.
    const meta = db.transaction('meta', 'readwrite').objectStore('meta')
    const had = await ask<CryptoKey | Uint8Array<ArrayBuffer> | undefined>(meta.get('lock'))
    if (!had) await ask(meta.put(clones ? fresh : raw, 'lock'))
    const kept = await ask<{ iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer } | undefined>(db.transaction('meta').objectStore('meta').get('vault'))
    const d = new Drawer(db, !had ? fresh : had instanceof Uint8Array ? await use(had) : had)
    // What cannot be opened any more must not lock the person out: they sign in again.
    if (kept) d.data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: kept.iv }, d.lock, kept.data).then((x) => JSON.parse(new TextDecoder().decode(x)) as VaultData, (e) => { console.error('could not open what was kept', e); return null })
    if (d.data) {
      await Promise.all(Object.keys(d.data.spaces).map(async (id) => {
        const store = db.transaction('log').objectStore('log'), all = await ask<Envelope[]>(store.getAll(whole(id)))
        // Without holes, like on a computer. The rest is fetched again.
        const end = all.findIndex((e, i) => e.seq !== i + 1); d.logs.set(id, end < 0 ? all : all.slice(0, end))
      }))
    }
    return d
  }
  create(x: Parameters<typeof blank>[0]): void { this.data = blank(x); this.save() }
  /** Many saves in a row become one, and the last one always gets written. */
  save(): void {
    if (this.writing) { this.again = true; return }
    this.writing = (async () => {
      await null
      do {
        this.again = false
        const iv = crypto.getRandomValues(new Uint8Array(12)), data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.lock, new TextEncoder().encode(JSON.stringify(this.data)))
        await ask(this.db.transaction('meta', 'readwrite').objectStore('meta').put({ iv, data }, 'vault'))
      } while (this.again)
    })().catch((e) => console.error('could not save', e)).finally(() => { this.writing = null; if (this.again) { this.again = false; this.save() } })
  }
  /** Everything is on the disk. Phones close a page without a warning, so nobody is told that they are in before this. */
  async settled(): Promise<void> { while (this.writing) await this.writing }
  async wipe(): Promise<void> {
    await this.settled()
    this.db.close(); this.logs.clear()
    await new Promise<void>((ok) => { const r = indexedDB.deleteDatabase('airflow'); r.onsuccess = r.onerror = r.onblocked = () => ok() })
  }

  read(space: string): Envelope[] { return this.logs.get(space) ?? [] }
  append(space: string, list: Envelope[]): void {
    const all = this.logs.get(space) ?? [], store = this.db.transaction('log', 'readwrite').objectStore('log')
    for (const { seq, epoch, data } of list) { all.push({ seq, epoch, data }); store.put({ seq, epoch, data }, [space, seq]) }
    this.logs.set(space, all)
  }
  drop(space: string): void { this.logs.delete(space); this.db.transaction('log', 'readwrite').objectStore('log').delete(whole(space)) }
  async putFile(blob: string, data: Uint8Array): Promise<void> { await ask(this.db.transaction('files', 'readwrite').objectStore('files').put(data, blob)) }
  async getFile(blob: string): Promise<Uint8Array | null> { return (await ask<Uint8Array | undefined>(this.db.transaction('files').objectStore('files').get(blob))) ?? null }
  dropFile(blob: string): void { this.db.transaction('files', 'readwrite').objectStore('files').delete(blob) }
}
