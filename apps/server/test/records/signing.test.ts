import { afterEach, describe, expect, it } from 'vitest'
import { anchorsSpooled } from '../db/testdb.js'
import { signChallenge } from '@tabtab/domain'
import { problem } from '../work/env.js'
import { body, etagOf, idemKey, recEnv, type Json, type RecEnv } from './env.js'

let w: RecEnv
afterEach(async () => w?.close())

const row = (table: string, where: string, ...args: unknown[]) => w.env.db.prepare(`SELECT * FROM ${table} WHERE ${where}`).get(...args) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const rows = (table: string, where = '1=1', ...args: unknown[]) => w.env.db.prepare(`SELECT * FROM ${table} WHERE ${where}`).all(...args) as Array<Record<string, any>> // eslint-disable-line @typescript-eslint/no-explicit-any

/** İmzaya hazır (awaiting_signature) lane 1 spec. */
async function ready(projectId: string, lane: 1 = 1) {
  const { spec } = await w.spec(projectId, lane)
  expect((await w.submit(spec.id)).statusCode).toBe(200)
  return (await w.getSpec(spec.id)).spec
}

const signBody = async (spec: Json, over: Json = {}) => {
  const o = await w.ceo('POST', '/sign/options', { body: { subjectType: 'spec', subjectId: spec.id, versionN: spec.versionN } })
  expect(o.statusCode, o.body).toBe(200)
  const { nonce, challenge } = body(o)
  return { versionN: spec.versionN, bodyHash: spec.bodyHash, nonce, assertion: w.auth.assertion(challenge), challenge, ...over }
}

describe('T-20 imza challenge\'ı (§10.3, KA-6)', () => {
  it('/sign/options: challenge = sha256("tabtab-sign-v1"‖specId‖n‖bodyHash‖nonce); allowCredentials; ön kontrol (aşama) 409; sürüm eski 409 version_conflict; yok 404; versionN zorunlu', async () => {
    w = await recEnv()
    const p = await w.project()
    const { spec } = await w.spec(p.id, 1)
    const early = await w.ceo('POST', '/sign/options', { body: { subjectType: 'spec', subjectId: spec.id, versionN: 1 } })
    expect([early.statusCode, problem(early).subcode]).toEqual([409, 'wrong_stage']) // henüz gönderilmedi
    await w.submit(spec.id)
    const cur = (await w.getSpec(spec.id)).spec
    const o = await w.ceo('POST', '/sign/options', { body: { subjectType: 'spec', subjectId: spec.id, versionN: 1 } })
    const { nonce, challenge, allowCredentials, timeout } = body(o)
    const expected = Buffer.from(signChallenge({ specId: spec.id, versionN: 1, bodyHash: cur.bodyHash, nonce })).toString('base64url')
    expect(challenge).toBe(expected)
    expect([allowCredentials.length, timeout]).toEqual([1, 120000])
    expect(row('webauthn_challenge', 'nonce = ?', nonce)).toMatchObject({ purpose: 'sign', subject_type: 'spec', subject_id: spec.id, version_n: 1, body_hash: cur.bodyHash })
    const old = await w.ceo('POST', '/sign/options', { body: { subjectType: 'spec', subjectId: spec.id, versionN: 2 } })
    expect([old.statusCode, problem(old).code]).toEqual([409, 'version_conflict'])
    expect((await w.ceo('POST', '/sign/options', { body: { subjectType: 'spec', subjectId: 'spec-9999', versionN: 1 } })).statusCode).toBe(404)
    expect((await w.ceo('POST', '/sign/options', { body: { subjectType: 'spec', subjectId: spec.id } })).statusCode).toBe(422)
    const ag = await w.agent('x-agent', ['read'])
    expect((await ag.req('POST', '/sign/options', { body: { subjectType: 'spec', subjectId: spec.id, versionN: 1 } })).statusCode).toBe(403)
  })

  it('başarılı imza: signature satırı (rp_id, origin, nonce), spec signed, signatureValid=true, tek denetim `signSpec` + olay çapası, imza onayı approved, sayaç 0', async () => {
    w = await recEnv()
    const p = await w.project()
    const spec = await ready(p.id)
    expect(body(await w.ceo('GET', '/counters')).approvals).toBe(1)
    const sb = await signBody(spec)
    const cur = await w.getSpec(spec.id)
    const r = await w.ceoMatch('POST', `/specs/${spec.id}/sign`, cur.etag, { versionN: sb.versionN, bodyHash: sb.bodyHash, nonce: sb.nonce, assertion: sb.assertion })
    expect(r.statusCode, r.body).toBe(200)
    expect(body(r)).toMatchObject({ unblocked: [], signature: { by: 'ceo', versionN: 1, method: 'passkey', bodyHash: spec.bodyHash, signatureValid: true, credentialRevoked: false } })
    expect(etagOf(r)).toBe(`W/"${spec.id}:3"`)
    expect(row('signature', 'spec_id = ?', spec.id)).toMatchObject({ version_n: 1, body_hash: spec.bodyHash, rp_id: 'tabtab.home.arpa', origin: 'https://tabtab.home.arpa', nonce: sb.nonce, revoked_at: null })
    expect(row('approval', 'spec_id = ?', spec.id)).toMatchObject({ status: 'approved', decided_by: 'ceo' })
    expect(body(await w.ceo('GET', '/counters')).approvals).toBe(0)
    const a = w.env.auditRows("action='signSpec'")
    expect(a).toHaveLength(1)
    expect(a[0]).toMatchObject({ result: 'ok', actor_kind: 'ceo' })
    await anchorsSpooled(w.env.db)
    expect(w.env.spool.entries.filter((e) => e.kind === 'sign' && e.event_id === a[0]!.id)).toHaveLength(1) // olay çapası
    const g = body(await w.ceo('GET', `/specs/${spec.id}`))
    expect(g).toMatchObject({ status: 'signed', signature: { signatureValid: true } })
    const sigs = body(await w.ceo('GET', `/specs/${spec.id}/signatures`))
    expect(sigs).toMatchObject([{ versionN: 1, signatureValid: true, credentialRevoked: false, rpId: 'tabtab.home.arpa', revokedAt: null }])
    // ikinci imza: zaten imzalı
    const again = await signBody(g).catch((e: Error) => e)
    expect(String(again)).not.toBe('')
    expect((await w.ceoMatch('POST', `/specs/${spec.id}/sign`, etagOf(r), { versionN: 1, bodyHash: spec.bodyHash, nonce: sb.nonce, assertion: sb.assertion })).statusCode).toBe(409)
  })

  it('imza kanıtı yeniden doğrulanır: kurcalanmış imza signatureValid=false; passkey iptali geçmiş imzayı geçersiz kılmaz (credentialRevoked=true)', async () => {
    w = await recEnv()
    const p = await w.project()
    const spec = await ready(p.id)
    expect((await w.sign(spec.id)).statusCode).toBe(200)
    w.env.db.prepare("UPDATE webauthn_credential SET revoked_at = '2026-11-18T11:00:00.000Z'").run()
    // iptal edilmiş passkey ile oturum kalır; imza yine geçerli, etiket görünür
    expect(body(await w.ceo('GET', `/specs/${spec.id}`)).signature).toMatchObject({ signatureValid: true, credentialRevoked: true })
    w.env.db.prepare("UPDATE signature SET sig = x'3000'").run()
    expect(body(await w.ceo('GET', `/specs/${spec.id}`)).signature).toMatchObject({ signatureValid: false })
  })

  it('nonce tek kullanım: hatalı assertion nonce\'u yakar, aynı nonce ile doğru assertion 422; 121. sn 422; başka spec\'in challenge\'ı 422; type/origin/crossOrigin hataları 422', async () => {
    w = await recEnv()
    const p = await w.project()
    const spec = await ready(p.id)
    const other = await ready(p.id)
    const cur = await w.getSpec(spec.id)
    const post = (b: Json, etag = cur.etag, id: string = spec.id) => w.ceoMatch('POST', `/specs/${id}/sign`, etag, { versionN: 1, bodyHash: spec.bodyHash, nonce: b.nonce, assertion: b.assertion })
    const code = (x: import('fastify').LightMyRequestResponse) => [x.statusCode, problem(x).code]

    const s1 = await signBody(spec)
    const bad = { ...s1.assertion, response: { ...s1.assertion.response, signature: Buffer.from('bozuk').toString('base64url') } }
    expect(code(await post({ nonce: s1.nonce, assertion: bad }))).toEqual([422, 'assertion_invalid'])
    expect(code(await post(s1))).toEqual([422, 'assertion_invalid']) // nonce yandı

    const s2 = await signBody(spec)
    w.env.clock.set('2026-11-18T10:02:01.000Z') // 121 sn sonra
    expect(code(await post(s2))).toEqual([422, 'assertion_invalid'])
    w.env.clock.set('2026-11-18T10:00:00.000Z')

    const sOther = await signBody(other)
    expect(code(await post(sOther))).toEqual([422, 'assertion_invalid']) // başka spec'in nonce'u

    const o = await w.ceo('POST', '/sign/options', { body: { subjectType: 'spec', subjectId: spec.id, versionN: 1 } })
    const { nonce, challenge } = body(o)
    for (const dev of [{ type: 'webauthn.create' }, { crossOrigin: true }, { origin: 'https://evil.example' }, { noUv: true }, { challenge: 'AAAA' }]) {
      const o2 = await w.ceo('POST', '/sign/options', { body: { subjectType: 'spec', subjectId: spec.id, versionN: 1 } })
      const b2 = body(o2)
      expect(code(await post({ nonce: b2.nonce, assertion: w.auth.assertion(b2.challenge, dev) })), JSON.stringify(dev)).toEqual([422, 'assertion_invalid'])
    }
    expect(w.count('signature')).toBe(0)
    expect(w.env.auditRows("action='signSpec' AND result='denied'").length).toBeGreaterThanOrEqual(8) // 422 assertion_invalid denetlenir
    // senkron passkey (signCount=0) ve doğru challenge → imza
    const ok = await post({ nonce, assertion: w.auth.assertion(challenge) })
    expect(ok.statusCode, ok.body).toBe(200)
  })

  it('ön koşullar: ETag yok 428, eski 412; ajan 403 agent_not_allowed + denied; yanlış sürüm/özet 409 version_conflict', async () => {
    w = await recEnv()
    const p = await w.project()
    const spec = await ready(p.id)
    const cur = await w.getSpec(spec.id)
    const ag = await w.agent('x-agent', ['read', 'write:specs'])
    const sb = await signBody(spec)
    const full = { versionN: 1, bodyHash: spec.bodyHash, nonce: sb.nonce, assertion: sb.assertion }
    const agr = await ag.req('POST', `/specs/${spec.id}/sign`, { body: full, headers: { 'if-match': cur.etag } })
    expect([agr.statusCode, problem(agr).code]).toEqual([403, 'agent_not_allowed'])
    expect(w.env.auditRows("action='signSpec' AND result='denied'")[0]).toMatchObject({ actor_kind: 'agent', token_id: ag.tokenId })
    expect((await w.ceo('POST', `/specs/${spec.id}/sign`, { body: full })).statusCode).toBe(428)
    expect((await w.ceoMatch('POST', `/specs/${spec.id}/sign`, `W/"${spec.id}:9"`, full)).statusCode).toBe(412)
    const wrongHash = await w.ceoMatch('POST', `/specs/${spec.id}/sign`, cur.etag, { ...full, bodyHash: 'a'.repeat(64) })
    expect([wrongHash.statusCode, problem(wrongHash).code]).toEqual([409, 'version_conflict'])
    const wrongN = await w.ceoMatch('POST', `/specs/${spec.id}/sign`, cur.etag, { ...full, versionN: 2 })
    expect([wrongN.statusCode, problem(wrongN).code]).toEqual([409, 'version_conflict'])
    const draft = (await w.spec(p.id, 1)).spec
    const stage = await w.ceoMatch('POST', `/specs/${draft.id}/sign`, etagOf(await w.ceo('GET', `/specs/${draft.id}`)), { versionN: 1, bodyHash: draft.bodyHash, nonce: sb.nonce, assertion: sb.assertion })
    expect([stage.statusCode, problem(stage).subcode]).toEqual([409, 'wrong_stage'])
    const customer = await w.ceo('PUT', '/me/customer-view', { body: { on: true } })
    expect(customer.statusCode).toBe(200)
    const cv = await w.ceo('POST', '/sign/options', { body: { subjectType: 'spec', subjectId: spec.id, versionN: 1 } })
    expect([cv.statusCode, problem(cv).code]).toEqual([403, 'customer_view_readonly'])
  })
})

describe('T-20 K-5: imza bağlı engelli işleri açar (KA-4, SP-9)', () => {
  it('yalnız bu spec yüzünden engelli işler ÖNCEKİ durumlarına döner; elle blocked etkilenmez; başka imzasız spec kalırsa engel ona devredilir; ilgili beklenen kapanır', async () => {
    w = await recEnv()
    const p = await w.project()
    const specA = await ready(p.id)
    const specB = (await w.spec(p.id, 2)).spec
    const mk = (over: Json) => w.issue(p.id, over)
    const todo = await mk({ title: 't', status: 'todo', specRef: specA.id })
    const doing = await mk({ title: 'd', status: 'doing', specRef: specA.id })
    const backlog = await mk({ title: 'b', status: 'backlog', specRef: specA.id })
    const manual = await mk({ title: 'm', status: 'blocked', specRef: specA.id })
    const parent = await mk({ title: 'p', status: 'backlog', specRef: specB.id })
    const both = await mk({ title: 'child', status: 'todo', specRef: specA.id, parentId: parent.id })
    expect([todo.status, todo.blockedBySpecId]).toEqual(['blocked', specA.id])
    expect(both.status).toBe('blocked')
    const ex = body(await w.ceo('POST', '/expectations', { body: { projectId: p.id, title: 'Engeli kaldır', description: 'imza bekleniyor', issueId: todo.id } }))
    const free = body(await w.ceo('POST', '/expectations', { body: { projectId: p.id, title: 'Bağsız', description: 'iş' } }))

    const r = await w.sign(specA.id)
    expect(r.statusCode, r.body).toBe(200)
    expect([...body(r).unblocked].sort()).toEqual([todo.id, doing.id].sort())
    const st = (id: string) => w.env.db.prepare('SELECT status, blocked_by_spec_id b, blocked_prev_status p FROM issue WHERE id = ?').get(id)
    expect(st(todo.id)).toEqual({ status: 'todo', b: null, p: null })
    expect(st(doing.id)).toEqual({ status: 'doing', b: null, p: null }) // hep todo değil
    expect(st(backlog.id)).toMatchObject({ status: 'backlog' })
    expect(st(manual.id)).toEqual({ status: 'blocked', b: null, p: null }) // elle engelli: etkilenmez
    expect(st(both.id)).toEqual({ status: 'blocked', b: specB.id, p: 'todo' }) // spec B hâlâ imzasız
    expect(row('expectation', 'id = ?', ex.id).status).toBe('done')
    expect(row('expectation', 'id = ?', free.id).status).toBe('open')
    expect(w.env.db.prepare("SELECT status, state_id FROM issue WHERE id = ?").get(todo.id)).toMatchObject({ status: 'todo' })
    expect(rows('issue_activity', "issue_id = ? AND field='status' AND to_ = ?".replace('to_', '"to"'), todo.id, 'todo')).toHaveLength(1)
    expect(JSON.parse(w.env.auditRows("action='signSpec'")[0]!.payload_json).unblocked).toEqual(expect.arrayContaining([todo.key, doing.key]))
    // spec B imzası kalan işi açar
    await w.submit(specB.id)
    const g = await w.agent('agency-gate', ['read', 'gate:spec-critic', 'gate:appsec'])
    await w.gate(g, specB.id, 'spec-critic')
    await w.gate(g, specB.id, 'appsec')
    const rb = await w.sign(specB.id)
    expect(rb.statusCode, rb.body).toBe(200)
    expect(body(rb).unblocked).toEqual([both.id])
    expect(st(both.id)).toEqual({ status: 'todo', b: null, p: null })
  })

  it('TR-6: doğrudan SQL ile imzasız spec\'li işi başlatmak tetikleyiciyle durur; imza sonrası serbest', async () => {
    w = await recEnv()
    const p = await w.project()
    const spec = await ready(p.id)
    const i = await w.issue(p.id, { title: 'x', status: 'backlog', specRef: spec.id })
    const todo = w.env.db.prepare("SELECT id FROM issue_state WHERE project_id = ? AND slug = 'todo'").get(p.id) as { id: string }
    expect(() => w.env.db.prepare("UPDATE issue SET status = 'todo', state_id = ? WHERE id = ?").run(todo.id, i.id)).toThrow(/spec_unsigned/)
    await w.sign(spec.id)
    w.env.db.prepare("UPDATE issue SET status = 'todo', state_id = ? WHERE id = ?").run(todo.id, i.id)
  })
})

describe('T-20 onaylar: imza onayı (K-11, KA-10) ve zarf onayı (K-34)', () => {
  it('imza onayı decide ile onaylanır: tek imza yolu (tek `signSpec` satırı, `decideApproval` yok), onay approved; spec `subjectType:"approval"` challenge\'ı ile', async () => {
    w = await recEnv()
    const p = await w.project()
    const spec = await ready(p.id)
    const ap = body((await w.ceo('GET', '/approvals?f.status=pending')))
    expect(ap.items).toMatchObject([{ key: 'SR-ONY1', type: 'imza', status: 'pending', specId: spec.id, versionN: 1, requestedBy: 'ceo' }])
    const a = ap.items[0]
    const o = await w.ceo('POST', '/sign/options', { body: { subjectType: 'approval', subjectId: a.id } })
    expect(o.statusCode, o.body).toBe(200)
    expect(row('webauthn_challenge', 'nonce = ?', body(o).nonce)).toMatchObject({ subject_type: 'spec', subject_id: spec.id })
    // versionN/bodyHash olmadan imza onayı verilemez (özet bağlaması zorunlu; oturum kanıtı olsa da)
    const noBind = await w.ceoMatch('POST', `/approvals/${a.id}/decide`, `W/"${a.id}:1"`, { decision: 'approved' })
    expect([noBind.statusCode, problem(noBind).code]).toEqual([422, 'validation_failed'])
    const r = await w.ceoMatch('POST', `/approvals/${a.id}/decide`, `W/"${a.id}:1"`, { decision: 'approved', note: 'tamam', versionN: 1, bodyHash: spec.bodyHash, nonce: body(o).nonce, assertion: w.auth.assertion(body(o).challenge) })
    expect(r.statusCode, r.body).toBe(200)
    expect(body(r)).toMatchObject({ status: 'approved', decision: { by: 'ceo', note: 'tamam' } })
    expect(body(await w.ceo('GET', `/specs/${spec.id}`)).status).toBe('signed')
    expect(w.env.auditRows("action='signSpec' AND result='ok'")).toHaveLength(1)
    expect(w.env.auditRows("action='decideApproval' AND result='ok'")).toHaveLength(0)
    expect(w.count('signature')).toBe(1)
    const stale = await w.ceoMatch('POST', `/approvals/${a.id}/decide`, etagOf(r), { decision: 'rejected', note: 'geç' })
    expect([stale.statusCode, problem(stale).subcode]).toEqual([409, 'approval_stale'])
  })

  it('imza onayının reddi WebAuthn istemez: spec changes_requested, onay rejected (gerekçe zorunlu); ajan 403 agent_not_allowed + denied', async () => {
    w = await recEnv()
    const p = await w.project()
    const spec = await ready(p.id)
    const a = body(await w.ceo('GET', '/approvals')).items[0]
    const ag = await w.agent('x-agent', ['read', 'write:approvals'])
    const agr = await ag.req('POST', `/approvals/${a.id}/decide`, { body: { decision: 'rejected', note: 'x' }, headers: { 'if-match': `W/"${a.id}:1"` } })
    expect([agr.statusCode, problem(agr).code]).toEqual([403, 'agent_not_allowed'])
    expect((await w.ceoMatch('POST', `/approvals/${a.id}/decide`, `W/"${a.id}:1"`, { decision: 'rejected' })).statusCode).toBe(422)
    const r = await w.ceoMatch('POST', `/approvals/${a.id}/decide`, `W/"${a.id}:1"`, { decision: 'rejected', note: 'Eksik ölçüt' })
    expect(r.statusCode, r.body).toBe(200)
    expect(body(r)).toMatchObject({ status: 'rejected', decision: { note: 'Eksik ölçüt' } })
    expect(body(await w.ceo('GET', `/specs/${spec.id}`)).status).toBe('changes_requested')
    expect(w.env.auditRows("action='requestSpecChange' AND result='ok'")[0]).toMatchObject({ reason: 'Eksik ölçüt' })
  })

  it('KA-10: spec reddedilince bekleyen onay kapanır; sonra decide 409 approval_stale; spec\'siz imza onayı CHECK ile oluşmaz; `imza` türü elle açılamaz (422)', async () => {
    w = await recEnv()
    const p = await w.project()
    const spec = await ready(p.id)
    const a = body(await w.ceo('GET', '/approvals')).items[0]
    const cur = await w.getSpec(spec.id)
    expect((await w.ceoMatch('POST', `/specs/${spec.id}:reject`, cur.etag, { reason: 'vazgeç', confirm: true })).statusCode).toBe(200)
    const stale = await w.ceoMatch('POST', `/approvals/${a.id}/decide`, etagOf(await w.ceo('GET', `/approvals/${a.id}`)), { decision: 'approved', nonce: 'n'.repeat(22), assertion: w.auth.assertion('AAAA') })
    expect([stale.statusCode, problem(stale).code, problem(stale).subcode]).toEqual([409, 'rule_violation', 'approval_stale'])
    expect(w.env.auditRows("action='decideApproval' AND result='denied'")).toHaveLength(1)
    expect(() => w.env.db.prepare("INSERT INTO approval (id, key, project_id, title, created_at, updated_at, created_by, type, requested_by) VALUES ('x','K',?,'t','a','a','ceo','imza','ceo')").run(p.id)).toThrow(/CHECK/)
    const manual = await w.ceo('POST', '/approvals', { body: { projectId: p.id, type: 'imza', action: 'x', impact: 'y', reversible: true, evidence: [] } })
    expect(manual.statusCode).toBe(422)
  })

  it('zarf onayı: ajan açar (Idempotency-Key zorunlu), CEO WebAuthn ile onaylar/reddeder; challenge karar yönüne bağlı; çapa; ikinci karar 409 approval_stale; ajan yalnız kendi isteklerini görür', async () => {
    w = await recEnv()
    const p = await w.project()
    const a = await w.agent('devops', ['read', 'write:approvals'])
    const b = await w.agent('other-devops', ['read', 'write:approvals'])
    // ADR-0008: varsayılan oturum onayı; passkey yolunu sınamak için politika `webauthn` (isteğe bağlı ek sıkılık)
    expect((await w.ceo('PUT', '/approval-policies/git_push', { body: { mode: 'webauthn' } })).statusCode).toBe(200)
    const input = { projectId: p.id, type: 'push', action: 'main dalına push', impact: 'canlıya gider', reversible: false, evidence: ['test yeşil', 'PR #4'] }
    expect((await a.req('POST', '/approvals', { body: input })).statusCode).toBe(428)
    const created = await a.req('POST', '/approvals', { body: input, headers: { 'idempotency-key': idemKey() } })
    expect(created.statusCode, created.body).toBe(201)
    const ap = body(created)
    expect(ap).toMatchObject({ key: 'SR-ONY1', title: 'push: main dalına push', status: 'pending', type: 'push', reversible: false, evidence: ['test yeşil', 'PR #4'], requestedBy: 'devops', specId: null, decision: null })
    expect(w.env.db.prepare("SELECT kind, urgent FROM notification WHERE kind='onay'").all()).toEqual([{ kind: 'onay', urgent: 1 }])
    expect(body(await a.req('GET', '/approvals')).total).toBe(1)
    expect(body(await b.req('GET', '/approvals')).total).toBe(0) // yalnız kendi istekleri
    expect((await b.req('GET', `/approvals/${ap.id}`)).statusCode).toBe(404)
    expect((await a.req('GET', `/approvals/${ap.id}`)).statusCode).toBe(200)
    // politika webauthn: onay da ret de passkey ister
    const etag = etagOf(created)
    const noW = await w.ceoMatch('POST', `/approvals/${ap.id}/decide`, etag, { decision: 'rejected', note: 'hayır' })
    expect([noW.statusCode, problem(noW).code]).toEqual([403, 'webauthn_required'])
    // challenge `approved` için alındı, istek `rejected` ile geliyor
    const sApproved = await w.signedFor({ subjectType: 'approval', subjectId: ap.id, bind: { decision: 'approved' } })
    const flip = await w.ceoMatch('POST', `/approvals/${ap.id}/decide`, etag, { decision: 'rejected', note: 'hayır', ...sApproved })
    expect([flip.statusCode, problem(flip).code]).toEqual([422, 'assertion_invalid'])
    const s2 = await w.signedFor({ subjectType: 'approval', subjectId: ap.id, bind: { decision: 'approved' } })
    expect((await w.ceoMatch('POST', `/approvals/${ap.id}/decide`, `W/"${ap.id}:7"`, { decision: 'approved', ...s2 })).statusCode).toBe(412)
    const s3 = await w.signedFor({ subjectType: 'approval', subjectId: ap.id, bind: { decision: 'approved' } })
    const ok = await w.ceoMatch('POST', `/approvals/${ap.id}/decide`, etag, { decision: 'approved', note: 'push serbest', ...s3 })
    expect(ok.statusCode, ok.body).toBe(200)
    expect(body(ok)).toMatchObject({ status: 'approved', decision: { by: 'ceo', note: 'push serbest' } })
    expect(row('approval', 'id = ?', ap.id).assertion_json).toContain('clientDataJSON')
    const au = w.env.auditRows("action='decideApproval' AND result='ok'")
    expect(au).toHaveLength(1)
    await anchorsSpooled(w.env.db)
    expect(w.env.spool.entries.filter((e) => e.event_id === au[0]!.id)).toHaveLength(1)
    expect(w.env.auditRows().every((r) => !String(r.payload_json ?? '').includes('clientDataJSON'))).toBe(true) // assertion gövdesi denetime girmez
    const s4 = await w.signedFor({ subjectType: 'approval', subjectId: ap.id, bind: { decision: 'approved' } }).catch((e: Error) => e)
    expect(String(s4)).toContain('409') // artık bekleyen değil
    // ret de WebAuthn ile
    const c2 = body(await a.req('POST', '/approvals', { body: { ...input, type: 'deploy' }, headers: { 'idempotency-key': idemKey() } }))
    const sr = await w.signedFor({ subjectType: 'approval', subjectId: c2.id, bind: { decision: 'rejected' } })
    const rej = await w.ceoMatch('POST', `/approvals/${c2.id}/decide`, `W/"${c2.id}:1"`, { decision: 'rejected', note: 'riskli', ...sr })
    expect(rej.statusCode, rej.body).toBe(200)
    expect(body(rej)).toMatchObject({ status: 'rejected', decision: { note: 'riskli' } })
    const dup = await w.ceoMatch('POST', `/approvals/${c2.id}/decide`, etagOf(rej), { decision: 'rejected', note: 'tekrar', ...sr })
    expect([dup.statusCode, problem(dup).subcode]).toEqual([409, 'approval_stale'])
  })

  it('K-34: ajan başına en çok 5 açık zarf onayı (6. 409 too_many_pending); kapsam/proje: write:approvals yok 403, proje dışı 404, spec başka projeden 422', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const q = await w.project('IA')
    const a = await w.agent('devops', ['read', 'write:approvals'], [p.id])
    const mk = (over: Json = {}) => a.req('POST', '/approvals', { body: { projectId: p.id, type: 'push', action: 'x', impact: 'y', reversible: true, evidence: [], ...over }, headers: { 'idempotency-key': idemKey() } })
    for (let i = 0; i < 5; i++) expect((await mk()).statusCode).toBe(201)
    const sixth = await mk()
    expect([sixth.statusCode, problem(sixth).code, problem(sixth).subcode]).toEqual([409, 'rule_violation', 'too_many_pending'])
    expect(w.env.auditRows("action='requestApproval' AND result='denied'")).toHaveLength(1)
    expect((await mk({ projectId: q.id })).statusCode).toBe(404)
    const ro = await w.agent('reader', ['read'])
    expect((await ro.req('POST', '/approvals', { body: { projectId: p.id, type: 'push', action: 'x', impact: 'y', reversible: true, evidence: [] }, headers: { 'idempotency-key': idemKey() } })).statusCode).toBe(403)
    const other = (await w.spec(q.id, 1)).spec
    const cross = await w.ceo('POST', '/approvals', { body: { projectId: p.id, type: 'deploy', action: 'x', impact: 'y', reversible: true, evidence: [], specId: other.id } })
    expect([cross.statusCode, problem(cross).code]).toEqual([422, 'validation_failed'])
    const own = (await w.spec(p.id, 1)).spec
    expect((await w.ceo('POST', '/approvals', { body: { projectId: p.id, type: 'deploy', action: 'x', impact: 'y', reversible: true, evidence: [], specId: own.id } })).statusCode).toBe(201)
  })
})
