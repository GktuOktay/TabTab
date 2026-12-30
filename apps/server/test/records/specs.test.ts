import { afterEach, describe, expect, it } from 'vitest'
import { Spec as SpecSchema } from '@tabtab/api-contract'
import { problem } from '../work/env.js'
import { body, etagOf, idemKey, recEnv, type Json, type RecEnv } from './env.js'

let w: RecEnv
afterEach(async () => w?.close())

const row = (table: string, where: string, ...args: unknown[]) => w.env.db.prepare(`SELECT * FROM ${table} WHERE ${where}`).get(...args) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const BODY = '## Amaç\n\nÖrnek.\n\n## Kabul\n\n1. KA-1'

/** Spec'i ajan yazar (write:specs), kapı ajanı ayrı; dönüş: spec ve ajanlar. */
async function agentSpec(lane: 1 | 2 | 3 = 2) {
  const p = await w.project()
  const writer = await w.agent('spec-writer', ['read', 'write:specs'])
  const critic = await w.legacyAgent('spec-critic', ['read', 'gate:spec-critic'])
  const appsec = await w.legacyAgent('appsec', ['read', 'gate:appsec'])
  const d = await w.decision(p.id)
  const r = await writer.req('POST', `/decisions/${d.id}:create-spec`, { body: { lane, body: BODY } })
  expect(r.statusCode, r.body).toBe(201)
  return { p, writer, critic, appsec, spec: body(r), etag: etagOf(r) }
}

describe('T-19 karardan spec (K-18, K-32)', () => {
  it('kabul edilmemiş karardan 409 decision_not_accepted; kabulden sonra draft, sürüm 1 (0.1), küresel spec-0001, kapılar lane\'den, derives bağı, denetim', async () => {
    w = await recEnv()
    const p = await w.project()
    const q = body(await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'Soru', options: [{ label: 'A' }] } }))
    const g = await w.ceo('GET', `/questions/${q.id}`)
    const ans = await w.ceoMatch('POST', `/questions/${q.id}/answer`, etagOf(g), { optionId: body(g).options[0].id })
    const proposed = body(await w.ceoMatch('POST', `/questions/${q.id}:to-decision`, etagOf(ans)))
    const early = await w.ceo('POST', `/decisions/${proposed.id}:create-spec`, { body: {} })
    expect([early.statusCode, problem(early).subcode]).toEqual([409, 'decision_not_accepted'])
    expect(w.env.auditRows("action='createSpecFromDecision' AND result='denied'")).toHaveLength(1)

    const { spec, etag } = await w.spec(p.id, 2)
    expect(spec).toMatchObject({ key: 'spec-0001', status: 'draft', versionN: 1, versionLabel: '0.1', lane: 2, rowVersion: 1, author: 'ceo', projectId: p.id, signature: null, signatureHistory: [], findings: [], gateIndependence: 'independent' })
    expect(spec.gates).toEqual([{ name: 'spec-critic', status: 'pending' }, { name: 'appsec', status: 'pending' }, { name: 'architecture-board', status: 'na' }])
    expect(spec.body).toContain('## Amaç')
    expect(spec.bodyHash).toMatch(/^[0-9a-f]{64}$/)
    expect(etag).toBe(`W/"${spec.id}:1"`)
    expect(w.count('record_link', "kind='derives' AND to_id = ?", spec.id)).toBe(1)
    expect((await w.spec(p.id, 3)).spec.key).toBe('spec-0002') // küresel sıra
    expect((await w.spec(p.id, 1)).spec.gates.every((x: Json) => x.status === 'na')).toBe(true)
    expect(() => w.env.db.prepare("UPDATE spec_version SET body = 'x' WHERE n = 1").run()).toThrow(/spec_version_immutable/)
  })

  it('ajan (write:specs) açar, yazar ajan olur; kapsamsız 403 scope_missing; yok karar 404', async () => {
    w = await recEnv()
    const { spec } = await agentSpec()
    expect(spec).toMatchObject({ author: 'spec-writer', status: 'draft' })
    expect(spec.authorTokenId).toMatch(/^[0-9A-Z]{26}$/)
    const ro = await w.agent('reader', ['read'])
    const r = await ro.req('POST', '/decisions/SR-D1:create-spec', { body: {} })
    expect([r.statusCode, problem(r).code]).toEqual([403, 'scope_missing'])
    const nf = await w.ceo('POST', '/decisions/SR-D99:create-spec', { body: {} })
    expect(nf.statusCode).toBe(404)
  })

  it('KA-33: gizli karakter ve ham HTML 422 hidden_characters (konumla); depolanan gövde NFC + \\n, bodyHash depolanan baytlardan', async () => {
    w = await recEnv()
    const p = await w.project()
    const d = await w.decision(p.id)
    const bad = await w.ceo('POST', `/decisions/${d.id}:create-spec`, { body: { body: 'merhaba\u200Bdünya\n<b>x' } })
    expect([bad.statusCode, problem(bad).code]).toEqual([422, 'hidden_characters'])
    expect(problem(bad).errors!.map((e) => `${e.path}:${e.message}`)).toEqual(['body@1:8:U+200B', 'body@2:1:html'])
    expect(w.env.auditRows("action='createSpecFromDecision' AND result='denied'")).toHaveLength(1)
    expect(w.count('spec')).toBe(0)
    expect(w.count('project_counter', "project_id='*' AND kind='spec' AND next > 1")).toBe(0) // yetim numara yok
    const titleBad = await w.ceo('POST', `/decisions/${d.id}:create-spec`, { body: { title: 'a\u202Eb' } })
    expect(problem(titleBad).code).toBe('hidden_characters')
    const ok = await w.ceo('POST', `/decisions/${d.id}:create-spec`, { body: { body: 'e\u0301\r\nikinci satır' } })
    expect(ok.statusCode, ok.body).toBe(201)
    expect(body(ok).body).toBe('é\nikinci satır')
    const stored = row('spec_version', 'n = 1')
    expect(stored.body).toBe('é\nikinci satır')
    expect(stored.body_hash).toBe(body(ok).bodyHash)
  })
})

describe('T-19 gönderme (SP-8) ve durum makinesi (§20.1)', () => {
  it('lane 1: kapı yok → doğrudan awaiting_signature + imza onayı (urgent bildirim, sayaç); lane 2: review, onay yok', async () => {
    w = await recEnv()
    const p = await w.project()
    const l1 = (await w.spec(p.id, 1)).spec
    const r1 = await w.submit(l1.id)
    expect(r1.statusCode, r1.body).toBe(200)
    expect(body(r1)).toMatchObject({ status: 'awaiting_signature', rowVersion: 2 })
    const ap = row('approval', "spec_id = ? AND type='imza'", l1.id)
    expect(ap).toMatchObject({ status: 'pending', version_n: 1, key: 'SR-ONY1', title: 'imza: spec-0001 v1' })
    expect(w.env.db.prepare("SELECT kind, urgent FROM notification WHERE kind='onay'").all()).toEqual([{ kind: 'onay', urgent: 1 }])
    expect(body(await w.ceo('GET', '/counters')).approvals).toBe(1)
    const l2 = (await w.spec(p.id, 2)).spec
    expect(body(await w.submit(l2.id)).status).toBe('review')
    expect(w.count('approval', "spec_id = ?", l2.id)).toBe(0)
    const again = await w.submit(l2.id)
    expect([again.statusCode, problem(again).subcode]).toEqual([409, 'wrong_stage'])
    expect((await w.ceo('POST', `/specs/${l2.id}:submit`)).statusCode).toBe(428)
  })

  it('ajan yalnız kendi yazdığı spec\'i gönderir (403 agent_not_allowed + denied); kapsam yoksa 403', async () => {
    w = await recEnv()
    const { writer, spec, etag } = await agentSpec(1)
    const other = await w.agent('other-writer', ['read', 'write:specs'])
    const r = await other.req('POST', `/specs/${spec.id}:submit`, { headers: { 'if-match': etag } })
    expect([r.statusCode, problem(r).code]).toEqual([403, 'agent_not_allowed'])
    expect(w.env.auditRows("action='submitSpec' AND result='denied'")).toHaveLength(1)
    const ok = await writer.req('POST', `/specs/${spec.id}:submit`, { headers: { 'if-match': etag } })
    expect(ok.statusCode, ok.body).toBe(200)
    expect(body(ok).status).toBe('awaiting_signature')
    const ro = await w.agent('reader', ['read'])
    expect((await ro.req('POST', `/specs/${spec.id}:submit`, { headers: { 'if-match': etagOf(ok) } })).statusCode).toBe(403)
  })
})

describe('T-19 kapı sonucu (K-7, K-8, K-12) ve bulgu', () => {
  it('kapı ajanı geçirir; tüm kapılar geçince awaiting_signature + imza onayı; sürüm güncel değilse 409 version_conflict (KA-18); kapsamsız 403 scope_missing', async () => {
    w = await recEnv()
    const { writer, critic, appsec, spec, etag } = await agentSpec(2)
    await writer.req('POST', `/specs/${spec.id}:submit`, { headers: { 'if-match': etag } })
    const wrongScope = await critic.req('PUT', `/specs/${spec.id}/versions/1/gates/appsec`, { body: { status: 'passed' } })
    expect([wrongScope.statusCode, problem(wrongScope).code]).toEqual([403, 'scope_missing'])
    expect(w.env.auditRows("action='passGate' AND result='denied'")[0]).toMatchObject({ actor_id: 'spec-critic', token_id: critic.tokenId })
    const stale = await w.gate(critic, spec.id, 'spec-critic', 2)
    expect([stale.statusCode, problem(stale).code]).toEqual([409, 'version_conflict'])
    const r1 = await w.gate(critic, spec.id, 'spec-critic')
    expect(r1.statusCode, r1.body).toBe(200)
    expect(body(r1).spec).toMatchObject({ status: 'review', gates: [{ name: 'spec-critic', status: 'passed' }, { name: 'appsec', status: 'pending' }, { name: 'architecture-board', status: 'na' }] })
    expect(w.count('approval', "spec_id = ?", spec.id)).toBe(0)
    const r2 = await w.gate(appsec, spec.id, 'appsec')
    expect(body(r2).spec).toMatchObject({ status: 'awaiting_signature', rowVersion: 4 })
    expect(row('approval', "spec_id = ?", spec.id)).toMatchObject({ status: 'pending', type: 'imza' })
    const nr = await w.legacyAgent('arch', ['read', 'gate:architecture-board'])
    const notRequired = await w.gate(nr, spec.id, 'architecture-board')
    expect([notRequired.statusCode, problem(notRequired).code]).toEqual([409, 'rule_violation']) // aşama: awaiting_signature artık kapı kabul etmez
    expect(problem(notRequired).subcode).toBe('wrong_stage')
  })

  it('K-8: yazar kendi spec\'ine kapı yazamaz (self_review, ajan ve CEO); K-7: passed bulgu taşıyamaz, failed bulgu ister; gerekmeyen kapı 422; taslakta 409 wrong_stage', async () => {
    w = await recEnv()
    const { writer, critic, spec, etag } = await agentSpec(2)
    const self = await w.legacyAgent('spec-writer-gate', ['read', 'write:specs', 'gate:spec-critic']) // farklı ajan: kendi yazdığı değil
    const draft = await w.gate(critic, spec.id, 'spec-critic')
    expect([draft.statusCode, problem(draft).subcode]).toEqual([409, 'wrong_stage'])
    await writer.req('POST', `/specs/${spec.id}:submit`, { headers: { 'if-match': etag } })
    // yazan ajan kapı kapsamı da alırsa (aynı kimlik): self_review
    const sameId = await w.agent('spec-writer', ['read', 'gate:spec-critic']).catch(() => null)
    expect(sameId).toBeNull() // aynı ajan kimliği ikinci kez açılamaz; kapsam yeni token ile verilir (aşağıda CEO yolu)
    void self
    expect((await w.gate(critic, spec.id, 'spec-critic', 1, 'passed', [{ severity: 'low', text: 'x' }])).statusCode).toBe(422)
    expect((await w.gate(critic, spec.id, 'spec-critic', 1, 'failed')).statusCode).toBe(422)
    const nr = await w.legacyAgent('arch', ['read', 'gate:architecture-board'])
    const na = await w.gate(nr, spec.id, 'architecture-board')
    expect([na.statusCode, problem(na).code, problem(na).errors![0]!.message]).toEqual([422, 'validation_failed', 'not_required'])
    // CEO kapı yazabilir (insan kapısı) ama CEO'nun yazdığı spec'e yazamaz
    const ceoSpec = (await w.spec((await w.project('IA')).id, 2)).spec
    await w.submit(ceoSpec.id)
    const own = await w.ceo('PUT', `/specs/${ceoSpec.id}/versions/1/gates/spec-critic`, { body: { status: 'passed' } })
    expect([own.statusCode, problem(own).code]).toEqual([403, 'self_review'])
    expect(w.env.auditRows("action='passGate' AND result='denied' AND actor_kind='ceo'")).toHaveLength(1)
    const ceoOnAgent = await w.ceo('PUT', `/specs/${spec.id}/versions/1/gates/spec-critic`, { body: { status: 'passed' } })
    expect(ceoOnAgent.statusCode, ceoOnAgent.body).toBe(200)
  })

  it('yazar ajan kapı kapsamı alsa da kendi spec\'inde self_review; sürümü revize eden ajan da kapı yazamaz', async () => {
    w = await recEnv()
    const p = await w.project()
    const both = await w.legacyAgent('writer-critic', ['read', 'write:specs', 'gate:spec-critic'])
    const d = await w.decision(p.id)
    const sp = body(await both.req('POST', `/decisions/${d.id}:create-spec`, { body: { lane: 2, body: BODY } }))
    const g0 = await both.req('GET', `/specs/${sp.id}`)
    await both.req('POST', `/specs/${sp.id}:submit`, { headers: { 'if-match': etagOf(g0) } })
    const r = await w.gate(both, sp.id, 'spec-critic')
    expect([r.statusCode, problem(r).code]).toEqual([403, 'self_review'])
    // başka ajan sürüm 2'yi yazar; sürümü yazan ajan kapı yazamaz (K-8 genişlemesi), önceki yazar yine yazamaz
    const rev = await w.legacyAgent('reviser', ['read', 'write:specs', 'gate:spec-critic'])
    const cur = await rev.req('GET', `/specs/${sp.id}`)
    const v2 = await rev.req('POST', `/specs/${sp.id}/versions`, { body: { body: `${BODY}\n2. KA-2`, note: 'ek madde' }, headers: { 'if-match': etagOf(cur) } })
    expect(v2.statusCode, v2.body).toBe(201)
    const r2 = await w.gate(rev, sp.id, 'spec-critic', 2)
    expect([r2.statusCode, problem(r2).code]).toEqual([403, 'self_review'])
  })

  it('bulgu: failed → açık bulgular, sürüm 2\'de açık sayılmaz (KA-18); aynı kapı geçince önceki bulgular kapanır (closed_by = sonuç); bulgu kapatma', async () => {
    w = await recEnv()
    const { writer, critic, appsec, spec, etag } = await agentSpec(2)
    await writer.req('POST', `/specs/${spec.id}:submit`, { headers: { 'if-match': etag } })
    const f = await w.gate(critic, spec.id, 'spec-critic', 1, 'failed', [{ severity: 'high', text: 'Belirsiz ölçüt' }, { severity: 'low', text: 'Yazım' }])
    expect(f.statusCode, f.body).toBe(200)
    expect(body(f).spec.findings).toMatchObject([{ gate: 'spec-critic', severity: 'high', open: true, versionN: 1 }, { severity: 'low', open: true }])
    expect(body(f).spec.gates[0]).toEqual({ name: 'spec-critic', status: 'failed' })
    expect(row('spec_finding', "text = 'Belirsiz ölçüt'").severity).toBe('blocker')
    // sürüm 2: kapılar pending, v1 bulguları açık kalır ama hesaba girmez
    const cur = await w.getSpec(spec.id)
    const v2 = await w.ceoMatch('POST', `/specs/${spec.id}/versions`, cur.etag, { body: `${BODY}\n\n2. Düzeltildi`, note: 'bulgular giderildi' })
    expect(v2.statusCode, v2.body).toBe(201)
    const s2 = (await w.getSpec(spec.id)).spec
    expect(s2.gates).toEqual([{ name: 'spec-critic', status: 'pending' }, { name: 'appsec', status: 'pending' }, { name: 'architecture-board', status: 'na' }])
    expect(s2.findings.filter((x: Json) => x.open && x.versionN === 1)).toHaveLength(2)
    const ok = await w.gate(critic, spec.id, 'spec-critic', 2)
    expect(ok.statusCode, ok.body).toBe(200)
    const gr = row('gate_result', "version_n = 2 AND gate = 'spec-critic'")
    expect(w.env.db.prepare("SELECT open, closed_by FROM spec_finding ORDER BY rowid").all()).toEqual([{ open: 0, closed_by: gr.id }, { open: 0, closed_by: gr.id }])
    expect(() => w.env.db.prepare("UPDATE gate_result SET status = 'failed'").run()).toThrow(/gate_result_append_only/)
    // v2'de aynı kapı failed verirse yeni bulgu açılır; kapatma notu ister
    const f2 = await w.gate(appsec, spec.id, 'appsec', 2, 'failed', [{ severity: 'medium', text: 'Yetki eksik' }])
    const fid = body(f2).spec.findings.find((x: Json) => x.open).id as string
    expect(body(f2).spec.findings.filter((x: Json) => x.open && x.versionN === 2)).toHaveLength(1)
    const noNote = await w.ceo('POST', `/specs/${spec.id}/findings/${fid}:close`, { body: {} })
    expect(noNote.statusCode).toBe(422)
    const wrongGate = await critic.req('POST', `/specs/${spec.id}/findings/${fid}:close`, { body: { note: 'x' } })
    expect([wrongGate.statusCode, problem(wrongGate).code]).toEqual([403, 'scope_missing'])
    const closed = await appsec.req('POST', `/specs/${spec.id}/findings/${fid}:close`, { body: { note: 'giderildi' } })
    expect(closed.statusCode, closed.body).toBe(200)
    expect(body(closed).findings.find((x: Json) => x.id === fid).open).toBe(false)
    const again = await w.ceo('POST', `/specs/${spec.id}/findings/${fid}:close`, { body: { note: 'tekrar' } })
    expect([again.statusCode, problem(again).subcode]).toEqual([409, 'wrong_stage'])
    expect((await w.ceo('POST', `/specs/${spec.id}/findings/${body(f).spec.findings[0].id}:close`, { body: { note: 'eski sürüm' } })).statusCode).toBe(409)
  })

  it('KA-35: spec ve kapı farklı token\'larla yazılınca gateIndependence=same_os_user ve gateTokenWarning denetim satırı', async () => {
    w = await recEnv()
    const { writer, critic, spec, etag } = await agentSpec(2)
    expect(body(await w.ceo('GET', `/specs/${spec.id}`)).gateIndependence).toBe('independent')
    await writer.req('POST', `/specs/${spec.id}:submit`, { headers: { 'if-match': etag } })
    await w.gate(critic, spec.id, 'spec-critic')
    const s = body(await w.ceo('GET', `/specs/${spec.id}`))
    expect(s.gateIndependence).toBe('same_os_user')
    expect(s.gateTokens).toEqual({ 'spec-critic': critic.tokenId })
    expect(s.gateAgents).toEqual({ 'spec-critic': expect.any(String) })
    expect(s.sharedTokenGates).toEqual([])
    // yanıt sözleşme şemasına uyar (strict: fazladan alan yok)
    expect(SpecSchema.safeParse(s).success, JSON.stringify(SpecSchema.safeParse(s).error?.issues)).toBe(true)
    expect(w.env.auditRows("action='gateTokenWarning'")).toHaveLength(1)
    // CEO yazdığı spec'te uyarı yok
    const ceoSpec = (await w.spec((await w.project('IA')).id, 2)).spec
    expect(ceoSpec.gateIndependence).toBe('independent')
  })
})

describe('T-19 revize (K-6, F-2, KA-5)', () => {
  it('imzalı spec revize: yeni sürüm, imza düşer (neden=not), durum awaiting_signature (kapısız), bağlı işler blocked + önceki durum saklı, done dokunulmaz, eski özet ile imza 409', async () => {
    w = await recEnv()
    const p = await w.project()
    const { spec } = await w.spec(p.id, 1)
    await w.submit(spec.id)
    expect((await w.sign(spec.id)).statusCode).toBe(200)
    const mk = (over: Json) => w.issue(p.id, { specRef: spec.id, ...over })
    const [bl, td, dn, dg] = [await mk({ status: 'backlog' }), await mk({ status: 'todo' }), await mk({ status: 'done' }), await mk({ status: 'doing' })]
    const free = await w.issue(p.id, { status: 'todo' })
    const v1 = (await w.getSpec(spec.id)).spec
    const bodyHash1 = v1.bodyHash
    const cur = await w.getSpec(spec.id)
    const r = await w.ceoMatch('POST', `/specs/${spec.id}/versions`, cur.etag, { body: `${BODY}\n\nDeğişti.`, note: 'kapsam genişledi' })
    expect(r.statusCode, r.body).toBe(201)
    const out = body(r)
    expect(out).toMatchObject({ n: 2, status: 'awaiting_signature', signatureRevoked: true })
    expect([...out.reblocked].sort()).toEqual([bl.id, td.id, dg.id].sort())
    const s = body(await w.ceo('GET', `/specs/${spec.id}`))
    expect(s).toMatchObject({ status: 'awaiting_signature', versionN: 2, versionLabel: '0.2', signature: null })
    expect(s.bodyHash).not.toBe(bodyHash1)
    expect(s.signatureHistory).toMatchObject([{ versionN: 1, reason: 'kapsam genişledi', signatureValid: false, bodyHash: bodyHash1 }])
    expect(s.versions).toMatchObject([{ n: 1, label: '0.1' }, { n: 2, label: '0.2', summary: 'kapsam genişledi' }])
    const state = (id: string) => w.env.db.prepare('SELECT status, blocked_by_spec_id b, blocked_prev_status p FROM issue WHERE id = ?').get(id)
    expect(state(bl.id)).toEqual({ status: 'blocked', b: spec.id, p: 'backlog' })
    expect(state(td.id)).toEqual({ status: 'blocked', b: spec.id, p: 'todo' })
    expect(state(dg.id)).toEqual({ status: 'blocked', b: spec.id, p: 'doing' })
    expect(state(dn.id)).toEqual({ status: 'done', b: null, p: null })
    expect(state(free.id)).toMatchObject({ status: 'todo' })
    const audit = w.env.auditRows("action='reviseSpec' AND result='ok'")[0]!
    expect(JSON.parse(audit.payload_json)).toMatchObject({ signatureRevoked: true, doneIssuesUnaffected: [dn.key], reblocked: expect.any(Array) })
    expect(row('signature', 'version_n = 1').revoked_reason).toBe('kapsam genişledi')
    expect(row('spec_version', 'n = 1').body_hash).toBe(bodyHash1)
    // yeni sürüm için yeni imza onayı açıldı
    expect(w.count('approval', "spec_id = ? AND type='imza' AND status='pending' AND version_n = 2", spec.id)).toBe(1)
    // eski özet/sürümle imza 409 version_conflict
    const stale = await w.ceoMatch('POST', `/specs/${spec.id}/sign`, etagOf(await w.ceo('GET', `/specs/${spec.id}`)), { versionN: 1, bodyHash: bodyHash1, nonce: 'n'.repeat(22), assertion: w.auth.assertion('AAAA') })
    expect([stale.statusCode, problem(stale).code]).toEqual([409, 'version_conflict'])
    // yeni imza: bağlı işler ÖNCEKİ durumlarına döner (hep todo değil)
    expect((await w.sign(spec.id)).statusCode).toBe(200)
    expect(state(bl.id)).toEqual({ status: 'backlog', b: null, p: null })
    expect(state(td.id)).toEqual({ status: 'todo', b: null, p: null })
    expect(state(dg.id)).toEqual({ status: 'doing', b: null, p: null })
  })

  it('kapılı spec: revizede kapılar pending, imza onayı kapanır (superseded_by_version), n+1 kapıları tamamlanmadan imza yok (409 wrong_stage: revizeden sonra aşama review, KA-5 R2.1), kapı tamamlanınca yeni onay açılır', async () => {
    w = await recEnv()
    const { writer, critic, appsec, spec, etag } = await agentSpec(2)
    await writer.req('POST', `/specs/${spec.id}:submit`, { headers: { 'if-match': etag } })
    await w.gate(critic, spec.id, 'spec-critic')
    await w.gate(appsec, spec.id, 'appsec')
    expect(w.count('approval', "spec_id = ? AND status='pending'", spec.id)).toBe(1)
    const cur = await w.getSpec(spec.id)
    expect((await w.ceoMatch('POST', `/specs/${spec.id}/versions`, cur.etag, { body: `${BODY}\n\nek`, note: 'ek' })).statusCode).toBe(201)
    const s = (await w.getSpec(spec.id)).spec
    expect(s.status).toBe('review')
    expect(s.gates.filter((g: Json) => g.status === 'pending')).toHaveLength(2)
    expect(row('approval', "spec_id = ? AND version_n = 1", spec.id)).toMatchObject({ status: 'rejected', decision_note: 'superseded_by_version' })
    expect(w.count('approval', "spec_id = ? AND status='pending'", spec.id)).toBe(0)
    const early = await w.signedFor({ subjectType: 'spec', subjectId: spec.id, versionN: 2 }).catch((e: Error) => e)
    expect(String(early)).toContain('409') // sign/options ön kontrolü: kapılar tamam değil
    // KA-5 (R2.1): doğrudan /sign denemesi `gates_pending` değil `wrong_stage` döner (aşama `review`; canSign aşamayı önce denetler)
    const fake = { id: 'AAAA', rawId: 'AAAA', type: 'public-key', response: { clientDataJSON: 'AAAA', authenticatorData: 'AAAA', signature: 'AAAA' } }
    const direct = await w.ceoMatch('POST', `/specs/${spec.id}/sign`, (await w.getSpec(spec.id)).etag, { versionN: 2, bodyHash: (await w.getSpec(spec.id)).spec.bodyHash, nonce: 'n'.repeat(24), assertion: fake })
    expect([direct.statusCode, problem(direct).code, problem(direct).subcode]).toEqual([409, 'rule_violation', 'wrong_stage'])
    await w.gate(critic, spec.id, 'spec-critic', 2)
    await w.gate(appsec, spec.id, 'appsec', 2)
    expect(w.count('approval', "spec_id = ? AND status='pending' AND version_n = 2", spec.id)).toBe(1)
  })

  it('doğrulamalar: aynı gövde 409 same_body; not zorunlu 422; ETag 412/428; gizli karakter 422 hidden_characters; kapsam; ret edilmiş spec 409 wrong_stage', async () => {
    w = await recEnv()
    const p = await w.project()
    const { spec, etag } = await w.spec(p.id, 2)
    const url = `/specs/${spec.id}/versions`
    const same = await w.ceoMatch('POST', url, etag, { body: spec.body, note: 'aynı' })
    expect([same.statusCode, problem(same).subcode]).toEqual([409, 'same_body'])
    expect((await w.ceoMatch('POST', url, etag, { body: 'yeni', note: '  ' })).statusCode).toBe(422)
    expect((await w.ceo('POST', url, { body: { body: 'yeni', note: 'x' } })).statusCode).toBe(428)
    expect((await w.ceoMatch('POST', url, `W/"${spec.id}:9"`, { body: 'yeni', note: 'x' })).statusCode).toBe(412)
    const hid = await w.ceoMatch('POST', url, etag, { body: 'a\u200Bb', note: 'x' })
    expect([hid.statusCode, problem(hid).code]).toEqual([422, 'hidden_characters'])
    expect(w.env.auditRows("action='reviseSpec' AND result='denied'").length).toBeGreaterThanOrEqual(3)
    const ro = await w.agent('reader', ['read'])
    expect((await ro.req('POST', url, { body: { body: 'y', note: 'x' }, headers: { 'if-match': etag } })).statusCode).toBe(403)
    const ok = await w.ceoMatch('POST', url, etag, { body: 'Yeni gövde', note: 'v2' })
    expect(ok.statusCode, ok.body).toBe(201)
    const rej = await w.ceoMatch('POST', `/specs/${spec.id}:reject`, etagOf(await w.ceo('GET', `/specs/${spec.id}`)), { reason: 'vazgeçildi', confirm: true })
    expect(rej.statusCode, rej.body).toBe(200)
    const after = await w.ceoMatch('POST', url, etagOf(rej), { body: 'v3', note: 'x' })
    expect([after.statusCode, problem(after).subcode]).toEqual([409, 'wrong_stage'])
  })
})

describe('T-19 değişiklik isteği ve ret (K-9, K-10, KA-8)', () => {
  it('değişiklik isteği: changes_requested, bekleyen imza onayı rejected, yorum + bildirim; gerekçe zorunlu; ajan 403; signed 409; sonra revize edilebilir', async () => {
    w = await recEnv()
    const p = await w.project()
    const a = await w.agent('spec-writer', ['read', 'write:specs'])
    const { spec } = await w.spec(p.id, 1)
    await w.submit(spec.id)
    const cur = await w.getSpec(spec.id)
    const ag = await a.req('POST', `/specs/${spec.id}:request-change`, { body: { reason: 'x' }, headers: { 'if-match': cur.etag } })
    expect([ag.statusCode, problem(ag).code]).toEqual([403, 'agent_not_allowed'])
    expect(w.env.auditRows("action='requestSpecChange' AND result='denied'")).toHaveLength(1)
    expect((await w.ceoMatch('POST', `/specs/${spec.id}:request-change`, cur.etag, { reason: '' })).statusCode).toBe(422)
    const r = await w.ceoMatch('POST', `/specs/${spec.id}:request-change`, cur.etag, { reason: 'Kapsam net değil' })
    expect(r.statusCode, r.body).toBe(200)
    expect(body(r)).toMatchObject({ status: 'changes_requested', comments: [{ author: 'ceo', text: 'Değişiklik istendi: Kapsam net değil' }] })
    expect(row('approval', 'spec_id = ?', spec.id)).toMatchObject({ status: 'rejected', decision_note: 'Kapsam net değil', decided_by: 'ceo' })
    expect(w.env.auditRows("action='requestSpecChange' AND result='ok'")[0]).toMatchObject({ reason: 'Kapsam net değil' })
    const rev = await a.req('POST', `/specs/${spec.id}/versions`, { body: { body: 'Düzeltilmiş gövde', note: 'düzeltildi' }, headers: { 'if-match': etagOf(r) } })
    expect(rev.statusCode, rev.body).toBe(201)
    expect(body(rev)).toMatchObject({ n: 2, status: 'awaiting_signature', signatureRevoked: false })
    // imzalı spec'e uygulanamaz
    expect((await w.sign(spec.id)).statusCode).toBe(200)
    const signed = await w.ceoMatch('POST', `/specs/${spec.id}:request-change`, etagOf(await w.ceo('GET', `/specs/${spec.id}`)), { reason: 'geç' })
    expect([signed.statusCode, problem(signed).subcode]).toEqual([409, 'wrong_stage'])
  })

  it('kalıcı ret: confirm:true ve gerekçe zorunlu; rejected son durum; bekleyen onay rejected; ajan 403; tekrar 409', async () => {
    w = await recEnv()
    const p = await w.project()
    const a = await w.agent('spec-writer', ['read', 'write:specs'])
    const { spec } = await w.spec(p.id, 1)
    await w.submit(spec.id)
    const cur = await w.getSpec(spec.id)
    const url = `/specs/${spec.id}:reject`
    expect((await a.req('POST', url, { body: { reason: 'x', confirm: true }, headers: { 'if-match': cur.etag } })).statusCode).toBe(403)
    expect((await w.ceoMatch('POST', url, cur.etag, { reason: 'x' })).statusCode).toBe(422)
    expect((await w.ceoMatch('POST', url, cur.etag, { reason: 'x', confirm: false })).statusCode).toBe(422)
    expect((await w.ceoMatch('POST', url, cur.etag, { reason: '', confirm: true })).statusCode).toBe(422)
    const r = await w.ceoMatch('POST', url, cur.etag, { reason: 'Bu yön yanlış', confirm: true })
    expect(r.statusCode, r.body).toBe(200)
    expect(body(r).status).toBe('rejected')
    expect(row('approval', 'spec_id = ?', spec.id)).toMatchObject({ status: 'rejected', decision_note: 'Bu yön yanlış' })
    const again = await w.ceoMatch('POST', url, etagOf(r), { reason: 'tekrar', confirm: true })
    expect([again.statusCode, problem(again).subcode]).toEqual([409, 'wrong_stage'])
    expect(w.env.auditRows("action='rejectSpec' AND result='ok'")[0]).toMatchObject({ reason: 'Bu yön yanlış' })
  })
})

describe('T-19 lane, kapı ekleme, sürümler, fark', () => {
  it('lane (yalnız CEO, draft|review): kapılar yeniden hesaplanır; kapı ekleme yalnız yazar ajan; lane\'in istediği kapı tekrar eklenemez', async () => {
    w = await recEnv()
    const { writer, spec, etag } = await agentSpec(1)
    const other = await w.agent('other-writer', ['read', 'write:specs'])
    const lane = (b: unknown, et: string, who = w.ceo) => who === w.ceo ? w.ceoMatch('PATCH', `/specs/${spec.id}/lane`, et, b) : (who as any).req('PATCH', `/specs/${spec.id}/lane`, { body: b, headers: { 'if-match': et } }) // eslint-disable-line @typescript-eslint/no-explicit-any
    const ag = await lane({ lane: 3 }, etag, writer as never)
    expect([ag.statusCode, problem(ag).code]).toEqual([403, 'agent_not_allowed'])
    expect((await lane({ lane: 5 }, etag)).statusCode).toBe(422)
    const add = (who: any, g: string) => who.req('POST', `/specs/${spec.id}/gates`, { body: { gate: g } }) // eslint-disable-line @typescript-eslint/no-explicit-any
    expect((await add(other, 'architecture-board')).statusCode).toBe(403)
    const ok = await add(writer, 'architecture-board')
    expect(ok.statusCode, ok.body).toBe(200)
    expect(body(ok).gates).toEqual([{ name: 'spec-critic', status: 'na' }, { name: 'appsec', status: 'na' }, { name: 'architecture-board', status: 'pending' }])
    const dup = await add(writer, 'architecture-board')
    expect([dup.statusCode, problem(dup).code]).toEqual([409, 'rule_violation'])
    // lane yükselince lane kapıları gelir, eklenen kapı korunur
    const r = await lane({ lane: 2 }, etagOf(await w.ceo('GET', `/specs/${spec.id}`)))
    expect(r.statusCode, r.body).toBe(200)
    expect(body(r)).toMatchObject({ lane: 2, status: 'draft' })
    expect(body(r).gates.map((g: Json) => g.status)).toEqual(['pending', 'pending', 'pending'])
    // lane düşünce kapılar kaldırılmaz (domain: istenen kapı kaldırılamaz)
    const down = await lane({ lane: 1 }, etagOf(r))
    expect(body(down)).toMatchObject({ lane: 1 })
    expect(body(down).gates.map((g: Json) => g.status)).toEqual(['pending', 'pending', 'pending'])
    // incelemedeki spec'te lane değişir; awaiting_signature'da değişmez
    await writer.req('POST', `/specs/${spec.id}:submit`, { headers: { 'if-match': etagOf(down) } })
    const cur = await w.ceo('GET', `/specs/${spec.id}`)
    expect(body(cur).status).toBe('review')
    expect((await lane({ lane: 3 }, etagOf(cur))).statusCode).toBe(200)
  })

  it('sürümler ve fark: liste, sürüm gövdesi, 404; fark satırları (eq/add/del); önceki sürüm yoksa hepsi add', async () => {
    w = await recEnv()
    const p = await w.project()
    const { spec, etag } = await w.spec(p.id, 1, { body: 'a\nb\nc' })
    const d1 = body(await w.ceo('GET', `/specs/${spec.id}/diff`))
    expect(d1).toMatchObject({ from: null, to: { n: 1 }, lines: [{ op: 'add', text: 'a' }, { op: 'add', text: 'b' }, { op: 'add', text: 'c' }] })
    expect((await w.ceoMatch('POST', `/specs/${spec.id}/versions`, etag, { body: 'a\nB\nc\nd', note: 'v2' })).statusCode).toBe(201)
    const d2 = body(await w.ceo('GET', `/specs/${spec.id}/diff`))
    expect(d2.from).toMatchObject({ n: 1, label: '0.1' })
    expect(d2.to).toMatchObject({ n: 2, label: '0.2' })
    expect(d2.lines).toEqual([{ op: 'eq', text: 'a' }, { op: 'del', text: 'b' }, { op: 'add', text: 'B' }, { op: 'eq', text: 'c' }, { op: 'add', text: 'd' }])
    expect(body(await w.ceo('GET', `/specs/${spec.id}/diff?from=1&to=1`)).lines.every((l: Json) => l.op === 'eq')).toBe(true)
    expect((await w.ceo('GET', `/specs/${spec.id}/diff?from=9`)).statusCode).toBe(404)
    const vs = body(await w.ceo('GET', `/specs/${spec.id}/versions`))
    expect(vs.map((v: Json) => [v.n, v.label])).toEqual([[1, '0.1'], [2, '0.2']])
    expect(vs[0]).not.toHaveProperty('body')
    expect(body(await w.ceo('GET', `/specs/${spec.id}/versions/1`))).toMatchObject({ n: 1, body: 'a\nb\nc', author: 'ceo' })
    expect((await w.ceo('GET', `/specs/${spec.id}/versions/7`)).statusCode).toBe(404)
  })

  it('liste: f.status, f.lane, sort=key:asc, sayfalama; ajan proje kapsamı dışı 404/boş', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const q = await w.project('IA')
    await w.spec(p.id, 1)
    await w.spec(p.id, 2)
    await w.spec(q.id, 3)
    expect(body(await w.ceo('GET', '/specs')).total).toBe(3)
    expect(body(await w.ceo('GET', '/specs?f.lane=3')).items.map((s: Json) => s.key)).toEqual(['spec-0003'])
    expect(body(await w.ceo('GET', '/specs?project=SR&sort=key:desc')).items.map((s: Json) => s.key)).toEqual(['spec-0002', 'spec-0001'])
    expect(body(await w.ceo('GET', '/specs?f.status=signed')).total).toBe(0)
    const pg = body(await w.ceo('GET', '/specs?limit=2&sort=key:asc'))
    expect(pg.nextCursor).toBeTruthy()
    expect(body(await w.ceo('GET', `/specs?limit=2&sort=key:asc&cursor=${pg.nextCursor}`)).items.map((s: Json) => s.key)).toEqual(['spec-0003'])
    const scoped = await w.agent('scoped', ['read'], [p.id])
    expect(body(await scoped.req('GET', '/specs')).total).toBe(2)
    expect((await scoped.req('GET', '/specs/spec-0003')).statusCode).toBe(404)
    void idemKey
  })
})
