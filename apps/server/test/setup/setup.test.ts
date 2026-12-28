import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { identityEnv } from '../auth/env.js'
import { body, problem, workEnv } from '../work/env.js'

// İlk kurulum sihirbazı: kimliksiz pencere yalnız süper admin oluşana kadar (ADR-0008), sunucu tarafı yeniden doğrulama, denetim, test yedeği, SSE.

const roots: string[] = []
afterEach(() => {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true })
})

/** Veri dizini + yedek dizini + alıcı dosyası + sahte `age` (kopyalar). */
function layout(withBackup = true) {
  const root = mkdtempSync(join(tmpdir(), 'tabtab-setup-'))
  roots.push(root)
  const data = join(root, 'data')
  mkdirSync(data)
  const cfg: Record<string, string> = { TABTAB_DATA_DIR: data, TABTAB_DB_FILE: join(data, 'tabtab.db') }
  if (withBackup) {
    const age = join(root, 'fake-age.sh')
    writeFileSync(age, '#!/bin/sh\n[ "$1" = "--version" ] && exit 0\ncp "$5" "$4"\n')
    chmodSync(age, 0o755)
    writeFileSync(join(root, 'backup.pub'), 'age1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq\n')
    Object.assign(cfg, { TABTAB_BACKUP_DIR: join(root, 'backups'), TABTAB_BACKUP_RECIPIENTS: join(root, 'backup.pub'), TABTAB_AGE_BIN: age, TABTAB_ANCHOR_SPOOL_DIR: join(root, 'spool') })
  }
  return { root, data, cfg }
}

describe('setup: kimliksiz pencere', () => {
  it('süper adminden ÖNCE GET /setup ve ortam kontrolü kimliksiz (okuma); adım tamamlama oturum ister', async () => {
    const L = layout()
    const e = identityEnv(L.cfg)
    try {
      const r = await e.req('GET', '/setup')
      expect(r.statusCode).toBe(200)
      const s = body<{ phase: string; complete: boolean; percent: number; nextStep: string; steps: Array<{ id: string; required: boolean; status: string }> }>(r)
      expect([s.phase, s.complete, s.percent, s.nextStep]).toEqual(['pre-admin', false, 0, 'admin'])
      expect(s.steps.map((x) => x.id)).toEqual(['admin', 'ortam', 'yedek', 'proje', 'ajan', 'bildirim', 'aktarim', 'penpot', 'bitti'])
      // Çekirdek kurulum yalnız süper admin; gerisi isteğe bağlı sihirbazlar (sıfır projeyle de kurulum biter)
      expect(s.steps.filter((x) => x.required).map((x) => x.id)).toEqual(['admin'])
      expect(s.steps.filter((x) => !x.required && x.id !== 'bitti').every((x) => (x as { skippable: boolean }).skippable)).toBe(true)

      const env = body<{ ok: boolean; checks: Array<{ id: string; status: string; code: string }> }>(await e.req('GET', '/setup/environment'))
      expect(env.checks.map((c) => c.id)).toEqual(['proxy', 'tls', 'rpid', 'data', 'backups', 'anchors'])
      expect(env.checks.find((c) => c.id === 'data')).toMatchObject({ status: 'ok' })
      expect(JSON.stringify(env)).not.toContain(L.root) // yol sızmaz

      // kimliksiz hiçbir adım tamamlanamaz (ADR-0008: admin ilk adım)
      expect(problem(await e.req('POST', '/setup/steps/yedek:complete', { body: {} })).code).toBe('unauthenticated')
      expect(problem(await e.req('POST', '/setup/steps/ortam:complete', { body: {} })).code).toBe('unauthenticated')
      // http://localhost yerel kullanımda uyarıdır (hata değil); rp.id uyuşmazlığı yalnız uyarıdır (passkey isteğe bağlı)
      expect(env.checks.find((c) => c.id === 'tls')).toMatchObject({ status: expect.stringMatching(/ok|warn/) })
    } finally {
      await e.close()
    }
  })

  it('admin oluşturulunca (HTTP) admin adımı kendiliğinden done; admin varken kimliksiz GET /setup 401', async () => {
    const L = layout()
    const e = identityEnv(L.cfg)
    try {
      const { res, session } = await e.setupAdmin()
      expect(res.statusCode, res.body).toBe(200)
      const s = body<{ phase: string; nextStep: string; steps: Array<{ id: string; status: string; verified: boolean | null }> }>(await e.req('GET', '/setup', { session }))
      expect([s.phase, s.nextStep]).toEqual(['ready', 'ortam'])
      expect(s.steps[0]).toMatchObject({ id: 'admin', status: 'done', verified: true })
      expect(problem(await e.req('GET', '/setup')).code).toBe('unauthenticated')
    } finally {
      await e.close()
    }
  })

  it('admin oluştuktan SONRA kimliksiz GET /setup 401, ajan 403, CEO 200', async () => {
    const L = layout()
    const w = await workEnv(L.cfg)
    try {
      expect(problem(await w.env.req('GET', '/setup')).code).toBe('unauthenticated')
      expect(problem(await w.env.req('GET', '/setup/environment')).code).toBe('unauthenticated')
      expect(problem(await w.env.req('POST', '/setup/steps/ortam:complete', { body: {} })).code).toBe('unauthenticated')
      const ag = await w.agent('dev', ['read'])
      const r = await ag.req('GET', '/setup')
      expect([r.statusCode, problem(r).code]).toEqual([403, 'agent_not_allowed'])
      const ok = await w.ceo('GET', '/setup')
      expect(ok.statusCode).toBe(200)
      expect(body<{ phase: string; credentialCount: number }>(ok)).toMatchObject({ phase: 'ready', credentialCount: 1 })
    } finally {
      await w.close()
    }
  })
})

describe('setup: adımlar sunucuda yeniden doğrulanır', () => {
  it('yalnız admin bitince complete=true (sıfır proje); atlama kuralları; denetim satırları', async () => {
    const L = layout()
    const w = await workEnv(L.cfg)
    try {
      const st = async () => body<{ complete: boolean; percent: number; nextStep: string | null; steps: Array<{ id: string; status: string; verified: boolean | null }> }>(await w.ceo('GET', '/setup'))
      let s = await st()
      expect(s.complete).toBe(false)
      expect(s.steps.find((x) => x.id === 'admin')).toMatchObject({ verified: true })
      // atlanamaz adım
      expect(problem(await w.ceo('POST', '/setup/steps/admin:skip', { body: {} })).code).toBe('step_not_skippable')
      // proje yok: tamamlanamaz, atlanabilir
      expect(problem(await w.ceo('POST', '/setup/steps/proje:complete', { body: {} })).code).toBe('step_not_verified')
      // admin ve ortam
      expect((await w.ceo('POST', '/setup/steps/admin:complete', { body: {} })).statusCode).toBe(200)
      // sıfır proje, ortam/yedek hiç yapılmadı: çekirdek kurulum yine de tamam (proje isteğe bağlı)
      expect(await st()).toMatchObject({ complete: true })
      expect(w.env.db.prepare('SELECT COUNT(*) c FROM project').get()).toEqual({ c: 0 })
      expect((await w.ceo('POST', '/setup/steps/ortam:complete', { body: {} })).statusCode).toBe(200)
      // yedek: yapılandırma var ama dizin henüz oluşmamış olabilir; doğrula
      const bk = body<{ ok: boolean; recipientPresent: boolean; ageAvailable: boolean; dirWritable: boolean }>(await w.ceo('GET', '/setup/backup'))
      expect(bk).toMatchObject({ ok: true, recipientPresent: true, ageAvailable: true, dirWritable: true })
      expect((await w.ceo('POST', '/setup/steps/yedek:complete', { body: {} })).statusCode).toBe(200)
      s = await st()
      expect(s.complete).toBe(true) // proje bekliyor ama gerekli değil
      const skipped = await w.ceo('POST', '/setup/steps/proje:skip', { body: { reason: 'BookStack/Plane içe aktarılacak' } })
      expect(skipped.statusCode).toBe(200)
      s = await st()
      expect(s.complete).toBe(true)
      expect(s.percent).toBe(33) // yalnız tamamlananlar sayılır (atlanan değil)
      expect(s.nextStep).toBe('ajan')
      // bitti, gerekli adımlar bittiği için tamamlanabilir
      expect((await w.ceo('POST', '/setup/steps/bitti:complete', { body: {} })).statusCode).toBe(200)
      expect(w.env.auditRows("action IN ('completeSetupStep','skipSetupStep') AND result = 'ok'").map((r) => `${r.action}:${r.record_id}`)).toEqual(['completeSetupStep:admin', 'completeSetupStep:ortam', 'completeSetupStep:yedek', 'skipSetupStep:proje', 'completeSetupStep:bitti'])
      expect(JSON.parse(w.env.auditRows("action = 'skipSetupStep' AND result = 'ok'")[0]!.payload_json)).toMatchObject({ reason: 'BookStack/Plane içe aktarılacak' })
    } finally {
      await w.close()
    }
  })

  it('yedek yapılandırması yoksa (alıcı/dizin) yedek adımı 409 verir; bitti gerekli adımlar bitmeden 409', async () => {
    const L = layout(false)
    const w = await workEnv(L.cfg)
    try {
      const bk = body<{ ok: boolean; dirConfigured: boolean; recipientPresent: boolean }>(await w.ceo('GET', '/setup/backup'))
      expect([bk.ok, bk.dirConfigured, bk.recipientPresent]).toEqual([false, false, false])
      expect(problem(await w.ceo('POST', '/setup/steps/yedek:complete', { body: {} })).code).toBe('step_not_verified')
      expect(problem(await w.ceo('POST', '/setup/steps/bitti:complete', { body: {} })).code).toBe('step_not_verified')
      const t = await w.ceo('POST', '/setup/backup:test', { body: {} })
      expect(body(t)).toMatchObject({ ok: false, code: 'recipient_missing' })
    } finally {
      await w.close()
    }
  })

  it('0021 CB-13: durum alanları (en yeni gün, tür, tam yedek sayısı, eksik/problem, toplam bayt); yedek yokken boş değerler', async () => {
    const L = layout()
    const w = await workEnv(L.cfg)
    try {
      const empty = body(await w.ceo('GET', '/setup/backup'))
      expect(empty).toMatchObject({ backupCount: 0, lastBackup: null, lastKind: null, lastFull: null, fullCount: 0, missingFiles: null, problem: null, totalBytes: 0 })
      const bd = join(L.root, 'backups')
      mkdirSync(bd, { recursive: true })
      const put = (n: string, t: number, size: number): void => {
        writeFileSync(join(bd, n), 'x'.repeat(size))
        utimesSync(join(bd, n), t, t)
      }
      put('daily-20261201.full.age', 100, 10)
      put('daily-20261202.db.age', 200, 20) // daha yeni gün, yalnız veritabanı
      put('weekly-20261201.full.age', 300, 5) // eski gün: en yeni sayılmaz
      put('pre-restore-x.age', 400, 99) // tanınmayan ad sayılmaz
      w.env.db.prepare("INSERT INTO job_run (id, job, started_at, finished_at, result, detail) VALUES ('j1','backup','2026-12-02T02:30:00.000Z','2026-12-02T02:31:00.000Z','failed',?)").run(JSON.stringify({ file: '/data/backups/daily-20261202.db.age', weeklyFile: null, monthlyFile: null, kind: 'db', reason: 'no_space', filesMissing: 0 }))
      const r = body(await w.ceo('GET', '/setup/backup'))
      expect(r).toMatchObject({ backupCount: 3, lastBackup: 'daily-20261202.db.age', lastKind: 'db', lastFull: 'weekly-20261201.full.age', fullCount: 2, missingFiles: 0, problem: 'no_space', totalBytes: 35 })
      // aynı günde eşitlik: son yazılan kazanır
      put('weekly-20261202.partial.age', 500, 7)
      w.env.db.prepare("UPDATE job_run SET detail = ? WHERE id = 'j1'").run(JSON.stringify({ file: '/data/backups/daily-20261202.db.age', weeklyFile: '/data/backups/weekly-20261202.partial.age', kind: 'partial', filesMissing: 2 }))
      rmSync(join(bd, 'daily-20261202.db.age'))
      expect(body(await w.ceo('GET', '/setup/backup'))).toMatchObject({ lastBackup: 'weekly-20261202.partial.age', lastKind: 'partial', missingFiles: 2, problem: 'files_missing' })
      // son iş kaydı en yeni yedeği göstermiyorsa missingFiles null, problem null
      put('daily-20261203.full.age', 600, 1)
      expect(body(await w.ceo('GET', '/setup/backup'))).toMatchObject({ lastBackup: 'daily-20261203.full.age', lastKind: 'full', missingFiles: null, problem: null })
      // Aynı gün: gece işi full (haftalık/aylık kopyalı), sonra konsoldan eksik yedek; haftalık kopya full'dan tazelendiği için en son yazılandır
      put('daily-20261204.full.age', 700, 1)
      w.env.db.prepare("UPDATE job_run SET detail = ? WHERE id = 'j1'").run(JSON.stringify({ file: '/data/backups/daily-20261204.full.age', weeklyFile: '/data/backups/weekly-20261204.full.age', monthlyFile: '/data/backups/monthly-20261204.full.age', kind: 'full', filesMissing: 0 }))
      put('daily-20261204.partial.age', 800, 1)
      put('weekly-20261204.full.age', 801, 1)
      put('monthly-20261204.full.age', 802, 1)
      expect(body(await w.ceo('GET', '/setup/backup'))).toMatchObject({ lastBackup: 'daily-20261204.partial.age', lastKind: 'partial', missingFiles: null, problem: null })
      // Aynı adlı yedek iş kaydından SONRA konsoldan yeniden yazıldıysa eski iş kaydının sayısı gösterilmez
      w.env.db.prepare("UPDATE job_run SET detail = ? WHERE id = 'j1'").run(JSON.stringify({ file: '/data/backups/daily-20261204.partial.age', weeklyFile: null, monthlyFile: null, kind: 'partial', filesMissing: 2 }))
      expect(body(await w.ceo('GET', '/setup/backup'))).toMatchObject({ lastKind: 'partial', missingFiles: 2 })
      put('daily-20261204.partial.age', Date.parse('2026-12-04T09:00:00Z') / 1000, 1)
      expect(body(await w.ceo('GET', '/setup/backup'))).toMatchObject({ lastKind: 'partial', missingFiles: null, problem: null })
      for (const t of ['daily-20261204.full', 'daily-20261204.partial', 'weekly-20261204.full', 'monthly-20261204.full']) rmSync(join(bd, `${t}.age`))
      // problem sabit koddur: bilinmeyen/serbest metin sızmaz
      w.env.db.prepare("UPDATE job_run SET detail = ? WHERE id = 'j1'").run(JSON.stringify({ file: '/secret/path/daily-20261203.full.age', reason: 'ENOENT /secret/path', filesMissing: 0 }))
      const leak = await w.ceo('GET', '/setup/backup')
      expect(body(leak)).toMatchObject({ problem: null })
      expect(leak.body).not.toContain('/secret')
    } finally {
      await w.close()
    }
  })

  it('0021 CB-13: test yedeği yalnız veritabanını şifreler ve dosyaların varlığını denetler: eksikte ok:false, code incomplete', async () => {
    const L = layout()
    const w = await workEnv(L.cfg)
    try {
      const sha = 'ab'.repeat(32)
      w.env.db.prepare('INSERT INTO file (id, sha256, name, mime, size, kind, visibility, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)').run('fl1', sha, 'sahte.pdf', 'application/pdf', 3, 'attachment', 'internal', 'ceo', '2026-12-01T00:00:00.000Z')
      w.env.db.exec(`VACUUM INTO '${join(L.data, 'tabtab.db')}'`)
      const miss = body<{ ok: boolean; code: string; bytes: number }>(await w.ceo('POST', '/setup/backup:test', { body: {} }))
      expect(miss).toMatchObject({ ok: false, code: 'incomplete' })
      expect(miss.bytes).toBeGreaterThan(0)
      mkdirSync(join(L.data, 'files', 'ab'), { recursive: true })
      writeFileSync(join(L.data, 'files', 'ab', sha), 'abc')
      expect(body(await w.ceo('POST', '/setup/backup:test', { body: {} }))).toMatchObject({ ok: true, code: 'ok' })
    } finally {
      await w.close()
    }
  })

  it('0021: yedek durumu ve test yedeği yalnız CEO; ajan 403, müşteri görünümünde 404', async () => {
    const L = layout()
    const w = await workEnv(L.cfg)
    try {
      const ag = await w.agent('dev', ['read'])
      expect((await ag.req('GET', '/setup/backup')).statusCode).toBe(403)
      expect((await ag.req('POST', '/setup/backup:test', { body: {} })).statusCode).toBe(403)
      expect((await w.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBe(200)
      expect((await w.ceo('GET', '/setup/backup')).statusCode).toBe(404)
      expect((await w.ceo('POST', '/setup/backup:test', { body: {} })).statusCode).toBe(404)
    } finally {
      await w.close()
    }
  })

  it('test yedeği geçici dizine alır, sonucu verir, dosyayı bırakmaz ve denetler; ajan 403', async () => {
    const L = layout()
    const w = await workEnv(L.cfg)
    try {
      // config.dbFile gerçek bir veritabanı olmalı (VACUUM INTO kaynağı)
      w.env.db.exec(`VACUUM INTO '${join(L.data, 'tabtab.db')}'`)
      const before = readdirSync(tmpdir()).filter((f) => f.startsWith('tabtab-setup-backup-'))
      const t = await w.ceo('POST', '/setup/backup:test', { body: {} })
      expect(t.statusCode, t.body).toBe(200)
      expect(body<{ ok: boolean; bytes: number; code: string }>(t)).toMatchObject({ ok: true, code: 'ok' })
      expect(body<{ bytes: number }>(t).bytes).toBeGreaterThan(0)
      expect(readdirSync(tmpdir()).filter((f) => f.startsWith('tabtab-setup-backup-'))).toEqual(before)
      expect(existsSync(join(L.root, 'backups')) ? readdirSync(join(L.root, 'backups')).filter((f) => f.endsWith('.age')) : []).toEqual([]) // gerçek yedek dizinine dokunmaz
      expect(w.env.auditRows("action = 'testBackup'")).toHaveLength(1)
      const ag = await w.agent('dev', ['read'])
      expect((await ag.req('POST', '/setup/backup:test', { body: {} })).statusCode).toBe(403)
    } finally {
      await w.close()
    }
  })

  it('Penpot adresi doğrulanır ve saklanır; geçersiz adres 422; adım verisiz tamamlanamaz', async () => {
    const L = layout()
    const w = await workEnv(L.cfg)
    try {
      expect(problem(await w.ceo('POST', '/setup/steps/penpot:complete', { body: {} })).code).toBe('step_not_verified')
      for (const bad of ['javascript:alert(1)', 'ftp://x', 'not a url', 'https://u:p@host.example']) {
        const r = await w.ceo('PUT', '/setup/steps/penpot/data', { body: { data: { penpotUrl: bad } } })
        expect([r.statusCode, problem(r).code], bad).toEqual([422, 'validation_failed'])
      }
      const ok = await w.ceo('PUT', '/setup/steps/penpot/data', { body: { data: { penpotUrl: 'https://penpot.example.com' } } })
      expect(ok.statusCode).toBe(200)
      expect(body<{ steps: Array<{ id: string; data: Record<string, string>; verified: boolean }> }>(ok).steps.find((x) => x.id === 'penpot')).toMatchObject({ data: { penpotUrl: 'https://penpot.example.com' }, verified: true })
      expect((await w.ceo('POST', '/setup/steps/penpot:complete', { body: {} })).statusCode).toBe(200)
      // aktarım işaretleri birleşir; bilinmeyen alan şeması reddedilir
      await w.ceo('PUT', '/setup/steps/aktarim/data', { body: { data: { bookstackDry: true } } })
      const m = await w.ceo('PUT', '/setup/steps/aktarim/data', { body: { data: { bookstackRun: true } } })
      expect(body<{ steps: Array<{ id: string; data: Record<string, boolean> }> }>(m).steps.find((x) => x.id === 'aktarim')!.data).toEqual({ bookstackDry: true, bookstackRun: true })
      expect((await w.ceo('PUT', '/setup/steps/aktarim/data', { body: { data: { x: { nested: 1 } } } })).statusCode).toBe(422)
      expect((await w.ceo('PUT', '/setup/steps/bitti/data', { body: { data: { a: 1 } } })).statusCode).toBe(422)
      expect((await w.ceo('POST', '/setup/steps/yok:complete', { body: {} })).statusCode).toBe(404)
    } finally {
      await w.close()
    }
  })

  it('proje varsa proje adımı sihirbaz yapılmasa ve atlanmış olsa bile done sayılır (yüzdeye yansır)', async () => {
    const w = await workEnv(layout().cfg)
    try {
      type S = { percent: number; steps: Array<{ id: string; status: string }> }
      const st = async () => body<S>(await w.ceo('GET', '/setup'))
      const before = await st()
      expect(before.steps.find((x) => x.id === 'proje')?.status).toBe('pending')
      expect((await w.ceo('POST', '/setup/steps/proje:skip', { body: {} })).statusCode).toBe(200)
      expect((await st()).steps.find((x) => x.id === 'proje')?.status).toBe('skipped')
      await w.project('SR')
      const after = await st()
      expect(after.steps.find((x) => x.id === 'proje')?.status).toBe('done')
      expect(after.percent).toBeGreaterThan(before.percent)
    } finally {
      await w.close()
    }
  })

  it('runner adımı yoktur; eski `runner` satırı durum ekranını bozmaz (spec 0029 AC-11)', async () => {
    const w = await workEnv(layout().cfg)
    try {
      w.env.db.prepare("INSERT INTO setup_state (step_id, status, data_json, updated_at, completed_at) VALUES ('runner', 'done', '{}', '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z')").run()
      const res = await w.ceo('GET', '/setup')
      expect(res.statusCode, res.body).toBe(200)
      const s = body<{ importers: { bookstack: boolean; plane: boolean }; steps: Array<{ id: string }> }>(res)
      expect(s.steps.map((x) => x.id)).not.toContain('runner')
      expect(s).not.toHaveProperty('runnerPresent')
      expect(s.importers.bookstack).toBe(true)
      expect(typeof s.importers.plane).toBe('boolean')
      for (const action of ['complete', 'skip']) expect((await w.ceo('POST', `/setup/steps/runner:${action}`, { body: {} })).statusCode).toBe(404)
    } finally {
      await w.close()
    }
  })
})

describe('setup: ajan bağlantı testi (SSE)', () => {
  it('token ilk kullanıldığında `connected` olayı gelir; önceden kullanılmışsa hemen', async () => {
    const w = await workEnv(layout().cfg)
    try {
      const ag = await w.agent('dev', ['read'])
      // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
      const pending = w.env.req('GET', `/setup/agent-test?tokenId=${ag.tokenId}`, { session: w.session })
      setTimeout(() => w.env.db.prepare('UPDATE agent_token SET last_used_at = ? WHERE id = ?').run('2026-11-18T10:00:05.000Z', ag.tokenId), 300)
      const r = await pending
      expect(r.headers['content-type']).toContain('text/event-stream')
      expect(r.body).toContain('event: connected')
      expect(r.body).toContain('2026-11-18T10:00:05.000Z')
      const again = await w.env.req('GET', `/setup/agent-test?tokenId=${ag.tokenId}`, { session: w.session })
      expect(again.body).toContain('event: connected')
      expect((await w.env.req('GET', '/setup/agent-test?tokenId=01J9Z3K8M6Q4W2T7V5X1B0C8DE', { session: w.session })).statusCode).toBe(404)
      expect((await w.env.req('GET', '/setup/agent-test?tokenId=x', { session: w.session })).statusCode).toBe(422)
      expect((await ag.req('GET', `/setup/agent-test?tokenId=${ag.tokenId}`)).statusCode).toBe(403)
    } finally {
      await w.close()
    }
  })
})

describe('setup: mevcut kurulum (yükseltme)', () => {
  it('passkey var ama parolalı süper admin yoksa (eski kurulum): faz pre-admin, admin adımı beklemede ve doğrulanmamış; eski passkey satırı taşınmaz', async () => {
    const w = await workEnv(layout().cfg)
    try {
      w.env.db.exec("UPDATE ceo_user SET password_hash = NULL, username = NULL")
      w.env.db.exec('DELETE FROM setup_state')
      const s = body<{ phase: string; complete: boolean; credentialCount: number; steps: Array<{ id: string; status: string; verified: boolean | null }> }>(await w.ceo('GET', '/setup'))
      expect([s.phase, s.complete, s.credentialCount]).toEqual(['pre-admin', false, 1])
      expect(s.steps[0]).toMatchObject({ id: 'admin', status: 'pending', verified: false })
      expect(s.steps.some((x) => x.id === ('passkey' as string))).toBe(false)
    } finally {
      await w.close()
    }
  })
})
