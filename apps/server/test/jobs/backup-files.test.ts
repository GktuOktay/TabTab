import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { ARCHIVE_LIMITS, ENTRY_DB, ENTRY_MANIFEST, fileEntryName, parseManifest, describeIncomplete } from '../../src/backup/archive.js'
import { BackupService, type BackupDeps } from '../../src/backup/service.js'
import type { AuditService } from '../../src/audit/service.js'
import { standardJobs } from '../../src/jobs/standard.js'
import { runInline, type JobExecutor } from '../../src/jobs/worker.js'
import { ZipReader } from '../../src/transfer/zip.js'
import { tempDb } from '../db/testdb.js'
import { fakeClock } from '../helpers.js'
import { FakeAge } from './fake-age.js'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const NOW = '2026-11-18T00:00:00.000Z'

function make(over: Partial<BackupDeps> = {}) {
  const t = tempDb()
  cleanups.push(t.cleanup)
  const filesDir = join(t.dir, 'files')
  const backupDir = join(t.dir, 'backups')
  const clock = fakeClock('2026-11-18T02:30:00.000Z')
  const age = new FakeAge()
  const identity = join(t.dir, 'id.txt')
  writeFileSync(identity, 'AGE-SECRET-KEY-FAKE')
  const put = (data: Buffer, opts: { row?: boolean; kind?: 'attachment' | 'logo'; bytes?: boolean; size?: number } = {}): string => {
    const s = sha(data)
    if (opts.bytes !== false) {
      mkdirSync(join(filesDir, s.slice(0, 2)), { recursive: true })
      writeFileSync(join(filesDir, s.slice(0, 2), s), data)
    }
    if (opts.row !== false) t.db.prepare('INSERT INTO file (id, sha256, name, mime, size, kind, visibility, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(`fl${s.slice(0, 10)}`, s, 'gizli-ad.pdf', 'application/pdf', opts.size ?? data.length, opts.kind ?? 'attachment', 'internal', 'ceo', NOW)
    return s
  }
  const svc = (extra: Partial<BackupDeps> = {}) => new BackupService({ dbPath: t.path, backupDir, clock, encryptor: age, exec: runInline, filesDir, appVersion: '1.2.3', ...over, ...extra })
  const open = async (file: string) => {
    const zip = join(t.dir, `x-${Math.random().toString(36).slice(2)}.zip`)
    await age.decrypt(file, zip, identity)
    return ZipReader.open(zip)
  }
  return { ...t, filesDir, backupDir, clock, age, put, svc, open }
}

describe('CB-1 tam arşiv', () => {
  it('daily-YYYYMMDD.full.age: manifest + database.db.gz + files/<sha>; küme listenin aynısı; manifestte ad yok', async () => {
    const m = make()
    const a = m.put(Buffer.from('aaa'))
    const b = m.put(Buffer.from('bbb'), { kind: 'logo' })
    const logoOnly = sha(Buffer.from('ccc'))
    mkdirSync(join(m.filesDir, logoOnly.slice(0, 2)), { recursive: true })
    writeFileSync(join(m.filesDir, logoOnly.slice(0, 2), logoOnly), 'ccc')
    m.db.prepare('INSERT INTO project (id, code, title, start_date, target_date, created_at, updated_at, logo_sha) VALUES (?,?,?,?,?,?,?,?)').run('P1', 'SR', 'Proje', '2026-01-01', '2026-12-31', NOW, NOW, logoOnly)
    m.db.prepare('INSERT INTO file (id, sha256, name, mime, size, kind, visibility, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)').run('dup', a, 'ikinci.pdf', 'application/pdf', 3, 'attachment', 'internal', 'ceo', NOW) // aynı özet iki satır: tek girdi
    const r = await m.svc().run()
    expect(r.file.endsWith('daily-20261118.full.age')).toBe(true)
    expect(r.kind).toBe('full')
    expect(r.complete).toBe(true)
    const zip = await m.open(r.file)
    expect([...zip.entries.keys()].sort()).toEqual([ENTRY_DB, ENTRY_MANIFEST, fileEntryName(a), fileEntryName(b), fileEntryName(logoOnly)].sort())
    const raw = await zip.read(ENTRY_MANIFEST)
    expect(raw.toString()).not.toContain('gizli-ad')
    const man = parseManifest(raw)
    expect(man).toMatchObject({ format: 'tabtab-backup', formatVersion: 1, appVersion: '1.2.3', files: { count: 3, bytes: 9, missing: [] } })
    const plain = gunzipSync(await zip.read(ENTRY_DB))
    expect(man.db).toEqual({ size: plain.length, sha256: sha(plain) })
    expect(readdirSync(m.backupDir).sort()).toEqual(['daily-20261118.full.age', 'monthly-20261118.full.age', 'weekly-20261118.full.age'])
  })

  it('yedek sürerken gelen yükleme arşive girmez ve eksik sayılmaz', async () => {
    const m = make()
    m.put(Buffer.from('one'))
    const exec: JobExecutor = async (job, dbPath, args) => {
      const out = await runInline(job, dbPath, args)
      m.put(Buffer.from('late-upload')) // anlık görüntüden SONRA
      return out
    }
    const r = await m.svc({ exec }).run()
    expect(r.kind).toBe('full')
    const zip = await m.open(r.file)
    expect(zip.entries.size).toBe(3)
    expect(r.missing).toEqual([])
  })

  it('başarısız yüklemeden kalan satırsız bayt listede olmadığı için sorun değil', async () => {
    const m = make()
    m.put(Buffer.from('orphan'), { row: false })
    expect((await m.svc().run()).kind).toBe('full')
  })

  it('eski şema (file tablosu yok): boş liste, full', async () => {
    const m = make()
    m.db.exec('DROP TABLE file')
    const r = await m.svc().run()
    expect(r.kind).toBe('full')
    expect(parseManifest(await (await m.open(r.file)).read(ENTRY_MANIFEST)).files).toEqual({ count: 0, bytes: 0, missing: [] })
  })
})

describe('CB-2 eksik ve kurulamayan arşiv', () => {
  it('eksik, bozuk, bağ, boyut uyuşmaz: partial; sağlamlar arşivde; nedenler kayıtlı', async () => {
    const m = make()
    const good = m.put(Buffer.from('good'))
    const gone = m.put(Buffer.from('gone'), { bytes: false })
    const bad = m.put(Buffer.from('bad!'))
    writeFileSync(join(m.filesDir, bad.slice(0, 2), bad), 'BAD!')
    const link = m.put(Buffer.from('link'), { bytes: false })
    mkdirSync(join(m.filesDir, link.slice(0, 2)), { recursive: true })
    writeFileSync(join(m.filesDir, 'target'), 'link')
    symlinkSync(join(m.filesDir, 'target'), join(m.filesDir, link.slice(0, 2), link))
    const wrongSize = m.put(Buffer.from('size'), { size: 99 })
    const r = await m.svc().run()
    expect(r.file.endsWith('daily-20261118.partial.age')).toBe(true)
    expect(r.kind).toBe('partial')
    expect(r.complete).toBe(false)
    expect(Object.fromEntries(r.missing.map((x) => [x.sha256, x.reason]))).toEqual({ [gone]: 'missing', [bad]: 'corrupt', [link]: 'unreadable', [wrongSize]: 'corrupt' })
    const zip = await m.open(r.file)
    expect([...zip.entries.keys()].filter((k) => k.startsWith('files/'))).toEqual([fileEntryName(good)])
    expect(parseManifest(await zip.read(ENTRY_MANIFEST)).files.missing).toHaveLength(4)
    expect(describeIncomplete(r).title).toBe('Yedek eksik: 4 dosya yedeğe giremedi')
  })

  it('onarımdan sonraki yedek yine full olur', async () => {
    const m = make()
    const gone = m.put(Buffer.from('gone'), { bytes: false })
    expect((await m.svc().run()).kind).toBe('partial')
    mkdirSync(join(m.filesDir, gone.slice(0, 2)), { recursive: true })
    writeFileSync(join(m.filesDir, gone.slice(0, 2), gone), 'gone')
    m.clock.set('2026-11-19T02:30:00.000Z')
    const r = await m.svc().run()
    expect(r.kind).toBe('full')
    expect(r.complete).toBe(true)
  })

  it('filesDir verilmezse .db.age + files_failed', async () => {
    const m = make()
    m.put(Buffer.from('x'))
    const r = await m.svc({ filesDir: undefined }).run()
    expect(r.file.endsWith('daily-20261118.db.age')).toBe(true)
    expect(r).toMatchObject({ kind: 'db', complete: false, reason: 'files_failed' })
    expect(describeIncomplete(r).title).toBe('Yedekte dosyalar yok: dosyalar yedeklenemedi')
  })

  it('boş alan yetmezse no_space: aynı görüntüden .db.age; veritabanı yine yedeklenir', async () => {
    const m = make()
    m.put(Buffer.from('x'))
    const r = await m.svc({ freeBytes: () => 1024 }).run()
    expect(r).toMatchObject({ kind: 'db', reason: 'no_space' })
    expect(r.file.endsWith('.db.age')).toBe(true)
    expect(readFileSync(r.file, 'utf8').startsWith('FAKE-AGE-V1')).toBe(true)
  })

  it('3 x (db + dosyalar) + 256 MiB gerekir', async () => {
    const m = make()
    const data = Buffer.from('x'.repeat(1000))
    m.put(data)
    let asked = 0
    await m.svc({ freeBytes: () => ARCHIVE_LIMITS.reserveBytes + 3 * 1000 - 1 }).run() // db boyutu eklenince yetmez
    const r = await m.svc({ freeBytes: () => { asked++; return 10 * 1024 ** 3 } }).run()
    expect(asked).toBeGreaterThan(0)
    expect(r.kind).toBe('full')
  })

  it('65.000 dosyadan fazlası too_large', async () => {
    const m = make()
    const ins = m.db.prepare('INSERT INTO file (id, sha256, name, mime, size, kind, visibility, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
    m.db.transaction(() => {
      for (let i = 0; i <= ARCHIVE_LIMITS.maxFiles; i++) ins.run(`f${i}`, sha(Buffer.from(String(i))), 'n', 'text/plain', 1, 'attachment', 'internal', 'ceo', NOW)
    })()
    const r = await m.svc().run()
    expect(r).toMatchObject({ kind: 'db', reason: 'too_large' })
  })

  it('64 MiB üstü tek dosya sağlam sayılmaz (unreadable); işlem yine biter', async () => {
    const m = make()
    const s = m.put(Buffer.from('small'), { size: 70 * 1024 * 1024 })
    const r = await m.svc().run()
    expect(r.missing.find((x) => x.sha256 === s)).toBeDefined()
    expect(r.kind).toBe('partial')
  })

  it('boyutu tutan ama baytları farklı dosyalar (6 tane) listeleme aşamasında corrupt sayılır: arşiv yine partial kurulur, arşive girmezler', async () => {
    // Yazım aşaması her turda yalnız ilk bozuğu yakalayıp baştan kurar (en çok 5 tur); listeleme hash'i olmazsa 6 bozuk dosya `files_failed` verir.
    const m = make()
    const good = m.put(Buffer.from('saglam'))
    const bad = [0, 1, 2, 3, 4, 5].map((i) => m.put(Buffer.from(`dogru${i}`)))
    for (const s of bad) writeFileSync(join(m.filesDir, s.slice(0, 2), s), 'YANLIS') // aynı boyut (6), farklı bayt
    const r = await m.svc().run()
    expect(r.kind).toBe('partial')
    expect(r.reason).toBeNull()
    expect(Object.fromEntries(r.missing.map((x) => [x.sha256, x.reason]))).toEqual(Object.fromEntries(bad.map((s) => [s, 'corrupt'])))
    const zip = await m.open(r.file)
    expect([...zip.entries.keys()].filter((k) => k.startsWith('files/'))).toEqual([fileEntryName(good)])
  })

  it('64 MiB üstü gerçek (seyrek) dosya, kayıtlı boyutu tutsa bile unreadable sayılır, arşive girmez', async () => {
    const m = make()
    const over = ARCHIVE_LIMITS.maxFileBytes + 1
    const s = m.put(Buffer.from('kucuk'), { size: over })
    truncateSync(join(m.filesDir, s.slice(0, 2), s), over) // seyrek: diskte yer tutmaz, boyut kayıtla aynı
    const r = await m.svc().run()
    expect(statSync(join(m.filesDir, s.slice(0, 2), s)).size).toBe(over)
    expect(r.missing).toEqual([{ sha256: s, reason: 'unreadable' }])
    const zip = await m.open(r.file)
    expect([...zip.entries.keys()].filter((k) => k.startsWith('files/'))).toEqual([])
  })

  it('veritabanı yedeklenemezse hata, eskiler silinmez', async () => {
    const m = make()
    await m.svc().run()
    const before = readdirSync(m.backupDir).sort()
    m.clock.set('2026-11-19T02:30:00.000Z')
    m.age.fail = new (await import('../../src/backup/age.js')).BackupToolError('age_failed', 'age yok')
    await expect(m.svc().run()).rejects.toThrow(/age yok/)
    expect(readdirSync(m.backupDir).sort()).toEqual(before)
  })

  it('düz veri diskte kalmaz (başarı ve hata)', async () => {
    const m = make()
    m.put(Buffer.from('x'))
    await m.svc().run()
    expect(readdirSync(m.backupDir).every((f) => !f.startsWith('.'))).toBe(true)
    expect(statDirMode(m.backupDir)).toBe(0o700)
  })

  it('gece işi: eksikte job_run failed + bildirim başlığı + ayrıntı (tür, sayılar, en çok 20 özet)', async () => {
    const m = make()
    for (let i = 0; i < 25; i++) m.put(Buffer.from(`g${i}`), { bytes: false })
    m.put(Buffer.from('ok'))
    const job = standardJobs({ dbPath: m.path, clock: m.clock, exec: runInline, audit: {} as AuditService, backup: m.svc() }).find((j) => j.name === 'backup')!
    const out = await job.run({ lastOk: async () => null })
    expect(out.ok).toBe(false)
    expect(out.alarmTitle).toBe('Yedek eksik: 25 dosya yedeğe giremedi')
    expect(out.detail).toMatchObject({ kind: 'partial', filesBackedUp: 1, filesMissing: 25 })
    expect((out.detail.missing as unknown[]).length).toBe(20)
    expect(JSON.stringify(out.detail)).not.toContain('gizli-ad')
  })

  it('gece işi: tam yedekte ok', async () => {
    const m = make()
    m.put(Buffer.from('ok'))
    const job = standardJobs({ dbPath: m.path, clock: m.clock, exec: runInline, audit: {} as AuditService, backup: m.svc() }).find((j) => j.name === 'backup')!
    const out = await job.run({ lastOk: async () => null })
    expect(out).toMatchObject({ ok: true, detail: { kind: 'full', filesBackedUp: 1, filesMissing: 0 } })
  })
})

const statDirMode = (p: string): number => statSync(p).mode & 0o777

it('dosya yerinde FIFO varsa yedek asılı kalmaz: unreadable, kısmi yedek', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tabtab-fifo-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  const s = 'ab'.repeat(32)
  mkdirSync(join(dir, 'files', 'ab'), { recursive: true })
  execFileSync('mkfifo', [join(dir, 'files', 'ab', s)])
  const dist = (p: string): string => JSON.stringify(new URL(`../../dist/${p}`, import.meta.url).href)
  // Ayrı süreç: engelleyen `open` iş parçacığı havuzunu tutar, testi de kilitlerdi.
  const child = `
    const { buildArchive } = await import(${dist('backup/archive.js')})
    const { openDatabase } = await import(${dist('db/connection.js')})
    const fs = await import('node:fs')
    const d = ${JSON.stringify(dir)}
    const db = openDatabase(d + '/s.db')
    db.exec("CREATE TABLE file (id, sha256, size, created_at); INSERT INTO file VALUES ('a', '${s}', 3, 'z')")
    db.close()
    fs.writeFileSync(d + '/db.gz', 'x')
    const r = await buildArchive({ snapshotPath: d + '/s.db', dbGzPath: d + '/db.gz', db: { size: 1, sha256: '${s}' }, zipPath: d + '/o.zip', filesDir: d + '/files', appVersion: '1', createdAt: '2026-11-18T00:00:00.000Z', freeBytes: () => 1e12 })
    console.log(r.kind, r.manifest.files.missing[0].reason)
  `
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', child], { encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL' })
  expect(r.signal, r.stderr).toBeNull()
  expect(r.stdout.trim()).toBe('partial unreadable')
})
