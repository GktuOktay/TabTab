import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
    expect(r.stderr).toContain('Eski parola artık kapalı ve bütün oturumlar sonlandı. Kodun süresi dolarsa komutu yeniden çalıştırın.')
    expect(r.stderr).toContain('Kurtarma anahtarı da geçersiz oldu; kod kullanılınca yenisi gösterilir.')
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

describe('cli.js backup / restore çıktısı (spec 0021 CB-2, CB-7, CB-10)', () => {
  const FAKE_AGE = `const fs = require('node:fs'); const a = process.argv.slice(2); const M = Buffer.from('SAHTE-AGE\\n'); const v = (f) => a[a.indexOf(f) + 1]
const i = fs.readFileSync(a.at(-1)); fs.writeFileSync(v('-o'), a.includes('-d') ? i.subarray(M.length) : Buffer.concat([M, i]))
`
  const setup = () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-cli-'))
    dirs.push(dir)
    writeFileSync(join(dir, 'age.cjs'), FAKE_AGE)
    writeFileSync(join(dir, 'age'), `#!/bin/sh\nexec '${process.execPath}' '${join(dir, 'age.cjs')}' "$@"\n`) // node yolunda boşluk olabilir
    chmodSync(join(dir, 'age'), 0o755)
    writeFileSync(join(dir, 'key'), 'x')
    for (const d of ['spool', 'anchors', 'data']) mkdirSync(join(dir, d))
    const env = { NODE_ENV: 'test', TABTAB_DATA_DIR: join(dir, 'data'), TABTAB_BACKUP_DIR: join(dir, 'b'), TABTAB_AGE_BIN: join(dir, 'age'), TABTAB_BACKUP_RECIPIENTS: join(dir, 'pub'), TABTAB_ANCHOR_SPOOL_DIR: join(dir, 'spool'), TABTAB_ANCHORS_DIR: join(dir, 'anchors') }
    expect(run(['migrate'], env).status).toBe(0)
    const q = <T>(f: (db: ReturnType<typeof openDatabase>) => T): T => {
      const db = openDatabase(join(dir, 'data', 'tabtab.db'))
      try {
        return f(db)
      } finally {
        db.close()
      }
    }
    const missing = (n: number, name = (i: number) => `belge-${i}.pdf`): void =>
      q((db) => {
        for (let i = 0; i < n; i++) db.prepare('INSERT INTO file (id, sha256, name, mime, size, kind, visibility, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(`f${i}`, createHash('sha256').update(`d${i}`).digest('hex'), name(i), 'application/pdf', 2, 'attachment', 'internal', 'ceo', `2026-11-18T00:00:${10 + i}Z`)
      })
    return { dir, env, q, missing }
  }
  const lines = (r: { stderr: string }): string[] => r.stderr.trim().split('\n').filter((l) => !l.startsWith('{'))

  it('backup: ilk satır `backup ok:`; eksikte UYARI + en çok 20 ad ve neden, bildirim yazılır, job_run yazılmaz, çıkış 0', () => {
    const s = setup()
    s.missing(25, (i) => (i === 0 ? '\u001b]0;kotu\u0007\u009b31mad.pdf' : `belge-${i}.pdf`))
    const r = run(['backup'], s.env)
    expect(r.status, r.stderr).toBe(0)
    expect((r.stdout + r.stderr).split('\n')[0]).toMatch(/^backup ok: \S+daily-\d{8}\.partial\.age \(/)
    const l = lines(r)
    expect(l[1]).toBe('UYARI: yedek EKSİK: 25 dosya')
    expect(l).toHaveLength(22)
    expect(l[3]).toBe('  belge-1.pdf (missing)')
    // eslint-disable-next-line no-control-regex
    expect(r.stderr.replace(/\n/g, '')).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/)
    s.q((db) => {
      expect(db.prepare('SELECT title, urgent FROM notification').all()).toEqual([{ title: 'Yedek eksik: 25 dosya yedeğe giremedi', urgent: 1 }])
      expect(db.prepare('SELECT COUNT(*) c FROM job_run').get()).toEqual({ c: 0 })
    })
  })

  it('restore: eksik dosya uyarısı ve son satır alanları; --accept-unexplained tek başına 2', () => {
    const s = setup()
    s.missing(2)
    expect(run(['backup'], s.env).status).toBe(0)
    const file = join(s.dir, 'b', readdirSync(join(s.dir, 'b')).find((f) => f.startsWith('daily-'))!)
    expect(run(['restore', file, '--identity', join(s.dir, 'key'), '--accept-unexplained'], s.env).status).toBe(2)
    const r = run(['restore', file, '--identity', join(s.dir, 'key')], s.env)
    expect(r.status, r.stderr).toBe(0)
    const l = lines(r)
    expect(l.slice(0, 3)).toEqual(['UYARI: bu yedekte 2 dosya yok; kayıtları duruyor, içerikleri açılmaz', '  belge-0.pdf', '  belge-1.pdf'])
    expect(l.at(-1)).toMatch(/^restore ok: seq=0 lost=0 preRestoreBackup=\S+\.db\.age files=2 written=0 present=0 missing=2$/)
  })

  it('restore: güncel günlük sınırlar okunamazsa özet bunu yazar (spec-0041 AC-14)', () => {
    const s = setup()
    expect(run(['backup'], s.env).status).toBe(0)
    const file = join(s.dir, 'b', readdirSync(join(s.dir, 'b')).find((f) => f.startsWith('daily-'))!)
    s.q((db) => void db.exec('ALTER TABLE agent DROP COLUMN daily_write_limit'))
    const r = run(['restore', file, '--identity', join(s.dir, 'key'), '--accept-loss', '--accept-unexplained'], s.env)
    expect(r.status, r.stderr).toBe(0)
    expect(lines(r)).toContain('UYARI: Günlük sınırlar doğrulanamadı; yedekteki sınırlar geçerli.')
  })

  it('restore: erişim satırları `restore ok:` öncesinde; sıfırlı durumda yalnız ilk ve son satır; hiçbir çıktıda sır yok (spec 0024 AC-11)', () => {
    const s = setup()
    const secrets = ['ttk_gizli-token-degeri', 'a'.repeat(64), 'b'.repeat(64), 'scrypt$1$1$1$gizlituz$gizliozet', 'gizli-etiket']
    const [tokenValue, tokenHash, hook, passwordHash, label] = secrets as [string, string, string, string, string]
    const at = '2026-11-01T00:00:00.000Z'
    const exec = (sql: string, ...args: unknown[]): void => s.q((db) => void db.prepare(sql).run(...args))
    const output: string[] = []
    const cli = (args: string[]) => {
      const r = run(args, s.env)
      output.push(r.stderr)
      return r
    }
    const backup = (): string => {
      expect(run(['recover'], s.env).status).toBe(0) // yedekte bir denetim satırı
      const last = s.q((db) => db.prepare('SELECT seq, hash, at, id FROM audit_event ORDER BY seq DESC LIMIT 1').get()) as { seq: number; hash: string; at: string; id: string }
      writeFileSync(join(s.dir, 'anchors', '2026-11-18.log'), `${last.seq} ${last.hash} ${last.at} daily ${last.id} ${last.at}\n`)
      rmSync(join(s.dir, 'b'), { recursive: true, force: true })
      expect(cli(['backup']).status).toBe(0)
      return join(s.dir, 'b', readdirSync(join(s.dir, 'b')).find((f) => f.startsWith('daily-'))!)
    }
    /** `restore ok:` satırından önceki erişim bloğu. */
    const restore = (file: string): string[] => {
      const r = cli(['restore', file, '--identity', join(s.dir, 'key'), '--accept-loss', '--accept-unexplained'])
      expect(r.status, r.stderr).toBe(0)
      const l = lines(r)
      expect(l.at(-1)).toMatch(/^restore ok: /)
      return l.slice(l.findIndex((x) => x.startsWith('Erişim:')), -1)
    }
    const last = 'Onaylar, spec imzaları, git bağlantıları ve zamanlanmış işler yedekteki haline döndü; gözden geçirin.'

    expect(restore(backup())).toEqual(['Erişim: 0 oturum kapatıldı. Token: 0 açık kaldı, 0 iptal, 0 duraklatıldı.', last])

    exec("INSERT INTO ceo_user (id, display_name, created_at, username, password_hash, password_changed_at) VALUES ('ceo', 'CEO', ?, 'ceo', ?, ?)", at, passwordHash, at)
    exec("INSERT INTO agent (id, display_name, created_at) VALUES ('a1', 'a1', ?)", at)
    exec("INSERT INTO agent_token (id, agent_id, token_hash, prefix, scopes, projects, created_at, expires_at) VALUES ('t1', 'a1', ?, ?, '[\"read\"]', '[\"*\"]', ?, '2099-01-01T00:00:00.000Z')", tokenHash, tokenValue, at)
    exec("INSERT INTO webauthn_credential (id, public_key, label, created_at) VALUES ('k1', x'00', ?, ?)", label, at)
    exec("INSERT INTO project (id, code, title, start_date, target_date, created_at, updated_at) VALUES ('p1', 'AA', 'x', '2026-11-01', '2026-12-01', ?, ?)", at, at)
    exec("INSERT INTO git_connection (id, project_id, repo_path, mode, webhook_secret, created_at, updated_at) VALUES ('g1', 'p1', '/yok', 'webhook', ?, ?, ?)", hook, at, at)
    exec("INSERT INTO runner_setting (key, value) VALUES ('enabled', 'true')")
    exec("INSERT INTO approval_policy (scope, kind, mode, updated_at) VALUES ('*', 'deploy', 'session', ?)", at)
    // İki veritabanında aynı parola: parola satırı yazılmaz.
    expect(restore(backup())).toEqual(['Erişim: 0 oturum kapatıldı. Token: 1 açık kaldı, 0 iptal, 0 duraklatıldı.', last])

    const file = backup()
    exec("UPDATE ceo_user SET password_hash = 'scrypt$2$2$2$x$y', password_changed_at = '2026-11-02T00:00:00.000Z'")
    exec("UPDATE approval_policy SET mode = 'webauthn'")
    exec("UPDATE runner_setting SET value = 'false'")
    expect(restore(file)).toEqual([
      'Erişim: 0 oturum kapatıldı. Token: 1 açık kaldı, 0 iptal, 0 duraklatıldı.',
      'Parola: şu anki parola korundu. Hesabınız ele geçirildiyse reset-password çalıştırın.',
      '1 onay kuralı şu anki daha sıkı haliyle korundu.',
      last,
    ])

    const second = backup()
    exec("UPDATE ceo_user SET password_changed_at = '2026-10-01T00:00:00.000Z', password_hash = 'scrypt$3$3$3$x$y'")
    expect(restore(second)).toContain('Parola: yedekteki parola daha yeni, o geçerli.')

    const third = backup()
    rmSync(join(s.dir, 'anchors', '2026-11-18.log'))
    expect(restore(third)).toEqual([
      'Erişim: 0 oturum kapatıldı. Token: 0 açık kaldı, 0 iptal, 1 duraklatıldı.',
      'UYARI: 1 token\'ın hâlâ açık olduğu kanıtlanamadı, duraklatıldı. Ayarlar > Ajanlar\'dan "Devam" ile açın.',
      'UYARI: 1 passkey doğrulanamadı ve açık bırakıldı. Ayarlar > Güvenlik\'ten gözden geçirin.',
      'UYARI: Parola: yedekteki parola geçerli. Yedekten sonra değiştirdiyseniz ESKİ parola yeniden çalışır; reset-password çalıştırın.',
      'UYARI: 1 git bağlantısının webhook sırrı silindi; bağlantıyı yeniden kaydedip yeni sırrı alın.',
      'UYARI: Onay kuralları doğrulanamadı; "Devam" demeden önce gözden geçirin.',
      last,
    ])

    exec("UPDATE ceo_user SET recovery_key_hash = ?, recovery_key_created_at = ? WHERE id = 'ceo'", 'd'.repeat(64), at)
    const fourth = backup()
    expect(cli(['reset-password']).status).toBe(0)
    const closed = restore(fourth)
    expect(closed).toContain('Parola kapalı: reset-password çalıştırın.')
    expect(closed).toContain("UYARI: Kurtarma anahtarı geçersiz; Ayarlar > Güvenlik'ten yenisini oluşturun.")
    expect(output.join('\n')).not.toContain('d'.repeat(64))
    expect(output.join('\n')).not.toMatch(/runner/i)

    // Onay isteyen ve hata veren çıktılar da dahil.
    writeFileSync(join(s.dir, 'anchors', '2026-11-18.log'), `999 ${'c'.repeat(64)} 2026-11-18T10:00:00Z daily 01KAAAAAAAAAAAAAAAAAAAAAAA 2026-11-18T10:00:30Z\n`)
    expect(cli(['restore', fourth, '--identity', join(s.dir, 'key')]).status).toBe(1)
    expect(cli(['restore', join(s.dir, 'yok'), '--identity', join(s.dir, 'key')]).status).toBe(1)
    for (const value of secrets) expect(output.join('\n')).not.toContain(value)
  }, 120_000) // ~20 alt süreç

  it('restore: onay isteyen çıktı nedenini ve kanıtsız kabul yolunu önceden söyler; --accept-loss ve --accept-unexplained uçtan uca', () => {
    const s = setup()
    expect(run(['backup'], s.env).status).toBe(0)
    const file = join(s.dir, 'b', readdirSync(join(s.dir, 'b')).find((f) => f.startsWith('daily-'))!)
    writeFileSync(join(s.dir, 'anchors', '2026-11-18.log'), `4 ${'a'.repeat(64)} 2026-11-18T10:00:00Z daily 01KAAAAAAAAAAAAAAAAAAAAAAA 2026-11-18T10:00:30Z\n`)
    const args = ['restore', file, '--identity', join(s.dir, 'key')]
    const before = readFileSync(join(s.dir, 'data', 'tabtab.db'))
    const ask = run(args, s.env)
    expect(ask.status).toBe(1)
    expect(ask.stderr).toMatch(/UYARI: yedek sonrası 4 kayıt kayıp \(yedek seq 0, çapa seq 4\)\. Hiçbir şey değiştirilmedi\./)
    expect(ask.stderr).toMatch(/--accept-loss --accept-unexplained/)
    expect(readFileSync(join(s.dir, 'data', 'tabtab.db'))).toEqual(before)
    const a = run([...args, '--accept-loss'], s.env)
    expect(a.status, a.stderr).toBe(0)
    expect(a.stderr).toMatch(/kabul işareti YAZILMADI; 1 çapa açıklanamıyor, zincir alarmı \(\/readyz 503\) sürer/)
    expect(a.stderr).toMatch(/seq 4 ahead_of_db/)
    const u = run([...args, '--accept-loss', '--accept-unexplained'], s.env)
    expect(u.status, u.stderr).toBe(0)
    expect(u.stderr).toMatch(/Kabul edilmiş kayıp kaydedildi: #1–#4 \(kanıtsız\)/)
    expect(readdirSync(join(s.dir, 'spool')).some((f) => readFileSync(join(s.dir, 'spool', f), 'utf8').includes('"restore-u.0.4"'))).toBe(true)
  })

  it('restore: okunamayan veritabanı + boş günlükte işaret aralığı ters yazılmaz; sunucu uyarısı çıkar', () => {
    const s = setup()
    expect(run(['backup'], s.env).status).toBe(0)
    const file = join(s.dir, 'b', readdirSync(join(s.dir, 'b')).find((f) => f.startsWith('daily-'))!)
    writeFileSync(join(s.dir, 'data', 'tabtab.db'), Buffer.alloc(8192, 0x5a))
    const args = ['restore', file, '--identity', join(s.dir, 'key')]
    const ask = run(args, s.env)
    expect(ask.status).toBe(1)
    expect(ask.stderr).toMatch(/kaç kaydın kaybolduğu bilinmiyor/)
    expect(ask.stderr).not.toMatch(/ 0 kayıt kayıp/)
    expect(ask.stderr).toMatch(/sunucunun durdurulduğu doğrulanamadı/)
    const r = run([...args, '--accept-loss', '--accept-unexplained'], s.env)
    expect(r.status, r.stderr).toBe(0)
    expect(r.stderr).toMatch(/Kabul edilmiş kayıp kaydedildi: #1 ve sonrası, kayıt sayısı bilinmiyor \(kanıtsız\)/)
    expect(r.stderr).not.toMatch(/#1–#0/)
    expect(r.stderr).toMatch(/UYARI: .*sunucunun durdurulduğu doğrulanamadı/)
  })
})
