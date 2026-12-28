import { afterEach, describe, expect, it, vi } from 'vitest'
import { FileStore } from '../../src/files/store.js'
import { b3Env, body, PNG, type B3Env } from '../b3/env.js'
import { gitEnv, type GitEnv } from '../git/helpers.js'
import { asSystem } from '../helpers.js'
import { etagOf, idemKey, workEnv, type WorkEnv } from '../work/env.js'

// spec-0018 QA tur 1 (sunucu): bekleme noktasından sonra yazan yollar arşivi yeniden denetler; kayıt yok, 409 project_archived.

const AT = '2026-12-01T00:00:00.000Z'
const archiveDb = (w: { env: { db: import('better-sqlite3').Database } }, id: string) => w.env.db.prepare('UPDATE project SET archived_at = ? WHERE id = ?').run(AT, id)
const rv = (r: { statusCode: number; body: string }) => ({ status: r.statusCode, ...(r.body ? { code: (JSON.parse(r.body) as { code?: string; subcode?: string }).code, subcode: (JSON.parse(r.body) as { subcode?: string }).subcode } : {}) })

describe('dosya: bayt yazımı sırasında arşivleme', () => {
  let w: B3Env
  afterEach(async () => {
    vi.restoreAllMocks()
    await w?.close()
  })
  const racePut = (projectId: string) => {
    const orig = FileStore.prototype.put
    vi.spyOn(FileStore.prototype, 'put').mockImplementation(async function (this: FileStore, sha: string, data: Buffer) {
      await orig.call(this, sha, data)
      archiveDb(w, projectId)
    })
  }
  const count = (sql: string) => (w.env.db.prepare(sql).get() as { c: number }).c

  it('upload: put sonrası arşivlenen proje 409, file/audit satırı yok', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    racePut(p.id)
    const r = await w.upload('/files', { name: 'a.png', data: PNG }, { projectId: p.id })
    expect(rv(r)).toMatchObject({ status: 409, code: 'rule_violation', subcode: 'project_archived' })
    expect(count('SELECT COUNT(*) c FROM file')).toBe(0)
    expect(w.env.auditRows("action = 'uploadFile' AND summary LIKE 'Dosya y%'")).toHaveLength(0) // reddedildi satırı serbest
  })

  it('setLogo: put sonrası arşivlenen proje 409, logo_sha değişmez, file satırı yok', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    racePut(p.id)
    const r = await w.upload(`/projects/${p.id}/logo`, { name: 'l.png', data: PNG })
    expect(rv(r)).toMatchObject({ status: 409, code: 'rule_violation', subcode: 'project_archived' })
    expect(count('SELECT COUNT(*) c FROM file')).toBe(0)
    expect(w.env.db.prepare('SELECT logo_sha FROM project WHERE id = ?').get(p.id)).toEqual({ logo_sha: null })
  })

  it('ingest: put sonrası arşivlenen proje 409, file satırı yok', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    racePut(p.id)
    const svc = (w.env as unknown as { services: { files?: { ingest(i: unknown): Promise<unknown> } } }).services.files
    expect(svc, 'ingest servisine erişim').toBeDefined()
    await expect(asSystem(() => svc!.ingest({ data: PNG, name: 'a.png', project: p.id, createdBy: 'import' }))).rejects.toMatchObject({ status: 409 })
    expect(count('SELECT COUNT(*) c FROM file')).toBe(0)
  })
})

describe('git: onaydan sonra arşivlenen proje eylemi yürütülmez', () => {
  let w: GitEnv
  afterEach(async () => w?.close())
  async function setup() {
    w = await gitEnv()
    const p = await w.project('SR')
    expect((await w.ceo('PUT', `/projects/${p.id}/git`, { body: { repoPath: w.repo('sr', ['ilk']) } })).statusCode).toBe(200)
    const ag = await w.agent('devops', ['read', 'write:approvals'])
    const { approvalId, actionId } = body(await ag.req('POST', `/projects/${p.id}/git/actions`, { body: { kind: 'push', branch: 'main' }, headers: { 'idempotency-key': idemKey() } }))
    const decide = async () => {
      const s = await w.signedFor({ subjectType: 'approval', subjectId: approvalId, bind: { decision: 'approved' } })
      return w.ceoMatch('POST', `/approvals/${approvalId}/decide`, etagOf(await w.ceo('GET', `/approvals/${approvalId}`)), { decision: 'approved', ...s })
    }
    const action = () => w.env.db.prepare('SELECT status, result FROM git_action WHERE id = ?').get(actionId)
    return { p, decide, action, approvalId }
  }

  it('onay ile yürütme arasında arşivlenirse: yürütücü çağrılmaz, eylem failed/project_archived, denetim yazılır; arşivden çıkınca kendiliğinden yürümez', async () => {
    const { p, decide, action } = await setup()
    // Onay satırı yazıldığı işlemde proje arşivlenir (karar ile yürütme arasındaki yarışı taklit eder).
    w.env.db.exec(`CREATE TRIGGER race AFTER UPDATE OF status ON approval WHEN NEW.status = 'approved' BEGIN UPDATE project SET archived_at = '${AT}' WHERE id = NEW.project_id; END`)
    const r = await decide()
    expect(r.statusCode, r.body).toBe(200)
    expect(w.exec.calls).toHaveLength(0)
    expect(action()).toEqual({ status: 'failed', result: 'project_archived' })
    expect(w.env.auditRows("action = 'executeGitAction'")).toHaveLength(1)
    w.env.db.exec('DROP TRIGGER race')
    w.env.db.prepare('UPDATE project SET archived_at = NULL WHERE id = ?').run(p.id)
    await w.ceo('GET', `/projects/${p.id}/git/actions`)
    expect(w.exec.calls).toHaveLength(0)
    expect(action()).toEqual({ status: 'failed', result: 'project_archived' })
  })

  it('yürütücü çalışırken arşivlenirse: gerçek sonuç kayda yazılır (succeeded) ve denetim archivedDuringRun taşır', async () => {
    const { p, decide, action } = await setup()
    const run = w.exec.run.bind(w.exec)
    w.exec.run = async (a) => {
      archiveDb(w, p.id)
      return run(a)
    }
    expect((await decide()).statusCode).toBe(200)
    expect(w.exec.calls).toHaveLength(1)
    expect(action()).toMatchObject({ status: 'succeeded' })
    const rows = w.env.auditRows("action = 'executeGitAction'") as Array<{ payload?: string }>
    expect(JSON.stringify(rows)).toContain('archivedDuringRun')
  })
})

describe('ilişki: yalnız hedef arşivli projede', () => {
  let w: WorkEnv
  afterEach(async () => w?.close())
  it('addRelation hedef arşivliyse 409 project_archived, ilişki satırı yok', async () => {
    w = await workEnv()
    const a = await w.project('AA')
    const b = await w.project('BB')
    const ia = await w.issue(a.id)
    const ib = await w.issue(b.id)
    archiveDb(w, b.id)
    const r = await w.ceo('POST', `/issues/${ia.id}/relations`, { body: { type: 'relates', targetId: ib.id } })
    expect(rv(r)).toMatchObject({ status: 409, code: 'rule_violation', subcode: 'project_archived' })
    expect(w.env.db.prepare('SELECT COUNT(*) c FROM issue_relation').get()).toEqual({ c: 0 })
  })
})

describe('git eşitleme: okuma sırasında arşivleme', () => {
  let w: GitEnv
  afterEach(async () => {
    vi.restoreAllMocks()
    await w?.close()
  })
  const conn = (id: string) => w.env.db.prepare('SELECT last_sync_at, last_error, version FROM git_connection WHERE project_id = ?').get(id)
  const commits = () => (w.env.db.prepare('SELECT COUNT(*) c FROM git_commit').get() as { c: number }).c
  async function setup() {
    w = await gitEnv()
    const p = await w.project('SR')
    const i = await w.issue(p.id, { title: 'Giriş' })
    const repo = w.repo('sr', [`[${i.key}] giriş`])
    expect((await w.ceo('PUT', `/projects/${p.id}/git`, { body: { repoPath: repo } })).statusCode).toBeLessThan(300)
    // `reader` GitDeps içinde; sunucu servisinin özel alanına yalnız test erişir.
    const reader = (w.env.services.git as unknown as { git: { reader: { log: (...a: unknown[]) => Promise<unknown> } } }).git.reader
    return { p, reader }
  }
  const archivingAfterLog = (reader: { log: (...a: unknown[]) => Promise<unknown> }, id: string, fail = false) => {
    const orig = reader.log.bind(reader)
    vi.spyOn(reader, 'log').mockImplementation(async (...a: unknown[]) => {
      const r = await orig(...a)
      archiveDb(w, id)
      if (fail) throw new Error('okuma hatası')
      return r
    })
  }

  it('reader.log sonrası arşivlenirse syncProject 409 project_archived; commit ve bağlantı satırı yazılmaz', async () => {
    const { p, reader } = await setup()
    const before = conn(p.id)
    archivingAfterLog(reader, p.id)
    await expect(asSystem(() => w.env.services.git.syncProject(p.id))).rejects.toMatchObject({ status: 409, extra: { subcode: 'project_archived' } })
    expect(commits()).toBe(0)
    expect(conn(p.id)).toEqual(before)
  })

  it('okuma hatası ile birlikte arşivlenirse yine project_archived; git_read_failed ve last_error yazılmaz', async () => {
    const { p, reader } = await setup()
    const before = conn(p.id)
    archivingAfterLog(reader, p.id, true)
    await expect(asSystem(() => w.env.services.git.syncProject(p.id))).rejects.toMatchObject({ status: 409, extra: { subcode: 'project_archived' } })
    expect(conn(p.id)).toEqual(before)
  })

  it('yoklama sırasında arşivlenen proje hata değil atlama sayılır (failed 0, skipped); etkin projede aynı yol commit yazar', async () => {
    const { p, reader } = await setup()
    // pozitif kontrol: arşivlenmeden yoklama commit yazar
    const live = await asSystem(() => w.env.services.git.pollAll())
    expect(live).toMatchObject({ ok: 1, failed: 0 })
    expect(commits()).toBeGreaterThan(0)
    const n = commits()
    archivingAfterLog(reader, p.id, true)
    w.env.db.prepare('UPDATE project SET archived_at = NULL WHERE id = ?').run(p.id)
    const r = await asSystem(() => w.env.services.git.pollAll())
    expect(r).toMatchObject({ ok: 0, failed: 0, skipped: [{ projectId: p.id, result: 'skipped:project_archived' }] })
    expect(commits()).toBe(n)
  })
})
