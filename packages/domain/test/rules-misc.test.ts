import { describe, expect, it } from 'vitest'
import { ALLOWED_LINKS, buildDecisionFromQuestion, canAcceptDecision, canAnswer, canReplyToQuestion, canRequestClarification, canSupersede, canWithdraw, checkComment, checkLink, checkProject, checkRange, checkRef, checkTitle, firstDeny, isVisible, visibleRecords, visibleRef } from '../src/index.js'
import { CEO, agent, mkDecision, mkQuestion } from './fixtures.js'

describe('K-13 oluşturma doğrulaması', () => {
  it('proje, başlık, tarih aralığı, referans; hata yalnız yol ve kod taşır', () => {
    expect(checkProject([{ id: 'sr' }], 'yok')).toMatchObject({ ok: false, status: 422, code: 'validation_failed', fields: [{ path: 'projectId', code: 'not_found' }] })
    expect(checkTitle('  ')).toMatchObject({ fields: [{ path: 'title', code: 'required' }] })
    expect(checkTitle(' a ').ok).toBe(true)
    expect(checkRange('yarın', '2030-01-01')).toMatchObject({ code: 'validation_failed' })
    expect(checkRange('2030-02-01', '2030-01-01')).toMatchObject({ fields: [{ path: 'end', code: 'range' }] })
    expect(checkRange('2030-01-01', '2030-01-01').ok).toBe(true)
    expect(checkRef([{ id: 's1', projectId: 'sr' }], 's1', 'ia', 'specRef', 'Spec')).toMatchObject({ ok: false })
    expect(checkRef([{ id: 's1', projectId: 'sr' }], null, 'ia', 'specRef', 'Spec').ok).toBe(true)
    expect(firstDeny(checkTitle('a'), checkTitle(''), checkProject([], 'x'))).toMatchObject({ fields: [{ path: 'title', code: 'required' }] })
    expect(checkComment(' ').ok).toBe(false)
  })
})

describe('K-14 / K-15a soru', () => {
  it('cevap yalnız CEO; açık soru; şık sorunun şıkkı (SP-1: yok kayıt 404, kapalı 409)', () => {
    expect(canAnswer(mkQuestion(), { optionId: 'a' }, CEO).ok).toBe(true)
    expect(canAnswer(mkQuestion(), { optionId: 'a' }, agent('x'))).toMatchObject({ code: 'agent_not_allowed' })
    expect(canAnswer(undefined, { optionId: 'a' }, CEO)).toMatchObject({ status: 404, code: 'not_found' })
    expect(canAnswer(mkQuestion({ status: 'answered' }), { optionId: 'a' }, CEO)).toMatchObject({ status: 409, sub: 'question_closed' })
    expect(canAnswer(mkQuestion(), { optionId: 'zzz' }, CEO)).toMatchObject({ code: 'validation_failed' })
    expect(canAnswer(mkQuestion(), { optionId: null, custom: 'şöyle' }, CEO).ok).toBe(true)
  })
  it('geri çekme: ajan yalnız kendi açık sorusunu, gerekçeyle; CEO her açık soruyu', () => {
    const q = mkQuestion({ askedBy: 'ba' })
    expect(canWithdraw(q, 'artık gerekmiyor', agent('ba')).ok).toBe(true)
    expect(canWithdraw(q, 'x', agent('baska'))).toMatchObject({ code: 'agent_not_allowed' })
    expect(canWithdraw(q, 'x', CEO).ok).toBe(true)
    expect(canWithdraw(q, ' ', CEO)).toMatchObject({ code: 'validation_failed' })
    expect(canWithdraw(mkQuestion({ status: 'answered', askedBy: 'ba' }), 'x', agent('ba'))).toMatchObject({ sub: 'question_closed' })
  })
})

describe('spec-0005 netleştirme döngüsü', () => {
  const waiting = mkQuestion({ status: 'clarification_requested' })
  it('netleştirme isteği yalnız CEO, açık (ya da zaten netleştirmede) soruda, boş olmayan metinle', () => {
    expect(canRequestClarification(mkQuestion(), 'Bu hangi ortam?', CEO).ok).toBe(true)
    expect(canRequestClarification(waiting, 'bir de şu', CEO).ok).toBe(true)
    expect(canRequestClarification(mkQuestion(), 'x', agent('ba'))).toMatchObject({ code: 'agent_not_allowed' })
    expect(canRequestClarification(undefined, 'x', CEO)).toMatchObject({ status: 404 })
    expect(canRequestClarification(mkQuestion({ status: 'answered' }), 'x', CEO)).toMatchObject({ sub: 'question_closed' })
    expect(canRequestClarification(mkQuestion(), '  ', CEO)).toMatchObject({ code: 'validation_failed', fields: [{ path: 'text', code: 'required' }] })
  })
  it('ajan yanıtı yalnız netleştirme bekleyen soruya; CEO yorum yazar (yanıt değil); boş metin yok', () => {
    expect(canReplyToQuestion(waiting, 'şu ortam', agent('ba')).ok).toBe(true)
    expect(canReplyToQuestion(mkQuestion(), 'şu ortam', agent('ba'))).toMatchObject({ status: 409, sub: 'wrong_stage' })
    expect(canReplyToQuestion(waiting, 'x', CEO)).toMatchObject({ code: 'agent_not_allowed' })
    expect(canReplyToQuestion(waiting, ' ', agent('ba'))).toMatchObject({ code: 'validation_failed' })
    expect(canReplyToQuestion(undefined, 'x', agent('ba'))).toMatchObject({ status: 404 })
  })
  it('netleştirme sürerken CEO kesin cevap verebilir; ajan hâlâ cevaplayamaz; geri çekme sürer', () => {
    expect(canAnswer(waiting, { optionId: 'a' }, CEO).ok).toBe(true)
    expect(canAnswer(waiting, { optionId: 'a' }, agent('ba'))).toMatchObject({ code: 'agent_not_allowed' })
    expect(canWithdraw(mkQuestion({ status: 'clarification_requested', askedBy: 'ba' }), 'vazgeçtim', agent('ba')).ok).toBe(true)
  })
})

describe('K-16 / K-17 karar', () => {
  const answered = mkQuestion({ status: 'answered', answer: { optionId: 'a', comment: 'c', by: 'ceo', at: 'x' } })
  it('cevaplanan sorudan karar: proposed, ölçütler şık artı/eksilerinden, answers bağı', () => {
    const r = buildDecisionFromQuestion(answered, CEO, 5, 'T')
    if (!r.ok) throw new Error(r.reason)
    expect(r.decision).toMatchObject({ id: 'adr-5', key: 'ADR-5', status: 'proposed', chosenOptionId: 'a', sourceQuestionId: 's-1', links: { from: ['s-1'], to: [] }, rationale: 'c' })
    expect(r.decision.criteria).toHaveLength(4)
    expect(r.decision.criteria[0]).toContain('Artı')
    expect(buildDecisionFromQuestion(mkQuestion(), CEO, 5, 'T')).toMatchObject({ sub: 'wrong_stage' })
    expect(buildDecisionFromQuestion(answered, agent('x'), 5, 'T')).toMatchObject({ code: 'agent_not_allowed' })
  })
  it('"Hiçbiri": özel şık eklenir', () => {
    const r = buildDecisionFromQuestion(mkQuestion({ status: 'answered', answer: { optionId: null, custom: 'şöyle', comment: '', by: 'ceo', at: 'x' } }), CEO, 6, 'T')
    expect(r.ok && r.decision.chosenOptionId).toBe('ozel')
  })
  it('kabul: C+W, proposed, şık kararın şıkkı; yerini alma: accepted ister', () => {
    const d = mkDecision()
    expect(canAcceptDecision(d, 'a', CEO, true).ok).toBe(true)
    expect(canAcceptDecision(d, 'a', CEO, false)).toMatchObject({ code: 'webauthn_required' })
    expect(canAcceptDecision(d, 'a', agent('x'), true)).toMatchObject({ code: 'agent_not_allowed' })
    expect(canAcceptDecision(d, 'zz', CEO, true)).toMatchObject({ code: 'validation_failed' })
    expect(canAcceptDecision(mkDecision({ status: 'accepted' }), 'a', CEO, true)).toMatchObject({ sub: 'wrong_stage' })
    expect(canAcceptDecision(undefined, 'a', CEO, true)).toMatchObject({ code: 'not_found' })
    expect(canSupersede(mkDecision({ status: 'accepted' }), { title: 'y', reason: 'r' }, CEO, true).ok).toBe(true)
    expect(canSupersede(d, { title: 'y', reason: 'r' }, CEO, true)).toMatchObject({ sub: 'wrong_stage' })
    expect(canSupersede(mkDecision({ status: 'superseded' }), { title: 'y', reason: 'r' }, CEO, true)).toMatchObject({ sub: 'wrong_stage' })
    expect(canSupersede(mkDecision({ status: 'accepted' }), { title: ' ', reason: 'r' }, CEO, true)).toMatchObject({ code: 'validation_failed' })
    expect(canSupersede(mkDecision({ status: 'accepted' }), { title: 'y', reason: 'r' }, CEO, false)).toMatchObject({ code: 'webauthn_required' })
  })
})

describe('K-29 görünürlük, K-31 bağ üçlüleri', () => {
  it('visibility yok = gizli; kapsam uygulanır', () => {
    expect(isVisible({ projectId: 'sr' }, { customerView: true })).toBe(false)
    expect(isVisible({ projectId: 'sr' }, { customerView: false })).toBe(true)
    expect(isVisible({ projectId: 'sr', visibility: 'customer' }, { customerView: true })).toBe(true)
    expect(isVisible({ projectId: 'sr', visibility: 'internal' }, { customerView: true })).toBe(false)
    expect(isVisible({ projectId: 'sr', visibility: 'customer' }, { customerView: true, scope: ['ia'] })).toBe(false)
    expect(isVisible({ visibility: 'customer' }, { customerView: true, scope: ['ia'] })).toBe(true)
    expect(visibleRecords([{ visibility: 'customer' as const }, {} as { visibility?: 'customer' }], true)).toHaveLength(1)
  })
  it('iç kayda referans müşteri görünümünde null (§20.7)', () => {
    expect(visibleRef({ projectId: 'sr', visibility: 'internal' as const }, { customerView: true })).toBeNull()
    expect(visibleRef({ projectId: 'sr', visibility: 'customer' as const }, { customerView: true })).not.toBeNull()
    expect(visibleRef(undefined, { customerView: false })).toBeNull()
  })
  it('yalnız izinli üçlüler; diğerleri 422', () => {
    for (const [f, t, k] of ALLOWED_LINKS) expect(checkLink(f, t, k).ok).toBe(true)
    expect(ALLOWED_LINKS).toHaveLength(4)
    expect(checkLink('issue', 'spec', 'implements')).toMatchObject({ ok: false, status: 422 })
    expect(checkLink('spec', 'issue', 'relates')).toMatchObject({ ok: false })
  })
})
