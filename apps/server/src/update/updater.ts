import { parseImage, PolicyError } from './policy.js'

// Güncelleyici düzenleyicisi (spec-0004 §5.2). Saf mantık: tüm dış etkiler `UpdaterPorts` arkasındadır; testler sahte
// kayıt defteri/cosign/çalışma zamanı ile her adımı ve geri dönüşü sürer. Gerçek bağdaştırıcılar `adapters.ts`'dedir.
//
// Sıra: çöz → DOĞRULA (başarısızsa dur; hiçbir şey çekilmez/başlatılmaz) → bakım (yazma 503) → yedek (şifreli + geri dönüş
// anlık görüntüsü) → çek → migration → başlat → sağlık. Migration adımından sonraki herhangi bir hata: otomatik geri dönüş.

export type StepName = 'resolve' | 'verify' | 'maintenance_on' | 'backup' | 'pull' | 'migrate' | 'start' | 'health' | 'rollback' | 'finalize'
export interface Step {
  name: StepName
  ok: boolean
  detail?: string
}

export type UpdateOutcome = 'succeeded' | 'refused' | 'rolled_back' | 'failed'

export interface UpdateRunRecord {
  startedAt: string
  finishedAt: string
  fromVersion: string
  toVersion: string
  imageDigest: string
  status: UpdateOutcome
  reason: string | null
  steps: Step[]
  backupFile: string | null
}

export interface Current {
  image: string
  version: string
}

export interface UpdaterPorts {
  /** `cosign verify` (sabit politika). Reddedilirse `VerifyRejected` fırlatır. */
  verify(image: string): Promise<void>
  current(): Promise<Current>
  setMaintenance(on: boolean): Promise<void>
  /** Şifreli yedek (CEO anahtarı için) ve geri dönüş için düz, `integrity_check`'li anlık görüntü; ikincisinin kimliğini döner. */
  backup(): Promise<{ encrypted: string; snapshot: string }>
  pull(image: string): Promise<void>
  /** Yeni imajın `migrate` komutu canlı veritabanına; başarısızsa fırlatır (migration işlem içindedir, kısmi uygulanmaz). */
  migrate(image: string): Promise<void>
  /** Yeni imajla yığını başlatır ve konteyner sağlıklı olana dek bekler. */
  start(image: string, version: string): Promise<void>
  health(expectedVersion: string): Promise<{ ok: boolean; detail?: string }>
  /** Uygulamayı durdurur, anlık görüntüyü ESKİ imajla geri yükler (zincir doğrulamalı). Başlatmaz. */
  restore(oldImage: string, snapshot: string): Promise<void>
  dropSnapshot(snapshot: string): Promise<void>
  /** Nihai durumu veritabanına yazar (geri dönüşten sonra; geri yüklenen DB'ye). */
  record(run: UpdateRunRecord): Promise<void>
  now(): string
  sleep(ms: number): Promise<void>
}

export class VerifyRejected extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'VerifyRejected'
  }
}

export interface UpdateInput {
  repo: string
  image: string
  version: string
  healthAttempts?: number
  healthIntervalMs?: number
}

export async function runUpdate(ports: UpdaterPorts, input: UpdateInput): Promise<UpdateResult> {
  const startedAt = ports.now()
  const steps: Step[] = []
  const attempts = input.healthAttempts ?? 30
  const interval = input.healthIntervalMs ?? 2000
  let from: Current = { image: 'unknown', version: 'unknown' }
  let backupFile: string | null = null
  let snapshot: string | null = null
  let migrateStarted = false
  let started = false
  let maintenance = false
  let digest = 'sha256:' + '0'.repeat(64)

  const finish = async (status: UpdateOutcome, reason: string | null): Promise<UpdateResult> => {
    const run: UpdateRunRecord = { startedAt, finishedAt: ports.now(), fromVersion: from.version, toVersion: input.version, imageDigest: digest, status, reason, steps, backupFile }
    try {
      await ports.record(run)
    } catch (e) {
      steps.push({ name: 'finalize', ok: false, detail: `kayıt yazılamadı: ${(e as Error).message.slice(0, 200)}` })
    }
    return { status, reason, run }
  }

  // 1) çöz: depo/imaj politikası. Doğrulamadan önce hiçbir dış etki yok.
  try {
    digest = parseImage(input.image, input.repo).digest
    if (!/^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/.test(input.version)) throw new PolicyError('bad_image', 'sürüm semver olmalı')
    from = await ports.current()
    steps.push({ name: 'resolve', ok: true })
  } catch (e) {
    steps.push({ name: 'resolve', ok: false, detail: (e as Error).message })
    return await finish('refused', `resolve: ${(e as Error).message}`)
  }

  // 2) doğrula: reddedilirse dur (veri ve çalışan yığın dokunulmaz).
  try {
    await ports.verify(input.image)
    steps.push({ name: 'verify', ok: true })
  } catch (e) {
    steps.push({ name: 'verify', ok: false, detail: (e as Error).message.slice(0, 300) })
    return await finish('refused', 'imza doğrulanamadı')
  }

  const rollback = async (why: string): Promise<UpdateResult> => {
    try {
      if (started) steps.push({ name: 'rollback', ok: true, detail: 'yeni imaj durduruluyor' })
      if (migrateStarted && snapshot) await ports.restore(from.image, snapshot)
      await ports.start(from.image, from.version)
      if (maintenance) await ports.setMaintenance(false)
      maintenance = false
      if (snapshot) await ports.dropSnapshot(snapshot).catch(() => undefined)
      steps.push({ name: 'rollback', ok: true, detail: migrateStarted ? 'veritabanı anlık görüntüden geri yüklendi, eski imaj başlatıldı' : 'eski imaj başlatıldı' })
      return await finish('rolled_back', why)
    } catch (e) {
      // Geri dönüş de başarısız: bakım açık kalır, anlık görüntü SİLİNMEZ (elle `./stack restore`).
      steps.push({ name: 'rollback', ok: false, detail: (e as Error).message.slice(0, 300) })
      return await finish('failed', `rollback_failed: ${why}`)
    }
  }

  try {
    await ports.setMaintenance(true)
    maintenance = true
    steps.push({ name: 'maintenance_on', ok: true })
    const b = await ports.backup()
    backupFile = b.encrypted
    snapshot = b.snapshot
    steps.push({ name: 'backup', ok: true, detail: b.encrypted })
    await ports.pull(input.image)
    steps.push({ name: 'pull', ok: true })
  } catch (e) {
    const name: StepName = steps.some((s) => s.name === 'backup') ? 'pull' : steps.some((s) => s.name === 'maintenance_on') ? 'backup' : 'maintenance_on'
    steps.push({ name, ok: false, detail: (e as Error).message.slice(0, 300) })
    // Henüz veritabanına dokunulmadı: yalnız bakımı kapat.
    try {
      if (maintenance) await ports.setMaintenance(false)
    } catch {
      /* bakım bayrağı kapanamadı: kayıtta görünür */
    }
    if (snapshot) await ports.dropSnapshot(snapshot).catch(() => undefined)
    return await finish('failed', `${name}: ${(e as Error).message.slice(0, 200)}`)
  }

  try {
    migrateStarted = true
    await ports.migrate(input.image)
    steps.push({ name: 'migrate', ok: true })
  } catch (e) {
    steps.push({ name: 'migrate', ok: false, detail: (e as Error).message.slice(0, 300) })
    return await rollback('migration başarısız')
  }
  try {
    await ports.start(input.image, input.version)
    started = true
    steps.push({ name: 'start', ok: true })
  } catch (e) {
    started = true
    steps.push({ name: 'start', ok: false, detail: (e as Error).message.slice(0, 300) })
    return await rollback('yeni imaj başlamadı')
  }
  let healthy = false
  let last = ''
  for (let i = 0; i < attempts && !healthy; i++) {
    const h = await ports.health(input.version).catch((e: unknown) => ({ ok: false, detail: (e as Error).message }))
    healthy = h.ok
    last = h.detail ?? ''
    if (!healthy && i < attempts - 1) await ports.sleep(interval)
  }
  steps.push({ name: 'health', ok: healthy, ...(last ? { detail: last.slice(0, 300) } : {}) })
  if (!healthy) return rollback('sağlık denetimi geçmedi')

  await ports.setMaintenance(false)
  maintenance = false
  if (snapshot) await ports.dropSnapshot(snapshot).catch(() => undefined)
  steps.push({ name: 'finalize', ok: true })
  return finish('succeeded', null)
}

export interface UpdateResult {
  status: UpdateOutcome
  reason: string | null
  run: UpdateRunRecord
}
