import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FileAnchorSpool, MemoryAnchorSpool } from '../../src/audit/anchor-spool.js'
import { ANCHOR_ACTIONS, AuditService } from '../../src/audit/service.js'
import { domainClock } from '../../src/clock.js'
import { ulidIdGen } from '../../src/ids.js'
import { auditEnv, CEO, inTx, readTail } from './helpers.js'
import { asSystem } from '../helpers.js'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})
const env = (o?: Parameters<typeof auditEnv>[0]) => {
  const e = auditEnv(o)
  cleanups.push(e.cleanup)
  return e
}
const tick = () => new Promise((r) => setImmediate(r))

describe('KA-34 çapa spool (§20.8)', () => {
  it('olay eylemi aynı işlemde audit_anchor kaydı açar, commit sonrası spool dosyası yazılır', async () => {
    const e = env()
    expect(ANCHOR_ACTIONS.has('sign')).toBe(true)
    await inTx(e.adb, async () => {
      await e.audit.appendAsync({ principal: CEO, action: 'sign', recordType: 'spec', recordId: 's1', summary: 'imza' })
      expect(e.spool!.entries).toHaveLength(0) // commit öncesi spool'a yazılmaz
    })
    await tick()
    await tick()
    expect(e.spool!.entries).toHaveLength(1)
    const a = e.spool!.entries[0]!
    expect(a).toMatchObject({ seq: 1, kind: 'sign' })
    expect(a.hash).toBe(readTail(e.db)!.hash)
    expect(e.db.prepare('SELECT spooled_at FROM audit_anchor').get()).not.toEqual({ spooled_at: null })
  })

  it('geri alınan işlemin çapası da geri alınır; olay olmayan eylem çapa üretmez', async () => {
    const e = env()
    await expect(
      inTx(e.adb, async () => {
        await e.audit.appendAsync({ principal: CEO, action: 'sign', recordType: 'spec', recordId: 's1', summary: 'imza' })
        throw new Error('x')
      }),
    ).rejects.toThrow('x')
    await e.write(1, 'createIssue')
    await tick()
    await tick()
    expect(e.spool!.entries).toHaveLength(0)
    expect(e.db.prepare('SELECT count(*) c FROM audit_anchor').get()).toEqual({ c: 0 })
  })

  it('spool yazılamazsa satır bekler, sonraki flush yeniden dener', async () => {
    const e = env()
    e.spool!.failNext = true
    await inTx(e.adb, () => e.audit.appendAsync({ principal: CEO, action: 'createToken', recordType: 'token', recordId: 't', summary: 's' }))
    await tick()
    await tick()
    expect(e.spool!.entries).toHaveLength(0)
    expect(e.db.prepare('SELECT count(*) c FROM audit_anchor WHERE spooled_at IS NULL').get()).toEqual({ c: 1 })
    expect(await asSystem(() => e.audit.flushAnchorsAsync())).toBe(1)
    expect(e.spool!.entries).toHaveLength(1)
    expect(await asSystem(() => e.audit.flushAnchorsAsync())).toBe(0)
  })

  it('saatlik çapa: son halka kind=daily; boş zincirde yazılmaz; olay olmasa da her saat satır üretir', async () => {
    const e = env()
    expect(await asSystem(() => e.audit.periodicAnchor())).toBeNull()
    await e.write(3)
    await asSystem(() => e.audit.periodicAnchor())
    e.clock.set('2026-11-18T11:00:00.000Z')
    await asSystem(() => e.audit.periodicAnchor())
    expect(e.spool!.entries.map((x) => [x.seq, x.kind])).toEqual([
      [3, 'daily'],
      [3, 'daily'],
    ])
    expect(new Set(e.spool!.entries.map((x) => x.event_id)).size).toBe(2)
  })

  it('FileAnchorSpool: <seq>-<event_id>.json, O_EXCL ile üzerine yazılmaz, içerik §20.8 biçiminde', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-spool-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    const spool = new FileAnchorSpool(dir)
    const entry = { seq: 7, hash: 'a'.repeat(64), at: '2026-11-18T10:00:00.000Z', kind: 'sign' as const, event_id: '01ABCDEFGHJKMNPQRSTVWXYZ01' }
    spool.write(entry)
    expect(readdirSync(dir)).toEqual(['7-01ABCDEFGHJKMNPQRSTVWXYZ01.json'])
    expect(JSON.parse(readFileSync(join(dir, '7-01ABCDEFGHJKMNPQRSTVWXYZ01.json'), 'utf8'))).toEqual(entry)
    expect(() => spool.write(entry)).toThrow(/EEXIST/)
  })

  it('EEXIST (yarım kalmış önceki deneme) hata sayılmaz, satır işaretlenir', async () => {
    const e = env({ spool: false })
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-spool-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    const audit = new AuditService({ db: e.adb, clock: domainClock(e.clock), ids: ulidIdGen(() => e.clock.now().getTime()), spool: new FileAnchorSpool(dir) })
    await inTx(e.adb, () => audit.appendAsync({ principal: CEO, action: 'sign', recordType: 'spec', recordId: 's', summary: 's' }))
    expect(await asSystem(() => audit.flushAnchorsAsync())).toBe(1)
    e.db.prepare('UPDATE audit_anchor SET spooled_at = NULL').run()
    expect(await asSystem(() => audit.flushAnchorsAsync())).toBe(1)
    expect(readdirSync(dir)).toHaveLength(1)
  })

  it('MemoryAnchorSpool sınıfı dışa açık', () => {
    expect(new MemoryAnchorSpool().entries).toEqual([])
  })
})
