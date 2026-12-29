import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { declareAuthority, runInContext } from '../../../src/db/async.js'
import { AppError } from '../../../src/http/problem.js'
import { MiscRepo } from '../../../src/misc/repo.js'
import { SpecRepo } from '../../../src/specs/repo.js'
import { WorkRepo } from '../../../src/work/repo.js'
import { body, etagOf, idemKey, recEnv, type Json, type RecEnv } from '../../records/env.js'
import { asSystem } from '../../helpers.js'
import { anchorsSpooled, holdLock, queued, until } from '../testdb.js'

// İş, spec ve onay yarışları (spec-0031 Ek A: Y2, Y4, Y9, Y15, Y16).

let w: RecEnv
let projectId: string
beforeEach(async () => {
  w = await recEnv({ WRITE_LIMIT_PER_MIN: '100000' })
  projectId = (await w.project('SR')).id
})
afterEach(async () => {
  vi.restoreAllMocks()
  await w.close()
})

const count = (sql: string) => (w.env.db.prepare(`SELECT COUNT(*) c FROM ${sql}`).get() as { c: number }).c
const audits = (action: string) => count(`audit_event WHERE action = '${action}' AND result = 'ok'`)
const REVOKE_PASSKEY = "UPDATE webauthn_credential SET revoked_at = '2026-01-01'"
const REVOKE_SESSION = "UPDATE session SET revoked_at = '2026-01-01'"
type Res = Awaited<ReturnType<RecEnv['ceo']>>

/** `n` istek de yazma sırasına girdikten sonra sıra açılır. */
async function together(n: number, send: (i: number) => Promise<Res>): Promise<number[]> {
  await anchorsSpooled(w.env.db)
  const lock = holdLock(w.env.path)
  // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
  const all = Promise.all(Array.from({ length: n }, (_, i) => send(i)))
  await until(() => queued(w.env.adb) === n, 8_000).finally(() => lock.release())
  return (await all).map((r) => r.statusCode).sort((a, b) => a - b)
}

/** Passkey doğrulandıktan sonra, yazma sıradayken `sql` başka bağlantıdan COMMIT olur. */
async function afterVerify(sql: string, send: () => Promise<Res>): Promise<Res> {
  await anchorsSpooled(w.env.db)
  let lock: ReturnType<typeof holdLock> | undefined
  const identity = w.env.services.identity
  const real = identity.verifyBound.bind(identity)
  vi.spyOn(identity, 'verifyBound').mockImplementationOnce(async (input) => {
    const r = await real(input)
    lock = holdLock(w.env.path)
    return r
  })
  // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
  const p = send()
  await until(() => lock !== undefined && queued(w.env.adb) === 1, 4_000)
  lock!.sql(sql)
  lock!.release()
  return await p
}

/** Akışta daha önce COMMIT olmuş ve oturum artık geçersiz. */
const lapsed = <T>(fn: () => Promise<T>): Promise<unknown> =>
  runInContext(null, async () => {
    declareAuthority({ kind: 'recheck', caller: 'ceo', run: async () => { throw new AppError(401, 'unauthenticated', 'Unauthenticated', 'x') } })
    w.env.adb.externalEffect()
    return await fn()
  }).then(() => 'ok', (e: unknown) => (e as AppError).code)

const ceoCtx = () => ({ principal: { kind: 'ceo' as const, sessionId: (w.env.db.prepare('SELECT id_hash id FROM session').get() as { id: string }).id, customerView: false }, requestId: null })
const match = (r: Json) => ({ id: r.id as string, rowVersion: r.rowVersion as number })

async function awaiting(): Promise<{ spec: Json; etag: string }> {
  const { spec } = await w.spec(projectId, 1)
  expect((await w.submit(spec.id)).statusCode).toBe(200)
  return w.getSpec(spec.id)
}

async function envelope(): Promise<{ ap: Json; etag: string }> {
  const r = await w.ceo('POST', '/approvals', { headers: { 'idempotency-key': idemKey() }, body: { projectId, type: 'push', action: 'yayın', impact: 'etki', reversible: true, evidence: [] } })
  expect(r.statusCode, r.body).toBe(201)
  return { ap: body<Json>(r), etag: etagOf(r) }
}

const signBody = async (spec: Json) => ({ versionN: spec.versionN as number, bodyHash: spec.bodyHash as string, ...(await w.signedFor({ subjectType: 'spec', subjectId: spec.id as string, versionN: spec.versionN as number })) })
const decideBody = async (id: string) => ({ decision: 'approved', ...(await w.signedFor({ subjectType: 'approval', subjectId: id, bind: { decision: 'approved' } })) })
const policyBody = async () => ({ mode: 'webauthn', ...(await w.signedFor({ subjectType: 'policy', subjectId: '*:git_tag', bind: { policyMode: 'webauthn' } })) })

describe('satır sürümü, sayaç ve sürüm numarası', () => {
  it("Y2: aynı If-Match ile 10 iş PATCH'i: 1 başarı, sürüm 1 artar", async () => {
    const i = await w.issue(projectId)
    const got = await w.ceo('GET', `/issues/${i.id}`)
    const codes = await together(10, (n) => w.ceoMatch('PATCH', `/issues/${i.id}`, etagOf(got), { title: `ad ${n}` }))
    expect(codes).toEqual([200, ...Array(9).fill(412)])
    expect(body<Json>(await w.ceo('GET', `/issues/${i.id}`)).rowVersion).toBe(i.rowVersion + 1)
  })

  it('satır sürümü tutmayan yazma 409 alır (spec, onay, beklenen)', async () => {
    const { spec } = await w.spec(projectId, 1)
    const { ap } = await envelope()
    const repo = new SpecRepo(w.env.adb)
    await expect(asSystem(() => repo.update(spec.id, {}, '2026-01-01', spec.rowVersion + 1))).rejects.toThrow(expect.objectContaining({ status: 409 }))
    await expect(asSystem(() => repo.updateApproval(ap.id, {}, '2026-01-01', ap.rowVersion + 1))).rejects.toThrow(expect.objectContaining({ status: 409 }))
    const made = await w.ceo('POST', '/expectations', { body: { projectId, title: 'sürüm koşulu', description: 'açıklama' } })
    expect(made.statusCode, made.body).toBe(201)
    const { id } = body<{ id: string }>(made)
    const { version } = w.env.db.prepare('SELECT version FROM expectation WHERE id = ?').get(id) as { version: number }
    await expect(asSystem(() => repo.closeExpectation(id, 'x', '2026-01-01', version + 1))).rejects.toThrow(expect.objectContaining({ status: 409 }))
    await expect(asSystem(() => new MiscRepo(w.env.adb).updateExpectation(id, {}, '2026-01-01', version + 1))).rejects.toThrow(expect.objectContaining({ status: 409 }))
  })

  it('satır sürümü tutmayan görünürlük yazması 409 alır', async () => {
    const { id, rowVersion } = await w.issue(projectId)
    const repo = new MiscRepo(w.env.adb)
    await expect(asSystem(() => repo.setVisibility('issues', id, 'internal', '2026-01-01', rowVersion + 1))).rejects.toMatchObject({ status: 409, code: 'version_conflict' })
  })

  it('satır sürümü tutmayan iş yazması 409 alır', async () => {
    const made = await w.ceo('POST', '/issues', { body: { projectId, title: 'sürüm koşulu' } })
    const { id, rowVersion } = made.json() as { id: string; rowVersion: number }
    const repo = new WorkRepo(w.env.adb)
    await expect(asSystem(async () => repo.update('issue', id, {}, '2026-01-01', rowVersion + 1))).rejects.toMatchObject({ status: 409, code: 'version_conflict' })
  })

  it('satır sürümü tutmayan proje yazması 409 alır', async () => {
    const repo = new WorkRepo(w.env.adb)
    const { version } = w.env.db.prepare('SELECT version FROM project WHERE id = ?').get(projectId) as { version: number }
    await expect(asSystem(() => repo.update('project', projectId, {}, '2026-01-01', version + 1))).rejects.toMatchObject({ status: 409, code: 'version_conflict' })
  })

  it('Y4: paralel açılan 10 iş 10 ayrı, ardışık numara alır', async () => {
    const codes = await together(10, (n) => w.ceo('POST', '/issues', { body: { projectId, title: `iş ${n}` } }))
    expect(codes).toEqual(Array(10).fill(201))
    const nums = (w.env.db.prepare('SELECT sequence s FROM issue ORDER BY sequence').all() as Array<{ s: number }>).map((r) => r.s)
    expect(nums).toEqual(Array.from({ length: 10 }, (_, i) => i + 1))
  })

  it('Y9: 10 yeni spec sürümü: 1 başarı, sürüm numarası çift değil', async () => {
    const { spec, etag } = await awaiting()
    const codes = await together(10, (n) => w.ceoMatch('POST', `/specs/${spec.id}/versions`, etag, { body: `yeni gövde ${n}`, note: 'not' }))
    expect(codes).toEqual([201, ...Array(9).fill(412)])
    expect(count('spec_version')).toBe(2)
  })
})

describe('onay kararı ve imza', () => {
  it('Y15: onay ve ret karışık 10 karar: 1 karar', async () => {
    const { ap, etag } = await envelope()
    const codes = await together(10, (n) => w.ceoMatch('POST', `/approvals/${ap.id}/decide`, etag, n % 2 ? { decision: 'approved' } : { decision: 'rejected', note: 'hayır' }))
    expect(codes).toEqual([200, ...Array(9).fill(412)])
    expect(audits('decideApproval')).toBe(1)
  })

  it('onay kutusundan ret, sırada öne geçen yeni sürümü geri almaz', async () => {
    const { spec, etag } = await awaiting()
    const old = w.env.db.prepare("SELECT id, version rowVersion FROM approval WHERE status = 'pending'").get() as Json
    await anchorsSpooled(w.env.db)
    const lock = holdLock(w.env.path)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const newer = w.ceoMatch('POST', `/specs/${spec.id}/versions`, etag, { body: 'yeni gövde', note: 'not' })
    await until(() => queued(w.env.adb) === 1, 4_000)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const rejection = w.ceoMatch('POST', `/approvals/${old.id}/decide`, `W/"${old.id}:${old.rowVersion}"`, { decision: 'rejected', note: 'hayır' })
    await until(() => queued(w.env.adb) === 2, 4_000).finally(() => lock.release())
    expect((await newer).statusCode).toBe(201)
    expect((await rejection).statusCode).toBe(412)
    expect(w.env.db.prepare('SELECT status, current_version v FROM spec').get()).toEqual({ status: 'awaiting_signature', v: 2 })
    expect(count("approval WHERE status = 'pending' AND version_n = 2")).toBe(1)
    expect(audits('requestSpecChange')).toBe(0)
  })

  it('Y16: 10 imza: 1 imza, 1 denetim kaydı', async () => {
    const { spec, etag } = await awaiting()
    const codes = await together(10, () => w.ceoMatch('POST', `/specs/${spec.id}/sign`, etag, { versionN: 1, bodyHash: spec.bodyHash }))
    expect(codes).toEqual([200, ...Array(9).fill(412)])
    expect(count('signature')).toBe(1)
    expect(audits('signSpec')).toBe(1)
  })

  it('assertion\'lı karar beklerken oturum iptali: karar yok', async () => {
    const { ap, etag } = await envelope()
    const b = await decideBody(ap.id)
    expect((await afterVerify(REVOKE_SESSION, () => w.ceoMatch('POST', `/approvals/${ap.id}/decide`, etag, b))).statusCode).toBe(401)
    expect(count("approval WHERE status = 'pending'")).toBe(1)
    expect(audits('decideApproval')).toBe(0)
  })

  it('assertion\'lı imza beklerken oturum iptali: imza yok', async () => {
    const { spec, etag } = await awaiting()
    const b = await signBody(spec)
    expect((await afterVerify(REVOKE_SESSION, () => w.ceoMatch('POST', `/specs/${spec.id}/sign`, etag, b))).statusCode).toBe(401)
    expect(count('signature')).toBe(0)
  })

  it('imzada kimlik koşulu karar işleminde okunur', async () => {
    const { spec, etag } = await awaiting()
    const b = await signBody(spec)
    expect((await afterVerify(REVOKE_PASSKEY, () => w.ceoMatch('POST', `/specs/${spec.id}/sign`, etag, b))).statusCode).toBe(422)
    expect(count('signature')).toBe(0)
  })

  it('onay kararında kimlik koşulu karar işleminde okunur', async () => {
    const { ap, etag } = await envelope()
    const b = await decideBody(ap.id)
    expect((await afterVerify(REVOKE_PASSKEY, () => w.ceoMatch('POST', `/approvals/${ap.id}/decide`, etag, b))).statusCode).toBe(422)
    expect(audits('decideApproval')).toBe(0)
  })

  it('politika değişikliğinde kimlik koşulu karar işleminde okunur', async () => {
    const b = await policyBody()
    expect((await afterVerify(REVOKE_PASSKEY, () => w.ceo('PUT', '/approval-policies/git_tag', { body: b }))).statusCode).toBe(422)
    expect(count('approval_policy')).toBe(0)
  })

  it('imza politikası karar işleminde okunur', async () => {
    const { spec, etag } = await awaiting()
    await anchorsSpooled(w.env.db)
    const lock = holdLock(w.env.path)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const p = w.ceoMatch('POST', `/specs/${spec.id}/sign`, etag, { versionN: 1, bodyHash: spec.bodyHash })
    await until(() => queued(w.env.adb) === 1, 4_000)
    lock.sql("INSERT INTO approval_policy (scope, kind, mode, updated_at, updated_by) VALUES ('*', 'spec_sign', 'webauthn', '2026-01-01', 'ceo')")
    lock.release()
    expect((await p).statusCode).toBe(403)
    expect(count('signature')).toBe(0)
  })

  it('karar işlemleri, akışta önceki COMMIT olsa da yetkiyi yeniden okur', async () => {
    const { spec } = await awaiting()
    const { ap } = await envelope()
    const { specs, approvals, policies } = w.env.services
    const c = ceoCtx()
    const pending = w.env.db.prepare('SELECT id, version rowVersion FROM approval WHERE id = ?').get(ap.id) as Json
    expect(await lapsed(() => specs.sign(c, spec.id, match(spec), { versionN: 1, bodyHash: spec.bodyHash }))).toBe('unauthenticated')
    expect(await lapsed(() => specs.requestChange(c, spec.id, { reason: 'neden' }, match(spec)))).toBe('unauthenticated')
    expect(await lapsed(() => approvals.decide(c, ap.id, { decision: 'approved' }, match(pending)))).toBe('unauthenticated')
    expect(await lapsed(() => policies.set(c, 'git_tag', { mode: 'webauthn' }))).toBe('unauthenticated')
    expect([count('signature'), audits('requestSpecChange'), audits('decideApproval'), count('approval_policy')]).toEqual([0, 0, 0, 0])
  })
})
