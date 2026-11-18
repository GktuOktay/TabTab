import { createReadStream, existsSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'

// İçerik adresli dosya deposu (spec-0003 §4): `<dir>/<sha[0:2]>/<sha>`. Yazma geçici dosya + rename (yarım dosya görünmez).
// Aynı bayt ikinci kez yazılmaz. Yol yalnız 64 karakterlik onaltılık özetten türetilir (yol enjeksiyonu yok).

const SHA = /^[0-9a-f]{64}$/

export class FileStore {
  constructor(private readonly dir: string) {}

  path(sha: string): string {
    if (!SHA.test(sha)) throw new Error('bad sha')
    return join(this.dir, sha.slice(0, 2), sha)
  }

  has(sha: string): boolean {
    return existsSync(this.path(sha))
  }

  async put(sha: string, data: Buffer): Promise<void> {
    const dest = this.path(sha)
    if (existsSync(dest)) return
    await mkdir(dirname(dest), { recursive: true, mode: 0o750 })
    const tmp = `${dest}.${randomBytes(6).toString('hex')}.tmp`
    await writeFile(tmp, data, { mode: 0o640 })
    await rename(tmp, dest)
  }

  stream(sha: string): NodeJS.ReadableStream {
    return createReadStream(this.path(sha))
  }
}
