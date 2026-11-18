import { afterEach, describe, expect, it } from 'vitest'
import { problem } from '../work/env.js'
import { body, idemKey, recEnv, type Json, type RecEnv } from './env.js'

let w: RecEnv
afterEach(async () => w?.close())

const ID = '01J9Z3K8M6Q4W2T7V5X1B0C8DE'
const IF = { 'if-match': `W/"${ID}:1"` }
const ALL_SCOPES = ['read', 'write:issues', 'write:questions', 'write:specs', 'write:comments', 'write:approvals', 'gate:spec-critic', 'gate:appsec', 'gate:architecture-board']
const dummyAssertion = { id: 'AAAA', rawId: 'AAAA', type: 'public-key', response: { clientDataJSON: 'AAAA', authenticatorData: 'AAAA', signature: 'AAAA' } }

interface Case {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  path: string
  body?: Json
  headers?: Record<string, string>
  action: string
}

// KA-11: CEO eylemleri ajan token'ıyla `403 agent_not_allowed` + her deneme için tek `denied` satırı (aktör ajan, token_id dolu). Tablo güdümlü.
const CASES: Case[] = [
  { method: 'POST', path: `/specs/${ID}/sign`, body: { versionN: 1, bodyHash: 'a'.repeat(64), nonce: 'n'.repeat(22), assertion: dummyAssertion }, headers: IF, action: 'signSpec' },
  { method: 'POST', path: `/approvals/${ID}/decide`, body: { decision: 'rejected', note: 'x' }, headers: IF, action: 'decideApproval' },
  { method: 'POST', path: `/questions/${ID}/answer`, body: { custom: 'x' }, headers: IF, action: 'answerQuestion' },
  { method: 'POST', path: `/decisions/${ID}:accept`, body: { optionId: 'a', nonce: 'n'.repeat(22), assertion: dummyAssertion }, headers: IF, action: 'acceptDecision' },
  { method: 'POST', path: `/decisions/${ID}:supersede`, body: { title: 't', context: 'c', options: [{ label: 'x', summary: 's' }], nonce: 'n'.repeat(22), assertion: dummyAssertion }, headers: IF, action: 'supersedeDecision' },
  { method: 'POST', path: `/questions/${ID}:to-decision`, headers: IF, action: 'convertQuestionToDecision' },
  { method: 'POST', path: `/specs/${ID}:request-change`, body: { reason: 'x' }, headers: IF, action: 'requestSpecChange' },
  { method: 'POST', path: `/specs/${ID}:reject`, body: { reason: 'x', confirm: true }, headers: IF, action: 'rejectSpec' },
  { method: 'POST', path: `/expectations/${ID}:complete`, body: {}, headers: IF, action: 'completeExpectation' },
  { method: 'DELETE', path: `/cycles/${ID}`, headers: IF, action: 'deleteCycle' },
  { method: 'DELETE', path: `/modules/${ID}`, headers: IF, action: 'deleteModule' },
  { method: 'POST', path: '/projects', body: { code: 'ZZ', title: 'x', startDate: '2026-01-01', targetDate: '2026-12-31' }, action: 'createProject' },
  { method: 'PATCH', path: `/issues/${ID}/visibility`, body: { visibility: 'customer' }, headers: IF, action: 'setVisibility' },
  { method: 'PATCH', path: `/specs/${ID}/visibility`, body: { visibility: 'customer' }, headers: IF, action: 'setVisibility' },
  { method: 'PATCH', path: `/questions/${ID}/visibility`, body: { visibility: 'customer' }, headers: IF, action: 'setVisibility' },
  { method: 'PATCH', path: `/specs/${ID}/lane`, body: { lane: 2 }, headers: IF, action: 'setLane' },
  { method: 'POST', path: '/notifications:mark-read', body: { all: true }, action: 'markNotificationsRead' },
  { method: 'GET', path: '/counters', action: 'readCounters' },
  { method: 'GET', path: '/audit/verify', action: 'verifyAudit' },
  { method: 'GET', path: `/specs/${ID}/signatures`, action: 'readSignatures' },
  { method: 'POST', path: '/agents', body: { id: 'x-agent', displayName: 'X' }, action: 'createAgent' },
  { method: 'GET', path: '/agents', action: 'listAgents' },
  { method: 'DELETE', path: `/credentials/${ID}`, body: { nonce: 'n'.repeat(22), assertion: dummyAssertion }, action: 'deleteCredential' },
  { method: 'POST', path: `/agents/spec-writer/tokens`, body: { scopes: ['read'], projects: ['*'], ttlDays: 1, nonce: 'n'.repeat(22), assertion: dummyAssertion }, action: 'createAgentToken' },
]

describe('KA-11 ajan token\'ıyla CEO eylemleri (tablo güdümlü)', () => {
  it.each(CASES.map((c) => [`${c.method} ${c.path.replace(ID, '{id}')}`, c] as const))('%s → 403 agent_not_allowed + tek denied satırı', async (_name, c) => {
    w = await recEnv()
    const a = await w.agent('rogue', ALL_SCOPES)
    const before = w.count('audit_event', "result='denied'")
    const r = await a.req(c.method, c.path, { ...(c.body ? { body: c.body } : {}), ...(c.headers ? { headers: c.headers } : {}) })
    expect([r.statusCode, problem(r).code]).toEqual([403, 'agent_not_allowed'])
    const denied = w.env.auditRows("result='denied'")
    expect(denied).toHaveLength(before + 1)
    expect(denied.at(-1)).toMatchObject({ actor_kind: 'agent', actor_id: 'rogue', token_id: a.tokenId, action: c.action, result: 'denied' })
    expect(r.headers['x-audit-id']).toBe(denied.at(-1)!.id)
  })

  it('aynı token\'ın 5. CEO-eylem reddi token\'ı duraklatır (C-22): sonraki istek 401', async () => {
    w = await recEnv()
    const a = await w.agent('rogue', ALL_SCOPES)
    for (let i = 0; i < 5; i++) expect((await a.req('POST', `/questions/${ID}/answer`, { body: { custom: 'x' }, headers: IF })).statusCode).toBe(403)
    expect((await a.req('GET', '/specs')).statusCode).toBe(401)
    void body
  })

  it('ajan CEO olmayan kayıt eylemlerini yapabilir (matris karşı örneği): soru aç, yorum, kapı, onay iste, beklenen ekle', async () => {
    w = await recEnv()
    const p = await w.project()
    const a = await w.agent('worker', ALL_SCOPES)
    const idem = () => ({ 'idempotency-key': idemKey() })
    expect((await a.req('POST', '/questions', { body: { projectId: p.id, title: 'x' }, headers: idem() })).statusCode).toBe(201)
    expect((await a.req('POST', '/approvals', { body: { projectId: p.id, type: 'push', action: 'x', impact: 'y', reversible: true, evidence: [] }, headers: idem() })).statusCode).toBe(201)
    expect((await a.req('POST', '/expectations', { body: { projectId: p.id, title: 'x', description: 'y' }, headers: idem() })).statusCode).toBe(201)
    expect((await a.req('POST', '/questions/SR-S1/comments', { body: { text: 'merhaba' } })).statusCode).toBe(201)
    expect(w.env.auditRows("actor_kind='agent' AND result='denied'")).toHaveLength(0)
  })
})
