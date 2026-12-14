import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AgeCli, BackupToolError } from '../../src/backup/age.js'
import { cleanupLeftovers } from '../../src/backup/archive.js'
import { BackupService, KEEP_DAILY } from '../../src/backup/service.js'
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
  it('daily-YYYYMMDD.db.age üretir, düz dosya dizinde kalmaz, dizin 0700; ilk yedek haftalık ve aylık kopya da olur', async () => {
    const m = make()
    const r = await m.svc.run()
    expect(r.file.endsWith('daily-20261118.db.age')).toBe(true)
    expect(readdirSync(m.backupDir).sort()).toEqual(['daily-20261118.db.age', 'monthly-20261118.db.age', 'weekly-20261118.db.age'])
    expect(readFileSync(r.file, 'utf8').startsWith('FAKE-AGE-V1')).toBe(true)
    // şifrelemeden önce gzip: sahte age gövdesi gzip sihirli baytlarıyla başlar
    const inner = Buffer.from(readFileSync(r.file, 'utf8').slice('FAKE-AGE-V1\n'.length), 'base64')
    expect([inner[0], inner[1]]).toEqual([0x1f, 0x8b])
    expect(statSync(m.backupDir).mode & 0o777).toBe(0o700)
  })

  it('haftalık kopya ancak son haftalık en az 7 gün eskiyse alınır', async () => {
    const m = make('2026-11-18T02:30:00.000Z')
    await m.svc.run()
    m.clock.set('2026-11-24T02:30:00.000Z')
    expect((await m.svc.run()).weeklyFile).toBeNull()
    m.clock.set('2026-11-25T02:30:00.000Z')
    expect((await m.svc.run()).weeklyFile?.endsWith('weekly-20261125.db.age')).toBe(true)
  })

  it('tutma: son 3 günlük + 1 hafta önceki + 1 ay önceki; yeni geldikçe eskiler silinir', async () => {
    const m = make('2026-10-01T02:30:00.000Z')
    const DAY = 24 * 3600 * 1000
    for (let i = 0; i < 120; i++) {
      await m.svc.run()
      const files = readdirSync(m.backupDir)
      const now = m.clock.now()
      const age = (f: string): number => {
        const d = /-(\d{4})(\d{2})(\d{2})\./.exec(f)!
        return Math.round((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - Date.UTC(+d[1], +d[2] - 1, +d[3])) / DAY)
      }
      const daily = files.filter((f) => f.startsWith('daily-'))
      const weekly = files.filter((f) => f.startsWith('weekly-'))
      const monthly = files.filter((f) => f.startsWith('monthly-'))
      expect(daily.length).toBeLessThanOrEqual(KEEP_DAILY)
      expect(weekly.length).toBeLessThanOrEqual(2)
      expect(monthly.length).toBeLessThanOrEqual(2)
      if (i >= 7) expect(weekly.some((f) => age(f) >= 7 && age(f) < 14)).toBe(true)
      if (i >= 30) expect(monthly.some((f) => age(f) >= 30 && age(f) < 60)).toBe(true)
      m.clock.set(new Date(now.getTime() + DAY).toISOString())
    }
    const files = readdirSync(m.backupDir)
    expect(files.filter((f) => f.startsWith('daily-')).sort()).toEqual(['daily-20270126.db.age', 'daily-20270127.db.age', 'daily-20270128.db.age'])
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
    expect(m.svc.list()).toEqual(['daily-20261118.db.age', 'monthly-20261118.db.age', 'weekly-20261118.db.age'])
  })
})

describe('CB-3 tutma, kalıntı, eşzamanlılık (karışık tür)', () => {
  const mixed = (m: ReturnType<typeof make>, files: boolean, dir: string) =>
    new BackupService({ dbPath: m.path, backupDir: m.backupDir, clock: m.clock, encryptor: m.age, exec: runInline, ...(files ? { filesDir: dir } : {}) })

  it('120 gün karışık tür: gün başına en çok 2 dosya, en yeni full hiç silinmez, katman başına eşik kuralı korunur', async () => {
    const m = make('2026-10-01T02:30:00.000Z')
    const filesDir = join(m.dir, 'files')
    mkdirSync(filesDir)
    const DAY = 24 * 3600 * 1000
    let newestFullDate = ''
    for (let i = 0; i < 120; i++) {
      const full = i % 7 !== 3 && !(i > 60 && i < 90) // 61-89 arası hep db
      await mixed(m, full, filesDir).run()
      if (full) newestFullDate = m.clock.now().toISOString().slice(0, 10).replace(/-/g, '')
      const files = readdirSync(m.backupDir)
      expect(files.some((f) => f.startsWith('.'))).toBe(false)
      const perDay = new Map<string, number>()
      for (const f of files) {
        const k = f.replace(/\.(full|partial|db)\.age$|\.db\.age$/, '')
        perDay.set(k, (perDay.get(k) ?? 0) + 1)
      }
      for (const n of perDay.values()) expect(n).toBeLessThanOrEqual(2)
      expect(files.filter((f) => f.endsWith('.full.age')).some((f) => f.includes(newestFullDate))).toBe(true)
      m.clock.set(new Date(m.clock.now().getTime() + DAY).toISOString())
    }
    const dailyDays = new Set(readdirSync(m.backupDir).filter((f) => f.startsWith('daily-')).map((f) => f.slice(6, 14)))
    expect(dailyDays.size).toBeLessThanOrEqual(KEEP_DAILY + 1) // + korunan en yeni full olabilir
  })

  it('prune: en yeni full, tutma penceresinden eski olsa ve sonraki yedekler partial olsa da silinmez', async () => {
    const m = make('2026-11-18T02:30:00.000Z')
    const newestFull = 'daily-20261110.full.age' // 3 günlük pencerenin dışında
    const names = [newestFull, 'daily-20261112.partial.age', 'daily-20261113.partial.age', 'daily-20261114.partial.age', 'daily-20261115.partial.age']
    mkdirSync(m.backupDir, { recursive: true })
    for (const n of names) writeFileSync(join(m.backupDir, n), 'x')
    const removed = m.svc.prune()
    expect(removed).toEqual(['daily-20261112.partial.age']) // eski gün gerçekten budanır
    expect(readdirSync(m.backupDir).sort()).toEqual([newestFull, 'daily-20261113.partial.age', 'daily-20261114.partial.age', 'daily-20261115.partial.age'])
  })

  it('yeni full aynı gün ve katmandaki db/partial dosyayı siler; tersi olmaz', async () => {
    const m = make()
    const filesDir = join(m.dir, 'files')
    mkdirSync(filesDir)
    await mixed(m, false, filesDir).run()
    expect(readdirSync(m.backupDir)).toContain('daily-20261118.db.age')
    await mixed(m, true, filesDir).run()
    const a = readdirSync(m.backupDir).sort()
    expect(a).toContain('daily-20261118.full.age')
    expect(a).not.toContain('daily-20261118.db.age')
    expect(a).toContain('weekly-20261118.full.age')
    await mixed(m, false, filesDir).run() // sonradan db: full kalır
    expect(readdirSync(m.backupDir)).toContain('daily-20261118.full.age')
    expect(readdirSync(m.backupDir).filter((f) => f.startsWith('daily-20261118')).length).toBe(2)
  })

  it('haftalık/aylık full yoksa en yeni türden kopyalanır; pre-restore/pre-update dokunulmaz', async () => {
    const m = make()
    mkdirSync(m.backupDir, { recursive: true })
    writeFileSync(join(m.backupDir, 'pre-restore-20200101T000000.db.age'), 'x')
    writeFileSync(join(m.backupDir, 'pre-update-20200101.db.age'), 'x')
    await m.svc.run()
    const f = readdirSync(m.backupDir)
    expect(f).toContain('weekly-20261118.db.age')
    expect(f).toContain('pre-restore-20200101T000000.db.age')
    expect(f).toContain('pre-update-20200101.db.age')
  })

  it('6 saatten eski .tmp-*/.restore-* kalıntısı bir sonraki yedekte silinir, yenisi kalır; cleanupLeftovers yaşa bakar', async () => {
    const m = make()
    mkdirSync(m.backupDir, { recursive: true })
    const old = join(m.backupDir, '.tmp-eski')
    const young = join(m.backupDir, '.restore-yeni')
    const oldR = join(m.backupDir, '.restore-eski')
    for (const p of [old, young, oldR]) {
      mkdirSync(p)
      writeFileSync(join(p, 'duz.db'), 'x')
    }
    const t = (m.clock.now().getTime() - 7 * 3600 * 1000) / 1000
    utimesSync(old, t, t)
    utimesSync(oldR, t, t)
    await m.svc.run()
    expect(existsSync(old)).toBe(false)
    expect(existsSync(oldR)).toBe(false)
    expect(existsSync(young)).toBe(true)
    const removed = cleanupLeftovers(m.backupDir, { now: m.clock.now().getTime(), olderThanMs: 0, prefixes: ['.restore-'] })
    expect(removed).toEqual(['.restore-yeni'])
    expect(existsSync(young)).toBe(false)
  })

  it('eşzamanlı iki yedek karışmaz: ikisi de tamamlanır, kalıntı yok', async () => {
    const m = make()
    const [a, b] = await Promise.all([m.svc.run(), m.svc.run()])
    expect(a.file).toBe(b.file)
    expect(readdirSync(m.backupDir).sort()).toEqual(['daily-20261118.db.age', 'monthly-20261118.db.age', 'weekly-20261118.db.age'])
    expect(readFileSync(a.file, 'utf8').startsWith('FAKE-AGE-V1')).toBe(true)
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
