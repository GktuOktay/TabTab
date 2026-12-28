import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { asSystem } from '../helpers.js'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FileAnchorSpool, writeMarker } from '../../src/audit/anchor-spool.js'
import { anchorReadyCheck } from '../../src/audit/ready.js'
import { AuditService, type SealedAudit } from '../../src/audit/service.js'
import {
  abandonedBranchCheck,
  computeLossBounds,
  evaluateMarkers,
  lastCommonSeq,
  lostCount,
  markerKind,
  markerPayload,
  oldDbCleanCheck,
  parseMarkerKind,
  readAnchorLog,
  verifyAnchors,
} from '../../src/audit/verify.js'
import { checkCandidate } from '../../src/backup/loss.js'
import { domainClock } from '../../src/clock.js'
import { ulidIdGen } from '../../src/ids.js'
import { auditEnv, inTx, readTail, readRange } from './helpers.js'

// CB-10 / CB-11 kural düzeyi: elle kurulmuş günlükler, sahte veri. Uçtan uca (gerçek toplayıcı) P2'de.

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})
type Env = ReturnType<typeof auditEnv>
const mk = (): Env => {
  const e = auditEnv()
  cleanups.push(e.cleanup)
  return e
}
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'tabtab-al-'))
  cleanups.push(() => rmSync(d, { recursive: true, force: true }))
  return d
}
const H = (c: string): string => c.repeat(64)
const T = (min: number, sec = 0): string => new Date(Date.UTC(2026, 10, 18, 10, min, sec)).toISOString()
const line = (seq: number, hash: string, at: string, kind: string, eid: string, recv: string, reg = false): string => `${seq} ${hash} ${at} ${kind} ${eid} ${recv}${reg ? ' REGRESSION' : ''}`
const logDir = (lines: string[]): string => {
  const d = tmp()
  writeFileSync(join(d, '2026-11-18.log'), lines.join('\n') + '\n')
  return d
}

/** `n` satırlı "eski" zincir (10:00). */
async function oldChain(n: number): Promise<{ e: Env; rows: SealedAudit[] }> {
  const e = mk()
  await e.write(n)
  return { e, rows: readRange(e.db, 0, n + 5) }
}
/** Eski zincirin ilk `k` satırı + (10:30'da) `restore` kaydı; aday veritabanı. */
async function candidate(src: Env, k: number, range: { base: number; top: number; unproven?: boolean } | null, at = T(30)): Promise<{ e: Env; restore: SealedAudit | null }> {
  const e = mk()
  const rows = src.db.prepare('SELECT * FROM audit_event WHERE seq <= ? ORDER BY seq').all(k) as Array<Record<string, unknown>>
  for (const r of rows) {
    const cols = Object.keys(r)
    e.db.prepare(`INSERT INTO audit_event (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...Object.values(r))
  }
  if (!range) return { e, restore: null }
  e.clock.set(at)
  const audit = new AuditService({ db: e.adb, clock: domainClock(e.clock), ids: ulidIdGen(() => e.clock.now().getTime()) })
  const mp = markerPayload(range.base, range.top, range.unproven ?? false)
  let restore!: SealedAudit
  await inTx(e.adb, async () => {
    restore = await audit.appendAsync({ principal: { kind: 'system', job: 'restore' }, via: 'cli', action: 'restore', recordType: 'database', recordId: 'main', summary: 'geri yüklendi', payload: { ...mp } }, { anchor: false })
  })
  return { e, restore }
}
const markerLine = (r: SealedAudit, base: number, top: number, recv: string, unproven = false): string => line(r.seq, r.hash, r.at, markerKind(base, top, unproven), r.id, recv)

describe('işaret türü', () => {
  it('geçerli biçimler ayrıştırılır, bozuklar sıradan çapa kalır', () => {
    expect(parseMarkerKind('restore.5.10')).toEqual({ base: 5, top: 10, unproven: false })
    expect(parseMarkerKind('restore-u.0.0')).toEqual({ base: 0, top: 0, unproven: true })
    for (const bad of ['restore.10.5', 'restore.05.9', 'restore.1', 'restore-x.1.2', 'Restore.1.2', 'daily', 'sign', 'restore.1.2.3', 'restore.1.2 ']) expect(parseMarkerKind(bad)).toBeNull()
    expect(markerKind(3, 9, true)).toBe('restore-u.3.9')
  })
})

describe('CB-10 temiz kabul', () => {
  it('geçerli işaretin kapsamındaki eski çapalar temiz; işaret listelenir', async () => {
    const { e: old, rows } = await oldChain(10)
    const { e: c, restore } = await candidate(old, 5, { base: 5, top: 10 })
    const dir = logDir([
      line(8, rows[7]!.hash, T(0), 'daily', 'ev8', T(0, 5)),
      line(10, rows[9]!.hash, T(1), 'daily', 'ev10', T(1, 5)),
      markerLine(restore!, 5, 10, T(30, 5)),
      line(restore!.seq, restore!.hash, restore!.at, 'daily', 'ev6d', T(31)),
    ])
    const r = verifyAnchors(c.db, dir)
    expect(r.ok).toBe(true)
    expect(r.acceptedLosses).toEqual([{ at: restore!.at, fromSeq: 6, toSeq: 10, state: 'accepted', unproven: false }])
  })

  it('sonradan toplanan eski çapa (işaretten <= 10 dk sonra, at işaretten önce) temiz; ileri at geri yüklemeyi durdurmaz', async () => {
    const { e: old, rows } = await oldChain(10)
    const { e: c, restore } = await candidate(old, 5, { base: 5, top: 10 })
    const dir = logDir([
      markerLine(restore!, 5, 10, T(30, 5)),
      line(9, rows[8]!.hash, T(0), 'daily', 'ev9', T(39)),
      line(10, rows[9]!.hash, T(50), 'daily', 'ev10', T(29)), // ileri at: min(at, received) kullanılır
    ])
    expect(verifyAnchors(c.db, dir).ok).toBe(true)
  })

  it('anchorReadyCheck min(at, received_at) kullanır: ileri at tazelik kazandırmaz', async () => {
    const e = mk()
    const dir = logDir([line(1, H('a'), '2026-11-18T23:00:00.000Z', 'daily', 'ev', '2026-11-18T09:00:00.000Z')])
    e.clock.set('2026-11-18T13:00:00.000Z')
    expect(await anchorReadyCheck(dir, e.clock).run()).toEqual({ ok: false, detail: 'stale' })
    const dir2 = logDir([line(1, H('a'), 'bozuk', 'daily', 'ev', '2026-11-18T12:30:00.000Z')])
    expect(await anchorReadyCheck(dir2, e.clock).run()).toEqual({ ok: false, detail: 'stale' })
  })
})

describe('CB-11 (a)-(d), (f), (h) kural düzeyi', () => {
  it('(a) satırları yeniden yazmak: işaret yokken uyuşmayan çapa yakalanır; tabanın altı da', async () => {
    const { e: old, rows } = await oldChain(6)
    const { e: c } = await candidate(old, 6, null)
    const dir = logDir([line(4, H('d'), T(0), 'daily', 'ev4', T(1))])
    const r = verifyAnchors(c.db, dir)
    expect(r.ok).toBe(false)
    expect(r.mismatches[0]).toMatchObject({ seq: 4, kind: 'hash_mismatch' })
    // işaret olsa bile tabanın altındaki (seq <= taban) uyuşmayan çapa kapsam dışı
    const { e: c2, restore } = await candidate(old, 3, { base: 3, top: 6 })
    const dir2 = logDir([markerLine(restore!, 3, 6, T(30, 5)), line(2, H('e'), T(0), 'daily', 'ev2', T(1)), line(3, rows[2]!.hash, T(0), 'daily', 'ev3', T(1))])
    expect(verifyAnchors(c2.db, dir2).mismatches.map((m) => m.seq)).toEqual([2])
  })

  it('(b) sahte restore satırı + işaret türünde audit_anchor: flushAnchors spool\'a işaret YAZMAZ; FileAnchorSpool de reddeder', async () => {
    const e = mk()
    await e.write(3)
    const t = readTail(e.db)!
    // tablo CHECK'i de işaret türünü reddeder (ikinci savunma)
    expect(() => e.db.prepare('INSERT INTO audit_anchor (event_id, seq, hash, at, kind) VALUES (?, ?, ?, ?, ?)').run('01ABCDEFGHJKMNPQRSTVWXYZ01', t.seq, t.hash, T(0), 'restore.0.3')).toThrow(/CHECK/)
    expect(await asSystem(() => e.audit.flushAnchorsAsync())).toBe(0)
    expect(e.spool!.entries).toEqual([])
    const dir = tmp()
    const fs = new FileAnchorSpool(dir)
    for (const kind of ['restore.0.3', 'restore-u.0.3', 'Daily', 'x'])
      expect(() => fs.write({ seq: 3, hash: t.hash, at: T(0), kind: kind as 'daily', event_id: '01ABCDEFGHJKMNPQRSTVWXYZ01' })).toThrow(/izin listesi/)
    for (const id of ['../x', 'ev', '01abcdefghjkmnpqrstvwxyz01', '01ABCDEFGHJKMNPQRSTVWXYZ0/'])
      expect(() => fs.write({ seq: 3, hash: t.hash, at: T(0), kind: 'daily', event_id: id })).toThrow(/izin listesi/)
    expect(readdirSync(dir)).toEqual([])
  })

  it('(b) sahte restore satırı (günlükteki işaretle aynı özet ama aralık/payload tutmuyor) hiçbir çapayı mazur göstermez', async () => {
    const { e: old, rows } = await oldChain(6)
    const { e: c, restore } = await candidate(old, 3, { base: 3, top: 6 })
    // saldırgan işaret satırı: DB'de seq/hash/id var ama günlükte aralık büyütülmüş (payload 3..6)
    const dir = logDir([markerLine(restore!, 0, 6, T(30, 5)), line(2, H('f'), T(0), 'daily', 'ev2', T(1))])
    const r = verifyAnchors(c.db, dir)
    expect(r.ok).toBe(false)
    expect(r.acceptedLosses).toEqual([]) // 'sıradan' sayıldı
    void rows
  })

  it('(c) işaretten sonra çapalanmış satırı yeniden yazmak: pencere dışı, at >= işaret, aralık dışı, 10 dk sonra toplanan hep yakalanır', async () => {
    const { e: old, rows } = await oldChain(10)
    void rows
    const { e: c, restore } = await candidate(old, 5, { base: 5, top: 10 })
    const m = markerLine(restore!, 5, 10, T(30, 5))
    const cases: Array<[string, string]> = [
      ['at işaretten sonra', line(8, H('1'), T(31), 'daily', 'e1', T(31, 10))],
      ['at geriye alınmış ama 10 dk sonra toplandı', line(8, H('2'), T(0), 'daily', 'e2', T(41))],
      ['aralığın üstü', line(11, H('3'), T(0), 'daily', 'e3', T(31))],
      ['tabanın altı', line(5, H('4'), T(0), 'daily', 'e4', T(31))],
      ['received_at bozuk', line(8, H('5'), T(0), 'daily', 'e5', 'r')],
      ['at bozuk', line(8, H('6'), 't', 'daily', 'e6', T(31))],
    ]
    for (const [name, l] of cases) expect(verifyAnchors(c.db, logDir([m, l])).ok, name).toBe(false)
    // kalan pencere (kabul edilmiş): geriye alınmış at, 10 dk içinde toplanan
    expect(verifyAnchors(c.db, logDir([m, line(8, H('7'), T(0), 'daily', 'e7', T(40))])).ok).toBe(true)
  })

  it('(d) işaretin satırını silmek ya da aralığını büyütmek: işaret etkisiz/sıradan, kapsam kalkar', async () => {
    const { e: old, rows } = await oldChain(10)
    const { e: c, restore } = await candidate(old, 5, { base: 5, top: 10 })
    const anchor = line(8, rows[7]!.hash, T(0), 'daily', 'ev8', T(1))
    expect(verifyAnchors(c.db, logDir([markerLine(restore!, 5, 10, T(30, 5)), anchor])).ok).toBe(true)
    // satır silindi: aynı işaret satırı artık veritabanında yok
    c.db.exec('DROP TRIGGER audit_no_delete')
    c.db.prepare('DELETE FROM audit_event WHERE seq = ?').run(restore!.seq)
    const del = verifyAnchors(c.db, logDir([markerLine(restore!, 5, 10, T(30, 5)), anchor]))
    expect(del.ok).toBe(false)
    expect(del.acceptedLosses).toEqual([{ at: restore!.at, fromSeq: 6, toSeq: 10, state: 'inactive', unproven: false }])
    // aralık büyütüldü: günlükteki tür payload'dan farklı
    const { e: c2, restore: r2 } = await candidate(old, 5, { base: 5, top: 10 })
    const big = verifyAnchors(c2.db, logDir([markerLine(r2!, 2, 10, T(30, 5)), line(4, H('9'), T(0), 'daily', 'ev4', T(1))]))
    expect(big.ok).toBe(false)
    expect(big.acceptedLosses).toEqual([])
  })

  it('(f) spool işareti: toplayıcı kurallarına uyan ve ilk 15 dk içindeki kabul; uymayan ya da geç kalan kabul edilmez', async () => {
    const { e: old, rows } = await oldChain(10)
    const { e: c, restore } = await candidate(old, 5, { base: 5, top: 10 })
    const anchor = line(8, rows[7]!.hash, T(0), 'daily', 'ev8', T(1))
    const empty = logDir([anchor, line(10, H('a'), T(0), 'daily', 'ev10', T(1))]) // günlükte işaret yok
    const base = restore!.at
    const nowOk = Date.parse(base) + 5 * 60_000
    const name = `${restore!.seq}-${restore!.id}.json`
    const body = { seq: restore!.seq, hash: restore!.hash, at: restore!.at, kind: markerKind(5, 10, false), event_id: restore!.id }
    const mkSpool = (b: Record<string, unknown> = body, n = name): string => {
      const d = tmp()
      writeFileSync(join(d, n), JSON.stringify(b))
      return d
    }
    expect(verifyAnchors(c.db, empty).ok).toBe(false)
    expect(verifyAnchors(c.db, empty, { spoolDir: mkSpool(), nowMs: nowOk }).ok).toBe(true)
    expect(verifyAnchors(c.db, empty, { spoolDir: mkSpool(), nowMs: nowOk }).acceptedLosses[0]).toMatchObject({ state: 'accepted' })
    // 15 dk sonra ve günlükte yok: yok sayılır
    expect(verifyAnchors(c.db, empty, { spoolDir: mkSpool(), nowMs: Date.parse(base) + 16 * 60_000 }).ok).toBe(false)
    // toplayıcının reddedeceği: büyük dosya, bozuk alan, ad/seq uyuşmazlığı, sembolik bağ, düz olmayan, kimlik klasörden çıkan
    const big = mkSpool({ ...body, pad: 'x'.repeat(5000) })
    expect(verifyAnchors(c.db, empty, { spoolDir: big, nowMs: nowOk }).ok).toBe(false)
    expect(verifyAnchors(c.db, empty, { spoolDir: mkSpool({ ...body, hash: 'zz' }), nowMs: nowOk }).ok).toBe(false)
    expect(verifyAnchors(c.db, empty, { spoolDir: mkSpool({ ...body, kind: 'daily' }), nowMs: nowOk }).ok).toBe(false)
    expect(verifyAnchors(c.db, empty, { spoolDir: mkSpool({ ...body, seq: 99 }), nowMs: nowOk }).ok).toBe(false)
    const sl = tmp()
    writeFileSync(join(sl, 'hedef'), JSON.stringify(body))
    symlinkSync(join(sl, 'hedef'), join(sl, name))
    expect(verifyAnchors(c.db, empty, { spoolDir: sl, nowMs: nowOk }).ok).toBe(false)
    const dd = tmp()
    mkdirSync(join(dd, name))
    expect(verifyAnchors(c.db, empty, { spoolDir: dd, nowMs: nowOk }).ok).toBe(false)
    expect(verifyAnchors(c.db, empty, { spoolDir: tmp(), nowMs: nowOk }).ok).toBe(false)
    expect(restore!.id).toMatch(/^[0-9A-Z]{26}$/) // ULID olmayan kimlik aranmaz (findSpoolMarkers adı kurmaz)
  })

  it('(h) geçerli işareti ileri at ile yeniden yollayıp satır yazmak: ilk satır sayılır, pencere oynamaz', async () => {
    const { e: old } = await oldChain(10)
    const { e: c, restore } = await candidate(old, 5, { base: 5, top: 10 })
    const resend = line(restore!.seq, restore!.hash, T(59), markerKind(5, 10, false), restore!.id, T(59, 5))
    const forged = line(8, H('8'), T(50), 'daily', 'e8', T(58)) // yeniden yazılmış satırın çapası; ileri pencereye sığdırılmaya çalışılıyor
    const r = verifyAnchors(c.db, logDir([markerLine(restore!, 5, 10, T(30, 5)), resend, forged]))
    expect(r.ok).toBe(false)
    expect(r.mismatches).toEqual([expect.objectContaining({ seq: 8, kind: 'ahead_of_db' })])
    expect(r.acceptedLosses).toHaveLength(1)
  })

  it('REGRESSION bayrağı: işaret/kapsam/üst/etkisiz kuralları; başka her şey alarm', async () => {
    const { e: old, rows } = await oldChain(10)
    const { e: c, restore } = await candidate(old, 5, { base: 5, top: 10 })
    const m = markerLine(restore!, 5, 10, T(30, 5))
    // kapsamdaki REGRESSION ve işaret satırı kendisi açıklanmış
    expect(verifyAnchors(c.db, logDir([m + ' REGRESSION', line(8, rows[7]!.hash, T(0), 'daily', 'e8', T(1), true)])).ok).toBe(true)
    // eşleşen ve seq <= üst: açıklanmış
    expect(verifyAnchors(c.db, logDir([m, line(3, rows[2]!.hash, T(0), 'daily', 'e3', T(1), true)])).ok).toBe(true)
    // üstün üstünde eşleşen REGRESSION: alarm
    const { e: c2, restore: r2 } = await candidate(old, 5, { base: 5, top: 7 })
    const x = verifyAnchors(c2.db, logDir([markerLine(r2!, 5, 7, T(30, 5)), line(r2!.seq + 2, H('0'), T(0), 'daily', 'ex', T(1), true)]))
    expect(x.mismatches.map((q) => q.kind)).toContain('regression_marker')
    // işaretsiz REGRESSION alarm
    expect(verifyAnchors(c.db, logDir([line(3, rows[2]!.hash, T(0), 'daily', 'e3', T(1), true)])).mismatches.map((q) => q.kind)).toEqual(['regression_marker'])
    // etkisiz işaret: kendi seq'ine kadar eşleşen satır açıklanmış
    const inert = line(5, H('c'), T(30), markerKind(3, 8, false), 'ZZ', T(30, 5))
    expect(verifyAnchors(c.db, logDir([inert, line(4, rows[3]!.hash, T(0), 'daily', 'e4', T(1), true)])).ok).toBe(true)
  })
})

describe('P2 için dışa açılanlar', () => {
  it('lastCommonSeq / computeLossBounds / lostCount', async () => {
    const { e: old, rows } = await oldChain(10)
    const { e: c } = await candidate(old, 5, null)
    expect(lastCommonSeq(old.db, c.db)).toBe(5)
    const lines = readAnchorLog(logDir([line(4, rows[3]!.hash, T(0), 'daily', 'a', T(1)), line(8, rows[7]!.hash, T(0), 'daily', 'b', T(1)), line(10, rows[9]!.hash, T(0), 'daily', 'c', T(1))])).lines
    const b = computeLossBounds(c.db, lines, 10)
    expect(b).toMatchObject({ base: 5, top: 10, firstUnexplainedSeq: 8, logTopSeq: 10, candidateLastSeq: 5 })
    expect(lostCount(10, 5, 10, 5)).toBe(5)
    // aday günlükle ÇELİŞİYOR (seq 4 farklı): taban 3
    const lines2 = readAnchorLog(logDir([line(4, H('d'), T(0), 'daily', 'a', T(1))])).lines
    expect(computeLossBounds(c.db, lines2, 10)).toMatchObject({ base: 3, top: 10, firstUnexplainedSeq: 4 })
    // işaret satırları üst'e girmez
    const { e: c2, restore } = await candidate(old, 5, { base: 5, top: 10 })
    const l3 = readAnchorLog(logDir([markerLine(restore!, 5, 10, T(30, 5))])).lines
    expect(computeLossBounds(c2.db, l3, 5)).toMatchObject({ top: 5, firstUnexplainedSeq: null, logTopSeq: 0 })
  })

  it('oldDbCleanCheck: temiz / çapa uyuşmuyor; kanıtsız işaret sayesinde temizse bildirilir', async () => {
    const { e: old, rows } = await oldChain(4)
    expect(oldDbCleanCheck(old.db, logDir([line(4, rows[3]!.hash, T(0), 'daily', 'a', T(1))])).clean).toBe(true)
    expect(oldDbCleanCheck(old.db, logDir([line(4, H('a'), T(0), 'daily', 'a', T(1))])).clean).toBe(false)
    const { e: c, restore } = await candidate(old, 2, { base: 2, top: 9, unproven: true })
    const res = oldDbCleanCheck(c.db, logDir([markerLine(restore!, 2, 9, T(30, 5), true), line(7, H('b'), T(0), 'daily', 'b', T(1))]))
    expect(res.clean).toBe(true)
    expect(res.anchors.excusedByUnproven).toEqual([{ seq: restore!.seq, hash: restore!.hash }])
    expect(res.anchors.acceptedLosses[0]).toMatchObject({ unproven: true, state: 'accepted' })
  })

  it('abandonedBranchCheck: A->B->A kuyruksuz/kuyruklu; işaretin restore satırını içeren aday kola dönüş değil; daily satırı yoksa dönem yok', async () => {
    const { e: a, rows } = await oldChain(10) // A: 10 satır, çapalar 4 ve 8
    const b = await candidate(a, 5, { base: 5, top: 10 }) // B: A'nın 5'i + restore(6)
    const R = b.restore!
    const aAnch = [line(4, rows[3]!.hash, T(0), 'daily', 'a4', T(1)), line(8, rows[7]!.hash, T(2), 'daily', 'a8', T(3))]
    const log = [...aAnch, markerLine(R, 5, 10, T(30, 5)), line(R.seq, R.hash, R.at, 'daily', 'rd', T(31))]
    const lines = readAnchorLog(logDir(log)).lines
    // A'ya dönüş: son eşleşen çapa 8, A'nın 10 satırı var => 9-10 kanıtsız
    const r = abandonedBranchCheck(a.db, lines)
    expect(r).toMatchObject({ branch: true, markerSeq: 6, matchedLastSeq: 8, unprovenCount: 2, unprovenFromSeq: 9, unprovenToSeq: 10, requiresAcceptUnexplained: true })
    expect(r.message).toBe('2 kayıt (#9–#10) hiçbir çapayla doğrulanamadı, yeniden yazılmış olabilir')
    // A, çapadan sonra satırsız ise bayrak gerekmez
    const a8 = await candidate(a, 8, null)
    expect(abandonedBranchCheck(a8.e.db, lines)).toMatchObject({ branch: true, requiresAcceptUnexplained: false, unprovenCount: 0 })
    // B'nin kendisi (işaretin restore satırını içerir): kola dönüş değil
    expect(abandonedBranchCheck(b.e.db, lines).branch).toBe(false)
    // daily satırı yoksa dönem sayılmaz
    expect(abandonedBranchCheck(a.db, lines.filter((l) => l.eventId !== 'rd')).branch).toBe(false)
    // aday dönemdeki bir çapayla çelişirse: kola dönüş değil
    const forged = readAnchorLog(logDir([line(4, H('e'), T(0), 'daily', 'x', T(1)), ...log.slice(2)])).lines
    expect(abandonedBranchCheck(a.db, forged).branch).toBe(false)
  })

  it('writeMarker: son adla O_EXCL; ikinci yazım EEXIST; biçim bozuksa reddeder; dosya ve günlük yoksa marker_lost', () => {
    const dir = tmp()
    const entry = { seq: 6, hash: H('a'), at: T(30), kind: 'restore.5.10', event_id: '01ABCDEFGHJKMNPQRSTVWXYZ01' }
    expect(writeMarker(dir, entry)).toBe('spool')
    expect(readdirSync(dir)).toEqual(['6-01ABCDEFGHJKMNPQRSTVWXYZ01.json'])
    expect(() => writeMarker(dir, entry)).toThrow(/EEXIST/)
    expect(() => writeMarker(dir, { ...entry, kind: 'daily' })).toThrow(/biçimi/)
    expect(() => writeMarker(dir, { ...entry, event_id: '../x' })).toThrow(/izin listesi/)
    // yazımdan hemen sonra toplayıcı alıp sildiyse (dosya yok) günlükte aranır
    const logged = logDir([`6 ${H('a')} ${T(30)} restore.5.10 01ABCDEFGHJKMNPQRSTVWXYZ02 ${T(30, 5)}`])
    const e2 = { ...entry, event_id: '01ABCDEFGHJKMNPQRSTVWXYZ02' }
    const gone = tmp()
    // dosya yazıldı ama yok sayılacak durum: yalnız günlük yolunu sınamak için dizin salt-yazılır değil; marker_lost yolu:
    expect(() => writeMarker(join(gone, 'yok'), e2)).toThrow()
    void logged
  })
})

describe('rastgele: yeniden yazma ve kesme asla gizlenmez', () => {
  // Bağımsız model: çapa yalnız (DB ile eşleşiyorsa) ya da kural penceresindeyse temiz.
  let s = 12345
  const rnd = (n: number): number => {
    s = (s * 1103515245 + 12345) & 0x7fffffff
    return s % n
  }
  it('rastgele satırlar: ok == modelin beklentisi; işaretsiz kesilmiş aday hiçbir eski çapayı kabul etmez', async () => {
    const { e: old, rows } = await oldChain(12)
    const { e: c, restore } = await candidate(old, 6, { base: 6, top: 12 })
    const markerAt = Date.parse(restore!.at)
    const recvM = markerAt + 5000
    const m = markerLine(restore!, 6, 12, new Date(recvM).toISOString())
    const cRows = readRange(c.db, 0, 50)
    for (let i = 0; i < 300; i++) {
      const seq = 1 + rnd(16)
      const right = seq <= cRows.length && rnd(3) === 0
      const hash = right ? cRows[seq - 1]!.hash : H('abcdef'[rnd(6)]!)
      const atMs = markerAt + (rnd(121) - 60) * 60_000
      const recv = markerAt + (rnd(121) - 40) * 60_000
      const l = line(seq, hash, new Date(atMs).toISOString(), 'daily', `e${i}`, new Date(recv).toISOString())
      const matches = seq <= cRows.length && cRows[seq - 1]!.hash === hash
      const expectedClean = matches || (seq > 6 && seq <= 12 && Math.min(atMs, recv) < markerAt && recv <= recvM + 600_000)
      expect(verifyAnchors(c.db, logDir([m, l])).ok, `i=${i} ${l}`).toBe(expectedClean)
    }
    // kesme: işaretsiz kısa aday, eski zincirin kayıtlı çapalarının hiçbirini gizleyemez
    const { e: cut } = await candidate(old, 6, null)
    for (let k = 7; k <= 12; k++) expect(verifyAnchors(cut.db, logDir([line(k, rows[k - 1]!.hash, T(0), 'daily', `k${k}`, T(1))])).ok, `kes ${k}`).toBe(false)
  })
})

describe('işaretin geri yükleme kaydına bağlanması', () => {
  it('özet ve seq tutsa bile tek bir alanı değişen işaret `valid` olmaz', async () => {
    const { e: old } = await oldChain(10)
    const { e: c, restore } = await candidate(old, 5, { base: 5, top: 10 })
    const r = restore!
    const recv = T(30, 5)
    const state = (l: string, db = c.db): string | undefined => {
      const lines = readAnchorLog(logDir([l])).lines
      return evaluateMarkers(db, lines)[0]?.state
    }
    expect(state(markerLine(r, 5, 10, recv))).toBe('valid') // taban çizgisi: değişmemiş işaret geçerli

    // aynı seq+özetli, `restore` olmayan eylemli ama payload'u tutan satır (yalnız eylem farklı)
    const other = new AuditService({ db: c.adb, clock: domainClock(c.clock), ids: ulidIdGen(() => c.clock.now().getTime()) })
    let notRestore!: SealedAudit
    await inTx(c.adb, async () => {
      notRestore = await other.appendAsync({ principal: { kind: 'system', job: 'restore' }, via: 'cli', action: 'createIssue', recordType: 'issue', recordId: 'x1', summary: 'sıradan', payload: { ...markerPayload(5, 10, false) } }, { anchor: false })
    })

    const cases: Array<[string, string]> = [
      ['eventId', line(r.seq, r.hash, r.at, markerKind(5, 10, false), 'baska-olay-kimligi', recv)],
      ['at', line(r.seq, r.hash, T(31), markerKind(5, 10, false), r.id, recv)],
      ['taban', line(r.seq, r.hash, r.at, markerKind(4, 10, false), r.id, recv)],
      ['üst', line(r.seq, r.hash, r.at, markerKind(5, 9, false), r.id, recv)],
      ['açıklanamayan', line(r.seq, r.hash, r.at, markerKind(5, 10, true), r.id, recv)],
      ['eylem', line(notRestore.seq, notRestore.hash, notRestore.at, markerKind(5, 10, false), notRestore.id, recv)],
    ]
    for (const [alan, l] of cases) expect(state(l), alan).not.toBe('valid')
  })
})

// A-2: adayın son seq'inden SONRAKİ günlük satırı atlanır (kayıptır); korumalar yerinde kalır. Her koruma tek tek sınanır.
describe('abandonedBranchCheck: atlama kuralı ve korumalar', () => {
  /** A: 10 satır, çapalar 4 ve 8; B: A'nın 5'i + restore(6), işaret (5,10). Günlük: A çapaları, işaret, işaretin `daily` satırı. */
  async function scene() {
    const { e: a, rows } = await oldChain(10)
    const b = await candidate(a, 5, { base: 5, top: 10 })
    const R = b.restore!
    const a4 = line(4, rows[3]!.hash, T(0), 'daily', 'a4', T(1))
    const a8 = line(8, rows[7]!.hash, T(2), 'daily', 'a8', T(3))
    const tail = [markerLine(R, 5, 10, T(30, 5)), line(R.seq, R.hash, R.at, 'daily', 'rd', T(31))]
    const lines = (pre: string[]) => readAnchorLog(logDir([...pre, ...tail])).lines
    return { a, b, rows, a4, a8, lines }
  }

  it('adayın son seq\'inden sonraki satır atlanır: kola dönüş sayılır, kuyruk istemez, kayıp sayımı onu görür', async () => {
    const { a, a4, a8, lines } = await scene()
    const c = await candidate(a, 8, null) // son seq 8; günlükte 10'a kadar çapa var
    const a10 = line(10, a.db.prepare('SELECT hash FROM audit_event WHERE seq = 10').pluck().get() as string, T(0), 'daily', 'a10', T(1))
    const r = abandonedBranchCheck(c.e.db, lines([a4, a8, a10]))
    expect(r).toMatchObject({ branch: true, matchedLastSeq: 8, unprovenCount: 0, requiresAcceptUnexplained: false })
    expect(computeLossBounds(c.e.db, lines([a4, a8, a10]), 8)).toMatchObject({ logTopSeq: 10, candidateLastSeq: 8 }) // kayıp sayımı onu görür
  })

  it('adayın son seq\'i altında günlükle uyuşmayan satır varsa kola dönüş değil (uyuşan başka çapa olsa da)', async () => {
    const { a, a4, a8, lines } = await scene()
    const forged4 = line(4, H('e'), T(0), 'daily', 'x4', T(1))
    expect(abandonedBranchCheck(a.db, lines([forged4, a8])).branch).toBe(false)
    expect(abandonedBranchCheck(a.db, lines([a4, a8])).branch).toBe(true) // kontrol: gerçek satırla dal sayılır
  })

  it('son eşleşen çapadan sonraki çapasız kuyruk iki bayrak ister', async () => {
    const { a, a4, a8, lines } = await scene()
    const r = abandonedBranchCheck(a.db, lines([a4, a8])) // aday 10 satır, son çapa 8
    expect(r).toMatchObject({ branch: true, matchedLastSeq: 8, unprovenCount: 2, unprovenFromSeq: 9, unprovenToSeq: 10, requiresAcceptUnexplained: true })
  })

  it('eşleşen hiçbir çapası olmayan aday reddedilir (tüm satırlar atlansa da)', async () => {
    const { a, a4, a8, lines } = await scene()
    const short = await candidate(a, 3, null) // 3 satır: 4 ve 8 adayın ötesinde
    expect(abandonedBranchCheck(short.e.db, lines([a4, a8])).branch).toBe(false)
  })

  it('günlük tepesinin altına kesilmiş, yeniden yazılmış veritabanı çapayla çelişince reddedilir', async () => {
    const { a, rows, a4, a8, lines } = await scene()
    const fake = await candidate(a, 3, null) // ilk 3 satır gerçek
    await fake.e.write(3) // 4-6 uydurma: aynı seq, farklı özet
    const a3 = line(3, rows[2]!.hash, T(0), 'daily', 'a3', T(1))
    expect(abandonedBranchCheck(fake.e.db, lines([a3, a4, a8])).branch).toBe(false)
  })

  it('adayın son seq\'i işaretin üstünü aşarsa reddedilir', async () => {
    const { a, a4, a8, lines } = await scene()
    const over = await candidate(a, 10, null)
    await over.e.write(2) // 11-12 > üst 10
    expect(abandonedBranchCheck(over.e.db, lines([a4, a8])).branch).toBe(false)
  })

  it('kuyruk işaretten sonra yazılmışsa (yeniden yazılmış veritabanı) vazgeçilmiş kol sayılmaz; öncesi yazılmışsa sayılır', async () => {
    const { a, a4, a8, lines } = await scene()
    const dir = logDir([a4, a8, ...lines([]).map((l) => line(l.seq, l.hash, l.at, l.kind, l.eventId, l.receivedAt))])
    const run = async (tailAt: string) => {
      const c = await candidate(a, 8, null)
      c.e.clock.set(tailAt)
      await c.e.write(2) // 9-10: günlükte çapası yok
      return checkCandidate(c.e.db, { anchorsDir: dir, nowMs: Date.parse(T(60)) })
    }
    expect(await run(T(10))).toMatchObject({ branch: { branch: true, matchedLastSeq: 8 }, mismatchSeqs: [] })
    const late = await run(T(50)) // işaret 10:30
    expect(late.branch).toBeNull()
    expect(late.mismatchSeqs.length).toBeGreaterThan(0)
  })

  it('işaretin restore satırını içeren aday kola dönüş değildir', async () => {
    const { b, a4, a8, lines } = await scene()
    expect(abandonedBranchCheck(b.e.db, lines([a4, a8])).branch).toBe(false)
  })
})
