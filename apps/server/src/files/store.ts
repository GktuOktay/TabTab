import { createReadStream, existsSync, unlinkSync } from 'node:fs'
import { link, mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { AsyncDb } from '../db/async.js'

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

  // DEĞİŞMEZ (veri kaybı yarışı): bir baytı yazan/yeniden kullanan HER kod (yükleme, içe aktarma) o özeti `hold` ile tutar; tutma
  // `has`/yazma denetiminden ÖNCE, eşzamanlı adımda başlar ve satır işlemi (COMMIT/ROLLBACK) bitip silme kararı verilene dek sürer.
  // Dosya yalnız `release` ya da `releaseAsync` içinde silinebilir: "bu çağrı yarattı + sayaç 0 + `file` satırı/logo yok". Sayaç denetimi
  // ile silme arasında `await` yoktur. `release` kararı TEK eşzamanlı adımda verir; `releaseAsync` kendi yazma işleminde satıra yeniden
  // bakar, sonra sayaca (sırada beklerken gelen `hold` baytı korur). Emin olunamayan her durumda bayt kalır (sahipsiz bayt, kayıp değil).
  // Depodaki başka silme yolu yoktur (`removeSync` yalnız bu ikisinden çağrılır).
  private readonly holds = new Map<string, number>()

  /** Özeti tutar (eşzamanlı). Her `hold` için tam bir `release` çağrılmalıdır (finally içinde). */
  hold(sha: string): void {
    this.holds.set(sha, (this.holds.get(sha) ?? 0) + 1)
  }

  /** Tutulan özet sayısı (test/tanı). */
  heldCount(): number {
    return this.holds.size
  }

  /**
   * Tutmayı bırakır ve silme kararını AYNI eşzamanlı adımda verir (araya await girmez): `created` (bu çağıran yarattı) ve sayaç 0 ve
   * `isUsed(sha)` yanlışsa bayt silinir. Hiçbir hata dışarı çıkmaz (asıl hata korunur); silme hatası `onError`'a gider.
   */
  release(sha: string, o: { created?: boolean; isUsed?: (sha: string) => boolean; onError?: (err: unknown) => void } = {}): void {
    const left = this.drop(sha)
    if (!o.created || left > 0) return
    try {
      if (o.isUsed?.(sha)) return
      this.removeSync(sha)
    } catch (err) {
      o.onError?.(err)
    }
  }

  /**
   * `release`'in async ikizi (spec-0031 Ek E). Sayaç çağrı anında düşer; karar kendi `aux` işleminde, 60 sn sınıfında verilir.
   * Açık işlem içinden çağrılırsa silmez: karar COMMIT edilmemiş görünüme dayanırdı ve geri alınan işlem baytı geri getirmez.
   * Hiçbir zaman hata fırlatmaz (`finally` içinde çağrılır).
   */
  async releaseAsync(db: AsyncDb, sha: string, o: { created?: boolean; isUsed?: (sha: string) => Promise<boolean>; onError?: (err: unknown) => void } = {}): Promise<void> {
    const left = this.drop(sha)
    if (!o.created || left > 0) return
    try {
      if (db.inTx()) throw new Error('releaseAsync must be called outside a transaction')
      await db.tx(
        async () => {
          if (await o.isUsed?.(sha)) return
          // İşlem bu arada geri alındıysa (K3) ya da `isUsed` bir sorgu hatasını yuttuysa burada düşer.
          await db.get('SELECT 1')
          if (this.holds.has(sha)) return
          this.removeSync(sha)
        },
        { aux: true, cls: 'guvenlik' },
      )
    } catch (err) {
      try {
        o.onError?.(err)
      } catch {
        // Günlükleme hatası asıl hatayı örtmesin; bayt zaten duruyor.
      }
    }
  }

  private drop(sha: string): number {
    const left = (this.holds.get(sha) ?? 1) - 1
    if (left > 0) this.holds.set(sha, left)
    else this.holds.delete(sha)
    return left
  }

  async put(sha: string, data: Buffer): Promise<PutResult> {
    const dest = this.path(sha)
    if (existsSync(dest)) return { created: false }
    await mkdir(dirname(dest), { recursive: true, mode: 0o750 })
    const tmp = `${dest}.${randomBytes(6).toString('hex')}.tmp`
    try {
      await writeFile(tmp, data, { mode: 0o640 })
      const r = await this.publish(tmp, dest)
      return { created: r.created }
    } finally {
      await unlink(tmp).catch(() => undefined) // rename ettiyse zaten yok
    }
  }

  /**
   * Doğrulanmış geçici dosyayı hedefe özel oluşturmayla yayımlar (ezmez). `created` yalnız başarılı `link` ile kanıtlanır;
   * `reused` hedef zaten vardı. Geçici dosyayı silmek çağıranın işidir (rename yolunda zaten yoktur).
   * Akışla yazıp özet/tür doğrulayan içe aktarıcı da bunu kullanır: `put` ile aynı anlam.
   */
  async publishFile(sha: string, tmp: string): Promise<{ created: boolean; reused: boolean }> {
    return this.publish(tmp, this.path(sha))
  }

  private async publish(tmp: string, dest: string): Promise<{ created: boolean; reused: boolean }> {
    try {
      // `link` hedef varsa EEXIST verir (ezmez): yalnız başarılı link "ben yarattım" demektir.
      await link(tmp, dest)
      return { created: true, reused: false }
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (code === 'EEXIST') return { created: false, reused: true }
      if (!code || !NO_LINK.has(code)) throw e
      // Sabit bağ yok (bazı Docker birimleri): güvenli geri dönüş. Hedef yoksa yaz; kim yarattığı bilinmez => created=false.
      if (existsSync(dest)) return { created: false, reused: true }
      await rename(tmp, dest)
      return { created: false, reused: false }
    }
  }

  /** YALNIZ `release` ve `releaseAsync` çağırır (bkz. değişmez); yoksa sessiz. */
  private removeSync(sha: string): void {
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
