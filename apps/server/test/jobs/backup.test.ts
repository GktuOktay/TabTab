import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AgeCli, BackupToolError } from '../../src/backup/age.js'
import { BackupService, KEEP_DAILY, KEEP_WEEKLY } from '../../src/backup/service.js'
import { runInline } from '../../src/jobs/worker.js'
import { tempDb } from '../db/testdb.js'
import { fakeClock } from '../helpers.js'
import { FakeAge } from './fake-age.js'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

function make(start = '2026-11-18T02:30:00.000Z') {
  const t = tempDb()
  cleanups.push(t.cleanup)
  t.db.exec('CREATE TABLE t (a)')
  t.db.prepare('INSERT INTO t VALUES (1)').run()
  const backupDir = join(t.dir, 'backups')
  const clock = fakeClock(start)
  const age = new FakeAge()
  const svc = new BackupService({ dbPath: t.path, backupDir, clock, encryptor: age, exec: runInline })
  return { ...t, backupDir, clock, age, svc }
}

describe('T-8b yedek (§14.2)', () => {
  it('daily-YYYYMMDD.db.age üretir, düz dosya dizinde kalmaz, dizin 0700', async () => {
    const m = make()
    const r = await m.svc.run()
    expect(r.file.endsWith('daily-20261118.db.age')).toBe(true)
    expect(readdirSync(m.backupDir)).toEqual(['daily-20261118.db.age'])
    expect(readFileSync(r.file, 'utf8').startsWith('FAKE-AGE-V1')).toBe(true)
    expect(statSync(m.backupDir).mode & 0o777).toBe(0o700)
    expect(r.weeklyFile).toBeNull() // Çarşamba
  })

  it('Pazar günü haftalık kopya da üretilir', async () => {
    const m = make('2026-11-22T02:30:00.000Z')
    const r = await m.svc.run()
    expect(r.weeklyFile?.endsWith('weekly-20261122.db.age')).toBe(true)
    expect(readdirSync(m.backupDir).sort()).toEqual(['daily-20261122.db.age', 'weekly-20261122.db.age'])
  })

  it('tutma: 14 günlük + 8 haftalık; en eskiler silinir', async () => {
    const m = make('2026-10-01T02:30:00.000Z')
    for (let i = 0; i < 80; i++) {
      await m.svc.run()
      m.clock.set(new Date(m.clock.now().getTime() + 24 * 3600 * 1000).toISOString())
    }
    const files = readdirSync(m.backupDir)
    expect(files.filter((f) => f.startsWith('daily-'))).toHaveLength(KEEP_DAILY)
    expect(files.filter((f) => f.startsWith('weekly-'))).toHaveLength(KEEP_WEEKLY)
    expect(files.filter((f) => f.startsWith('daily-')).sort().at(-1)).toBe('daily-20261219.db.age')
    expect(files.some((f) => f.startsWith('.'))).toBe(false)
  })

  it('şifreleme başarısızsa (age yok) iş hata verir ve diskte düz kopya KALMAZ', async () => {
    const m = make()
    m.age.fail = new BackupToolError('age_not_found', 'age kurulu değil')
    await expect(m.svc.run()).rejects.toThrow(/age kurulu değil/)
    expect(readdirSync(m.backupDir)).toEqual([])
  })

  it('aynı gün ikinci yedek üzerine yazar (tek dosya)', async () => {
    const m = make()
    await m.svc.run()
    await m.svc.run()
    expect(m.svc.list()).toEqual(['daily-20261118.db.age'])
  })
})

const hasAge = await new AgeCli().available() && (await new AgeCli({ bin: 'age-keygen' }).available())

describe('AgeCli', () => {
  it('ikili yoksa age_not_found; alıcı dosyası yoksa age_failed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-age-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    writeFileSync(join(dir, 'p'), 'x')
    const cli = new AgeCli({ bin: 'tabtab-age-does-not-exist', recipientsFile: join(dir, 'r') })
    await expect(cli.encrypt(join(dir, 'p'), join(dir, 'o'))).rejects.toMatchObject({ code: 'age_not_found' })
    await expect(cli.decrypt(join(dir, 'p'), join(dir, 'o'), join(dir, 'i'))).rejects.toMatchObject({ code: 'age_not_found' })
    expect(await cli.available()).toBe(false)
    await expect(new AgeCli({ bin: 'age' }).encrypt('a', 'b')).rejects.toMatchObject({ code: 'age_failed' })
  })

  it.skipIf(!hasAge)('gerçek age: şifrele ve çöz (yalnız age kuruluysa)', async () => {
    const { execFileSync } = await import('node:child_process')
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-age-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    const id = join(dir, 'key.txt')
    execFileSync('age-keygen', ['-o', id])
    const pub = execFileSync('age-keygen', ['-y', id]).toString().trim()
    writeFileSync(join(dir, 'pub'), pub + '\n')
    writeFileSync(join(dir, 'plain'), 'merhaba')
    const cli = new AgeCli({ recipientsFile: join(dir, 'pub') })
    await cli.encrypt(join(dir, 'plain'), join(dir, 'enc'))
    await cli.decrypt(join(dir, 'enc'), join(dir, 'out'), id)
    expect(readFileSync(join(dir, 'out'), 'utf8')).toBe('merhaba')
    mkdirSync(join(dir, 'x'))
    chmodSync(join(dir, 'x'), 0o700)
    expect(existsSync(join(dir, 'x'))).toBe(true)
  })
})
