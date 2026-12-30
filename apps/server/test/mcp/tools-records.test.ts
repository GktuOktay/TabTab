import { afterEach, describe, expect, it } from 'vitest'
import { ALL_SCOPES, call, idem, mcpEnv, type McpEnv } from './env.js'

// Spec, kapı, onay, yorum, karar ve okuma araçları (§9.2, §20.14).
let m: McpEnv
afterEach(async () => m?.close())

describe('spec araçları', () => {
  it('create_spec_from_decision → get_spec → revise_spec → submit_spec; aynı gövde same_body; sürüm çakışması 412; denetim via=mcp', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const dec = await m.decision(p.id)
    const a = await m.legacyAgent('spec-writer', [...ALL_SCOPES, 'gate:spec-critic'])
    const c = await m.client(a.token)
    const cr = await call(c, 'create_spec_from_decision', { decisionId: dec.id, title: 'Spec başlığı', body: '# Gövde v1', lane: 2, idempotencyKey: idem() })
    expect(cr.isError, JSON.stringify(cr.s)).toBe(false)
    expect(cr.s).toMatchObject({ versionN: 1, version: 1 })
    const got = await call(c, 'get_spec', { idOrKey: cr.s.key })
    expect(got.s.spec).toMatchObject({ id: cr.s.specId, status: 'draft', versionN: 1, currentVersionN: 1, lane: 2, signed: false, author: 'spec-writer' })
    expect(got.s.spec.bodyHash).toMatch(/^[0-9a-f]{64}$/)
    expect(got.s.untrusted.body).toBe('# Gövde v1')
    expect(JSON.stringify({ ...got.s, untrusted: undefined })).not.toContain('Gövde')
    expect(got.s.gates.length).toBeGreaterThan(0)

    expect((await call(c, 'revise_spec', { id: cr.s.specId, ifRowVersion: got.s.version, body: '# Gövde v1', note: 'aynı' })).s).toMatchObject({ code: 'rule_violation', subcode: 'same_body' })
    expect((await call(c, 'revise_spec', { id: cr.s.specId, ifRowVersion: 99, body: '# v2', note: 'n' })).s.status).toBe(412)
    const sub = await call(c, 'submit_spec', { id: cr.s.specId, ifRowVersion: got.s.version })
    expect(sub.isError, JSON.stringify(sub.s)).toBe(false)
    expect(sub.s.status).toBe('review')
    const rev = await call(c, 'revise_spec', { id: cr.s.specId, ifRowVersion: sub.s.version, body: '# Gövde v2', note: 'düzeltme' })
    expect(rev.isError, JSON.stringify(rev.s)).toBe(false)
    expect(rev.s).toMatchObject({ versionN: 2, status: 'review', signatureRevoked: false, reblocked: [] })
    const v1 = await call(c, 'get_spec', { idOrKey: cr.s.specId, versionN: 1 })
    expect(v1.s.untrusted.body).toBe('# Gövde v1')
    expect(v1.s.spec).toMatchObject({ versionN: 1, currentVersionN: 2 })
    expect((await call(c, 'get_spec', { idOrKey: cr.s.specId, versionN: 9 })).s.code).toBe('not_found')
    expect((await call(c, 'submit_spec', { id: cr.s.specId, ifRowVersion: rev.s.version })).s).toMatchObject({ code: 'rule_violation', subcode: 'wrong_stage' })
    expect(m.env.auditRows("actor_id='spec-writer' AND result='ok'").map((r) => [r.action, r.via])).toEqual([
      ['createSpecFromDecision', 'mcp'],
      ['submitSpec', 'mcp'],
      ['reviseSpec', 'mcp'],
    ])
  })

  it('kapılar: gate:<ad> kapsamı, self_review, wrong_stage; failed bulgu ister; close_finding yalnız bulguyu açan kapının kapsamıyla; imza hiçbir yoldan ajanla olmaz', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const { spec } = await m.spec(p.id, 2)
    const author = await m.agent('spec-writer', ALL_SCOPES)
    const critic = await m.legacyAgent('critic', ['read', 'gate:spec-critic'])
    const sec = await m.legacyAgent('security', ['read', 'gate:appsec'])
    const noGate = await m.agent('no-gate', ['read', 'write:specs'])
    expect((await m.submit(spec.id)).statusCode).toBe(200)
    const cc = await m.client(critic.token)

    expect((await call(await m.client(noGate.token), 'record_gate_result', { specId: spec.id, versionN: 1, gate: 'spec-critic', status: 'passed' })).s.code).toBe('scope_missing')
    expect((await call(await m.client(sec.token), 'record_gate_result', { specId: spec.id, versionN: 1, gate: 'spec-critic', status: 'passed' })).s.code).toBe('scope_missing')
    expect((await call(cc, 'record_gate_result', { specId: spec.id, versionN: 1, gate: 'spec-critic', status: 'failed' })).isError).toBe(true)
    expect((await call(cc, 'record_gate_result', { specId: spec.id, versionN: 1, gate: 'spec-critic', status: 'passed', findings: [{ severity: 'low', text: 'x' }] })).isError).toBe(true)

    const failed = await call(cc, 'record_gate_result', { specId: spec.id, versionN: 1, gate: 'spec-critic', status: 'failed', findings: [{ severity: 'high', text: 'Eksik kabul ölçütü' }], note: 'bak' })
    expect(failed.isError, JSON.stringify(failed.s)).toBe(false)
    expect(failed.s.gateStatus).toBe('failed')
    const got = await call(cc, 'get_spec', { idOrKey: spec.id })
    const finding = got.s.untrusted.findings.find((f: { text: string }) => f.text === 'Eksik kabul ölçütü')
    expect(finding).toMatchObject({ gate: 'spec-critic', severity: 'high', open: true })

    // başka kapının kapsamı bulguyu kapatamaz; açan kapı kapatır
    const other = await call(await m.client(sec.token), 'close_finding', { specId: spec.id, findingId: finding.id, note: 'x' })
    expect(other.isError).toBe(true)
    expect(other.s.status).toBe(403)
    const closed = await call(cc, 'close_finding', { specId: spec.id, findingId: finding.id, note: 'giderildi' })
    expect(closed.isError, JSON.stringify(closed.s)).toBe(false)
    expect(closed.s).toEqual({ ok: true })
    expect((await call(await m.client(noGate.token), 'close_finding', { specId: spec.id, findingId: finding.id, note: 'x' })).s.code).toBe('scope_missing')

    const rows = m.env.auditRows("actor_id='critic' AND result='ok'")
    expect(rows.map((r) => [r.action, r.via])).toEqual([
      ['passGate', 'mcp'],
      ['closeFinding', 'mcp'],
    ])
    // CEO imzası olmadan spec imzalı sayılmaz
    expect((await call(cc, 'get_spec', { idOrKey: spec.id })).s.spec.signed).toBe(false)
    void author
  })

  it('self_review: spec yazarı kendi spec\'inin kapısını geçemez', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const dec = await m.decision(p.id)
    const a = await m.legacyAgent('spec-writer', [...ALL_SCOPES, 'gate:spec-critic'])
    const c = await m.client(a.token)
    const cr = await call(c, 'create_spec_from_decision', { decisionId: dec.id, body: '# v1', lane: 2, idempotencyKey: idem() })
    const got = await call(c, 'get_spec', { idOrKey: cr.s.specId })
    expect((await call(c, 'submit_spec', { id: cr.s.specId, ifRowVersion: got.s.version })).isError).toBe(false)
    const r = await call(c, 'record_gate_result', { specId: cr.s.specId, versionN: 1, gate: 'spec-critic', status: 'passed' })
    expect(r.isError).toBe(true)
    expect(r.s.code === 'self_review' || r.s.subcode === 'self_review' || r.s.code === 'rule_violation').toBe(true)
  })
})

describe('onay, yorum, karar, okuma', () => {
  it('request_approval / get_approval: yalnız kendi isteği; CEO kararı tool ile verilemez; not untrusted', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const a = await m.agent('dev-a', ALL_SCOPES)
    const b = await m.agent('dev-b', ALL_SCOPES)
    const c = await m.client(a.token)
    const r = await call(c, 'request_approval', { projectId: p.id, type: 'push', action: 'git push origin main', impact: 'main güncellenir', reversible: false, evidence: ['test yeşil'], idempotencyKey: idem() })
    expect(r.isError, JSON.stringify(r.s)).toBe(false)
    expect(r.s.key).toBeDefined()
    const got = await call(c, 'get_approval', { id: r.s.approvalId })
    expect(got.s).toMatchObject({ status: 'pending', decision: null, untrusted: { note: '' } })
    expect((await call(await m.client(b.token), 'get_approval', { id: r.s.approvalId })).s.code).toBe('not_found')
    expect((await call(c, 'request_approval', { projectId: p.id, type: 'imza', action: 'x', impact: 'y', reversible: true, evidence: [], idempotencyKey: idem() })).isError).toBe(true)
    expect(m.env.auditRows("action='requestApproval'").at(-1)).toMatchObject({ actor_id: 'dev-a', via: 'mcp' })
    expect((await call(c, 'request_approval', { projectId: p.id, type: 'push', action: 'x', impact: 'y', reversible: true, evidence: [] })).isError).toBe(true) // anahtar zorunlu
  })

  it('comment: dört kayıt türüne iç yorum; get_issue/get_question yorumları untrusted altında gösterir; olmayan kayıt not_found', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const dec = await m.decision(p.id)
    const { spec } = await m.spec(p.id, 1)
    const i = await m.issue(p.id)
    const a = await m.agent('dev-a', ALL_SCOPES)
    const c = await m.client(a.token)
    const q = await call(c, 'ask_question', { projectId: p.id, title: 'S', idempotencyKey: idem() })
    for (const [recordType, id] of [['issue', i.id], ['question', q.s.id], ['decision', dec.id], ['spec', spec.id]] as const) {
      const r = await call(c, 'comment', { recordType, id, text: `yorum ${recordType}` })
      expect(r.isError, `${recordType} ${JSON.stringify(r.s)}`).toBe(false)
      expect(r.s.commentId).toEqual(expect.any(String))
    }
    expect((await call(c, 'get_issue', { idOrKey: i.key })).s.untrusted.comments[0]).toMatchObject({ text: 'yorum issue', author: 'dev-a' })
    expect((await call(c, 'get_question', { idOrKey: q.s.id })).s.untrusted.comments[0]).toMatchObject({ text: 'yorum question' })
    expect((await call(c, 'get_decision', { idOrKey: dec.id })).s.untrusted.comments[0]).toMatchObject({ text: 'yorum decision' })
    expect((await call(c, 'get_spec', { idOrKey: spec.id })).s.untrusted.comments[0]).toMatchObject({ text: 'yorum spec' })
    expect((await call(c, 'comment', { recordType: 'issue', id: 'SR-999', text: 'x' })).s.code).toBe('not_found')
    expect((await call(c, 'comment', { recordType: 'issue', id: i.id, text: '' })).isError).toBe(true)
    expect(m.env.auditRows("actor_id='dev-a' AND result='ok' AND action LIKE '%omment%'").every((r) => r.via === 'mcp')).toBe(true)
  })

  it('list_decisions / get_decision: seçenekler, seçilen şık, bağlam untrusted', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const dec = await m.decision(p.id)
    const a = await m.agent('reader', ['read'])
    const c = await m.client(a.token)
    const list = await call(c, 'list_decisions', { status: ['accepted'] })
    expect(list.s.items.map((d: { id: string }) => d.id)).toEqual([dec.id])
    expect(list.s.items[0].chosenOptionId).toEqual(expect.any(String))
    const got = await call(c, 'get_decision', { idOrKey: dec.key })
    expect(got.s.decision).toMatchObject({ id: dec.id, status: 'accepted' })
    expect(got.s.options.length).toBe(2)
    expect(got.s.untrusted).toHaveProperty('context')
    expect((await call(c, 'get_decision', { idOrKey: 'D-1' })).s.code).toBe('ambiguous_key')
  })

  it('list_expectations, list_notifications (iç dahil, okundu yok), get_my_audit (yalnız kendi satırları)', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const a = await m.agent('dev-a', ALL_SCOPES, [p.id])
    const b = await m.agent('dev-b', ALL_SCOPES, [p.id])
    const c = await m.client(a.token)
    const ex = await a.req('POST', '/expectations', { body: { projectId: p.id, title: 'Beklenen', description: 'AÇIKLAMA' }, headers: { 'idempotency-key': idem() } })
    expect(ex.statusCode, ex.body).toBe(201)
    await call(c, 'ask_question', { projectId: p.id, title: 'Bildirim başlığı', idempotencyKey: idem() })
    await call(await m.client(b.token), 'ask_question', { projectId: p.id, title: 'Başkası', idempotencyKey: idem() })

    const exp = await call(c, 'list_expectations', { status: ['open'] })
    expect(exp.s.items).toHaveLength(1)
    expect(exp.s.items[0]).toMatchObject({ status: 'open', untrusted: { title: 'Beklenen', description: 'AÇIKLAMA' } })
    expect(JSON.stringify(exp.s.items[0], (k, v) => (k === 'untrusted' ? undefined : v))).not.toContain('AÇIKLAMA')

    const notes = await call(c, 'list_notifications', { project: 'SR' })
    expect(notes.s.items.length).toBeGreaterThanOrEqual(2)
    expect(notes.s.items[0]).toHaveProperty('untrusted.title')
    expect(notes.s.items[0]).not.toHaveProperty('read')
    expect((await call(c, 'list_notifications', { since: '2099-01-01T00:00:00Z' })).s.items).toEqual([])

    const mine = await call(c, 'get_my_audit', {})
    expect(mine.s.items.length).toBeGreaterThan(0)
    expect(mine.s.items.every((r: { action: string }) => typeof r.action === 'string')).toBe(true)
    expect(m.env.auditRows("actor_id='dev-b'").length).toBeGreaterThan(0)
    const denied = await call(c, 'get_my_audit', { result: 'denied' })
    expect(denied.s.items).toEqual([])
    const big = Math.max(...mine.s.items.map((r: { seq: number }) => r.seq))
    expect((await call(c, 'get_my_audit', { since: big })).s.items).toEqual([])
    // başka ajanın satırı bu çıktıda yok
    const seqsB = m.env.auditRows("actor_id='dev-b'").map((r) => r.seq as number)
    expect(mine.s.items.some((r: { seq: number }) => seqsB.includes(r.seq))).toBe(false)
  })
})
