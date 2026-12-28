import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { AuditService } from '../../src/audit/service.js'
import { verifyChain } from '../../src/audit/verify.js'
import { domainClock, systemClock } from '../../src/clock.js'
import { ulidIdGen } from '../../src/ids.js'
import { tempDb } from '../db/testdb.js'
import { asSystem } from '../helpers.js'

// AC-12: ayrı süreçteki CLI yazarken sunucu da yazar; zincir sağlam, kayıp ve çift numara 0.
const CLI = fileURLToPath(new URL('../../dist/cli.js', import.meta.url))
const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

const run = (args: string[], dbFile: string): Promise<{ status: number | null; stderr: string }> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { env: { PATH: process.env.PATH ?? '', NODE_ENV: 'test', TABTAB_DB_FILE: dbFile }, stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', (c: Buffer) => (stderr += c.toString()))
    child.once('error', reject)
    child.once('close', (status) => resolve({ status, stderr }))
  })

describe('CLI ve sunucu aynı anda yazar', () => {
  it('zincir sağlam; kayıp ve çift numara yok', async () => {
    const t = tempDb()
    cleanups.push(t.cleanup)
    const audit = new AuditService({ db: t.adb, clock: domainClock(systemClock), ids: ulidIdGen(() => Date.now()) })
    const write = (i: number): Promise<void> =>
      asSystem(() =>
        t.adb.tx(async () => {
          await audit.appendAsync({ principal: { kind: 'ceo' }, action: 'createIssue', recordType: 'issue', recordId: `i${i}`, summary: `s${i}` })
        }),
      )
    let done = false
    const commands = [['enroll-code'], ['recover'], ['maintenance', 'on'], ['maintenance', 'off'], ['enroll-code']]
    const cli = async (): Promise<void> => {
      try {
        for (const c of commands) {
          const r = await run(c, t.path)
          expect(r.status, r.stderr).toBe(0)
        }
      } finally {
        done = true
      }
    }
    let written = 0
    const server = async (): Promise<void> => {
      while (!done) {
        await write(written++)
        await new Promise((r) => setTimeout(r, 2))
      }
    }
    await Promise.all([cli(), server()])

    const rows = t.db.prepare('SELECT seq, via, record_id FROM audit_event ORDER BY seq').all() as Array<{ seq: number; via: string; record_id: string }>
    const fromCli = rows.filter((r) => r.via === 'cli').length
    expect(fromCli).toBe(commands.length)
    expect(rows).toHaveLength(written + fromCli)
    expect(new Set(rows.filter((r) => r.via !== 'cli').map((r) => r.record_id)).size).toBe(written)
    expect(rows.map((r) => r.seq)).toEqual(rows.map((_, i) => i + 1))
    expect(verifyChain(t.db)).toMatchObject({ ok: true, count: rows.length })
    // Sunucu yazıları CLI yazılarının arasına girmiş olmalı (yoksa eşzamanlılık sınanmamış olur).
    expect(rows.findIndex((r) => r.via === 'cli')).toBeLessThan(rows.findLastIndex((r) => r.via !== 'cli'))
  })
})
