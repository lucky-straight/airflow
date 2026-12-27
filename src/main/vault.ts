// The only file with secrets: identity seed, space keys, harness tokens.
// It is encrypted with a key held by the OS (Keychain on macOS, DPAPI on Windows).
import { blank, type Keep, type VaultData } from './keep.ts'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface Protect { encrypt: (s: string) => Buffer; decrypt: (b: Buffer) => string }
export class Vault implements Keep {
  data: VaultData | null = null
  readonly dir: string
  private file: string
  private protect: Protect
  constructor(dir: string, protect: Protect) {
    this.dir = dir
    this.protect = protect
    this.file = join(dir, 'vault.bin')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    // A vault that cannot be decrypted must stop the app: starting empty would overwrite the identity.
    if (existsSync(this.file)) this.data = JSON.parse(protect.decrypt(readFileSync(this.file))) as VaultData
  }
  create(d: Pick<VaultData, 'seed' | 'name' | 'avatar' | 'relay'> & Partial<VaultData>): void {
    this.data = blank(d)
    this.save()
  }
  save(): void {
    const tmp = this.file + '.tmp'
    writeFileSync(tmp, this.protect.encrypt(JSON.stringify(this.data)), { mode: 0o600 })
    renameSync(tmp, this.file)
  }
}
