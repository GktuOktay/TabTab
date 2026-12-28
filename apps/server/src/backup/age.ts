import { execFile } from 'node:child_process'
import { assertOutsideTx } from '../db/async.js'

// `age` arayüzü (spec-0001 §14.2). Gerçek uygulama `age` ikilisini kabuksuz çağırır; testler sahte kullanır.
// `age` yoksa yedek BAŞARISIZ olur ve düz dosya bırakılmaz (açık hata: age_not_found).

export class BackupToolError extends Error {
  constructor(
    readonly code: 'age_not_found' | 'age_failed',
    message: string,
  ) {
    super(message)
    this.name = 'BackupToolError'
  }
}

export interface Encryptor {
  encrypt(plainPath: string, outPath: string): Promise<void>
}

export interface Decryptor {
  decrypt(encryptedPath: string, outPath: string, identityPath: string): Promise<void>
}

function run(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    assertOutsideTx('age')
    execFile(bin, args, { timeout: 10 * 60 * 1000 }, (err, _out, stderr) => {
      if (!err) return resolve()
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return reject(new BackupToolError('age_not_found', `"${bin}" bulunamadı: age kurulu değil (brew install age / apt install age)`))
      reject(new BackupToolError('age_failed', `age başarısız: ${String(stderr).trim().slice(0, 300)}`))
    })
  })
}

export class AgeCli implements Encryptor, Decryptor {
  constructor(
    private readonly opts: { bin?: string; recipientsFile?: string } = {},
  ) {}

  private get bin(): string {
    return this.opts.bin ?? 'age'
  }

  encrypt(plainPath: string, outPath: string): Promise<void> {
    if (!this.opts.recipientsFile) return Promise.reject(new BackupToolError('age_failed', 'alıcı (açık anahtar) dosyası ayarlı değil'))
    return run(this.bin, ['-R', this.opts.recipientsFile, '-o', outPath, plainPath])
  }

  decrypt(encryptedPath: string, outPath: string, identityPath: string): Promise<void> {
    return run(this.bin, ['-d', '-i', identityPath, '-o', outPath, encryptedPath])
  }

  /** `age --version` çalışıyor mu. */
  available(): Promise<boolean> {
    return run(this.bin, ['--version']).then(
      () => true,
      () => false,
    )
  }
}
