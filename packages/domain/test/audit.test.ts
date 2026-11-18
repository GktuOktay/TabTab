import { describe, expect, it } from 'vitest'
import {
  BURST_LIMIT,
  buildAuditRecord,
  buildDeniedRecord,
  burstDecision,
  classifyDenial,
  deny,
  diffJson,
  fixedClock,
  redact,
  sealAuditRecord,
  sequentialIds,
  toMockAuditEvent,
  verifyAuditChain,
  violation,
  type Principal,
} from '../src/index.js'

const clock = fixedClock('2026-11-18T10:00:00.000Z')
const ids = sequentialIds()
const AGENT: Principal = { kind: 'agent', agentId: 'qa-engineer', tokenId: 'tok1', scopes: ['read'], projects: '*', via: 'mcp' }

describe('K-30 olay üretimi', () => {
  it('aktör principal\'dan türer; via ajan token\'ından', () => {
    const r = buildAuditRecord({ principal: AGENT, action: 'createIssue', recordType: 'issue', recordId: 'SR-1', result: 'ok', summary: 's' }, clock, ids)
    expect(r).toMatchObject({ actorKind: 'agent', actorId: 'qa-engineer', tokenId: 'tok1', via: 'mcp', at: '2026-11-18T10:00:00.000Z', result: 'ok' })
    const c = buildAuditRecord({ principal: { kind: 'ceo' }, action: 'x', recordType: 'r', recordId: '1', result: 'ok', summary: 's' }, clock, ids)
    expect(c).toMatchObject({ actorKind: 'ceo', actorId: 'ceo', tokenId: null, via: 'rest' })
  })

  it('redact: gizli anahtarlar ve iç içe değerler maskelenir', () => {
    expect(redact({ a: 1, token: 'x', n: { assertion: 'y', ok: 2 }, l: [{ password: 'p' }] })).toEqual({ a: 1, token: '[gizli]', n: { assertion: '[gizli]', ok: 2 }, l: [{ password: '[gizli]' }] })
  })

  it('diffJson yalnız değişen alanları taşır; değişiklik yoksa null; 4 KB aşımı kırpılır', () => {
    expect(diffJson({ a: 1, b: 2 }, { a: 1, b: 3 })).toEqual({ before: '{"b":2}', after: '{"b":3}' })
    expect(diffJson({ a: 1 }, { a: 1 })).toEqual({ before: null, after: null })
    const big = diffJson({ x: 'a'.repeat(5000) }, { x: 'b'.repeat(5000) })
    expect(JSON.parse(big.after!)).toEqual({ truncated: true, keys: ['x'] })
  })

  it('hash zinciri: bağlanır, kurcalama ilk bozuk satırı gösterir', () => {
    const mk = (n: number) => buildAuditRecord({ principal: { kind: 'ceo' }, action: 'a', recordType: 'r', recordId: String(n), result: 'ok', summary: `s${n}` }, clock, ids)
    const r1 = sealAuditRecord(mk(1))
    const r2 = sealAuditRecord(mk(2), r1.hash)
    const r3 = sealAuditRecord(mk(3), r2.hash)
    expect(verifyAuditChain([r1, r2, r3])).toBe(-1)
    expect(verifyAuditChain([r1, { ...r2, summary: 'kurcalandı' }, r3])).toBe(1)
    expect(verifyAuditChain([r1, r3])).toBe(1)
    expect(r1.prevHash).toBe('0'.repeat(64))
  })

  it('mock denetim satırına çevrilir (ok -> başarılı, denied -> reddedildi + gerekçe)', () => {
    const d = buildDeniedRecord({ principal: AGENT, action: 'signSpec', recordType: 'spec', recordId: 's', summary: 'x', deny: deny('agent_not_allowed', 'Ajan imzalayamaz.') }, clock, ids)
    expect(d).toMatchObject({ result: 'denied', reason: 'Ajan imzalayamaz.', payloadJson: '{"code":"agent_not_allowed"}' })
    expect(toMockAuditEvent(d)).toMatchObject({ result: 'reddedildi', actor: 'qa-engineer', summary: 'Ajan imzalayamaz.' })
  })
})

describe('§20.5 red sınıflandırması', () => {
  const auth = { authenticated: true, write: true }
  it('403, 409, 422 satır yazar', () => {
    for (const d of [deny('agent_not_allowed', 'x'), deny('scope_missing', 'x'), deny('self_review', 'x'), deny('webauthn_required', 'x'), deny('customer_view_readonly', 'x'), violation('spec_unsigned', 'x'), deny('version_conflict', 'x'), violation('approval_stale', 'x'), deny('validation_failed', 'x'), deny('assertion_invalid', 'x')]) {
      expect(classifyDenial(d, auth), d.code).toBe('row')
    }
  })
  it('404 yalnız kimliği doğrulanmış yazmada satır', () => {
    expect(classifyDenial(deny('not_found', 'x'), auth)).toBe('row')
    expect(classifyDenial(deny('not_found', 'x'), { authenticated: true, write: false })).toBe('counter')
    expect(classifyDenial(deny('not_found', 'x'), { authenticated: false, write: true })).toBe('counter')
  })
  it('401/400/412/415/428/429/CSRF/Origin satır yazmaz', () => {
    for (const c of ['unauthenticated', 'bad_request', 'precondition_failed', 'unsupported_media_type', 'precondition_required', 'rate_limited', 'csrf', 'origin'] as const) {
      expect(classifyDenial(deny(c, 'x'), auth), c).toBe('counter')
    }
  })
  it('doğrulama redinde payload yalnız yol ve kod taşır', () => {
    const d = buildDeniedRecord({ principal: { kind: 'ceo' }, action: 'createIssue', recordType: 'issue', recordId: 'p', summary: 's', deny: deny('validation_failed', 'Başlık boş.', { fields: [{ path: 'title', code: 'required' }] }) }, clock, ids)
    expect(JSON.parse(d.payloadJson!)).toEqual({ code: 'validation_failed', fields: [{ path: 'title', code: 'required' }] })
  })
  it('sel sınırı: 10 dk içinde 50\'den fazla red özetlenir', () => {
    const now = '2026-11-18T10:00:00.000Z'
    const recent = Array.from({ length: BURST_LIMIT }, () => '2026-11-18T09:55:00.000Z')
    expect(burstDecision(recent, now)).toBe('row')
    expect(burstDecision([...recent, '2026-11-18T09:56:00.000Z'], now)).toBe('summarize')
    expect(burstDecision([...recent, '2026-11-18T09:56:00.000Z'], '2026-11-18T10:30:00.000Z')).toBe('row')
  })
})
