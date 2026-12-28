import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildApp } from '../../src/app.js'
import { anchorReadyCheck, auditChainReadyCheck } from '../../src/audit/ready.js'
import { verifyAnchors, verifyChain } from '../../src/audit/verify.js'
import { domainClock } from '../../src/clock.js'
import { openDatabase } from '../../src/db/connection.js'
import { JobRunner } from '../../src/jobs/runner.js'
import { JOB_AUDIT_FULL, JOB_AUDIT_INCREMENTAL, standardJobs } from '../../src/jobs/standard.js'
import { runInline, workerExecutor } from '../../src/jobs/worker.js'
import { NotificationService } from '../../src/notifications/service.js'
import { memoryLogger, testConfig } from '../helpers.js'
import { auditEnv } from './helpers.js'
import { asyncOf } from '../../src/db/async.js'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})
const env = () => {
  const e = auditEnv()
  cleanups.push(e.cleanup)
  return e
}
const anchorsDir = (lines: string[]): string => {
  const dir = mkdtempSync(join(tmpdir(), 'tabtab-anchors-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, '2026-11-18.log'), lines.join('\n') + '\n')
  return dir
}

function runner(e: ReturnType<typeof env>, opts: { exec?: typeof runInline; anchors?: string } = {}) {
  const notifications = new NotificationService(e.db, domainClock(e.clock), e.ids)
  const { logger, lines } = memoryLogger()
  const r = new JobRunner({
    db: asyncOf(e.db),
    clock: e.clock,
    domainClock: domainClock(e.clock),
    ids: e.ids,
    logger,
    notifications,
    jobs: standardJobs({ dbPath: e.path, clock: e.clock, exec: opts.exec ?? runInline, audit: e.audit, backup: null, anchorsDir: opts.anchors }),
  })
  return { r, notifications, logs: lines }
}

describe('KA-16 zincir doğrulama', () => {
  it('artımlı doğrulama kontrol noktasından devam eder; yalnız yeni satırlara bakar', async () => {
    const e = env()
    await e.write(5)
    const { r } = runner(e)
    const first = (await r.runJob(JOB_AUDIT_INCREMENTAL))!
    expect(first).toMatchObject({ result: 'ok' })
    expect(first.detail).toMatchObject({ verifiedSeq: 5, count: 5 })
    await e.write(3)
    const second = (await r.runJob(JOB_AUDIT_INCREMENTAL))!
    expect(second.detail).toMatchObject({ verifiedSeq: 8, count: 3 })
  })

  it('tetikleyiciler düşürülüp satır değiştirilince: ok:false, brokenAtSeq, job_run failed, urgent bildirim, readyz auditChain=broken', async () => {
    const e = env()
    await e.write(5)
    const { r, notifications, logs } = runner(e)
    await r.runJob(JOB_AUDIT_INCREMENTAL)
    await e.write(2)
    e.db.exec('DROP TRIGGER audit_no_update')
    e.db.prepare("UPDATE audit_event SET summary = 'kurcalandı' WHERE seq = 7").run()
    const res = (await r.runJob(JOB_AUDIT_INCREMENTAL))!
    expect(res.result).toBe('failed')
    expect(res.detail).toMatchObject({ ok: false, brokenAtSeq: 7, reason: 'hash', verifiedSeq: 6 })
    const row = e.db.prepare("SELECT result FROM job_run WHERE id = ?").get(res.id)
    expect(row).toEqual({ result: 'failed' })
    const urgent = (await notifications.list({ kind: 'ceo' })).filter((n) => n.urgent)
    expect(urgent).toHaveLength(1)
    expect(urgent[0]).toMatchObject({ kind: 'bildirim', tone: 'danger', visibility: 'internal' })
    expect(logs.some((l) => l.level === 'error' && l.job === JOB_AUDIT_INCREMENTAL)).toBe(true)

    // kontrol noktası ilerlemedi: ikinci koşu aynı yerde yine alarm verir
    expect((await r.runJob(JOB_AUDIT_INCREMENTAL))!.result).toBe('failed')

    const ro = openDatabase(e.path, { readonly: true, busyTimeoutMs: 200 })
    cleanups.push(() => ro.close())
    const app = buildApp({ config: testConfig(), logger: memoryLogger().logger, readyChecks: [auditChainReadyCheck(ro)] })
    const rz = await app.inject({ url: '/readyz', remoteAddress: '127.0.0.1' })
    await app.close()
    expect(rz.statusCode).toBe(503)
    expect(rz.json().checks.auditChain).toEqual({ ok: false, detail: 'broken' })
    expect(rz.json().auditTail).toMatchObject({ seq: 7 })
  })

  it('worker_threads içinde de aynı sonuç (olay döngüsü dışı)', async () => {
    const e = env()
    await e.write(4)
    e.db.exec('DROP TRIGGER audit_no_delete')
    e.db.prepare('DELETE FROM audit_event WHERE seq = 2').run()
    const { r } = runner(e, { exec: workerExecutor })
    const res = (await r.runJob(JOB_AUDIT_FULL))!
    expect(res.result).toBe('failed')
    expect(res.detail).toMatchObject({ mode: 'full', brokenAtSeq: 3, reason: 'gap' })
  })

  it('geçmiş satır sessizce değişirse kontrol noktası uyuşmaz (checkpoint_changed)', async () => {
    const e = env()
    await e.write(4)
    const { r } = runner(e)
    await r.runJob(JOB_AUDIT_INCREMENTAL)
    e.db.exec('DROP TRIGGER audit_no_update')
    e.db.prepare("UPDATE audit_event SET hash = 'ff' WHERE seq = 4").run()
    const res = (await r.runJob(JOB_AUDIT_INCREMENTAL))!
    expect(res.detail).toMatchObject({ reason: 'checkpoint_changed', brokenAtSeq: 4 })
  })

  it('tam doğrulama kontrol noktası kullanmaz', async () => {
    const e = env()
    await e.write(3)
    const { r } = runner(e)
    await r.runJob(JOB_AUDIT_INCREMENTAL)
    expect((await r.runJob(JOB_AUDIT_FULL))!.detail).toMatchObject({ count: 3 })
  })

  it('doğrulama olay döngüsünü bloke etmez: worker çalışırken zamanlayıcılar işler', async () => {
    const e = env()
    await e.write(2000)
    // Belirlenimci sinyal: worker bitmeden önce ana döngü en az bir tur dönmeli. Zamanlayıcı
    // yarışı yok: setImmediate zinciri her döngü turunda sayar; worker sonucu da ana döngüden
    // mesajla geldiği için döngü bloke olsaydı sayaç 0 kalırdı.
    let turns = 0
    let done = false
    const spin = (): void => {
      if (done) return
      turns++
      setImmediate(spin)
    }
    setImmediate(spin)
    try {
      await workerExecutor('audit-verify', e.path, {})
      // En az bir tam döngü turu garanti: sonuç sonrası bir tur daha bekle.
      await new Promise<void>((res) => setImmediate(res))
    } finally {
      done = true
    }
    expect(turns).toBeGreaterThan(0)
  })
})

describe('KA-16/KA-34 çapa doğrulaması (§20.8-4)', () => {
  const H = (c: string): string => c.repeat(64)

  it('eşleşen çapalar ok; boş/yok dizin ok', async () => {
    const e = env()
    await e.write(3)
    const rows = e.audit.range(0, 10)
    const dir = anchorsDir([`2 ${rows[1]!.hash} 2026-11-18T10:00:00Z sign ev2 2026-11-18T10:00:05Z`, `3 ${rows[2]!.hash} 2026-11-18T11:00:00Z daily ev3 2026-11-18T11:00:05Z`, ''])
    expect(verifyAnchors(e.db, dir)).toMatchObject({ ok: true, checked: 2, lastAnchorSeq: 3 })
    expect(verifyAnchors(e.db, join(dir, 'yok'))).toMatchObject({ ok: true, checked: 0, lastAnchorSeq: null })
  })

  it('hash uyuşmazlığı, DB’den ileri seq (silinmiş kayıt) ve REGRESSION işareti alarm', async () => {
    const e = env()
    await e.write(3)
    const rows = e.audit.range(0, 10)
    const dir = anchorsDir([`2 ${H('a')} t sign e2 r`, `9 ${H('b')} t daily e9 r`, `3 ${rows[2]!.hash} t daily e3 r REGRESSION`, 'bozuk satır'])
    const c = verifyAnchors(e.db, dir)
    expect(c.ok).toBe(false)
    expect(c.malformed).toBe(1)
    expect(c.mismatches.map((m) => m.kind).sort()).toEqual(['ahead_of_db', 'hash_mismatch', 'regression_marker'])
  })

  it('iş: çapa uyuşmazlığı zincir sağlam olsa da alarm (audit_alarm urgent)', async () => {
    const e = env()
    await e.write(3)
    const dir = anchorsDir([`3 ${H('c')} t daily e3 r`])
    const { r, notifications } = runner(e, { anchors: dir })
    const res = (await r.runJob(JOB_AUDIT_INCREMENTAL))!
    expect(res.result).toBe('failed')
    expect(res.detail).toMatchObject({ ok: false, anchors: { ok: false } })
    expect((await notifications.list({ kind: 'ceo' }))[0]).toMatchObject({ urgent: true })
  })

  it('kaydı silinmiş DB: çapadaki seq son seq’ten büyük => alarm', async () => {
    const e = env()
    await e.write(2)
    const rows = e.audit.range(0, 10)
    const dir = anchorsDir([`5 ${rows[1]!.hash} t daily e5 r`])
    expect(verifyAnchors(e.db, dir).mismatches[0]).toMatchObject({ kind: 'ahead_of_db', seq: 5 })
  })

  it('readyz anchor: taze ok, 3 saatten eski stale', async () => {
    const e = env()
    const dir = anchorsDir([`1 ${'a'.repeat(64)} 2026-11-18T09:30:00.000Z daily e 2026-11-18T09:30:05.000Z`])
    const check = anchorReadyCheck(dir, e.clock)
    expect(await check.run()).toMatchObject({ ok: true, detail: 'fresh' })
    e.clock.set('2026-11-18T13:00:00.000Z')
    expect(await check.run()).toEqual({ ok: false, detail: 'stale' })
    mkdirSync(join(dir, 'x'))
    expect(verifyChain(e.db).ok).toBe(true)
  })
})
