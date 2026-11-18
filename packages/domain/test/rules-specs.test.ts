import { describe, expect, it } from 'vitest'
import { buildSpecFromDecision, canSign, checkRequestApproval, defaultGates, gateIndependence, hashBody, planAddGate, planCloseFinding, planGate, planReject, planRequestChange, planRevise, planSetLane, planSign, planSubmit, routeApproval, sequentialIds } from '../src/index.js'
import { CEO, agent, mkApproval, mkIssue, mkSpec } from './fixtures.js'

const AT = '2026-11-18T10:00:00.000Z'

describe('K-4 canSign', () => {
  const ok = { assertion: true }
  it('ajan 403; assertion yok webauthn_required', () => {
    expect(canSign(mkSpec(), agent('x'), ok)).toMatchObject({ ok: false, code: 'agent_not_allowed' })
    expect(canSign(mkSpec(), CEO, { assertion: false })).toMatchObject({ ok: false, code: 'webauthn_required' })
  })
  it('taslak, kapısı geçmemiş, açık bulgulu, değişiklik istenmiş, zaten imzalı reddedilir', () => {
    expect(canSign(mkSpec({ status: 'draft' }), CEO, ok)).toMatchObject({ sub: 'wrong_stage' })
    expect(canSign(mkSpec({ status: 'changes_requested' }), CEO, ok)).toMatchObject({ sub: 'wrong_stage' })
    expect(canSign(mkSpec({ gates: [{ name: 'spec-critic', status: 'pending' }, { name: 'appsec', status: 'passed' }, { name: 'architecture-board', status: 'na' }] }), CEO, ok)).toMatchObject({ sub: 'gates_pending', reason: expect.stringContaining('kapılar') })
    expect(canSign(mkSpec({ findings: [{ id: 'f', gate: 'appsec', severity: 'low', text: 'x', open: true }] }), CEO, ok)).toMatchObject({ sub: 'open_findings', reason: expect.stringContaining('açık bulgu') })
    expect(canSign(mkSpec({ status: 'signed' }), CEO, ok)).toMatchObject({ sub: 'already_signed' })
  })
  it('kapısız (G boş) spec imzalanabilir; sürüm/özet uyuşmazsa version_conflict', () => {
    expect(canSign(mkSpec({ lane: 1, gates: defaultGates(1) }), CEO, ok).ok).toBe(true)
    expect(canSign(mkSpec(), CEO, { assertion: true, expectedVersion: '0.9' })).toMatchObject({ code: 'version_conflict', status: 409 })
    expect(canSign(mkSpec(), CEO, { assertion: true, expectedBodyHash: 'x' })).toMatchObject({ code: 'version_conflict' })
    expect(canSign(mkSpec(), CEO, { assertion: true, expectedBodyHash: hashBody(mkSpec().body) }).ok).toBe(true)
  })
})

describe('K-5 + SP-9 planSign: engel kaydına göre açılır', () => {
  const sp = mkSpec({ id: 'spec-0004', key: 'spec-0004' })
  const other = mkSpec({ id: 'spec-0009', key: 'spec-0009', status: 'review' })
  const blocked = (id: string, o = {}) => mkIssue({ id, key: id.toUpperCase(), status: 'blocked', specRef: 'spec-0004', blockedBySpecId: 'spec-0004', blockedPrevStatus: 'doing', ...o })
  it('önceki duruma döner (hep todo değil); elle engellenen dokunulmaz', () => {
    const manual = mkIssue({ id: 'm', key: 'M-1', status: 'blocked', specRef: 'spec-0004' })
    const plan = planSign(sp, { specs: [sp], issues: [blocked('a', { blockedPrevStatus: 'backlog' }), blocked('b'), manual], approvals: [mkApproval({ specId: 'spec-0004' })] }, AT)
    expect(plan.issues).toEqual([
      { id: 'a', to: 'backlog', blockedBySpecId: null, blockedPrevStatus: null },
      { id: 'b', to: 'doing', blockedBySpecId: null, blockedPrevStatus: null },
    ])
    expect(plan.unblocked).toEqual(['a', 'b'])
    expect(plan.approveApprovalIds).toEqual(['ap-1'])
    expect(plan.signature).toMatchObject({ by: 'ceo', at: AT, version: '1.0', bodyHash: hashBody(sp.body), body: sp.body })
  })
  it('başka imzasız spec kalmışsa engel ona devredilir, iş açılmaz', () => {
    const t = blocked('a', { refs: [{ kind: 'spec', id: 'spec-0009', label: 'x' }] })
    const plan = planSign(sp, { specs: [sp, other], issues: [t], approvals: [] }, AT)
    expect(plan.issues).toEqual([{ id: 'a', to: null, blockedBySpecId: 'spec-0009', blockedPrevStatus: 'doing' }])
    expect(plan.unblocked).toEqual([])
  })
  it('arşivli iş ve başka spec yüzünden engelli iş etkilenmez', () => {
    const plan = planSign(sp, { specs: [sp], issues: [blocked('a', { archived: true }), blocked('b', { blockedBySpecId: 'spec-0009' })], approvals: [] }, AT)
    expect(plan.issues).toEqual([])
  })
})

describe('K-6 planRevise (F-2)', () => {
  const w = (extra = {}) => ({ specs: [mkSpec()], issues: [], approvals: [], ...extra })
  const sign = { by: 'ceo' as const, at: AT, version: '1.0', method: 'passkey' as const, bodyHash: 'h', body: 'eski' }
  it('imza düşer, kapılar sıfırlanır (na kalır), review; bağlı backlog|todo|doing|review blocked, done dokunulmaz', () => {
    const sp = mkSpec({ status: 'signed', signature: sign })
    const issues = ['backlog', 'todo', 'doing', 'review', 'done', 'canceled'].map((st) => mkIssue({ id: st, key: st, status: st as never, specRef: 'spec-0001' }))
    const r = planRevise(sp, { body: 'yeni metin', note: ' ek ' }, agent('ba'), { specs: [sp], issues, approvals: [mkApproval()] }, AT)
    if (!r.ok) throw new Error(r.reason)
    expect(r).toMatchObject({ status: 'review', signatureRevoked: true, openApproval: false, note: 'ek', closeApprovalIds: ['ap-1'], doneIssuesUnaffected: ['done'], authorTokenId: 'tok-ba' })
    expect(r.gates.map((g) => g.status)).toEqual(['pending', 'pending', 'na'])
    expect(r.revokedSignature).toMatchObject({ reason: 'ek', revokedAt: AT })
    expect(r.reblock).toEqual([{ id: 'backlog', prev: 'backlog' }, { id: 'todo', prev: 'todo' }, { id: 'doing', prev: 'doing' }, { id: 'review', prev: 'review' }])
  })
  it('kapısız lane: doğrudan awaiting_signature + imza onayı açılır', () => {
    const sp = mkSpec({ lane: 1, gates: defaultGates(1), status: 'draft' })
    expect(planRevise(sp, { body: 'yeni', note: 'n' }, CEO, w({ specs: [sp] }), AT)).toMatchObject({ ok: true, status: 'awaiting_signature', openApproval: true })
  })
  it('boş metin, not, aynı metin, rejected, eski sürüm reddedilir', () => {
    const sp = mkSpec()
    expect(planRevise(sp, { body: ' ', note: 'x' }, CEO, w(), AT)).toMatchObject({ code: 'validation_failed' })
    expect(planRevise(sp, { body: 'y', note: ' ' }, CEO, w(), AT)).toMatchObject({ code: 'validation_failed' })
    expect(planRevise(sp, { body: sp.body, note: 'x' }, CEO, w(), AT)).toMatchObject({ sub: 'same_body' })
    expect(planRevise(mkSpec({ status: 'rejected' }), { body: 'y', note: 'x' }, CEO, w(), AT)).toMatchObject({ sub: 'wrong_stage' })
    expect(planRevise(sp, { body: 'y', note: 'x', expectedVersion: '0.1' }, CEO, w(), AT)).toMatchObject({ code: 'version_conflict' })
  })
})

describe('SP-8 durum makinesi: submit', () => {
  it('draft -> G doluysa review, boşsa awaiting_signature (+onay)', () => {
    expect(planSubmit(mkSpec({ status: 'draft' }), CEO)).toEqual({ ok: true, status: 'review', openApproval: false })
    expect(planSubmit(mkSpec({ status: 'draft', gates: defaultGates(1) }), CEO)).toEqual({ ok: true, status: 'awaiting_signature', openApproval: true })
  })
  it('draft dışı wrong_stage; ajan yalnız kendi yazdığı spec\'i gönderir; boş gövde', () => {
    expect(planSubmit(mkSpec({ status: 'review' }), CEO)).toMatchObject({ sub: 'wrong_stage' })
    expect(planSubmit(mkSpec({ status: 'draft', author: 'a1' }), agent('a2'))).toMatchObject({ code: 'agent_not_allowed' })
    expect(planSubmit(mkSpec({ status: 'draft', author: 'a1' }), agent('a1')).ok).toBe(true)
    expect(planSubmit(mkSpec({ status: 'draft', body: ' ' }), CEO)).toMatchObject({ code: 'validation_failed' })
  })
  it('rejected son durumdur: tüm geçişler wrong_stage', () => {
    const r = mkSpec({ status: 'rejected' })
    expect(planSubmit(r, CEO)).toMatchObject({ sub: 'wrong_stage' })
    expect(planRequestChange(r, 'x', CEO, [])).toMatchObject({ sub: 'wrong_stage' })
    expect(planReject(r, 'x', CEO, [])).toMatchObject({ sub: 'wrong_stage' })
    expect(planSetLane(r, 1, CEO)).toMatchObject({ sub: 'wrong_stage' })
  })
  it('lane yalnız CEO ve draft|review; kapı ekleme lane\'in istediğini yeniden eklemez', () => {
    expect(planSetLane(mkSpec({ status: 'review' }), 3, agent('x'))).toMatchObject({ code: 'agent_not_allowed' })
    const up = planSetLane(mkSpec({ status: 'review' }), 3, CEO)
    expect(up.ok && up.gates.map((g) => g.status)).toEqual(['passed', 'passed', 'pending'])
    expect(planSetLane(mkSpec({ status: 'signed' }), 3, CEO)).toMatchObject({ sub: 'wrong_stage' })
    expect(planAddGate(mkSpec({ status: 'review' }), 'appsec')).toMatchObject({ ok: false })
    expect(planAddGate(mkSpec({ status: 'review' }), 'architecture-board')).toMatchObject({ ok: true })
  })
})

describe('K-7 / K-8 / K-12 planGate', () => {
  const sp = mkSpec({ status: 'review', gates: defaultGates(2), author: 'ba', authorTokenId: 'tok-ba' })
  const g = (a = agent('appsec', ['read', 'gate:appsec']), i = {}, s = sp) => planGate(s, { gate: 'appsec', result: 'passed', ...i }, a, sequentialIds())
  it('geçti: bulgu verilemez; kaldı: en az bir bulgu; na kapı ve yanlış aşama reddedilir', () => {
    expect(g(undefined, { findings: [{ severity: 'low', text: 'x' }] })).toMatchObject({ code: 'validation_failed' })
    expect(g(undefined, { result: 'failed' })).toMatchObject({ code: 'validation_failed' })
    expect(planGate(sp, { gate: 'architecture-board', result: 'passed' }, CEO, sequentialIds())).toMatchObject({ code: 'validation_failed' })
    expect(g(undefined, {}, mkSpec({ status: 'signed', author: 'ba' }))).toMatchObject({ sub: 'wrong_stage' })
    expect(g(undefined, {}, mkSpec({ status: 'draft', gates: defaultGates(2) }))).toMatchObject({ sub: 'wrong_stage' })
    expect(g(undefined, { expectedVersion: '9' })).toMatchObject({ code: 'version_conflict' })
  })
  it('failed bulgu açar, yeniden passed eski bulguları kapatır; tüm kapılar geçince awaiting_signature', () => {
    const f = g(undefined, { result: 'failed', findings: [{ severity: 'high', text: ' Gizli ' }] })
    if (!f.ok) throw new Error(f.reason)
    expect(f.findings).toEqual([{ id: 'f-1', gate: 'appsec', severity: 'high', text: 'Gizli', open: true }])
    expect(f.status).toBe('review')
    const s2 = { ...sp, gates: f.gates, findings: f.findings }
    const sc = planGate(s2, { gate: 'spec-critic', result: 'passed' }, agent('x', ['gate:spec-critic']), sequentialIds())
    expect(sc.ok && sc.status).toBe('review')
    const s3 = sc.ok ? { ...s2, gates: sc.gates } : s2
    const again = g(undefined, {}, s3)
    expect(again).toMatchObject({ ok: true, complete: true, status: 'awaiting_signature', previous: 'failed', gateToken: 'tok-appsec' })
    expect(again.ok && again.findings.every((x) => !x.open)).toBe(true)
  })
  it('K-8a: yazar (CEO dahil) kendi spec\'ine kapı yazamaz', () => {
    expect(g(agent('ba', ['gate:appsec']))).toMatchObject({ ok: false, code: 'self_review', status: 403 })
    expect(planGate(mkSpec({ status: 'review', gates: defaultGates(2), author: 'ceo' }), { gate: 'appsec', result: 'passed' }, CEO, sequentialIds())).toMatchObject({ code: 'self_review' })
    expect(planGate(mkSpec({ status: 'review', gates: defaultGates(2), author: 'ba' }), { gate: 'appsec', result: 'passed' }, CEO, sequentialIds()).ok).toBe(true)
  })
  it('K-8b: sürümü yazan token (başka agentId olsa da) kapı yazamaz', () => {
    expect(g(agent('baska-ad', ['gate:appsec'], 'tok-ba'))).toMatchObject({ ok: false, code: 'self_review_token', status: 403 })
    expect(g(agent('baska-ad', ['gate:appsec'], 'tok-other')).ok).toBe(true)
  })
  it('K-12: ad eşleşmesi aranmaz; agentId farklı gate:spec-critic kapsamlı ajan geçer', () => {
    expect(planGate(sp, { gate: 'spec-critic', result: 'passed' }, agent('spec-critic-2', ['gate:spec-critic']), sequentialIds()).ok).toBe(true)
  })
  it('bulgu kapatma (§20.1)', () => {
    const s = mkSpec({ findings: [{ id: 'f1', gate: 'appsec', severity: 'low', text: 'x', open: true }] })
    expect(planCloseFinding(s, 'f1', 'tamam').ok).toBe(true)
    expect(planCloseFinding(s, 'f1', ' ')).toMatchObject({ code: 'validation_failed' })
    expect(planCloseFinding(s, 'yok', 'n')).toMatchObject({ code: 'not_found' })
    expect(planCloseFinding(mkSpec({ status: 'signed', findings: s.findings }), 'f1', 'n')).toMatchObject({ sub: 'wrong_stage' })
  })
})

describe('K-9 / K-10 / K-11 / K-34', () => {
  const ap = [mkApproval()]
  it('değişiklik isteği: yalnız CEO, gerekçe, review|awaiting_signature; bekleyen onayı kapatır', () => {
    expect(planRequestChange(mkSpec(), 'AS-4 eksik', CEO, ap)).toEqual({ ok: true, status: 'changes_requested', note: 'AS-4 eksik', rejectApprovalIds: ['ap-1'] })
    expect(planRequestChange(mkSpec(), ' ', CEO, ap)).toMatchObject({ code: 'validation_failed' })
    expect(planRequestChange(mkSpec(), 'x', agent('a'), ap)).toMatchObject({ code: 'agent_not_allowed' })
    expect(planRequestChange(mkSpec({ status: 'signed' }), 'x', CEO, ap)).toMatchObject({ sub: 'wrong_stage' })
    expect(planRequestChange(mkSpec({ status: 'draft' }), 'x', CEO, ap)).toMatchObject({ sub: 'wrong_stage' })
  })
  it('kalıcı ret: gerekçe, draft dahil; imzalı/reddedilmiş olmaz', () => {
    expect(planReject(mkSpec({ status: 'draft' }), 'Vazgeçildi', CEO, [])).toMatchObject({ ok: true, status: 'rejected' })
    expect(planReject(mkSpec({ status: 'changes_requested' }), 'x', CEO, []).ok).toBe(true)
    expect(planReject(mkSpec(), '', CEO, [])).toMatchObject({ code: 'validation_failed' })
    expect(planReject(mkSpec({ status: 'signed' }), 'x', CEO, [])).toMatchObject({ sub: 'wrong_stage' })
  })
  it('onay kararı: pending olmalı, ret notu, imza onayı spec kurallarını atlayamaz, zarf WebAuthn ister', () => {
    expect(routeApproval(mkApproval({ status: 'approved' }), mkSpec(), 'approved', '', CEO, true)).toMatchObject({ sub: 'approval_stale' })
    expect(routeApproval(mkApproval(), mkSpec(), 'rejected', '  ', CEO, true)).toMatchObject({ code: 'validation_failed' })
    expect(routeApproval(mkApproval(), undefined, 'approved', '', CEO, true)).toMatchObject({ code: 'not_found' })
    expect(routeApproval(mkApproval(), mkSpec({ status: 'signed' }), 'approved', '', CEO, true)).toMatchObject({ sub: 'approval_stale' })
    expect(routeApproval(mkApproval(), mkSpec({ status: 'rejected' }), 'rejected', 'x', CEO, true)).toMatchObject({ sub: 'approval_stale' })
    expect(routeApproval(mkApproval(), mkSpec(), 'approved', '', CEO, true)).toMatchObject({ ok: true, route: 'sign' })
    expect(routeApproval(mkApproval(), mkSpec(), 'rejected', ' Hayır ', CEO, true)).toMatchObject({ ok: true, route: 'request_change', reason: 'Hayır' })
    expect(routeApproval(mkApproval({ type: 'push', specId: null }), undefined, 'approved', '', CEO, false)).toMatchObject({ code: 'webauthn_required' })
    expect(routeApproval(mkApproval({ type: 'push', specId: null }), undefined, 'approved', '', CEO, true)).toMatchObject({ ok: true, route: 'envelope' })
    expect(routeApproval(mkApproval(), mkSpec(), 'approved', '', agent('a'), true)).toMatchObject({ code: 'agent_not_allowed' })
  })
  it('K-34: ajan başına en çok 5 açık zarf onayı; imza onayı elle açılamaz', () => {
    const five = Array.from({ length: 5 }, (_, i) => mkApproval({ id: `p${i}`, type: 'push', specId: null, requestedBy: 'a1' }))
    expect(checkRequestApproval(five, 'a1', 'deploy')).toMatchObject({ sub: 'too_many_pending' })
    expect(checkRequestApproval(five, 'a2', 'deploy').ok).toBe(true)
    expect(checkRequestApproval([], 'a1', 'imza')).toMatchObject({ code: 'validation_failed' })
  })
})

describe('K-18 karardan spec', () => {
  const d = { id: 'adr-1', key: 'ADR-1', title: 'T', status: 'accepted', projectId: 'sr', phaseId: null, options: [{ id: 'a', label: 'A' }], chosenOptionId: 'a' }
  it('kabul edilmemiş karar decision_not_accepted; taslak, küresel sıra, sürüm 0.1, lane kapıları, yazar', () => {
    expect(buildSpecFromDecision({ ...d, status: 'proposed' }, {}, CEO, 4, AT)).toMatchObject({ sub: 'decision_not_accepted' })
    const r = buildSpecFromDecision(d, { title: 'Docker proxy', lane: 3 }, agent('ba', [], 'tok-ba'), 7, AT)
    if (!r.ok) throw new Error(r.reason)
    expect(r.spec).toMatchObject({ id: 'spec-0007', status: 'draft', version: '0.1', lane: 3, title: 'Docker proxy', author: 'ba', authorTokenId: 'tok-ba', links: { from: ['adr-1'], to: [] } })
    expect(r.spec.gates.every((x) => x.status === 'pending')).toBe(true)
    expect(r.spec.body).toContain('ADR-1 (A)')
  })
})

describe('gateIndependence (KR-1, KA-35)', () => {
  it('independent: token yok ya da yazar CEO ve token paylaşımı yok', () => {
    expect(gateIndependence({ authorTokenId: null, gateTokens: {} })).toEqual({ level: 'independent', sharedGates: [] })
    expect(gateIndependence({ authorTokenId: null, gateTokens: { appsec: 't1', 'spec-critic': 't2' } })).toEqual({ level: 'independent', sharedGates: [] })
    expect(gateIndependence({ authorTokenId: 'a', gateTokens: {} })).toEqual({ level: 'independent', sharedGates: [] })
  })
  it('same_os_user: farklı token, ajan yazarlı spec', () => {
    expect(gateIndependence({ authorTokenId: 'a', gateTokens: { appsec: 't1' } })).toEqual({ level: 'same_os_user', sharedGates: [] })
  })
  it("same_token: kapı token'ı yazarla ya da başka kapıyla aynı; paylaşan kapılar listelenir", () => {
    expect(gateIndependence({ authorTokenId: 'a', gateTokens: { appsec: 'a', 'spec-critic': 'b' } })).toEqual({ level: 'same_token', sharedGates: ['appsec'] })
    expect(gateIndependence({ authorTokenId: null, gateTokens: { appsec: 'x', 'spec-critic': 'x', 'architecture-board': 'y' } })).toEqual({ level: 'same_token', sharedGates: ['appsec', 'spec-critic'] })
  })
})
