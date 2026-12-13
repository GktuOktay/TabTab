import { createReadStream, existsSync, unlinkSync } from 'node:fs'
import { link, mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'

// İçerik adresli dosya deposu (spec-0003 §4): `<dir>/<sha[0:2]>/<sha>`. Yazma geçici dosya + özel oluşturma (yarım dosya görünmez).
// Aynı bayt ikinci kez yazılmaz. Yol yalnız 64 karakterlik onaltılık özetten türetilir (yol enjeksiyonu yok).

const SHA = /^[0-9a-f]{64}$/
/** `link` bu dosya sisteminde yok/yasak: bayt yine yazılır ama "kim yarattı" bilinmez. */
const NO_LINK = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EMLINK', 'EACCES'])

export interface PutResult {
  /** Bayt dosyayı BU çağrı yarattı (özel oluşturma kanıtlandı). Bilinmiyorsa ya da zaten varsa `false`: silme kararı bunun yalnız `true`'suna dayanır. */
  created: boolean
}

export class FileStore {
  constructor(private readonly dir: string) {}

  path(sha: string): string {
    if (!SHA.test(sha)) throw new Error('bad sha')
    return join(this.dir, sha.slice(0, 2), sha)
  }

  has(sha: string): boolean {
    return existsSync(this.path(sha))
  }

  /** NOT: `existsSync` bu çağrının ilk eşzamanlı adımındadır (çağıranın sayacı aynı adımda arttırması buna dayanır). */
  async put(sha: string, data: Buffer): Promise<PutResult> {
    const dest = this.path(sha)
    if (existsSync(dest)) return { created: false }
    await mkdir(dirname(dest), { recursive: true, mode: 0o750 })
    const tmp = `${dest}.${randomBytes(6).toString('hex')}.tmp`
    try {
      await writeFile(tmp, data, { mode: 0o640 })
      try {
        // `link` hedef varsa EEXIST verir (ezmez): yalnız başarılı link "ben yarattım" demektir.
        await link(tmp, dest)
        return { created: true }
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code
        if (code === 'EEXIST') return { created: false }
        if (!code || !NO_LINK.has(code)) throw e
        // Sabit bağ yok (bazı Docker birimleri): güvenli geri dönüş. Hedef yoksa yaz; kim yarattığı bilinmez => created=false.
        if (!existsSync(dest)) await rename(tmp, dest)
        return { created: false }
      }
    } finally {
      await unlink(tmp).catch(() => undefined) // rename ettiyse zaten yok
    }
  }

  /** Eşzamanlı sil (çağıranın "sayaç 0 + satır yok" denetimiyle AYNI adımda); yoksa sessiz. */
  removeSync(sha: string): void {
    try {
      unlinkSync(this.path(sha))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    }
  }

  stream(sha: string): NodeJS.ReadableStream {
    return createReadStream(this.path(sha))
  }
}
