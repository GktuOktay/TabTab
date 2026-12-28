import { asSystem } from '../helpers.js'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { asyncOf, runInContext, setTrace } from '../../src/db/async.js'
import { GitRepo } from '../../src/git/repo.js'
import { identityEnv, type Env } from '../auth/env.js'
import { ALL_SCOPES, call, idem, mcpEnv, type McpEnv } from '../mcp/env.js'
import { body, etagOf } from '../work/env.js'
import { added, baseList, raceTestProblem, readList, tablesOf, take, trace, unlisted, type Finding, type Row } from './stale-guard.js'
import { tempDb } from './testdb.js'

// spec-0031 AC-5: bayat okuma bekçisinin kendisi. Ekilmiş örneklerin bulguları `take()` ile tüketilir (yoksa `afterEach` kırar).

const SYSTEM = { kind: 'system', name: 'test' } as const

// STALE_GUARD=off iken de bekçinin kendisi sınanır (atlanan test olmasın).
beforeAll(() => {
  if (process.env.STALE_GUARD === 'off') setTrace(trace)
})

let cleanup: (() => unknown) | undefined
afterEach(async () => {
  await cleanup?.()
  cleanup = undefined
})

function seeded() {
  const t = tempDb()
  cleanup = t.cleanup
  t.db.exec('CREATE TABLE ornek (id INTEGER PRIMARY KEY, n INTEGER); INSERT INTO ornek VALUES (1, 0)')
  return t
}
const found = () => take().map((f) => `${f.function} ${f.table}${f.cross ? ' (çapraz)' : ''}`)

describe('bekçi: dışarıda oku, içeride yaz', () => {
  const SELECT = 'SELECT n FROM ornek WHERE id = 1'
  const UPDATE = 'UPDATE ornek SET n = ? WHERE id = 1'

  it('async yol: kırmızı; okuma işleme taşınınca yeşil', async () => {
    const { adb } = seeded()
    await runInContext(SYSTEM, async function disaridaOku() {
      const row = (await adb.get(SELECT)) as { n: number }
      await adb.tx(() => adb.run(UPDATE, [row.n + 1]))
    })
    const red = take()
    expect(red).toMatchObject([{ file: 'test/db/stale-guard.test.ts', function: 'disaridaOku', table: 'ornek', cross: false }])
    expect(red[0]!.line).toBeGreaterThan(0)
    await runInContext(SYSTEM, () =>
      adb.tx(async () => {
        const row = (await adb.get(SELECT)) as { n: number }
        await adb.run(UPDATE, [row.n + 1])
      }),
    )
    expect(found()).toEqual([])
  })

  it('senkron yol (transaction, BEGIN IMMEDIATE, tek komut): kırmızı; taşınınca yeşil', async () => {
    const { db } = seeded()
    const read = () => db.prepare(SELECT).get()
    const write = () => db.prepare(UPDATE).run(1)
    await runInContext(SYSTEM, async function islemle() {
      read()
      db.transaction(write).immediate()
    })
    expect(found()).toEqual(['read ornek'])
    await runInContext(SYSTEM, async () => {
      read()
      db.exec('BEGIN IMMEDIATE')
      write()
      db.exec('COMMIT')
    })
    expect(found()).toEqual(['read ornek'])
    await runInContext(SYSTEM, async () => {
      read()
      write()
    })
    expect(found()).toEqual(['read ornek'])
    await runInContext(SYSTEM, async () => {
      db.transaction(() => {
        read()
        write()
      }).immediate()
    })
    expect(found()).toEqual([])
  })

  it('yazmayan işlemdeki okuma dışarıda sayılır; geri alınan işlem ve akışsız kod bulgu vermez', async () => {
    const { db, adb } = seeded()
    await runInContext(SYSTEM, async function salt() {
      await adb.readTx(() => adb.get(SELECT))
      db.transaction(() => db.prepare(SELECT).get())()
      db.transaction(() => db.prepare(UPDATE).run(2))()
    })
    expect(found()).toEqual(['salt ornek'])
    await runInContext(SYSTEM, async () => {
      db.prepare(SELECT).get()
      expect(() =>
        db.transaction(() => {
          db.prepare(UPDATE).run(3)
          throw new Error('geri al')
        })(),
      ).toThrow('geri al')
    })
    db.prepare(SELECT).get()
    db.prepare(UPDATE).run(4)
    expect(found()).toEqual([])
  })

  it('listede olmayan yer kırar; tablolar arası bulgu yalnız raporlanır', () => {
    const f: Finding = { file: 'src/a.ts', function: 'f', table: 't', line: 1, cross: false }
    expect(unlisted([f], [])).toEqual([f])
    expect(unlisted([f], [{ file: 'src/a.ts', function: 'f', table: 't', reason: 'r' }])).toEqual([])
    expect(unlisted([{ ...f, cross: true }], [])).toEqual([])
  })

  it('SQL: DELETE FROM okuma değildir, CTE ve tablo değerli işlev tablo değildir', () => {
    expect(tablesOf("WITH x AS (SELECT 1 FROM a) SELECT * FROM x JOIN b ON 1, json_each('[1]') WHERE c = 'FROM d'")).toEqual({ reads: ['a', 'b'], writes: [] })
    expect(tablesOf('DELETE FROM a WHERE id IN (SELECT id FROM b)')).toEqual({ reads: ['b'], writes: ['a'] })
    expect(tablesOf('INSERT INTO a (x) SELECT x FROM b ON CONFLICT DO UPDATE SET x = 1')).toEqual({ reads: ['b'], writes: ['a'] })
  })
})

describe('bayat-okuma.json', () => {
  const rows = readList()

  it('her satırın gerekçesi var; koşullu yazma satırlarının adlı yarış testi var ve atlanmamış', () => {
    expect(rows.filter((r) => !r.reason.trim())).toEqual([])
    expect(rows.filter((r) => r.conditional || r.test).flatMap((r) => raceTestProblem(r.test) ?? [])).toEqual([])
    expect(raceTestProblem(undefined)).not.toBeNull()
    expect(raceTestProblem({ file: 'test/db/stale-guard.test.ts', name: 'böyle bir test yok' })).toContain('bulunamadı')
  })

  it('liste tabana göre yalnız küçülür; tabanda dosya yoksa ilk listedir; çözülemeyen taban hata verir', () => {
    expect(added(baseList(), rows)).toEqual([])
    const row: Row = { file: 'src/a.ts', function: 'f', table: 't', reason: 'r' }
    expect(added([], [row])).toEqual(['src/a.ts|f|t'])
    expect(added(null, [row])).toEqual([])
    expect(() => baseList('olmayan-dal')).toThrow('taban çözülemedi')
  })
})

describe('koşullu yazma ile korunan satırların yarışları', () => {
  it('yarış: aynı host koduyla iki sıfırlamadan biri 200, öbürü 401', async () => {
    const env: Env = identityEnv()
    cleanup = env.close
    expect((await env.setupAdmin()).res.statusCode).toBe(200)
    const { code } = await asSystem(() => env.services.password.issueResetCode())
    const reset = (newPassword: string) => env.req('POST', '/auth/password/reset', { body: { code, newPassword } })
    const r = await Promise.all([reset('yepyeni-parola-55-incir'), reset('bir-baska-parola-66-nar')])
    expect(r.map((x) => x.statusCode).sort()).toEqual([200, 401])
    expect(env.auditRows("action='passwordReset'")).toHaveLength(1)
  })

  it('yarış: aynı proje isteği kararı iki kez daha işlenirse tek proje kalır ve istek created kalır', async () => {
    const m: McpEnv = await mcpEnv()
    cleanup = m.close
    const home = await m.project('SR')
    const agent = await m.agent('arch', ALL_SCOPES)
    const r = await call(await m.client(agent.token), 'create_project', { anchorProjectId: home.id, code: 'NEO', title: 'Yeni ürün', startDate: '2026-01-01', targetDate: '2026-12-31', idempotencyKey: idem() })
    const id = r.s.approvalId as string
    const current = await m.ceo('GET', `/approvals/${id}`)
    const signed = await m.signedFor({ subjectType: 'approval', subjectId: id, bind: { decision: 'approved' } })
    expect((await m.ceoMatch('POST', `/approvals/${id}/decide`, etagOf(current), { decision: 'approved', ...signed })).statusCode, body(current).status).toBe(200)
    const capture = m.env.services.capture as unknown as { onDecided(id: string, d: 'approved'): Promise<void> }
    await asSystem(() => Promise.all([capture.onDecided(id, 'approved'), capture.onDecided(id, 'approved')]))
    expect(m.count('project', "code = 'NEO'")).toBe(1)
    expect((await asSystem(() => m.env.services.capture.requestStatus(id)))?.status).toBe('created')
  })

  it('yarış: aynı git eylemini iki yürütücüden yalnız biri alır', async () => {
    const t = tempDb()
    cleanup = t.cleanup
    t.db.pragma('foreign_keys = OFF')
    const repo = new GitRepo(asyncOf(t.db))
    await asSystem(() => repo.insertAction({ id: 'ga1', project_id: 'p', kind: 'push', params_json: '{}', approval_id: 'a', status: 'requested', result: null, requested_by: 'x', created_at: 'n', updated_at: 'n', finished_at: null }))
    const claim = () => asSystem(() => repo.transition('ga1', 'requested', 'running', 'n'))
    expect((await Promise.all([claim(), claim()])).sort()).toEqual([false, true])
    expect((await repo.actionByApproval('a'))?.status).toBe('running')
  })
})
