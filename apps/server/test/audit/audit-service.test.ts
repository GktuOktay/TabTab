import { afterEach, describe, expect, it } from 'vitest'
import { verifyAuditChain, GENESIS_HASH } from '@tabtab/domain'
import { triggerAbortCode } from '../../src/audit/service.js'
import { verifyChain } from '../../src/audit/verify.js'
import { asSystem } from '../helpers.js'
import { auditEnv, CEO, inTx, readTail, readRange } from './helpers.js'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})
const env = (o?: Parameters<typeof auditEnv>[0]) => {
  const e = auditEnv(o)
  cleanups.push(e.cleanup)
  return e
}

describe('T-8 denetim servisi: hash zinciri', () => {
  it('satırlar zincirlenir; domain verifyAuditChain ve verifyChain aynı sonucu verir', async () => {
    const e = env()
    await e.write(5)
    const rows = readRange(e.db, 0, 100)
    expect(rows).toHaveLength(5)
    expect(rows[0]!.prevHash).toBe(GENESIS_HASH)
    rows.slice(1).forEach((r, i) => expect(r.prevHash).toBe(rows[i]!.hash))
    expect(verifyAuditChain(rows)).toBe(-1)
    const v = verifyChain(e.db)
    expect(v).toMatchObject({ ok: true, verifiedSeq: 5, count: 5 })
    expect(readTail(e.db)).toEqual({ seq: 5, hash: rows[4]!.hash })
  })

  it('append işlem dışında reddedilir; appendDenied işlem içinde reddedilir', async () => {
    const e = env()
    await expect(asSystem(() => e.audit.appendAsync({ principal: CEO, action: 'a', recordType: 't', recordId: 'r', summary: 's' }))).rejects.toThrow(/işlem/)
    await inTx(e.adb, async () => {
      await expect(e.audit.appendDeniedAsync(e.deniedInput())).rejects.toThrow(/ayrı işlem/)
    })
  })

  it('ok satırı eylemle birlikte geri alınır; denied satırı ayrı işlemde kalır (§20.5)', async () => {
    const e = env()
    await expect(
      inTx(e.adb, async () => {
        await e.audit.appendAsync({ principal: CEO, action: 'createIssue', recordType: 'issue', recordId: 'i1', summary: 'ok' })
        throw new Error('kural ihlali')
      }),
    ).rejects.toThrow('kural ihlali')
    expect(readTail(e.db)).toBeNull()
    const d = await asSystem(() => e.audit.appendDeniedAsync(e.deniedInput()))
    expect(d).toMatchObject({ result: 'denied', actorId: 'spec-critic', tokenId: 'tk1', reason: 'yetki yok', seq: 1 })
    expect(JSON.parse(d!.payloadJson!)).toEqual({ code: 'forbidden' })
    expect(e.db.inTransaction).toBe(false)
    expect(verifyChain(e.db).ok).toBe(true)
  })

  it('denied zincire doğru bağlanır (ok + denied karışık)', async () => {
    const e = env()
    await e.write(2)
    await asSystem(() => e.audit.appendDeniedAsync(e.deniedInput()))
    await e.write(1)
    expect(verifyChain(e.db)).toMatchObject({ ok: true, count: 4 })
    // Aynı anda gelen redler: son halka her birinin kendi yazma işleminde okunur.
    await asSystem(() => Promise.all([e.audit.appendDeniedAsync(e.deniedInput(1)), e.audit.appendDeniedAsync(e.deniedInput(2))]))
    expect(verifyChain(e.db)).toMatchObject({ ok: true, count: 6 })
  })

  it('denied payload yalnız alan yolu ve kod taşır, değer taşımaz (K-13)', async () => {
    const e = env()
    const row = await asSystem(() => e.audit.appendDeniedAsync({
      ...e.deniedInput(),
      deny: { ok: false, status: 422, code: 'validation_failed', reason: 'geçersiz', fields: [{ path: 'title', code: 'required' }] },
    }))
    expect(JSON.parse(row!.payloadJson!)).toEqual({ code: 'validation_failed', fields: [{ path: 'title', code: 'required' }] })
  })

  it('sel: 50 redden sonra tek deniedBurst satırı, kalanı bastırılır, pencere kapanınca özet', async () => {
    const e = env()
    for (let i = 0; i < 50; i++) await asSystem(() => e.audit.appendDeniedAsync(e.deniedInput(i)))
    expect(e.db.prepare("SELECT count(*) c FROM audit_event WHERE action='updateIssue'").get()).toEqual({ c: 50 })
    // 51. satır sınırı aşmaz (>50 koşulu); 52. ve sonrası özetlenir
    await asSystem(() => e.audit.appendDeniedAsync(e.deniedInput(50)))
    for (let i = 51; i < 60; i++) await asSystem(() => e.audit.appendDeniedAsync(e.deniedInput(i)))
    const bursts = e.db.prepare("SELECT count(*) c FROM audit_event WHERE action='deniedBurst'").get() as { c: number }
    expect(bursts.c).toBe(1)
    const total = (e.db.prepare('SELECT count(*) c FROM audit_event').get() as { c: number }).c
    expect(total).toBeLessThan(60)
    e.clock.set('2026-11-18T10:30:00.000Z')
    // Yazma düşerse sayım kaybolmaz; sonraki çağrı özeti yazar.
    e.db.exec("CREATE TEMP TRIGGER t_burst BEFORE INSERT ON audit_event BEGIN SELECT RAISE(ABORT, 'dolu'); END")
    await expect(asSystem(() => e.audit.flushBursts())).rejects.toThrow('dolu')
    e.db.exec('DROP TRIGGER t_burst')
    expect(await asSystem(() => e.audit.flushBursts())).toBe(1)
    const summary = e.db.prepare("SELECT payload_json FROM audit_event WHERE reason='denied_burst_summary'").get() as { payload_json: string }
    expect(JSON.parse(summary.payload_json).count).toBeGreaterThan(1)
    expect(verifyChain(e.db).ok).toBe(true)
  })

  it('tetikleyici redleri: UPDATE/DELETE audit_append_only, yanlış prev_hash audit_chain_break (TR-1..3)', async () => {
    const e = env()
    await e.write(2)
    const grab = (fn: () => void): unknown => {
      try {
        fn()
      } catch (err) {
        return err
      }
      return undefined
    }
    expect(triggerAbortCode(grab(() => e.db.prepare("UPDATE audit_event SET summary='x'").run()))).toBe('audit_append_only')
    expect(triggerAbortCode(grab(() => e.db.prepare('DELETE FROM audit_event').run()))).toBe('audit_append_only')
    expect(
      triggerAbortCode(
        grab(() =>
          e.db
            .prepare("INSERT INTO audit_event (id,at,actor_kind,actor_id,via,action,record_type,record_id,result,summary,prev_hash,hash) VALUES ('z','t','ceo','ceo','rest','a','t','r','ok','s','yanlis','h')")
            .run(),
        ),
      ),
    ).toBe('audit_chain_break')
    expect(triggerAbortCode(new Error('audit_append_only'))).toBeNull()
  })

  it('redact: gizli alanlar before/after/payload içinde [gizli] olur', async () => {
    const e = env()
    await inTx(e.adb, () => e.audit.appendAsync({ principal: CEO, action: 'createToken', recordType: 'token', recordId: 't1', summary: 's', after: { token: 'tt_agent_secret', label: 'x' }, payload: { enrollCode: 'abc' } }))
    const r = readRange(e.db, 0, 1)[0]!
    expect(r.after).toBe('{"label":"x","token":"[gizli]"}')
    expect(r.payloadJson).toBe('{"enrollCode":"[gizli]"}')
  })
})
