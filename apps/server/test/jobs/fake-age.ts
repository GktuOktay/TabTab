import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { BackupToolError, type Decryptor, type Encryptor } from '../../src/backup/age.js'

const HEADER = 'FAKE-AGE-V1\n'

/** `age` yerine test sahtesi: başlık + base64; yalnız var olan kimlik dosyasıyla çözer. Gerçek age testi: age-cli.test.ts. */
export class FakeAge implements Encryptor, Decryptor {
  encrypted: string[] = []
  fail: BackupToolError | null = null

  async encrypt(plainPath: string, outPath: string): Promise<void> {
    if (this.fail) throw this.fail
    writeFileSync(outPath, HEADER + readFileSync(plainPath).toString('base64'))
    this.encrypted.push(outPath)
  }

  async decrypt(encryptedPath: string, outPath: string, identityPath: string): Promise<void> {
    if (!existsSync(identityPath)) throw new BackupToolError('age_failed', 'kimlik dosyası yok')
    const s = readFileSync(encryptedPath, 'utf8')
    if (!s.startsWith(HEADER)) throw new BackupToolError('age_failed', 'şifreli dosya değil')
    writeFileSync(outPath, Buffer.from(s.slice(HEADER.length), 'base64'))
  }
}
