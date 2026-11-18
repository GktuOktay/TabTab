import { afterEach, describe, expect, it } from 'vitest'
import { problem } from '../work/env.js'
import { body, idemKey, recEnv, type Json, type RecEnv } from './env.js'

let w: RecEnv
afterEach(async () => w?.close())

const ID = '01J9Z3K8M6Q4W2T7V5X1B0C8DE'
const dummyAssertion = { id: 'AAAA', rawId: 'AAAA', type: 'public-key', response: { clientDataJSON: 'AAAA', authenticatorData: 'AAAA', signature: 'AAAA' } }
const NONCE = 'n'.repeat(22)

type M = 'POST' | 'PATCH' | 'PUT' | 'DELETE'
const REQUIRED: Array<[M, string, Json?]> = [
  ['POST', `/questions/${ID}/answer`, { custom: 'x' }],
  ['POST', `/questions/${ID}:withdraw`, { reason: 'x' }],
  ['POST', `/questions/${ID}:to-decision`],
  ['POST', `/decisions/${ID}:accept`, { optionId: 'a', nonce: NONCE, assertion: dummyAssertion }],
  ['POST', `/decisions/${ID}:supersede`, { title: 't', context: 'c', options: [{ label: 'x', summary: 's' }], nonce: NONCE, assertion: dummyAssertion }],
  ['POST', `/specs/${ID}:submit`],
  ['POST', `/specs/${ID}/versions`, { body: 'x', note: 'y' }],
  ['POST', `/specs/${ID}/sign`, { versionN: 1, bodyHash: 'a'.repeat(64), nonce: NONCE, assertion: dummyAssertion }],
  ['POST', `/specs/${ID}:request-change`, { reason: 'x' }],
  ['POST', `/specs/${ID}:reject`, { reason: 'x', confirm: true }],
  ['PATCH', `/specs/${ID}/lane`, { lane: 2 }],
  ['POST', `/approvals/${ID}/decide`, { decision: 'rejected', note: 'x' }],
  ['POST', `/expectations/${ID}:complete`, {}],
  ['PATCH', `/issues/${ID}/visibility`, { visibility: 'customer' }],
]

// If-Match yok → 428; muaf uçlar → 428 yok (§8.1, C-15).
const EXEMPT: Array<[M, string, Json?]> = [
  ['POST', `/questions/${ID}/comments`, { text: 'x' }],
  ['POST', `/decisions/${ID}/comments`, { text: 'x' }],
  ['POST', `/specs/${ID}/comments`, { text: 'x' }],
  ['POST', '/questions', { projectId: ID, title: 'x' }],
  ['POST', '/approvals', { projectId: ID, type: 'push', action: 'x', impact: 'y', reversible: true, evidence: [] }],
  ['POST', '/expectations', { projectId: ID, title: 'x', description: 'y' }],
  ['PUT', `/specs/${ID}/versions/1/gates/spec-critic`, { status: 'passed' }],
  ['POST', `/specs/${ID}/gates`, { gate: 'appsec' }],
  ['POST', `/decisions/${ID}:create-spec`, {}],
  ['POST', '/notifications:mark-read', { all: true }],
  ['POST', '/answers:ack', { upTo: 0 }],
]

describe('KA-14 If-Match matrisi (yeni uçlar)', () => {
  it.each(REQUIRED.map((r) => [`${r[0]} ${r[1].replace(ID, '{id}')}`, r] as const))('%s: If-Match yok 428, biçim dışı 400, eski sürüm 412 (kayıt varsa)', async (_n, [method, path, b]) => {
    w = await recEnv()
    const r = await w.ceo(method, path, { ...(b ? { body: b } : {}) })
    expect([r.statusCode, problem(r).code], r.body).toEqual([428, 'precondition_required'])
    const bad = await w.ceo(method, path, { ...(b ? { body: b } : {}), headers: { 'if-match': 'bozuk' } })
    expect([bad.statusCode, problem(bad).code]).toEqual([400, 'bad_request'])
    expect(w.env.auditRows("result='denied'")).toHaveLength(0) // 400/428 denetim satırı yazmaz (§20.5)
  })

  it.each(EXEMPT.map((r) => [`${r[0]} ${r[1].replace(ID, '{id}')}`, r] as const))('%s: muaf (428 yok)', async (_n, [method, path, b]) => {
    w = await recEnv()
    const r = await w.ceo(method, path, { ...(b ? { body: b } : {}) })
    expect(r.statusCode, r.body).not.toBe(428)
  })

  it('eski sürüm 412 + kayıt değişmez: soru, spec, onay, beklenen (gerçek kayıtlarla)', async () => {
    w = await recEnv()
    const p = await w.project()
    const q = body(await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'x' } }))
    const { spec } = await w.spec(p.id, 1)
    const ex = body(await w.ceo('POST', '/expectations', { body: { projectId: p.id, title: 'x', description: 'y' } }))
    const stale = (id: string) => ({ 'if-match': `W/"${id}:99"` })
    const cases: Array<[string, string, Json]> = [
      [`/questions/${q.id}/answer`, q.id, { custom: 'x' }],
      [`/questions/${q.id}:withdraw`, q.id, { reason: 'x' }],
      [`/specs/${spec.id}:submit`, spec.id, {}],
      [`/specs/${spec.id}/versions`, spec.id, { body: 'yeni', note: 'n' }],
      [`/specs/${spec.id}:request-change`, spec.id, { reason: 'x' }],
      [`/expectations/${ex.id}:complete`, ex.id, {}],
    ]
    for (const [path, id, b] of cases) {
      const r = await w.ceo('POST', path, { body: b, headers: stale(id) })
      expect([r.statusCode, problem(r).code], path).toEqual([412, 'precondition_failed'])
    }
    expect(w.env.auditRows("result='denied'")).toHaveLength(0)
    expect(w.count('spec_version')).toBe(1)
  })
})

describe('idempotency matrisi (yeni oluşturma uçları)', () => {
  it('aynı anahtar + aynı gövde → ilk yanıt (tek kayıt); farklı gövde 422 idempotency_mismatch; anahtar yok 428 (ajan)', async () => {
    w = await recEnv()
    const p = await w.project()
    const a = await w.agent('worker', ['read', 'write:questions', 'write:approvals'])
    const key = idemKey()
    const send = (title: string) => a.req('POST', '/questions', { body: { projectId: p.id, title }, headers: { 'idempotency-key': key } })
    const first = await send('Bir')
    expect(first.statusCode).toBe(201)
    const again = await send('Bir')
    expect(again.statusCode).toBe(201)
    expect(body(again)).toEqual(body(first))
    expect(again.headers['idempotency-replayed']).toBe('true')
    expect(w.count('question')).toBe(1)
    const diff = await send('İki')
    expect([diff.statusCode, problem(diff).code]).toEqual([422, 'idempotency_mismatch'])
    const k2 = idemKey()
    const ap = { projectId: p.id, type: 'push', action: 'x', impact: 'y', reversible: true, evidence: [] }
    const r1 = await a.req('POST', '/approvals', { body: ap, headers: { 'idempotency-key': k2 } })
    const r2 = await a.req('POST', '/approvals', { body: ap, headers: { 'idempotency-key': k2 } })
    expect([r1.statusCode, r2.statusCode, body(r2).id]).toEqual([201, 201, body(r1).id])
    expect(w.count('approval')).toBe(1)
    expect((await a.req('POST', '/approvals', { body: ap })).statusCode).toBe(428)
  })
})
