import { describe, expect, it } from 'vitest'
import { verifyChain } from '../../src/audit/verify.js'
import { asSystem } from '../helpers.js'
import { auditEnv, CEO, readRange } from './helpers.js'

// Eşzamanlı denetimli yazma (spec-0031 AC-12). Ayrı süreçteki CLI yazısı `test/jobs/cli-concurrent`, geri yükleme sonrası bekleyen çapa `test/jobs/restore` içindedir.

describe('200 eşzamanlı denetimli yazma', () => {
  it('zincir sağlam; kayıp ve çift numara yok; satır sayısı COMMIT edilenlerdir', async () => {
    const { adb, db, audit, cleanup } = auditEnv()
    const committed: string[] = []
    let rolledBack = 0
    const write = async (i: number): Promise<void> => {
      // Her beşinci işlem üç satırı paralel yazar; her yedinci geri alınır.
      const ids = i % 5 === 0 ? [`${i}a`, `${i}b`, `${i}c`] : [`${i}`]
      const fail = i % 7 === 0
      const run = (): Promise<void> =>
        asSystem(() =>
          adb.tx(async () => {
            await Promise.all(ids.map((id) => audit.appendAsync({ principal: CEO, action: 'createIssue', recordType: 'issue', recordId: id, summary: id })))
            if (fail) throw new Error('geri al')
          }),
        )
      if (fail) {
        await expect(run()).rejects.toThrow('geri al')
        rolledBack++
      } else {
        await run()
        committed.push(...ids)
      }
    }
    await Promise.all(Array.from({ length: 200 }, (_, i) => write(i)))

    expect(rolledBack).toBe(29)
    const rows = readRange(db, 0, 1000)
    expect(rows.map((r) => r.recordId).sort()).toEqual(committed.sort())
    expect(rows.map((r) => r.seq)).toEqual(rows.map((_, i) => i + 1))
    expect(verifyChain(db)).toMatchObject({ ok: true, count: committed.length })
    cleanup()
  })
})
