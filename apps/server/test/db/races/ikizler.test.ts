import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectivePolicyModeAsync } from '../../../src/approvals/policy.js'
import type { WriteCtx } from '../../../src/core/tx.js'
import { SignRegistry } from '../../../src/auth/sign.js'
import { Scope } from '../../../src/core/scope.js'
import { asAsync, runInContext, type SqliteAsyncDb } from '../../../src/db/async.js'
import type { Db } from '../../../src/db/connection.js'
import { FileStore } from '../../../src/files/store.js'
import { AppError } from '../../../src/http/problem.js'
import { mapDecisionAsync, mapQuestionAsync } from '../../../src/questions/mappers.js'
import { QuestionRepo, type DecisionRow, type QuestionRow } from '../../../src/questions/repo.js'
import { loadAggAsync } from '../../../src/specs/model.js'
import { SpecRepo, type SpecRow } from '../../../src/specs/repo.js'
import { guardProjectWrite, guardProjectWriteAsync, mustProject, mustProjectAsync } from '../../../src/work/common.js'
import { namedScope, namedScopeAsync } from '../../../src/work/named-scope.js'
import { WorkRepo } from '../../../src/work/repo.js'
import { loadWorld, loadWorldAsync, nodeOf } from '../../../src/work/world.js'
import type { IssueRow } from '../../../src/work/rows.js'
import { body, recEnv, type Project, type RecEnv } from '../../records/env.js'
import { holdLock, queued, SYSTEM_TEST, tempDb, until } from '../testdb.js'

// spec-0031 T1d-2: `releaseAsync` (Y11, Ek E) ve öteki async ikizlerin senkron biçimle eşitliği.

const asSystem = <T>(fn: () => Promise<T>): Promise<T> => runInContext(SYSTEM_TEST, fn)

describe('FileStore.releaseAsync (Y11)', () => {
  const SHA = 'a'.repeat(64)
  let db: Db
  let adb: SqliteAsyncDb
  let path: string
  let dir: string
  let store: FileStore
  let cleanup: () => void
  let errors: unknown[]

  const isUsed = async (sha: string) => (await adb.get('SELECT 1 FROM used WHERE sha = ?', [sha])) !== undefined
  const onError = (e: unknown) => void errors.push(e)
  const release = (over: Parameters<FileStore['releaseAsync']>[2] = {}) => asSystem(() => store.releaseAsync(adb, SHA, { created: true, isUsed, onError, ...over }))
  /** Bu çağıranın yarattığı bayt: tut ve yaz. */
  const create = async () => {
    store.hold(SHA)
    expect(await store.put(SHA, Buffer.from('x'))).toEqual({ created: true })
  }

  beforeEach(() => {
    ;({ db, adb, path, cleanup } = tempDb())
    db.exec('CREATE TABLE used (sha TEXT)')
    dir = mkdtempSync(join(tmpdir(), 'tabtab-files-'))
    store = new FileStore(dir)
    errors = []
  })
  afterEach(() => {
    vi.useRealTimers()
    cleanup()
    rmSync(dir, { recursive: true, force: true })
  })

  it('kullanılmayan, bu çağıranın yarattığı bayt silinir; kullanılan durur', async () => {
    await create()
    await release()
    expect([store.has(SHA), store.heldCount(), errors]).toEqual([false, 0, []])
    await create()
    db.prepare('INSERT INTO used (sha) VALUES (?)').run(SHA)
    await release()
    expect([store.has(SHA), store.heldCount(), errors]).toEqual([true, 0, []])
  })

  it('yaratmayan çağıran silmez', async () => {
    await create()
    await release({ created: false })
    expect([store.has(SHA), store.heldCount()]).toEqual([true, 0])
  })

  it('sırada beklerken başka çağıran baytı tutarsa bayt durur', async () => {
    await create()
    const lock = holdLock(path)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const p = release()
    await until(() => queued(adb) === 1)
    store.hold(SHA)
    lock.release()
    await p
    expect([store.has(SHA), store.heldCount(), errors]).toEqual([true, 1, []])
  })

  it('`isUsed` beklenirken gelen `hold` baytı korur', async () => {
    await create()
    await release({ isUsed: async (s) => { const used = await isUsed(s); store.hold(s); return used } })
    expect([store.has(SHA), errors]).toEqual([true, []])
  })

  it('sırada beklerken satır işlenip tutma bırakılırsa bayt durur (işlem içinde yeniden bakılır)', async () => {
    await create()
    const lock = holdLock(path)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const p = release()
    await until(() => queued(adb) === 1)
    store.hold(SHA)
    lock.sql('INSERT INTO used (sha) VALUES (?)', SHA)
    store.release(SHA)
    lock.release()
    await p
    expect([store.has(SHA), store.heldCount(), errors]).toEqual([true, 0, []])
  })

  it('aynı özetin iki eşzamanlı bırakılışı: son bırakan karar verir, sayaç sıfırlanır', async () => {
    await create()
    store.hold(SHA)
    await Promise.all([release(), release()])
    expect([store.has(SHA), store.heldCount(), errors]).toEqual([false, 0, []])
    await create()
    store.hold(SHA)
    await Promise.all([release(), release({ created: false })])
    expect([store.has(SHA), store.heldCount()]).toEqual([true, 0]) // sahipsiz bayt: kabul
  })

  it('artık kalmış bir tutma silmeyi engeller', async () => {
    store.hold(SHA)
    await create()
    await release()
    expect([store.has(SHA), store.heldCount()]).toEqual([true, 1])
  })

  it('sıra süresi 60 sn; dolarsa sayaç düşer, bayt durur, onError yazılır, hata fırlamaz', async () => {
    await create()
    const lock = holdLock(path)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let done = false
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const p = release().then(() => { done = true })
    await vi.advanceTimersByTimeAsync(59_000)
    expect([done, store.heldCount()]).toEqual([false, 0])
    await vi.advanceTimersByTimeAsync(2_000)
    await p
    lock.release()
    expect([store.has(SHA), errors.map((e) => (e as AppError).code)]).toEqual([true, ['write_busy']])
  })

  it('`isUsed` ve `onError` hata verse de fırlatmaz, bayt durur', async () => {
    await create()
    await release({ isUsed: async () => { throw new Error('okunamadı') } })
    expect([store.has(SHA), store.heldCount(), errors.map(String)]).toEqual([true, 0, ['Error: okunamadı']])
    store.hold(SHA)
    await expect(release({ isUsed: async () => { throw new Error('a') }, onError: () => { throw new Error('b') } })).resolves.toBeUndefined()
    expect(store.has(SHA)).toBe(true)
  })

  it('`isUsed` sorgu hatasını yutsa da bayt durur', async () => {
    await create()
    await release({ isUsed: async () => { await adb.get('SELECT * FROM yok').catch(() => undefined); return false } })
    expect([store.has(SHA), errors.length]).toEqual([true, 1])
  })

  it('`isUsed` veritabanı dışında bir şey beklerse işlem geri alınır ve sonradan da silinmez', async () => {
    await create()
    let resumed = false
    await release({ isUsed: async () => { await new Promise((r) => setImmediate(r)); resumed = true; return false } })
    await until(() => resumed)
    await new Promise((r) => setTimeout(r, 20))
    expect([store.has(SHA), errors.length]).toEqual([true, 1])
  })

  it('açık işlem içinden çağrılırsa silmez (COMMIT edilmemiş görünüm)', async () => {
    db.prepare('INSERT INTO used (sha) VALUES (?)').run(SHA)
    await create()
    await asSystem(() =>
      adb.tx(async () => {
        await adb.run('DELETE FROM used')
        await store.releaseAsync(adb, SHA, { created: true, isUsed, onError })
      }),
    )
    expect([store.has(SHA), store.heldCount(), errors.length]).toEqual([true, 0, 1])
  })

  it('yetkisiz akışta silmez, fırlatmaz', async () => {
    await create()
    await store.releaseAsync(adb, SHA, { created: true, isUsed, onError })
    expect([store.has(SHA), store.heldCount(), errors.length]).toEqual([true, 0, 1])
  })

  it('senkron `release` değişmedi', async () => {
    await create()
    store.release(SHA, { created: true })
    expect(existsSync(store.path(SHA))).toBe(false)
  })
})

describe('SignRegistry.resolve', () => {
  const req = { subjectType: 'x', subjectId: '1' }

  it('bilinmeyen konu 404; işleyicinin hatası aynen çıkar; senkron ve async işleyici çözülür', async () => {
    const sign = new SignRegistry()
    await expect(sign.resolve(req)).rejects.toMatchObject({ status: 404, code: 'not_found' })
    const boom = new AppError(409, 'rule_violation', 'x', 'y')
    sign.register('x', () => { throw boom })
    await expect(sign.resolve(req)).rejects.toBe(boom)
    const subject = { subjectId: '1', challenge: () => new Uint8Array() }
    sign.register('x', () => subject)
    await expect(sign.resolve(req)).resolves.toBe(subject)
    sign.register('x', async () => subject)
    await expect(sign.resolve(req)).resolves.toBe(subject)
  })
})

describe('async ikizler senkron biçimle aynı sonucu verir', () => {
  let w: RecEnv
  let p: Project
  let specId: string
  let issueId: string
  let repo: WorkRepo
  const ceo = { kind: 'ceo' } as const
  const ctx: WriteCtx = { principal: ceo, requestId: null }
  const outsider = { kind: 'agent', agentId: 'x', tokenId: 't', scopes: ['read'], projects: [] as string[] } as const
  const input = () => ({ projectId: p.id, type: 'push' as const, action: 'main dalına push', impact: 'etki', reversible: false, evidence: ['test yeşil'], specId })
  /** Kimlik ve sıra numarası dışında her şey eşit olmalı. */
  const bare = (o: object, ...ids: string[]) => ids.reduce((s, id) => s.replaceAll(id, '#'), JSON.stringify(o))
  const counts = () => ['approval', 'notification', 'audit_event'].map((t) => w.count(t))

  beforeAll(async () => {
    w = await recEnv()
    repo = new WorkRepo(w.env.db)
    p = await w.project()
    specId = (await w.spec(p.id)).spec.id as string
    const parent = await w.issue(p.id)
    issueId = (await w.issue(p.id, { parentId: parent.id })).id
    await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'açık soru', options: [{ label: 'a', pros: 'x', cons: 'y' }, { label: 'b', pros: 'x', cons: 'y' }] } })
  })
  afterAll(() => w.close())

  it('mustProject, guardProjectWrite, namedScope', async () => {
    const a = asAsync(repo)
    const scope = Scope.of(ceo)
    expect(await mustProjectAsync(a, scope, 'SR')).toEqual(mustProject(repo, scope, 'SR'))
    expect(() => mustProject(repo, scope, 'YOK')).toThrow(AppError)
    await expect(mustProjectAsync(a, scope, 'YOK')).rejects.toMatchObject({ code: 'not_found' })
    for (const refs of [undefined, ['SR'], ['SR', 'YOK']]) {
      expect(await namedScopeAsync(a, ceo, refs)).toEqual(namedScope(repo, ceo, refs))
      expect(await namedScopeAsync(a, outsider, refs)).toEqual(namedScope(repo, outsider, refs))
    }
    const row = mustProject(repo, scope, 'SR')
    const archived = { ...row, archived_at: '2026-01-01T00:00:00.000Z' }
    for (const target of [null, p.id, { project_id: p.id }, row]) {
      expect(() => guardProjectWrite(repo, target)).not.toThrow()
      await expect(guardProjectWriteAsync(a, target)).resolves.toBeUndefined()
    }
    expect(() => guardProjectWrite(repo, archived)).toThrow(AppError)
    await expect(guardProjectWriteAsync(a, archived)).rejects.toThrow(AppError)
    w.env.db.prepare('UPDATE project SET archived_at = ? WHERE id = ?').run(archived.archived_at, p.id)
    try {
      for (const target of [p.id, { project_id: p.id }]) await expect(guardProjectWriteAsync(a, target)).rejects.toMatchObject({ status: 409 })
      await expect(mustProjectAsync(a, scope, 'SR')).rejects.toMatchObject({ status: 409 })
      expect((await mustProjectAsync(a, scope, 'SR', { allowArchived: true })).id).toBe(p.id)
    } finally {
      w.env.db.prepare('UPDATE project SET archived_at = NULL WHERE id = ?').run(p.id)
    }
  })

  it('loadWorld, loadAgg, effectivePolicyMode', async () => {
    const first = nodeOf(w.env.db.prepare('SELECT * FROM issue WHERE id = ?').get(issueId) as IssueRow)
    for (const opts of [{}, { extraImplementing: [specId] }]) {
      const sync = loadWorld(repo, first, opts)
      expect(await loadWorldAsync(asAsync(repo), first, opts)).toEqual(sync)
    }
    expect(loadWorld(repo, first, { extraImplementing: [specId] }).specs).toHaveLength(1)

    const specs = new SpecRepo(w.env.db)
    const row = (await specs.rawSpec(specId)) as SpecRow
    const agg = await loadAggAsync(asAsync(specs), row)
    expect([agg.row, agg.ver.n, agg.ver.spec_id, agg.sigs, agg.active]).toEqual([row, row.current_version, specId, [], null])

    const policy = () => asSystem(() => effectivePolicyModeAsync(w.env.adb, p.id, 'git_push'))
    expect(await policy()).toEqual({ mode: 'session', source: 'default' })
    w.env.db.prepare("INSERT INTO approval_policy (scope, kind, mode, updated_at, updated_by) VALUES (?, 'git_push', 'webauthn', '2026-01-01', 'ceo')").run(p.id)
    try {
      expect(await policy()).toEqual({ mode: 'webauthn', source: 'project' })
      expect((await policy()).source).toBe('project')
    } finally {
      w.env.db.exec('DELETE FROM approval_policy')
    }
  })

  it('mapQuestion ve mapDecision', async () => {
    const questions = new QuestionRepo(w.env.db)
    const rows = w.env.db.prepare('SELECT * FROM question ORDER BY key').all() as QuestionRow[]
    expect(rows).toHaveLength(2)
    const opts = [{ label: 'SQLite', pros: 'basit', cons: 'tek yazıcı' }, { label: 'PostgreSQL', pros: 'ölçek', cons: 'işletme' }]
    const answered = { key: 'SR-S1', title: 'Hangi veritabanı?', status: 'converted', rowVersion: 3, body: 'Bağlam', options: opts, answer: { comment: 'tamam', by: 'ceo' }, answerSeq: 1, comments: [], draft: null }
    const open = { key: 'SR-S2', title: 'açık soru', status: 'open', rowVersion: 1, options: [{ label: 'a', pros: 'x', cons: 'y' }, { label: 'b', pros: 'x', cons: 'y' }], answer: null, decisionId: null, comments: [], draft: null }
    const decision = { key: 'SR-D1', status: 'accepted', kind: 'karar', context: 'Bağlam', options: [{ label: 'SQLite', summary: 'Artı: basit. Eksi: tek yazıcı.' }, { label: 'PostgreSQL', summary: 'Artı: ölçek. Eksi: işletme.' }], criteria: ['Artı · SQLite: basit', 'Eksi · SQLite: tek yazıcı', 'Artı · PostgreSQL: ölçek', 'Eksi · PostgreSQL: işletme'], rationale: 'tamam', sourceQuestionKey: 'SR-S1', comments: [] }
    for (const scope of [Scope.of(ceo), Scope.of(outsider)]) {
      const [first, second] = [await mapQuestionAsync(asAsync(questions), asAsync(repo), scope, rows[0]!), await mapQuestionAsync(asAsync(questions), asAsync(repo), scope, rows[1]!)]
      expect(first).toMatchObject(answered)
      expect(second).toMatchObject(open)
      const d = w.env.db.prepare('SELECT * FROM decision').get() as DecisionRow
      const mapped = await mapDecisionAsync(asAsync(questions), asAsync(repo), scope, d)
      expect(mapped).toMatchObject(decision)
      expect([first.decisionId, mapped.sourceQuestionId, mapped.chosenOptionId]).toEqual([d.id, rows[0]!.id, mapped.options[0]!.id])
    }
  })

  it('createAsync, create ile aynı satır, bildirim ve denetim izini yazar', async () => {
    const { approvals } = w.env.services
    const trace = (id: string) => ({
      notification: w.env.db.prepare('SELECT title, meta, to_path, project_id, badge, visibility FROM notification WHERE record_id = ?').all(id),
      audit: w.env.db.prepare('SELECT action, record_type, before, after, summary FROM audit_event WHERE record_id = ?').all(id),
    })
    const a = await asSystem(() => approvals.createAsync(ctx, input()))
    let inExtra: string | undefined
    const b = await asSystem(() => approvals.createAsync(ctx, input(), async (_tx, row) => { inExtra = row.id }))
    const [ra, rb] = [a.value.row, b.value.row]
    expect(inExtra).toBe(rb.id)
    expect(bare(b.value, rb.id, rb.key)).toBe(bare(a.value, ra.id, ra.key))
    expect(bare(trace(rb.id), rb.id, rb.key)).toBe(bare(trace(ra.id), ra.id, ra.key))
    expect(trace(rb.id).notification).toHaveLength(1)
    expect(b.auditId).toBe((w.env.db.prepare('SELECT id FROM audit_event WHERE record_id = ?').get(rb.id) as { id: string }).id)
    expect(body(await w.ceo('GET', `/approvals/${rb.id}`)).key).toBe(rb.key)
  })

  it('createAsync: `extra` düşerse onay, bildirim, denetim ve sayaç geri alınır', async () => {
    const before = counts()
    const counter = () => w.env.db.prepare("SELECT * FROM project_counter WHERE kind = 'approval'").all()
    const n = counter()
    await expect(
      asSystem(() =>
        w.env.services.approvals.createAsync(ctx, input(), async (tx, row) => {
          await w.env.adb.run("UPDATE approval SET note_that_does_not_exist = 1 WHERE id = ?", [row.id])
          await tx.audit({ action: 'requestApproval', recordType: 'approval', recordId: row.id, summary: 'x' })
        }),
      ),
    ).rejects.toThrow()
    expect([counts(), counter()]).toEqual([before, n])
  })

  it('GET /counters aynı sayıları verir', async () => {
    const r = await w.ceo('GET', '/counters?project=SR')
    expect(r.statusCode, r.body).toBe(200)
    expect(r.json()).toEqual({ questions: 1, approvals: 2, expectations: 0, notifications: 4 })
  })
})
