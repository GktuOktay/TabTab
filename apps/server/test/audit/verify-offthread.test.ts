import { afterEach, describe, expect, it } from 'vitest'
import { verifyChain } from '../../src/audit/verify.js'
import { workerExecutor, type JobExecutor } from '../../src/jobs/worker.js'
import { body, problem, workEnv, type WorkEnv } from '../work/env.js'
import { inTx } from './helpers.js'

// spec 0020 CB-4: GET /audit/verify ağır işi işçide (auditVerifyJob) çalıştırır; aynı gövde, TAM zincir, eşzamanlı çağrılar tek işe katılır.

let w: WorkEnv
afterEach(async () => w?.close())

type Extra = Parameters<typeof workEnv>[1]
const withExec = (exec: JobExecutor): Extra => ({ exec }) as unknown as Extra
const rows = (n: number): Promise<void> =>
  inTx(w.env.adb, async () => {
    for (let i = 0; i < n; i++) await w.env.audit.appendAsync({ principal: { kind: 'ceo' }, action: 'bulk', recordType: 'issue', recordId: `i${i}`, summary: `s${i}` })
  })

describe('GET /audit/verify acceptedLosses (0021 CB-12)', () => {
  it('çapa klasörü ve toplayıcı klasörü işçiye geçer; kabul edilmiş kayıp işaretleri gövdeye aynen geçer', async () => {
    const seen: Array<Record<string, unknown>> = []
    const loss = { at: '2026-12-01T10:00:00.000Z', fromSeq: 6, toSeq: 10, state: 'inactive', unproven: true }
    const exec = (async (_job: string, dbPath: string, args: Record<string, unknown>) => {
      seen.push(args)
      const real = await workerExecutor('audit-verify', dbPath, {})
      return { ...(real as object), anchors: { ok: true, checked: 0, lastAnchorSeq: null, lastAnchorAt: null, malformed: 0, mismatches: [], acceptedLosses: [loss], excusedByUnproven: [] } }
    }) as unknown as JobExecutor
    w = await workEnv({ TABTAB_ANCHORS_DIR: '/tmp/x-anchors', TABTAB_ANCHOR_SPOOL_DIR: '/tmp/x-spool' }, withExec(exec))
    const v = body(await w.ceo('GET', '/audit/verify'))
    expect(v.acceptedLosses).toEqual([loss])
    expect(seen[0]).toMatchObject({ anchorsDir: expect.any(String), spoolDir: '/tmp/x-spool' })
  })
})

describe('GET /audit/verify işçide (CB-4)', () => {
  it('3.000 satır: işçi yürütücüsü çağrılır, gövde eskisiyle aynı, olay döngüsü gecikmesi sınırlı', async () => {
    const calls: string[] = []
    const exec: JobExecutor = (job, dbPath, args) => {
      calls.push(job)
      return workerExecutor(job, dbPath, args)
    }
    w = await workEnv({}, withExec(exec))
    await rows(3000)
    let maxGap = 0
    let last = Date.now()
    const t = setInterval(() => {
      const n = Date.now()
      maxGap = Math.max(maxGap, n - last)
      last = n
    }, 5)
    const res = await w.ceo('GET', '/audit/verify')
    clearInterval(t)
    expect(res.statusCode).toBe(200)
    const v = body(res)
    expect(v).toMatchObject({ ok: true })
    expect(v.checked).toBe(verifyChain(w.env.db).count)
    expect(v.checked).toBeGreaterThanOrEqual(3000)
    expect(Object.keys(v).sort()).toEqual(['acceptedLosses', 'checked', 'lastAnchor', 'ok'])
    expect(v.acceptedLosses).toEqual([])
    expect(calls).toEqual(['audit-verify'])
    expect(maxGap).toBeLessThan(250)
    expect(res.headers['cache-control']).toBe('no-store')
  })

  it('bozuk zincir: ok:false ve aynı brokenAtSeq (tam zincir, artımlı kontrol noktası yok)', async () => {
    w = await workEnv({}, withExec(workerExecutor))
    await rows(20)
    w.env.db.exec('DROP TRIGGER audit_no_update')
    w.env.db.prepare("UPDATE audit_event SET summary = 'kurcalandı' WHERE seq = 7").run()
    const v = body(await w.ceo('GET', '/audit/verify'))
    expect(v).toMatchObject({ ok: false, brokenAtSeq: 7 })
  })

  it('eşzamanlı çağrılar tek işe katılır; iş bitince yeni çağrı yeni iş başlatır', async () => {
    let calls = 0
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const exec: JobExecutor = async (job, dbPath, args) => {
      calls++
      await gate
      return workerExecutor(job, dbPath, args)
    }
    w = await workEnv({}, withExec(exec))
    await rows(10)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const three = [w.ceo('GET', '/audit/verify'), w.ceo('GET', '/audit/verify'), w.ceo('GET', '/audit/verify')]
    await new Promise((r) => setTimeout(r, 50))
    release()
    const rs = await Promise.all(three)
    expect(rs.map((r) => r.statusCode)).toEqual([200, 200, 200])
    expect(new Set(rs.map((r) => JSON.stringify(body(r)))).size).toBe(1)
    expect(calls).toBe(1)
    await w.ceo('GET', '/audit/verify')
    expect(calls).toBe(2)
  })

  it('işçi 0 satır doğruladı ama veritabanında satır var: 503 verify_unavailable, asla ok:true', async () => {
    const exec: JobExecutor = async () => ({ chain: { ok: true, count: 0 }, anchors: null }) as never
    w = await workEnv({}, withExec(exec))
    await rows(5)
    const r = await w.ceo('GET', '/audit/verify')
    expect(r.statusCode).toBe(503)
    expect(problem(r).code).toBe('verify_unavailable')
    expect(r.body).not.toContain('"ok":true')
  })

  it('işçi koşu başındaki satır sayısından az doğruladı: 503; yeterli (ya da fazla) doğruladıysa 200', async () => {
    let count = 0
    const exec: JobExecutor = async () => ({ chain: { ok: true, count }, anchors: null }) as never
    w = await workEnv({}, withExec(exec))
    await rows(5)
    const total = (w.env.db.prepare('SELECT COUNT(*) AS c FROM audit_event').get() as { c: number }).c
    count = total - 1
    expect((await w.ceo('GET', '/audit/verify')).statusCode).toBe(503)
    count = total + 3 // koşu sırasında eklenenler sayılabilir
    expect(body(await w.ceo('GET', '/audit/verify'))).toMatchObject({ ok: true, checked: total + 3 })
  })

  it('işçi yok ya da başarısız: 503, asla ok:true; sonraki çağrı yeniden dener', async () => {
    let fail = true
    const exec: JobExecutor = async (job, dbPath, args) => {
      if (fail) throw new Error('worker exited with code 1')
      return workerExecutor(job, dbPath, args)
    }
    w = await workEnv({}, withExec(exec))
    await rows(5)
    const r = await w.ceo('GET', '/audit/verify')
    expect(r.statusCode).toBe(503)
    expect(problem(r).code).toBe('verify_unavailable')
    expect(r.body).not.toContain('"ok":true')
    fail = false
    expect(body(await w.ceo('GET', '/audit/verify'))).toMatchObject({ ok: true })
  })

  it('varsayılan yürütücü (işçi) eski testlerle uyumlu: yalnız ekleme, ajan 403, müşteri 404 değişmez', async () => {
    w = await workEnv()
    expect(body(await w.ceo('GET', '/audit/verify'))).toMatchObject({ ok: true })
    const a = await w.agent('analyst', ['read'])
    expect((await a.req('GET', '/audit/verify')).statusCode).toBe(403)
  })
})
