// Where the engine keeps things between one start and the next. On a computer they are files, in a browser its database.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { id as idSchema } from '../shared/events.ts'

export interface Envelope { seq: number; epoch: number; data: string }
export interface Shelf {
  /** The log of a space, in order and without holes. Everything in it is encrypted. */
  read: (space: string) => Envelope[]
  append: (space: string, list: Envelope[]) => void
  drop: (space: string) => void
  /** Encrypted files that have not reached the relay yet. */
  putFile: (blob: string, data: Uint8Array) => Promise<void> | void
  getFile: (blob: string) => Promise<Uint8Array | null> | Uint8Array | null
  dropFile: (blob: string) => void
}

export class Files implements Shelf {
  private spaces: string
  private blobs: string
  constructor(dir: string) {
    this.spaces = join(dir, 'spaces'); this.blobs = join(dir, 'files')
    for (const d of [this.spaces, this.blobs]) mkdirSync(d, { recursive: true, mode: 0o700 })
  }
  private log(space: string): string { return join(this.spaces, idSchema.parse(space) + '.jsonl') }
  private blob(id: string): string { return join(this.blobs, idSchema.parse(id)) }
  read(space: string): Envelope[] {
    if (!existsSync(this.log(space))) return []
    const lines = readFileSync(this.log(space), 'utf8').split('\n').filter(Boolean), out: Envelope[] = []
    // A crash can cut the last line. Whatever is missing is fetched again.
    for (const line of lines) { let e: Envelope; try { e = JSON.parse(line) as Envelope } catch { break } if (e.seq !== out.length + 1) break; out.push(e) }
    if (out.length !== lines.length) writeFileSync(this.log(space), lines.slice(0, out.length).map((l) => l + '\n').join(''), { mode: 0o600 })
    return out
  }
  append(space: string, list: Envelope[]): void { appendFileSync(this.log(space), list.map((e) => JSON.stringify({ seq: e.seq, epoch: e.epoch, data: e.data }) + '\n').join(''), { mode: 0o600 }) }
  drop(space: string): void { rmSync(this.log(space), { force: true }) }
  putFile(blob: string, data: Uint8Array): void { writeFileSync(this.blob(blob), data, { mode: 0o600 }) }
  getFile(blob: string): Uint8Array | null { return existsSync(this.blob(blob)) ? readFileSync(this.blob(blob)) : null }
  dropFile(blob: string): void { rmSync(this.blob(blob), { force: true }) }
}
