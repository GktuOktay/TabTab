import { afterEach, describe, expect, it } from 'vitest'
import { authorize } from '@tabtab/domain'
import { AppError } from '../../src/http/problem.js'
import { call, ALL_SCOPES, mcpEnv, type McpEnv } from './env.js'

// KA-12: ajan MCP üzerinden imza, onay kararı, karar kabulü ve soru cevabı yapamaz. Birinci katman: araç yok. İkinci katman:
// servis katmanı K-1 (ajan Principal'ı ile doğrudan çağrı `403`). `update_issue` yamasında `status` şema reddi; `comment` soruyu cevaplamaz.
let m: McpEnv
afterEach(async () => m?.close())

const ID = '01J9Z3K8M6Q4W2T7V5X1B0C8DE'
const dummyAssertion = { id: 'AAAA', rawId: 'AAAA', type: 'public-key', response: { clientDataJSON: 'AAAA', authenticatorData: 'AAAA', signature: 'AAAA' } }

describe('KA-12: araç yok', () => {
  it.each(['answer_question', 'sign_spec', 'decide_approval', 'accept_decision', 'supersede_decision', 'convert_question_to_decision', 'complete_expectation', 'request_spec_change', 'reject_spec', 'delete_cycle', 'create_project'])(
    '%s çağrısı araç hatası (bilinmeyen araç)',
    async (name) => {
      m = await mcpEnv()
      const a = await m.agent('rogue', ALL_SCOPES)
      const r = await call(await m.client(a.token), name, { id: ID })
      expect(r.isError).toBe(true)
    },
  )

  it('update_issue yaması status/stateId taşıyamaz (şema reddi); durum yalnız move_issue ile', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const i = await m.issue(p.id)
    const a = await m.agent('writer-a', ALL_SCOPES)
    const c = await m.client(a.token)
    for (const patch of [{ status: 'done' }, { stateId: 'x' }, { title: 'x', status: 'done' }]) {
      const r = await call(c, 'update_issue', { id: i.id, ifRowVersion: i.rowVersion, patch })
      expect(r.isError, JSON.stringify(patch)).toBe(true)
    }
    const after = await m.ceo('GET', `/issues/${i.id}`)
    expect(after.json()).toMatchObject({ status: i.status, rowVersion: i.rowVersion })
  })

  it('comment soruyu cevaplamaz: durum open, cevap yok, question_answer satırı yok', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const a = await m.agent('writer-a', ALL_SCOPES)
    const c = await m.client(a.token)
    const q = await call(c, 'ask_question', { projectId: p.id, title: 'Soru', idempotencyKey: 'ka12-question-1' })
    expect(q.isError, JSON.stringify(q.s)).toBe(false)
    const cm = await call(c, 'comment', { recordType: 'question', id: q.s.id, text: 'cevap: A seçeneği' })
    expect(cm.isError).toBe(false)
    const got = await call(c, 'get_question', { idOrKey: q.s.id })
    expect(got.s.question.status).toBe('open')
    expect(got.s.answer).toBeNull()
    expect(m.count('question_answer')).toBe(0)
  })
})

describe('KA-12: servis katmanı ikinci katman (ajan Principal, doğrudan çağrı)', () => {
  const deny = async (fn: () => unknown): Promise<AppError> => {
    try {
      await fn()
    } catch (e) {
      if (e instanceof AppError) return e
      throw e
    }
    throw new Error('red bekleniyordu')
  }

  it('signSpec, decideApproval, acceptDecision, answerQuestion: 403 ve durum değişmez', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const { spec } = await m.spec(p.id, 1)
    const q = await m.ceo('POST', '/questions', { body: { projectId: p.id, title: 'Soru?', options: [{ label: 'A' }] } })
    const qid = (q.json() as { id: string }).id
    const dec = await m.decision(p.id)
    const a = await m.agent('rogue', ALL_SCOPES)
    const principal = { kind: 'agent' as const, agentId: 'rogue', tokenId: a.tokenId, scopes: ALL_SCOPES as never, projects: '*' as const, via: 'mcp' as const }
    const ctx = { principal, requestId: null }
    const s = m.env.services
    const before = [m.count('signature'), m.count('question_answer'), m.count('approval', "status <> 'pending'")]
    const ap = await a.req('POST', '/approvals', { body: { projectId: p.id, type: 'push', action: 'push', impact: 'x', reversible: true, evidence: [] }, headers: { 'idempotency-key': 'ka12-approval-1' } })
    expect(ap.statusCode, ap.body).toBe(201)
    const approvalId = (ap.json() as { id: string }).id
    const match = { id: ID, rowVersion: 1 }

    // Domain: matriste dört eylem de CEO'ya ayrılmış.
    for (const action of ['signSpec', 'decideApproval', 'acceptDecision', 'answerQuestion']) expect(authorize(principal, action)).toMatchObject({ ok: false, code: 'agent_not_allowed' })

    // Servis: imza ve kabul oturum ister (401), onay kararı ve cevap domain'de `403 agent_not_allowed`.
    const e1 = await deny(() => s.specs.sign(ctx, spec.id, match, { versionN: 1, bodyHash: 'a'.repeat(64), nonce: 'n'.repeat(22), assertion: dummyAssertion as never }))
    const e2 = await deny(() => s.approvals.decide(ctx, approvalId, { decision: 'rejected', note: 'x' }, { id: approvalId, rowVersion: 1 }))
    const e3 = await deny(() => s.decisions.accept(ctx, dec.id, { optionId: 'x', nonce: 'n'.repeat(22), assertion: dummyAssertion as never }, match))
    const e4 = await deny(() => s.questions.answer(ctx, qid, { custom: 'x' }, { id: qid, rowVersion: 1 }))
    expect([e1.status, e3.status].every((x) => x === 401 || x === 403)).toBe(true)
    for (const e of [e2, e4]) expect([e.status, e.code]).toEqual([403, 'agent_not_allowed'])

    expect([m.count('signature'), m.count('question_answer'), m.count('approval', "status <> 'pending'")]).toEqual(before)
  })
})
