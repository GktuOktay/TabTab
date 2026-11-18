import { matchesPolicy } from '../../src/update/policy.js'
import { VerifyRejected, type Current, type UpdateRunRecord, type UpdaterPorts } from '../../src/update/updater.js'

export const REPO = 'acme/tabtab-masa'
export const NAME = `ghcr.io/${REPO}/tabtab`
export const OLD = `${NAME}@sha256:${'1'.repeat(64)}`
export const NEW = `${NAME}@sha256:${'2'.repeat(64)}`
export const FAKE_SIGNED = `${NAME}@sha256:${'f'.repeat(64)}`

/** Sahte kayıt defteri imzaları: digest → (sertifika kimliği, sağlayıcı). Gerçek ağ yok; kontrol GERÇEK politika işleviyle yapılır. */
export const SIGNATURES: Record<string, { identity: string; issuer: string }> = {
  [NEW]: { identity: `https://github.com/${REPO}/.github/workflows/release.yml@refs/tags/v2.0.0`, issuer: 'https://token.actions.githubusercontent.com' },
  // kendi deposunda geçerli imza ama başka kimlik (saldırgan fork'u)
  [FAKE_SIGNED]: { identity: 'https://github.com/evil/tabtab-masa/.github/workflows/release.yml@refs/tags/v2.0.0', issuer: 'https://token.actions.githubusercontent.com' },
}

export interface Behavior {
  failAt?: 'backup' | 'pull' | 'migrate' | 'start' | 'restore' | 'rollbackStart' | 'maintenanceOff'
  /** Sağlık denetimi bu kadar çağrıdan sonra yeşil olur (Infinity = hiç). */
  healthyAfter?: number
}

export class FakePorts implements UpdaterPorts {
  calls: string[] = []
  dbVersion = 'v1' // geri dönüş testinde "veritabanı" durumu
  maintenance = false
  running: Current = { image: OLD, version: '1.0.0' }
  record_: UpdateRunRecord | null = null
  private healthCalls = 0
  private snapshotDb = ''
  constructor(private readonly b: Behavior = {}) {}

  private log(c: string): void {
    this.calls.push(c)
  }
  private maybeFail(step: NonNullable<Behavior['failAt']>): void {
    if (this.b.failAt === step) throw new Error(`${step} hatası (sahte)`)
  }

  now(): string {
    return '2026-11-18T10:00:00.000Z'
  }
  sleep(): Promise<void> {
    return Promise.resolve()
  }
  verify(image: string): Promise<void> {
    this.log(`verify ${image}`)
    const sig = SIGNATURES[image]
    if (!sig || !matchesPolicy(REPO, sig.identity, sig.issuer)) return Promise.reject(new VerifyRejected('imza yok ya da politikaya uymuyor'))
    return Promise.resolve()
  }
  current(): Promise<Current> {
    return Promise.resolve(this.running)
  }
  setMaintenance(on: boolean): Promise<void> {
    this.log(`maintenance ${on}`)
    if (!on) this.maybeFail('maintenanceOff')
    this.maintenance = on
    return Promise.resolve()
  }
  backup(): Promise<{ encrypted: string; snapshot: string }> {
    this.log('backup')
    this.maybeFail('backup')
    this.snapshotDb = this.dbVersion
    return Promise.resolve({ encrypted: '/backups/daily-20261118.db.age', snapshot: '/backups/pre-update-20261118T100000.db' })
  }
  pull(image: string): Promise<void> {
    this.log(`pull ${image}`)
    this.maybeFail('pull')
    return Promise.resolve()
  }
  migrate(image: string): Promise<void> {
    this.log(`migrate ${image}`)
    this.dbVersion = 'v2-partial' // migration ortasında hata bile DB'yi değiştirmiş olabilir (ürün: işlem içi, ama geri dönüş güvenli tarafta)
    this.maybeFail('migrate')
    this.dbVersion = 'v2'
    return Promise.resolve()
  }
  start(image: string, version: string): Promise<void> {
    this.log(`start ${image}`)
    if (image === OLD) this.maybeFail('rollbackStart')
    else this.maybeFail('start')
    this.running = { image, version }
    return Promise.resolve()
  }
  health(expected: string): Promise<{ ok: boolean; detail?: string }> {
    this.healthCalls++
    this.log(`health ${expected}`)
    return Promise.resolve(this.healthCalls > (this.b.healthyAfter ?? 0) ? { ok: true } : { ok: false, detail: 'readyz 503' })
  }
  restore(oldImage: string, snapshot: string): Promise<void> {
    this.log(`restore ${oldImage} ${snapshot}`)
    this.maybeFail('restore')
    this.dbVersion = this.snapshotDb
    return Promise.resolve()
  }
  dropSnapshot(s: string): Promise<void> {
    this.log(`drop ${s}`)
    return Promise.resolve()
  }
  record(run: UpdateRunRecord): Promise<void> {
    this.log(`record ${run.status}`)
    this.record_ = run
    return Promise.resolve()
  }
}
