import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { FileAnchorSpool } from '../../src/audit/anchor-spool.js'
import { AuditService } from '../../src/audit/service.js'
import { verifyChain } from '../../src/audit/verify.js'
import { BackupToolError } from '../../src/backup/age.js'
import { ENTRY_DB, ENTRY_MANIFEST, fileEntryName, type BackupManifest } from '../../src/backup/archive.js'
import { restoreBackup, type RestoreDeps, type RestoreResult, type RestoreStep } from '../../src/backup/restore.js'
import { BackupService } from '../../src/backup/service.js'
import { domainClock, systemClock } from '../../src/clock.js'
import { openDatabase, type Db } from '../../src/db/connection.js'
import { SqliteAsyncDb } from '../../src/db/async.js'
import { migrate } from '../../src/db/migrate.js'
import { ulidIdGen } from '../../src/ids.js'
import { runInline } from '../../src/jobs/worker.js'
import { ZipReader, ZipWriter } from '../../src/transfer/zip.js'
import { FakeAge } from './fake-age.js'
import { inTx } from '../audit/helpers.js'
import { testAdb } from '../db/testdb.js'

// CB-5 (düşman arşivler), CB-6 (kesinti, kilit, artık WAL, bozuk canlı veritabanı), CB-7 (dosyasız/kısmi yedek). Uydurma veri.

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const ids = ulidIdGen(() => Date.now())
const dclock = domainClock(systemClock)
const dist = (p: string): string => JSON.stringify(new URL(`../../dist/${p}`, import.meta.url).href)
const MAIN = new URL('../../dist/main.js', import.meta.url).pathname

function world() {
  const dir = mkdtempSync(join(tmpdir(), 'tabtab-rf-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  const data = join(dir, 'data')
  const p = { data, db: join(data, 'tabtab.db'), files: join(data, 'files'), backups: join(dir, 'backups'), spool: join(dir, 'spool'), anchors: join(dir, 'anchors'), id: join(dir, 'id.txt') }
  for (const x of [p.files, p.backups, p.spool, p.anchors]) mkdirSync(x, { recursive: true })
  writeFileSync(p.id, 'AGE-SECRET-KEY-FAKE')
  const age = new FakeAge()
  const boot = openDatabase(p.db)
  migrate(boot)
  boot.close()
  const withDb = <T>(f: (db: Db) => T): T => {
    const db = openDatabase(p.db)
    try {
      return f(db)
    } finally {
      db.close()
    }
  }
  const write = async (n: number, tag = 's'): Promise<void> => {
    const db = openDatabase(p.db)
    const adb = testAdb(db)
    try {
      const audit = new AuditService({ db: adb, clock: dclock, ids })
      await inTx(adb, async () => {
        for (let i = 0; i < n; i++) await audit.appendAsync({ principal: { kind: 'ceo' }, action: 'createIssue', recordType: 'issue', recordId: `i${i}`, summary: `${tag}${i}` })
      })
    } finally {
      db.close()
    }
  }
  const at = (s: string): string => join(p.files, s.slice(0, 2), s)
  const put = (data: Buffer, o: { name?: string; bytes?: boolean } = {}): string => {
    const s = sha(data)
    if (o.bytes !== false) {
      mkdirSync(join(p.files, s.slice(0, 2)), { recursive: true })
      writeFileSync(at(s), data)
    }
    withDb((db) => db.prepare('INSERT INTO file (id, sha256, name, mime, size, kind, visibility, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(ids.next('fl'), s, o.name ?? `belge-${s.slice(0, 4)}.pdf`, 'application/pdf', data.length, 'attachment', 'internal', 'ceo', '2026-11-18T00:00:00Z'))
    return s
  }
  let n = 0
  const backup = async (kind: 'full' | 'partial' | 'db' = 'full'): Promise<string> => {
    const r = await new BackupService({ dbPath: p.db, backupDir: p.backups, clock: systemClock, encryptor: age, exec: runInline, ...(kind === 'db' ? {} : { filesDir: p.files }), appVersion: '1.2.3' }).run()
    expect(r.kind).toBe(kind)
    const keep = join(dir, `bk-${++n}.${kind}.age`)
    copyFileSync(r.file, keep)
    return keep
  }
  const deps = (file: string, over: Partial<RestoreDeps> = {}): RestoreDeps => ({
    file, dbPath: p.db, backupDir: p.backups, filesDir: p.files, anchorsDir: p.anchors, spoolDir: p.spool, identityFile: p.id, decryptor: age, encryptor: age,
    clock: { ...dclock, nowDate: () => systemClock.now() }, ids, spool: new FileAnchorSpool(p.spool), ...over,
  })
  const restore = (file: string, over: Partial<RestoreDeps> = {}): Promise<RestoreResult> => restoreBackup(deps(file, over))
  /** Veri, dosya, spool, günlük ve yedek klasörünün bayt parmak izi (ad + cksum); `-shm` geçicidir. */
  const snap = (): string => execFileSync('sh', ['-c', 'find data backups spool anchors ! -type d ! -name "*-shm" -exec cksum {} + | sort; find data backups spool anchors -type d | sort'], { cwd: dir, encoding: 'utf8' })
  const summaries = (): string[] => withDb((db) => (db.prepare('SELECT summary FROM audit_event ORDER BY seq').all() as Array<{ summary: string }>).map((r) => r.summary))
  const open = async (file: string): Promise<string> => {
    const out = join(dir, `plain-${++n}`)
    await age.decrypt(file, out, p.id)
    return out
  }
  const seal = async (plain: string): Promise<string> => {
    const out = join(dir, `sealed-${++n}.full.age`)
    await age.encrypt(plain, out)
    return out
  }
  return { dir, p, age, withDb, write, put, at, backup, deps, restore, snap, summaries, open, seal }
}
type World = ReturnType<typeof world>

/** Ayrı süreçte geri yükler, `step`te SIGKILL. */
function killAt(w: World, file: string, step: RestoreStep): void {
  const child = `
    const { restoreBackup } = await import(${dist('backup/restore.js')})
    const { FileAnchorSpool } = await import(${dist('audit/anchor-spool.js')})
    const { ulidIdGen } = await import(${dist('ids.js')})
    const fs = await import('node:fs')
    const H = 'FAKE-AGE-V1\\n'
    const age = { async encrypt(i, o) { fs.writeFileSync(o, H + fs.readFileSync(i).toString('base64')) }, async decrypt(i, o) { fs.writeFileSync(o, Buffer.from(fs.readFileSync(i, 'utf8').slice(H.length), 'base64')) } }
    const a = ${JSON.stringify({ file, dbPath: w.p.db, backupDir: w.p.backups, filesDir: w.p.files, anchorsDir: w.p.anchors, spoolDir: w.p.spool, identityFile: w.p.id, acceptLoss: true })}
    await restoreBackup({ ...a, decryptor: age, encryptor: age, clock: { nowIso: () => new Date().toISOString(), nowDate: () => new Date() }, ids: ulidIdGen(() => Date.now()), spool: new FileAnchorSpool(a.spoolDir), onStep: (s) => { if (s === ${JSON.stringify(step)}) process.kill(process.pid, 'SIGKILL') } })
  `
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', child], { encoding: 'utf8' })
  expect(r.signal, r.stderr).toBe('SIGKILL')
}

/** Canlı veritabanına `n` satır yazıp WAL'ı geride bırakarak ölen sunucu. */
function killedServer(w: World, tag: string, n: number): void {
  const child = `
    const { openDatabase } = await import(${dist('db/connection.js')})
    const { AuditService } = await import(${dist('audit/service.js')})
    const { ulidIdGen } = await import(${dist('ids.js')})
    const { SqliteAsyncDb, runInContext } = await import(${dist('db/async.js')})
    const db = openDatabase(${JSON.stringify(w.p.db)})
    const adb = new SqliteAsyncDb(db)
    const audit = new AuditService({ db: adb, clock: { nowIso: () => new Date().toISOString() }, ids: ulidIdGen(() => Date.now()) })
    await runInContext({ kind: 'system', name: 'cli' }, () => adb.tx(async () => { for (let i = 0; i < ${n}; i++) await audit.appendAsync({ principal: { kind: 'ceo' }, action: 'createIssue', recordType: 'issue', recordId: 'i', summary: ${JSON.stringify(tag)} + i }) }))
    process.kill(process.pid, 'SIGKILL')
  `
  expect(spawnSync(process.execPath, ['--input-type=module', '-e', child], { encoding: 'utf8' }).signal).toBe('SIGKILL')
  expect(statSync(`${w.p.db}-wal`).size).toBeGreaterThan(0)
}

describe('CB-5/CB-7 sağlam tam yedek', () => {
  it('dosyalar ve kayıtlar geri gelir; sağlam duran dosya yazılmaz, bozuk olan kenara alınır', async () => {
    const w = world()
    const a = w.put(Buffer.from('birinci'))
    const b = w.put(Buffer.from('ikinci'))
    const c = w.put(Buffer.from('ucuncu'))
    const l = w.put(Buffer.from('dorduncu'))
    await w.write(3)
    const bk = await w.backup()
    rmSync(w.at(a))
    writeFileSync(w.at(b), 'IKINCI') // aynı boyut, bozuk içerik
    rmSync(w.at(l))
    const outside = join(w.dir, 'disarida')
    writeFileSync(outside, 'dokunma')
    symlinkSync(outside, w.at(l))
    const r = await w.restore(bk)
    expect(r).toMatchObject({ status: 'restored', lost: 0, marker: null, files: { total: 4, written: 3, present: 1, missing: 0 }, warnings: [] })
    expect([a, b, c, l].map((s) => sha(readFileSync(w.at(s))))).toEqual([a, b, c, l])
    const aside = readdirSync(join(w.p.files, b.slice(0, 2))).filter((f) => f.startsWith(`${b}.bozuk-`))
    expect(aside).toHaveLength(1)
    expect(readFileSync(join(w.p.files, b.slice(0, 2), aside[0]!), 'utf8')).toBe('IKINCI')
    expect(readFileSync(outside, 'utf8')).toBe('dokunma')
    expect(statSync(w.p.db).mode & 0o777).toBe(0o600)
    expect(statSync(w.at(a)).mode & 0o777).toBe(0o640)
    expect(readdirSync(w.p.backups).filter((f) => f.startsWith('.'))).toEqual([])
    expect(w.withDb((db) => db.prepare("SELECT kind, spooled_at IS NOT NULL s FROM audit_anchor ORDER BY seq DESC LIMIT 1").get())).toEqual({ kind: 'sign', s: 1 })
  })

  it('doğru baytlara işaret eden bağ, dosya sağlam sayılmaz: yerine düz dosya yazılır, bağın hedefine dokunulmaz', async () => {
    const w = world()
    const a = w.put(Buffer.from('birinci'))
    await w.write(2)
    const bk = await w.backup()
    const outside = join(w.dir, 'disarida')
    writeFileSync(outside, 'birinci') // baytlar doğru
    rmSync(w.at(a))
    symlinkSync(outside, w.at(a))
    const r = await w.restore(bk)
    expect(r).toMatchObject({ status: 'restored', files: { total: 1, written: 1, present: 0, missing: 0 } })
    expect(lstatSync(w.at(a)).isFile()).toBe(true)
    expect(lstatSync(w.at(a)).isSymbolicLink()).toBe(false)
    expect(readFileSync(w.at(a), 'utf8')).toBe('birinci')
    expect(readFileSync(outside, 'utf8')).toBe('birinci')
    expect(readdirSync(w.dir).includes('disarida')).toBe(true)
  })

  it('dosyasız yedek: diskteki sağlam dosya eksik sayılmaz; eksik ad listelenir, denetim ve bildirimde yalnız sayı', async () => {
    const w = world()
    w.put(Buffer.from('duruyor'))
    const gone = w.put(Buffer.from('gitti'), { name: 'gizli-belge.pdf' })
    const bk = await w.backup('db')
    rmSync(w.at(gone))
    const r = await w.restore(bk)
    expect(r).toMatchObject({ status: 'restored', files: { total: 2, written: 0, present: 1, missing: 1, missingNames: ['gizli-belge.pdf'] } })
    expect(w.summaries().at(-1)).toMatch(/1 dosya eksik/)
    const notes = w.withDb((db) => JSON.stringify(db.prepare('SELECT * FROM notification').all()))
    expect(notes).toContain('1 dosyanın içeriği yedekte yok')
    expect(notes + w.summaries().join()).not.toContain('gizli-belge')
  })

  it('kısmi yedek yüklenir: eksik sayılan dosya diskte sağlamsa missing=0; sıkıştırılmış ve düz eski veritabanı da yüklenir', async () => {
    const w = world()
    w.put(Buffer.from('var'))
    const miss = w.put(Buffer.from('yok'), { bytes: false })
    const bk = await w.backup('partial')
    expect(await w.restore(bk)).toMatchObject({ files: { total: 2, present: 1, missing: 1 } })
    mkdirSync(join(w.p.files, miss.slice(0, 2)), { recursive: true })
    writeFileSync(w.at(miss), 'yok')
    expect(await w.restore(bk, { acceptLoss: true })).toMatchObject({ files: { total: 2, present: 2, missing: 0 } })
    const db = await w.open(await w.backup('db'))
    expect(readFileSync(db)[0]).toBe(0x1f)
    const raw = join(w.dir, 'pre-update-1.db')
    writeFileSync(raw, gunzipSync(readFileSync(db)))
    expect(await w.restore(raw)).toMatchObject({ status: 'restored', files: { present: 2, missing: 0 } })
  })

  it('pre-restore-*.db.age geri yüklenince eski kayıtlar ve dosyalar okunur', async () => {
    const w = world()
    await w.write(1, 'ortak')
    const bk = await w.backup()
    const f = w.put(Buffer.from('sonradan'))
    await w.write(2, 'eski-kol')
    const r = await w.restore(bk, { acceptLoss: true })
    expect(w.summaries().join()).not.toContain('eski-kol')
    const back = await w.restore(r.preRestoreBackup!, { acceptLoss: true, acceptUnexplained: true })
    expect(back).toMatchObject({ status: 'restored', files: { total: 1, present: 1, missing: 0 } })
    expect(w.summaries()).toEqual(expect.arrayContaining(['ortak0', 'eski-kol0', 'eski-kol1']))
    expect(sha(readFileSync(w.at(f)))).toBe(f)
  })
})

describe('CB-5 düşman arşivler: hepsi yıkıcı adımdan önce reddedilir, hiçbir bayt değişmez', () => {
  type Entry = { name: string; data: Buffer; deflate?: boolean }
  interface Parts {
    man: BackupManifest
    db: Buffer
    files: Entry[]
    extra: Entry[]
  }
  const A = Buffer.from('dosya-a')
  const B = Buffer.from('dosya-b')
  async function build(w: World, change: (x: Parts) => void, post?: (zip: string) => void): Promise<string> {
    const bk = await w.open(await w.backup())
    const z = await ZipReader.open(bk)
    const x: Parts = { man: JSON.parse((await z.read(ENTRY_MANIFEST)).toString()) as BackupManifest, db: await z.read(ENTRY_DB), files: [A, B].map((d) => ({ name: fileEntryName(sha(d)), data: d })), extra: [] }
    change(x)
    const out = join(w.dir, 'evil.zip')
    const zw = new ZipWriter(out)
    await zw.addBuffer(ENTRY_MANIFEST, Buffer.from(JSON.stringify(x.man)))
    await zw.addBuffer(ENTRY_DB, x.db, { compress: false })
    for (const e of [...x.files, ...x.extra]) await zw.addBuffer(e.name, e.data, { compress: e.deflate === true })
    await zw.close()
    post?.(out)
    return w.seal(out)
  }
  /** Merkezi dizinde `name` girdisinin başlangıcı. */
  const central = (b: Buffer, name: string): number => {
    for (let i = b.indexOf(Buffer.from([0x50, 0x4b, 1, 2])); i >= 0; i = b.indexOf(Buffer.from([0x50, 0x4b, 1, 2]), i + 4)) if (b.subarray(i + 46, i + 46 + b.readUInt16LE(i + 28)).toString() === name) return i
    throw new Error('girdi yok')
  }
  const patch = (f: (b: Buffer) => void) => (p: string): void => {
    const b = readFileSync(p)
    f(b)
    writeFileSync(p, b)
  }
  const addBytes = (x: Parts, e: Entry): void => {
    x.extra.push(e)
    x.man.files.count++
    x.man.files.bytes += e.data.length
  }
  const nameA = fileEntryName(sha(A))
  const cases: Array<[string, (x: Parts) => void, ((zip: string) => void)?]> = [
    ['../ yolu', (x) => addBytes(x, { name: '../../kacak', data: Buffer.from('x') })],
    ['files/ içinden ../', (x) => addBytes(x, { name: `files/../${'a'.repeat(64)}`, data: Buffer.from('x') })],
    ['mutlak yol', (x) => addBytes(x, { name: '/etc/kacak', data: Buffer.from('x') })],
    ['klasör girdisi', (x) => addBytes(x, { name: 'files/', data: Buffer.alloc(0) })],
    ['büyük harfli özet', (x) => { x.files[0]!.name = `files/${sha(A).toUpperCase()}` }],
    ['yinelenen girdi', (x) => addBytes(x, x.files[0]!)],
    ['yinelenen manifest', (x) => addBytes(x, { name: ENTRY_MANIFEST, data: Buffer.from('{}') })],
    ['bağ girdisi (symlink kipi, içerik = hedef yol)', (x) => { x.man.files.bytes += '/etc/passwd'.length - A.length; x.files[0]!.data = Buffer.from('/etc/passwd') }, patch((b) => { const i = central(b, nameA); b.writeUInt16LE((3 << 8) | 20, i + 4); b.writeUInt32LE((0o120777 << 16) >>> 0, i + 38) })],
    ['bilinmeyen biçim', (x) => { (x.man as { format: string }).format = 'baska' }],
    ['bilinmeyen sürüm', (x) => { (x.man as { formatVersion: number }).formatVersion = 2 }],
    ['manifest yerine çöp', (x) => { (x as { man: unknown }).man = 'çöp' }],
    ['sıkıştırılmış files/ girdisi', (x) => { x.files[0]!.deflate = true }],
    ['toplam ≠ files.bytes', (x) => { x.man.files.bytes++ }],
    ['sayı ≠ files.count', (x) => { x.man.files.count++ }],
    ['bildirilenden büyük veritabanı (gzip bombası)', (x) => { x.db = gzipSync(Buffer.alloc(64 * 1024 * 1024)) }],
    ['bildirilenden büyük dosya', () => undefined, patch((b) => { const i = central(b, nameA); b.writeUInt32LE(3, i + 20); b.writeUInt32LE(3, i + 24) })],
    ['veritabanı özeti tutmuyor', (x) => { x.man.db.sha256 = 'f'.repeat(64) }],
    ['veritabanı boyutu tutmuyor', (x) => { x.man.db.size += 4096 }],
    ['veritabanı gzip değil', (x) => { x.db = Buffer.from('düz metin') }],
    ['veritabanı SQLite değil', (x) => { const d = Buffer.from('sqlite değil'.repeat(9)); x.db = gzipSync(d); x.man.db = { size: d.length, sha256: sha(d) } }],
    ['dosya özeti tutmuyor', (x) => { x.files[0]!.data = Buffer.from('dosya-X') }],
    ['satırda olmayan fazla dosya', (x) => { const d = Buffer.from('fazla'); addBytes(x, { name: fileEntryName(sha(d)), data: d }) }],
    ['satırı olan dosya arşivde ve eksiklerde yok', (x) => { x.man.files.count--; x.man.files.bytes -= A.length; x.files.shift() }],
    ['hem var hem eksik', (x) => { x.man.files.missing = [{ sha256: sha(A), reason: 'missing' }] }],
    ['satırda olmayan eksik', (x) => { x.man.files.missing = [{ sha256: 'e'.repeat(64), reason: 'missing' }] }],
    ['veritabanı girdisi yok', () => undefined, patch((b) => { b.write('database.db.xx', central(b, ENTRY_DB) + 46) })],
    ['kesik arşiv (sonu yok)', () => undefined, (p) => truncateSync(p, statSync(p).size - 40)],
    ['kesik arşiv (yarısı)', () => undefined, (p) => truncateSync(p, Math.floor(statSync(p).size / 2))],
  ]
  it.each(cases)('%s', async (_n, change, post) => {
    const w = world()
    w.put(A)
    w.put(B)
    await w.write(2)
    const evil = await build(w, change, post)
    rmSync(w.at(sha(B)))
    await w.write(1)
    const before = w.snap()
    const err = await w.restore(evil, { acceptLoss: true, acceptUnexplained: true }).catch((e: unknown) => e)
    expect(err).toMatchObject({ name: 'RestoreError', code: 'archive_invalid' })
    expect(w.snap()).toBe(before)
    expect(existsSync(join(w.dir, 'kacak')) || existsSync('/etc/kacak')).toBe(false)
  })

  /** Arşivdeki veritabanını açıp `f` ile değiştirir; boyut ve özet manifestte yenilenir (özet geçerli kalır). */
  const rewriteDb = (w: World, x: Parts, f: (db: Db) => void, raw?: (b: Buffer) => void): void => {
    const p = join(w.dir, 'rewrite.db')
    writeFileSync(p, gunzipSync(x.db))
    const db = openDatabase(p)
    f(db)
    db.pragma('wal_checkpoint(TRUNCATE)')
    db.close()
    if (raw) {
      const b = readFileSync(p)
      raw(b)
      writeFileSync(p, b)
    }
    const out = readFileSync(p)
    x.db = gzipSync(out)
    x.man.db = { size: out.length, sha256: sha(out) }
  }

  it('integrity_check geçmeyen ama denetim zinciri sağlam aday: integrity, hiçbir bayt değişmez', async () => {
    const w = world()
    w.put(A)
    w.put(B)
    await w.write(3)
    const evil = await build(w, (x) =>
      rewriteDb(
        w,
        x,
        (db) => {
          db.exec('CREATE TABLE ek (a TEXT); CREATE INDEX ek_a ON ek (a)')
          const ins = db.prepare('INSERT INTO ek VALUES (?)')
          for (let i = 0; i < 200; i++) ins.run(`k${String(i).padStart(4, '0')}`)
        },
        (b) => {
          const probe = openDatabase(join(w.dir, 'rewrite.db'), { readonly: true })
          const root = (probe.prepare("SELECT rootpage r FROM sqlite_master WHERE name = 'ek_a'").get() as { r: number }).r
          const size = probe.pragma('page_size', { simple: true }) as number
          probe.close()
          const page = b.subarray((root - 1) * size, root * size)
          const i = page.indexOf('k0100')
          page.write('k0999', i) // dizin sırası bozulur, tablo ve denetim zinciri dokunulmaz
        },
      ),
    )
    const chk = openDatabase(join(w.dir, 'rewrite.db'), { readonly: true })
    expect(chk.pragma('integrity_check')).not.toEqual([{ integrity_check: 'ok' }]) // önkoşul: gerçekten bozuk, ama açılabiliyor
    expect(verifyChain(chk).ok).toBe(true)
    chk.close()
    await w.write(1)
    const before = w.snap()
    await expect(w.restore(evil, { acceptLoss: true, acceptUnexplained: true })).rejects.toMatchObject({ name: 'RestoreError', code: 'integrity' })
    expect(w.snap()).toBe(before)
  })

  it('denetim zinciri bozuk aday (özet geçerli): chain_broken, hiçbir bayt değişmez', async () => {
    const w = world()
    w.put(A)
    w.put(B)
    await w.write(4)
    const evil = await build(w, (x) => rewriteDb(w, x, (db) => {
      db.exec('DROP TRIGGER IF EXISTS audit_event_no_update')
      for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'audit_event'").all() as Array<{ name: string }>) db.exec(`DROP TRIGGER "${t.name}"`)
      db.prepare("UPDATE audit_event SET summary = 'degistirildi' WHERE seq = 2").run()
    }))
    await w.write(1)
    const before = w.snap()
    await expect(w.restore(evil, { acceptLoss: true, acceptUnexplained: true })).rejects.toMatchObject({ name: 'RestoreError', code: 'chain_broken', message: expect.stringContaining('yedekteki denetim zinciri bozuk') })
    expect(w.snap()).toBe(before)
  })

  it('yedek klasöründe yer yoksa (veri klasöründe bol yer olsa da) no_space, hiçbir bayt değişmez', async () => {
    const w = world()
    w.put(A)
    await w.write(2)
    const bk = await w.backup()
    await w.write(1)
    const before = w.snap()
    const MiB = 1024 * 1024
    const err = await w.restore(bk, { acceptLoss: true, freeBytes: (d) => (d === w.p.backups ? 256 * MiB : 100_000 * MiB) }).catch((e: unknown) => e)
    expect(err).toMatchObject({ name: 'RestoreError', code: 'no_space', message: expect.stringContaining('yedek klasöründe') })
    expect(w.snap()).toBe(before)
  })

  it('tanınmayan içerik, boş alan yetersizliği ve eski gzip bombası da hiçbir şeyi değiştirmeden reddedilir', async () => {
    const w = world()
    w.put(A)
    const bk = await w.backup()
    rmSync(w.at(sha(A)))
    const junk = join(w.dir, 'junk')
    writeFileSync(junk, 'ne zip ne sqlite, sadece metin')
    const bomb = join(w.dir, 'bomb')
    writeFileSync(bomb, gzipSync(Buffer.alloc(64 * 1024 * 1024)))
    const MiB = 1024 * 1024
    const sealedJunk = await w.seal(junk)
    const sealedBomb = await w.seal(bomb)
    const before = w.snap()
    await expect(w.restore(sealedJunk)).rejects.toMatchObject({ code: 'archive_invalid' })
    await expect(w.restore(bk, { freeBytes: () => 256 * MiB })).rejects.toMatchObject({ code: 'no_space' })
    await expect(w.restore(bk, { freeBytes: (d) => (d === w.p.backups ? 10_000 * MiB : 256 * MiB) })).rejects.toMatchObject({ code: 'no_space' })
    await expect(w.restore(sealedBomb, { freeBytes: () => 288 * MiB })).rejects.toMatchObject({ code: 'no_space' }) // 32 MiB'de kesilir
    expect(w.snap()).toBe(before)
  })
})

describe('CB-6 kesinti, kilit, artık WAL, bozuk canlı veritabanı', () => {
  const steps: RestoreStep[] = ['verified', 'locked', 'pre_restore', 'files', 'prepared', 'marker', 'swapped']
  it.each(steps)('%s adımından hemen sonra SIGKILL: tablo neyse o; yinelenen komut işi bitirir', async (step) => {
    const w = world()
    await w.write(2, 'ortak')
    const gone = w.put(Buffer.from('yedekteki'))
    const bk = await w.backup()
    rmSync(w.at(gone))
    const kept = w.put(Buffer.from('yeni kolun dosyasi'))
    await w.write(3, 'canli')
    killAt(w, bk, step)
    const s = w.summaries()
    const leftovers = readdirSync(w.p.data).filter((f) => f.startsWith('.restore-'))
    if (step === 'swapped') {
      expect(s.join()).not.toContain('canli')
      expect(s.at(-1)).toMatch(/geri yüklendi/)
      expect(leftovers).toEqual([])
    } else {
      expect(s).toEqual(['ortak0', 'ortak1', 'canli0', 'canli1', 'canli2'])
      expect(w.withDb((db) => db.pragma('integrity_check', { simple: true }))).toBe('ok')
      expect(leftovers).toHaveLength(step === 'prepared' || step === 'marker' ? 1 : 0)
    }
    expect(readdirSync(w.p.spool)).toHaveLength(step === 'marker' || step === 'swapped' ? 1 : 0)
    expect(existsSync(w.at(gone))).toBe(steps.indexOf(step) >= steps.indexOf('files'))
    expect(existsSync(w.at(kept))).toBe(true)
    const r = await w.restore(bk, { acceptLoss: true })
    expect(r).toMatchObject({ status: 'restored', files: { total: 1, missing: 0 } })
    expect(readdirSync(w.p.data).filter((f) => f.startsWith('.restore-') || /-(wal|shm|journal)$/.test(f))).toEqual([])
    expect(w.summaries().slice(0, 2)).toEqual(['ortak0', 'ortak1'])
    expect(w.withDb((db) => verifyChain(db).ok)).toBe(true)
  })

  it('öldürülmüş sunucunun WAL satırları pre-restore’da var, yeni veritabanına karışmaz', async () => {
    const w = world()
    await w.write(2, 'ortak')
    const bk = await w.backup()
    killedServer(w, 'waldaki', 40)
    const r = await w.restore(bk, { acceptLoss: true })
    expect(r).toMatchObject({ status: 'restored', lost: 40 })
    expect(w.summaries().join()).not.toContain('waldaki')
    const old = openDatabase(await w.open(r.preRestoreBackup!), { readonly: true })
    cleanups.push(() => old.close())
    expect(old.prepare("SELECT COUNT(*) c FROM audit_event WHERE summary LIKE 'waldaki%'").get()).toEqual({ c: 40 })
  })

  it('açık ikinci bağlantı (çalışan sunucu): db_in_use, hiçbir bayt değişmez', async () => {
    const w = world()
    await w.write(2)
    w.put(A1)
    const bk = await w.backup()
    rmSync(w.at(sha(A1)))
    await w.write(2)
    const child = spawn(process.execPath, ['--input-type=module', '-e', `const { openDatabase } = await import(${dist('db/connection.js')}); const db = openDatabase(${JSON.stringify(w.p.db)}); db.prepare('SELECT COUNT(*) FROM audit_event').get(); console.log('acik'); setInterval(() => { db.open }, 1000)` /* db'ye başvuru kalmazsa çöp toplayıcı bağlantıyı kapatır */])
    cleanups.push(() => child.kill('SIGKILL'))
    await new Promise((ok) => child.stdout.once('data', ok))
    const before = w.snap()
    await expect(w.restore(bk, { acceptLoss: true, acceptUnexplained: true })).rejects.toMatchObject({ code: 'db_in_use' })
    expect(w.snap()).toBe(before)
  })
  const A1 = Buffer.from('a1')

  it.each([['var', true], ['yok', false]] as const)('süren geri yükleme sırasında sunucu başlatılırsa (canlı veritabanı %s) başlayamaz, kullanılan adayı silemez', async (_n, live) => {
    const w = world()
    await w.write(2)
    const bk = await w.backup()
    if (live) await w.write(1)
    else rmSync(w.p.db)
    const env = { PATH: process.env.PATH ?? '', NODE_ENV: 'test', TABTAB_DATA_DIR: w.p.data, TABTAB_DB_FILE: w.p.db, TABTAB_BACKUP_DIR: w.p.backups, TABTAB_PORT: '0' }
    const seen: Array<{ status: number | null; err: string; cand: number }> = []
    const r = await w.restore(bk, {
      acceptLoss: true,
      onStep: (s) => {
        if (s !== 'prepared') return
        const p = spawnSync(process.execPath, [MAIN], { env, encoding: 'utf8', timeout: 20_000 })
        seen.push({ status: p.status, err: p.stdout + p.stderr, cand: readdirSync(w.p.data).filter((f) => f.startsWith('.restore-')).length })
      },
    })
    expect(seen).toHaveLength(1)
    expect(seen[0]!.status, seen[0]!.err).toBe(1)
    expect(seen[0]!.err).toMatch(/SQLITE_BUSY|database is locked/)
    expect(seen[0]!.cand).toBe(1)
    expect(r.status).toBe('restored')
  })

  it('canlı veritabanı açılamıyor: ham db/-wal pre-restore-*.raw.age olur, UYARI yazılır, iş sürer', async () => {
    const w = world()
    await w.write(2, 'ortak')
    const bk = await w.backup()
    const junk = Buffer.alloc(8192, 0x5a)
    writeFileSync(w.p.db, junk)
    writeFileSync(`${w.p.db}-wal`, 'artik-wal')
    const ask = await w.restore(bk)
    expect(ask).toMatchObject({ status: 'needs_confirmation', lost: 0, lostAtLeast: true, unproven: true })
    expect(readFileSync(w.p.db)).toEqual(junk)
    expect(readFileSync(`${w.p.db}-wal`, 'utf8')).toBe('artik-wal')
    const r = await w.restore(bk, { acceptLoss: true })
    expect(r).toMatchObject({ status: 'restored', marker: null })
    expect(r.preRestoreBackup).toMatch(/pre-restore-.*\.raw\.age$/)
    expect(r.warnings.join()).toMatch(/ham dosyaları/)
    const z = await ZipReader.open(await w.open(r.preRestoreBackup!))
    expect(await z.read('tabtab.db')).toEqual(junk)
    expect((await z.read('tabtab.db-wal')).toString()).toBe('artik-wal')
    expect(w.summaries().slice(0, 2)).toEqual(['ortak0', 'ortak1'])
    expect(existsSync(`${w.p.db}-wal`)).toBe(false)
  })

  it('sayfası bozuk ama açılan canlı veritabanı: ham kopya, artık WAL yeni veritabanına uygulanmaz', async () => {
    const w = world()
    await w.write(400, 'ortak')
    const bk = await w.backup()
    killedServer(w, 'waldaki', 5)
    const b = readFileSync(w.p.db)
    for (let o = 4096 * 8; o + 4096 <= b.length; o += 4096) b.fill(0xee, o, o + 4096)
    writeFileSync(w.p.db, b)
    const wal = readFileSync(`${w.p.db}-wal`)
    await w.restore(bk) // onaysız: ham baytlar (WAL dahil) yerinde kalır
    expect(readFileSync(w.p.db)).toEqual(b)
    expect(readFileSync(`${w.p.db}-wal`)).toEqual(wal)
    expect(readdirSync(w.p.data).filter((f) => f.startsWith('.'))).toEqual([])
    const r = await w.restore(bk, { acceptLoss: true })
    expect(r.preRestoreBackup).toMatch(/\.raw\.age$/)
    const z = await ZipReader.open(await w.open(r.preRestoreBackup!))
    expect(await z.read('tabtab.db')).toEqual(b)
    expect(z.has('tabtab.db-wal')).toBe(true)
    expect(w.withDb((db) => [db.pragma('integrity_check', { simple: true }), verifyChain(db).ok])).toEqual(['ok', true])
    expect(w.summaries().join()).not.toContain('waldaki')
  })

  it.each([['sağlam', false], ['bozuk', true]] as const)('şifreleme hatası durdurur (%s canlı veritabanı): pre_backup_failed, veritabanı yerinde', async (_n, corrupt) => {
    const w = world()
    await w.write(2)
    const bk = await w.backup()
    if (corrupt) writeFileSync(w.p.db, Buffer.alloc(8192, 0x5a))
    const before = readFileSync(w.p.db)
    const enc = { encrypt: () => Promise.reject(new BackupToolError('age_not_found', 'age yok')) }
    await expect(w.restore(bk, { acceptLoss: true, encryptor: enc })).rejects.toMatchObject({ code: 'pre_backup_failed' })
    if (corrupt) expect(readFileSync(w.p.db)).toEqual(before)
    else expect(w.summaries()).toEqual(['s0', 's1'])
    expect(readdirSync(w.p.backups).filter((f) => f.startsWith('.') || f.startsWith('pre-restore'))).toEqual([])
  })

  it('takastan sonra çapa gönderilemezse uyarıdır, hata değil; aynı saniyedeki iki pre-restore birbirini ezmez', async () => {
    const w = world()
    await w.write(2)
    const bk = await w.backup()
    const fixed = new Date()
    const clock = { ...dclock, nowDate: () => fixed }
    const r = await w.restore(bk, { clock, spool: { write: () => { throw new Error('spool yok') } } })
    expect(r.status).toBe('restored')
    expect(r.warnings.join()).toMatch(/1 çapa gönderilemedi/)
    const r2 = await w.restore(bk, { clock, acceptLoss: true })
    expect(r2.preRestoreBackup).not.toBe(r.preRestoreBackup)
    expect(existsSync(r.preRestoreBackup!)).toBe(true)
  })

  const hidden = (w: World): string[] => [...readdirSync(w.p.backups), ...readdirSync(w.p.data)].filter((f) => f.startsWith('.'))
  const anchorTop = (w: World, seq: number): void => writeFileSync(join(w.p.anchors, '2026-11-18.log'), `${seq} ${'a'.repeat(64)} 2026-11-18T10:00:00Z daily 01KAAAAAAAAAAAAAAAAAAAAAAA 2026-11-18T10:00:30Z\n`)

  it.each(['onaysız', 'başarısız', 'onaylı'] as const)('SIGKILL sonrası /backups altındaki düz aday yaşına bakılmadan silinir: %s koşu', async (mode) => {
    const w = world()
    await w.write(2)
    const bk = await w.backup()
    await w.write(1)
    killAt(w, bk, 'prepared')
    const left = readdirSync(w.p.backups).find((f) => f.startsWith('.restore-'))!
    expect(existsSync(join(w.p.backups, left, 'candidate.db'))).toBe(true)
    if (mode === 'onaysız') expect(await w.restore(bk)).toMatchObject({ status: 'needs_confirmation' })
    else if (mode === 'onaylı') expect(await w.restore(bk, { acceptLoss: true })).toMatchObject({ status: 'restored' })
    else {
      const broken = join(w.dir, 'bozuk')
      writeFileSync(broken, 'yedek değil, yedek değil')
      await expect(w.restore(await w.seal(broken))).rejects.toMatchObject({ code: 'archive_invalid' })
    }
    expect(readdirSync(w.p.backups).filter((f) => f.startsWith('.'))).toEqual([])
    if (mode !== 'başarısız') expect(hidden(w)).toEqual([])
  })

  it('SIGKILL sonrası sunucu açılışı iki klasörü de temizler', async () => {
    const w = world()
    await w.write(2)
    const bk = await w.backup()
    await w.write(1)
    killAt(w, bk, 'prepared')
    expect(hidden(w)).toHaveLength(2)
    const env = { PATH: process.env.PATH ?? '', NODE_ENV: 'test', TABTAB_DATA_DIR: w.p.data, TABTAB_DB_FILE: w.p.db, TABTAB_BACKUP_DIR: w.p.backups, PORT: String(20_000 + Math.floor(Math.random() * 20_000)), HOST: '127.0.0.1' }
    const child = spawn(process.execPath, [MAIN], { env, stdio: 'ignore' })
    cleanups.push(() => child.kill('SIGKILL'))
    await expect.poll(() => hidden(w), { timeout: 15_000 }).toEqual([])
  }, 20_000)

  it('kilidi henüz almamış eşzamanlı geri yüklemenin klasörü silinmez', async () => {
    const w = world()
    await w.write(2)
    const bk = await w.backup()
    let inner: RestoreResult | null = null
    const r = await w.restore(bk, {
      acceptLoss: true,
      decryptor: { decrypt: async (i: string, o: string, k: string) => {
        inner = await w.restore(bk) // dıştaki daha 1. adımda; içteki bütünüyle biter
        await w.age.decrypt(i, o, k)
      } },
    })
    expect(inner).toMatchObject({ status: 'restored' })
    expect(r.status).toBe('restored')
    expect(hidden(w)).toEqual([])
  })

  it.each(['0 bayt', 'yok'] as const)('ana dosya %s ama -wal dolu: onaysız koşu baytlara dokunmaz, onaylı koşu önce ham yedek alır', async (mode) => {
    const w = world()
    await w.write(2)
    const bk = await w.backup()
    killedServer(w, 'waldaki', 5)
    const wal = readFileSync(`${w.p.db}-wal`)
    if (mode === 'yok') rmSync(w.p.db)
    else truncateSync(w.p.db, 0)
    const before = w.snap()
    const ask = await w.restore(bk)
    expect(ask).toMatchObject({ status: 'needs_confirmation', lostAtLeast: true, unproven: true })
    expect(ask.notes.join()).toMatch(/-wal/)
    expect(w.snap()).toBe(before)
    await expect(w.restore(bk, { acceptLoss: true, encryptor: { encrypt: () => Promise.reject(new Error('age yok')) } })).rejects.toMatchObject({ code: 'pre_backup_failed' })
    expect(w.snap()).toBe(before)
    const r = await w.restore(bk, { acceptLoss: true })
    expect(r.preRestoreBackup).toMatch(/\.raw\.age$/)
    const z = await ZipReader.open(await w.open(r.preRestoreBackup!))
    expect(await z.read('tabtab.db-wal')).toEqual(wal)
    expect(z.has('tabtab.db')).toBe(mode === '0 bayt')
    expect(w.withDb((db) => [db.pragma('integrity_check', { simple: true }), verifyChain(db).ok])).toEqual(['ok', true])
    expect(w.summaries().join()).not.toContain('waldaki')
    expect(hidden(w)).toEqual([])
  })

  it('ana dosya 0 bayta düşmüş ama sunucu hâlâ açık: db_in_use; süren koşuda sunucu başlayamaz', async () => {
    const w = world()
    await w.write(2)
    const bk = await w.backup()
    const child = spawn(process.execPath, ['--input-type=module', '-e', `const { openDatabase } = await import(${dist('db/connection.js')}); const db = openDatabase(${JSON.stringify(w.p.db)}); db.exec('CREATE TABLE deneme (x)'); console.log('acik'); setInterval(() => { db.open }, 1000)`])
    cleanups.push(() => child.kill('SIGKILL'))
    await new Promise((ok) => child.stdout.once('data', ok))
    truncateSync(w.p.db, 0)
    const before = w.snap()
    await expect(w.restore(bk, { acceptLoss: true })).rejects.toMatchObject({ code: 'db_in_use' })
    expect(w.snap()).toBe(before)
    const gone = new Promise((ok) => child.once('exit', ok))
    child.kill('SIGKILL')
    await gone
    let code: string | null = null
    await w.restore(bk, { acceptLoss: true, onStep: (s) => {
      if (s !== 'prepared') return
      const p = spawnSync(process.execPath, ['--input-type=module', '-e', `const { openDatabase } = await import(${dist('db/connection.js')}); try { openDatabase(${JSON.stringify(w.p.db)}).exec('CREATE TABLE y (x)'); console.log('acildi') } catch (e) { console.log(e.code) }`], { encoding: 'utf8' })
      code = p.stdout.trim()
    } })
    expect(code).toMatch(/^SQLITE_BUSY/)
  }, 20_000)

  it('sunucunun durduğu doğrulanamıyorsa söylenir (bozuk, silinmiş); boş günlüklü yeni kurulumda söylenmez', async () => {
    const RX = /sunucunun durdurulduğu doğrulanamadı/
    for (const mode of ['bozuk', 'silinmiş', 'yeni'] as const) {
      const w = world()
      await w.write(2)
      const bk = await w.backup()
      if (mode === 'bozuk') writeFileSync(w.p.db, Buffer.alloc(8192, 0x5a))
      else rmSync(w.p.db)
      if (mode !== 'yeni') {
        anchorTop(w, 4)
        const ask = await w.restore(bk)
        expect(ask.status).toBe('needs_confirmation')
        expect(ask.notes.join()).toMatch(RX)
        expect((await w.restore(bk, { acceptLoss: true })).warnings.join()).toMatch(RX)
      } else expect(await w.restore(bk)).toMatchObject({ status: 'restored', notes: [], warnings: [] })
    }
  })

  it('bozuk veritabanında yana kopyalama başarısızsa onaysız koşu yine -wal ve ana dosyayı korur', async () => {
    const w = world()
    await w.write(400, 'ortak')
    const bk = await w.backup()
    killedServer(w, 'waldaki', 5)
    const b = readFileSync(w.p.db)
    for (let o = 4096 * 8; o + 4096 <= b.length; o += 4096) b.fill(0xee, o, o + 4096)
    writeFileSync(w.p.db, b)
    rmSync(`${w.p.db}-shm`)
    mkdirSync(`${w.p.db}-shm`) // klasör: ham kopya betiği burada düşer (özel kilitte SQLite -shm kullanmaz)
    const before = w.snap()
    expect(await w.restore(bk)).toMatchObject({ status: 'needs_confirmation' })
    expect(w.snap()).toBe(before)
  })
})
