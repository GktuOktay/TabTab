import { afterEach, describe, expect, it } from 'vitest'
import { Scope } from '../../src/core/scope.js'
import { WorkRepo } from '../../src/work/repo.js'
import { ALL_SCOPES, call, mcpEnv, type McpEnv } from '../mcp/env.js'
import { body, etagOf, problem, type Issue } from '../work/env.js'

// spec-0046 AC-7, AC-8: imza kaynağı spec'in projesinden okunur; kural API'de ve veritabanı tetikleyicilerinde aynıdır.
let m: McpEnv
afterEach(async () => m?.close())

type Source = 'tabtab' | 'git'
let linkNo = 0

async function setup() {
  m = await mcpEnv()
  const gitP = await m.project('GT')
  const tabP = await m.project('TT')
  setSource(gitP.id, 'git')
  return { gitP, tabP }
}
// Ayarı değiştiren uç sonraki pakettedir: sütun doğrudan yazılır.
const setSource = (projectId: string, source: Source): void => void m.env.db.prepare('UPDATE project SET spec_signature_source = ? WHERE id = ?').run(source, projectId)
const newSpec = async (projectId: string) => (await m.spec(projectId, 1)).spec as { id: string; key: string }
const link = (specId: string, issueId: string): void => void m.env.db.prepare("INSERT INTO record_link (id, from_type, from_id, to_type, to_id, kind, created_by, created_at) VALUES (?, 'spec', ?, 'issue', ?, 'implements', 'ceo', 'x')").run(`lnk-${++linkNo}`, specId, issueId)
const row = (id: string) => m.env.db.prepare('SELECT * FROM issue WHERE id = ?').get(id) as Record<string, string | number | null>
const blockOf = (id: string) => ({ status: row(id).status, by: row(id).blocked_by_spec_id, prev: row(id).blocked_prev_status })

/** İşi yalnız istenen bağ türüyle spec'e bağlar (API'nin `specRef`'i iki bağı birden yazar). */
async function bound(projectId: string, specId: string, kind: 'spec_ref' | 'implements'): Promise<Issue> {
  const issue = await m.issue(projectId)
  if (kind === 'implements') link(specId, issue.id)
  else m.env.db.prepare('UPDATE issue SET spec_ref = ? WHERE id = ?').run(specId, issue.id)
  return issue
}

async function move(issueId: string, status: string) {
  const cur = await m.ceo('GET', `/issues/${issueId}`)
  return m.ceoMatch('POST', `/issues/${issueId}:move`, etagOf(cur), { status })
}
const dbMove = (issueId: string, status: string) => () => void m.env.db.prepare('UPDATE issue SET status = ? WHERE id = ?').run(status, issueId)
/** Doğrudan ekleme: var olan bir satırın kopyası, `todo` olarak; `implements` bağı ekleme anında hazırdır. */
function dbInsert(templateId: string, specId: string, kind: 'spec_ref' | 'implements'): () => void {
  const n = ++linkNo
  const r = { ...row(templateId), id: `direct-${n}`, key: `DB-${n}`, sequence: 1000 + n, status: 'todo', spec_ref: kind === 'spec_ref' ? specId : null }
  if (kind === 'implements') link(specId, r.id)
  const cols = Object.keys(r)
  return () => void m.env.db.prepare(`INSERT INTO issue (${cols.join(', ')}) VALUES (${cols.map((c) => `@${c}`).join(', ')})`).run(r)
}
const claim = async (issueKey: string) => call(await m.client((await m.agent(`dev-${++linkNo}`, ALL_SCOPES)).token), 'claim_issue', { issue: issueKey })
async function reject(specId: string): Promise<void> {
  const { etag } = await m.getSpec(specId)
  const r = await m.ceoMatch('POST', `/specs/${specId}:reject`, etag, { reason: 'vazgeçildi', confirm: true })
  expect(r.statusCode, r.body).toBe(200)
}
const revise = async (specId: string) => {
  const { etag } = await m.getSpec(specId)
  return m.ceoMatch('POST', `/specs/${specId}/versions`, etag, { body: 'Yeni gövde', note: 'v2' })
}
/** Güncel sürüme oturum imzası satırı yazar. */
function signRow(specId: string): void {
  const n = ++linkNo
  m.env.db.prepare("INSERT INTO webauthn_credential (id, public_key, sign_count, label, created_at) VALUES ('session', x'', 0, 'x', 'x') ON CONFLICT (id) DO NOTHING").run()
  m.env.db
    .prepare(`INSERT INTO signature (id, spec_id, version_n, body_hash, credential_id, authenticator_data, client_data_json, sig, nonce, rp_id, origin, at, method, proof_kind)
      SELECT ?, s.id, s.current_version, v.body_hash, 'session', x'', x'', x'00', ?, 'localhost', 'http://localhost', 'x', 'passkey', 'session'
      FROM spec s JOIN spec_version v ON v.spec_id = s.id AND v.n = s.current_version WHERE s.id = ?`)
    .run(`sg-${n}`, `nonce-${n}`, specId)
}
const refused = (r: { statusCode: number; json(): unknown; body: string }) => expect((r.json() as { subcode?: string }).subcode, r.body).toBe('spec_unsigned')

describe('spec-0046 AC-7: git projesinin spec\'i', () => {
  it.each(['spec_ref', 'implements'] as const)('%s bağı: iş elle, sahiplenmeyle ve doğrudan yazımla başlar', async (kind) => {
    const { gitP } = await setup()
    const sp = await newSpec(gitP.id)
    const issue = await bound(gitP.id, sp.id, kind)
    const moved = await move(issue.id, 'todo')
    expect(moved.statusCode, moved.body).toBe(200)
    const got = await claim(issue.key)
    expect(got.isError, JSON.stringify(got.s)).toBe(false)
    expect(dbMove(issue.id, 'doing')).not.toThrow()
    expect(dbInsert(issue.id, sp.id, kind)).not.toThrow()
  })

  it('doğrudan todo açılır; yeni sürüm işi engellemez', async () => {
    const { gitP } = await setup()
    const sp = await newSpec(gitP.id)
    const issue = await m.issue(gitP.id, { specRef: sp.id, status: 'todo' })
    expect(blockOf(issue.id)).toEqual({ status: 'todo', by: null, prev: null })
    const v2 = await revise(sp.id)
    expect(v2.statusCode, v2.body).toBe(201)
    expect(body(v2).reblocked).toEqual([])
    expect(blockOf(issue.id)).toEqual({ status: 'todo', by: null, prev: null })
    expect((await move(issue.id, 'doing')).statusCode).toBe(200)
  })

  it('geçişten önce engellenmiş iş elle ilerletilir ve engel bilgisi temizlenir', async () => {
    const { tabP } = await setup()
    const sp = await newSpec(tabP.id)
    const issue = await m.issue(tabP.id, { specRef: sp.id, status: 'todo' })
    expect(blockOf(issue.id)).toEqual({ status: 'blocked', by: sp.id, prev: 'todo' })
    setSource(tabP.id, 'git')
    const r = await move(issue.id, 'doing')
    expect(r.statusCode, r.body).toBe(200)
    expect(blockOf(issue.id)).toEqual({ status: 'doing', by: null, prev: null })
  })

  it.each(['spec_ref', 'implements'] as const)('%s bağı: tabtab spec\'i, işin projesi git olsa da durdurur', async (kind) => {
    const { gitP, tabP } = await setup()
    const sp = await newSpec(tabP.id)
    const issue = await bound(gitP.id, sp.id, kind)
    refused(await move(issue.id, 'todo'))
    const todo = await m.issue(gitP.id, { status: 'todo' })
    if (kind === 'implements') link(sp.id, todo.id)
    else m.env.db.prepare('UPDATE issue SET spec_ref = ? WHERE id = ?').run(sp.id, todo.id)
    const got = await claim(todo.key)
    expect(got.s).toMatchObject({ subcode: 'spec_unsigned' })
    expect(dbMove(issue.id, 'todo')).toThrow(/spec_unsigned/)
    expect(dbInsert(issue.id, sp.id, kind)).toThrow(/spec_unsigned/)
  })

  it('tabtab spec\'ine doğrudan todo açılan iş engelli doğar, yeni sürüm yeniden engeller', async () => {
    const { tabP } = await setup()
    const sp = await newSpec(tabP.id)
    const issue = await m.issue(tabP.id, { specRef: sp.id, status: 'todo' })
    expect(blockOf(issue.id)).toEqual({ status: 'blocked', by: sp.id, prev: 'todo' })
    refused(await move(issue.id, 'todo'))
  })

  it('projeler arası specRef API\'de 422', async () => {
    const { gitP, tabP } = await setup()
    const sp = await newSpec(tabP.id)
    const r = await m.ceo('POST', '/issues', { body: { projectId: gitP.id, title: 'İş', specRef: sp.id } })
    expect([r.statusCode, problem(r).code]).toEqual([422, 'validation_failed'])
  })

  it('iki spec: yalnız tabtab olan engeller, engel ona yazılır, imzalanınca iş açılır', async () => {
    const { gitP, tabP } = await setup()
    const g = await newSpec(gitP.id)
    const t = await newSpec(tabP.id)
    const issue = await m.issue(gitP.id, { specRef: g.id, status: 'todo' })
    const parent = await m.issue(gitP.id)
    link(t.id, issue.id)
    const cur = await m.ceo('GET', `/issues/${issue.id}`)
    const set = await m.ceoMatch('POST', `/issues/${issue.id}:set-parent`, etagOf(cur), { parentId: parent.id })
    expect(set.statusCode, set.body).toBe(200)
    expect(blockOf(issue.id)).toEqual({ status: 'blocked', by: t.id, prev: 'todo' })
    refused(await move(issue.id, 'todo'))
    expect((await m.submit(t.id)).statusCode).toBe(200)
    const signed = await m.sign(t.id)
    expect(signed.statusCode, signed.body).toBe(200)
    expect(blockOf(issue.id)).toEqual({ status: 'todo', by: null, prev: null })
  })
})

describe('spec-0046 AC-8: git projesinde reddedilmiş spec', () => {
  it.each(['spec_ref', 'implements'] as const)('%s bağı: API ve doğrudan yazım spec_unsigned verir', async (kind) => {
    const { gitP } = await setup()
    const sp = await newSpec(gitP.id)
    const issue = await bound(gitP.id, sp.id, kind)
    const running = await bound(gitP.id, sp.id, kind)
    expect((await move(running.id, 'doing')).statusCode).toBe(200)
    await reject(sp.id)
    refused(await move(issue.id, 'todo'))
    refused(await move(running.id, 'review'))
    expect(dbMove(issue.id, 'todo')).toThrow(/spec_unsigned/)
    expect(dbMove(running.id, 'review')).toThrow(/spec_unsigned/)
    expect(dbInsert(issue.id, sp.id, kind)).toThrow(/spec_unsigned/)
    expect(row(running.id).status).toBe('doing')
  })

  it('başka spec\'in imzalanması reddedilmiş spec\'in engelini açmaz', async () => {
    const { gitP, tabP } = await setup()
    const g = await newSpec(gitP.id)
    const t = await newSpec(tabP.id)
    await reject(g.id)
    const issue = await m.issue(gitP.id, { specRef: g.id, status: 'todo' })
    expect(blockOf(issue.id)).toEqual({ status: 'blocked', by: g.id, prev: 'todo' })
    link(t.id, issue.id)
    m.env.db.prepare('UPDATE issue SET blocked_by_spec_id = ? WHERE id = ?').run(t.id, issue.id)
    expect((await m.submit(t.id)).statusCode).toBe(200)
    const signed = await m.sign(t.id)
    expect(signed.statusCode, signed.body).toBe(200)
    expect(blockOf(issue.id)).toEqual({ status: 'blocked', by: g.id, prev: 'todo' })
    refused(await move(issue.id, 'todo'))
  })
})

describe('spec-0046 REQ-9: reddedilmiş spec, geçerli imza satırı olsa da durdurur', () => {
  it.each([
    ['tabtab', 'spec_ref'],
    ['tabtab', 'implements'],
    ['git', 'spec_ref'],
    ['git', 'implements'],
  ] as const)('%s kipi, %s bağı: API ve doğrudan yazım', async (source, kind) => {
    const { gitP, tabP } = await setup()
    const p = source === 'git' ? gitP : tabP
    const sp = await newSpec(p.id)
    const issue = await bound(p.id, sp.id, kind)
    signRow(sp.id)
    m.env.db.prepare("UPDATE spec SET status = 'rejected' WHERE id = ?").run(sp.id)
    refused(await move(issue.id, 'todo'))
    expect(dbMove(issue.id, 'todo')).toThrow(/spec_unsigned/)
    expect(dbInsert(issue.id, sp.id, kind)).toThrow(/spec_unsigned/)
  })
})

describe('spec-0049 CB-4: depo okuması', () => {
  it('K-5 reddedilmiş spec imzalı satırla signed=false', async () => {
    const { tabP } = await setup()
    const sp = await newSpec(tabP.id)
    signRow(sp.id)
    const repo = new WorkRepo(m.env.adb)
    const read = async () => [(await repo.rawSpecs([sp.id]))[0]?.signed, (await repo.specByRef(Scope.of({ kind: 'ceo' }), sp.key))?.signed]
    expect(await read()).toEqual([true, true])
    m.env.db.prepare("UPDATE spec SET status = 'rejected' WHERE id = ?").run(sp.id)
    expect(await read()).toEqual([false, false])
  })
})
