import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config.js'
import { openDatabase } from '../src/db/connection.js'
import { loadMigrationBundle } from '../src/db/migrate.js'

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url))
const dirs: string[] = []
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

function run(args: string[], env: Record<string, string>) {
  return spawnSync(process.execPath, [CLI, ...args], { env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf8' })
}

describe('yapılandırma (T-7/T-8/T-8b)', () => {
  it('üretimde çapa, yedek dizinleri varsayılan; geliştirmede kapalı; açık değer baskın', () => {
    const prod = loadConfig({ NODE_ENV: 'production' })
    expect(prod).toMatchObject({ anchorSpoolDir: '/anchor-spool', anchorsDir: '/anchors', backupDir: '/backups', dbFile: '/data/tabtab.db', ageBin: 'age', jobsEnabled: true })
    const dev = loadConfig({ NODE_ENV: 'development' })
    expect(dev.anchorSpoolDir).toBeUndefined()
    expect(dev.backupDir).toBeUndefined()
    expect(loadConfig({ NODE_ENV: 'test' }).jobsEnabled).toBe(false)
    expect(loadConfig({ NODE_ENV: 'production', TABTAB_JOBS: 'off', TABTAB_DATA_DIR: '/x/', TABTAB_BACKUP_DIR: '/b' })).toMatchObject({ jobsEnabled: false, dbFile: '/x/tabtab.db', backupDir: '/b' })
  })
})

describe('cli.js', () => {
  it('migrate: şemayı kurar; yeniden çalıştırınca uygulanacak bir şey yok', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-cli-'))
    dirs.push(dir)
    const env = { NODE_ENV: 'test', TABTAB_DB_FILE: join(dir, 'x.db') }
    const a = run(['migrate'], env)
    expect(a.status).toBe(0)
    expect(a.stderr).toContain(`applied=${loadMigrationBundle().entries.length}`)
    expect(run(['migrate'], env).stderr).toMatch(/applied=0/)
    const db = openDatabase(join(dir, 'x.db'), { readonly: true })
    expect(db.prepare("SELECT count(*) c FROM sqlite_master WHERE type='trigger'").get()).toEqual({ c: loadMigrationBundle().expectedTriggers.length })
    db.close()
  })

  it('bilinmeyen komut ve eksik restore argümanı 2; geçersiz yapılandırma 78', () => {
    expect(run(['nope'], { NODE_ENV: 'test' }).status).toBe(2)
    expect(run(['restore'], { NODE_ENV: 'test' }).status).toBe(2)
    expect(run(['migrate'], { NODE_ENV: 'bozuk' }).status).toBe(78)
  })

  it('backup: age yoksa açık hata, çıkış 1, düz dosya kalmaz', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-cli-'))
    dirs.push(dir)
    const env = { NODE_ENV: 'test', TABTAB_DB_FILE: join(dir, 'x.db'), TABTAB_BACKUP_DIR: join(dir, 'b'), TABTAB_AGE_BIN: 'tabtab-age-does-not-exist', TABTAB_BACKUP_RECIPIENTS: join(dir, 'pub') }
    expect(run(['migrate'], env).status).toBe(0)
    const r = run(['backup'], env)
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/age kurulu değil/)
    const left = spawnSync('ls', ['-A', join(dir, 'b')], { encoding: 'utf8' }).stdout.trim()
    expect(left).toBe('')
  })

  it('enroll-code: kod yalnız stdout\'a, DB\'de yalnız özet, denetim via=cli; passkey varken reddeder; recover her zaman çalışır (KA-2)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-cli-'))
    dirs.push(dir)
    const env = { NODE_ENV: 'test', TABTAB_DB_FILE: join(dir, 'x.db') }
    const r = run(['enroll-code'], env)
    expect(r.status).toBe(0)
    const code = r.stdout.trim()
    expect(code.split('-')).toHaveLength(8)
    expect(r.stderr).not.toContain(code)
    const db = openDatabase(join(dir, 'x.db'))
    try {
      const row = db.prepare('SELECT code_hash, purpose FROM enroll_code').get() as { code_hash: string; purpose: string }
      expect(row.purpose).toBe('enroll')
      expect(row.code_hash).toMatch(/^[0-9a-f]{64}$/)
      expect(JSON.stringify(db.prepare('SELECT * FROM enroll_code').all())).not.toContain(code)
      expect(db.prepare("SELECT via, action, actor_kind FROM audit_event WHERE action = 'enrollCodeIssued'").get()).toEqual({ via: 'cli', action: 'enrollCodeIssued', actor_kind: 'ceo' })
      expect(JSON.stringify(db.prepare('SELECT * FROM audit_event').all())).not.toContain(code)
      // ikinci üretim ilk kodu geçersiz kılar (aynı anda tek geçerli kod)
      expect(run(['enroll-code'], env).status).toBe(0)
      expect(db.prepare('SELECT COUNT(*) c FROM enroll_code WHERE used_at IS NULL').get()).toEqual({ c: 1 })
      db.prepare("INSERT INTO ceo_user (id, display_name, created_at) VALUES ('ceo','CEO','2026-11-18T00:00:00Z')").run()
      db.prepare("INSERT INTO webauthn_credential (id, public_key, sign_count, created_at) VALUES ('c1', x'00', 0, '2026-11-18T00:00:00Z')").run()
    } finally {
      db.close()
    }
    const blocked = run(['enroll-code'], env)
    expect(blocked.status).toBe(1)
    expect(blocked.stderr).toMatch(/recover/)
    const rec = run(['recover'], env)
    expect(rec.status).toBe(0)
    expect(rec.stdout.trim().split('-')).toHaveLength(8)
    const db2 = openDatabase(join(dir, 'x.db'), { readonly: true })
    expect(db2.prepare("SELECT COUNT(*) c FROM audit_event WHERE action = 'recoveryCodeIssued'").get()).toEqual({ c: 1 })
    db2.close()
  })

  it('reset-password (ADR-0008): admin yokken reddeder; varken kod yalnız stdout\'a, DB\'de yalnız özet, denetim via=cli; ikinci üretim ilkini geçersiz kılar', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-cli-'))
    dirs.push(dir)
    const env = { NODE_ENV: 'test', TABTAB_DB_FILE: join(dir, 'x.db') }
    const none = run(['reset-password'], env)
    expect(none.status).toBe(1)
    expect(none.stderr).toMatch(/Süper admin/)
    const db = openDatabase(join(dir, 'x.db'))
    try {
      db.prepare("INSERT INTO ceo_user (id, display_name, created_at, username, password_hash) VALUES ('ceo','CEO','2026-11-18T00:00:00Z','ceo','scrypt$disabled')").run()
    } finally {
      db.close()
    }
    const r = run(['reset-password'], env)
    expect(r.status, r.stderr).toBe(0)
    const code = r.stdout.trim()
    expect(code.split('-')).toHaveLength(8)
    expect(r.stderr).not.toContain(code)
    expect(run(['reset-password'], env).status).toBe(0)
    const db2 = openDatabase(join(dir, 'x.db'), { readonly: true })
    try {
      expect(JSON.stringify(db2.prepare('SELECT * FROM password_reset_code').all())).not.toContain(code)
      expect(db2.prepare('SELECT COUNT(*) c FROM password_reset_code WHERE used_at IS NULL').get()).toEqual({ c: 1 })
      expect(db2.prepare("SELECT via, actor_kind FROM audit_event WHERE action = 'passwordResetCodeIssued' LIMIT 1").get()).toEqual({ via: 'cli', actor_kind: 'ceo' })
      expect(JSON.stringify(db2.prepare('SELECT * FROM audit_event').all())).not.toContain(code)
    } finally {
      db2.close()
    }
  })
})
