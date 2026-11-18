import { describe, expect, it } from 'vitest'
import { authorize, canAnswerTyped, canReportChange, canSaveDraft, summarizeTyped, typedGhost, validateQuestionDef, validateTypedValue, type Principal, type TypedValue } from '../src/index.js'

const ceo: Principal = { kind: 'ceo', sessionId: 's', customerView: false }
const agent = { kind: 'agent', agentId: 'ba', tokenId: 't', scopes: ['read', 'write:questions'] } as unknown as Principal
const opts = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }]
const reason = (r: { ok: boolean }) => (r.ok ? 'ok' : (r as { fields?: Array<{ code: string }> }).fields?.[0]?.code)

describe('WP-12 soru türleri: tanım', () => {
  it('çoklu seçim ve sıralama en az iki şık ister; şıksız türler şık almaz', () => {
    expect(reason(validateQuestionDef('multi', 1, undefined))).toBe('min_2')
    expect(validateQuestionDef('ranking', 3, undefined).ok).toBe(true)
    expect(reason(validateQuestionDef('number', 2, undefined))).toBe('not_allowed')
    expect(validateQuestionDef('yesno', 0, undefined).ok).toBe(true)
  })
  it('sınır tutarsızlıkları reddedilir', () => {
    expect(reason(validateQuestionDef('number', 0, { min: 5, max: 1 }))).toBe('min_gt_max')
    expect(reason(validateQuestionDef('multi', 3, { max: 4 }))).toBe('invalid')
    expect(reason(validateQuestionDef('date', 0, { minDate: '2026-02-30' }))).toBe('invalid')
  })
})

describe('WP-12 tipli değer doğrulaması', () => {
  it('çoklu seçim: min/max, bilinmeyen ve yinelenen şık', () => {
    const spec = { min: 2, max: 2 }
    expect(validateTypedValue('multi', spec, opts, { kind: 'multi', optionIds: ['a', 'b'] }).ok).toBe(true)
    expect(reason(validateTypedValue('multi', spec, opts, { kind: 'multi', optionIds: ['a'] }))).toBe('too_few')
    expect(reason(validateTypedValue('multi', spec, opts, { kind: 'multi', optionIds: ['a', 'b', 'c'] }))).toBe('too_many')
    expect(reason(validateTypedValue('multi', spec, opts, { kind: 'multi', optionIds: ['a', 'zz'] }))).toBe('unknown')
    expect(reason(validateTypedValue('multi', spec, opts, { kind: 'multi', optionIds: ['a', 'a'] }))).toBe('duplicate')
  })
  it('sıralama tüm şıkları bir kez içermeli', () => {
    expect(validateTypedValue('ranking', undefined, opts, { kind: 'ranking', optionIds: ['c', 'a', 'b'] }).ok).toBe(true)
    expect(reason(validateTypedValue('ranking', undefined, opts, { kind: 'ranking', optionIds: ['c', 'a'] }))).toBe('incomplete')
  })
  it('sayı: aralık, birim, adım ve sonsuz', () => {
    const spec = { min: 1, max: 10, unit: 'gün', step: 0.5 }
    expect(validateTypedValue('number', spec, [], { kind: 'number', value: 3.5 }).ok).toBe(true)
    expect(reason(validateTypedValue('number', spec, [], { kind: 'number', value: 0 }))).toBe('too_small')
    expect(reason(validateTypedValue('number', spec, [], { kind: 'number', value: 11 }))).toBe('too_large')
    expect(reason(validateTypedValue('number', spec, [], { kind: 'number', value: 2.2 }))).toBe('step')
    expect(reason(validateTypedValue('number', spec, [], { kind: 'number', value: Number.POSITIVE_INFINITY }))).toBe('invalid')
  })
  it('tarih: biçim ve aralık; metin: boş ve uzun', () => {
    const spec = { minDate: '2026-01-01', maxDate: '2026-12-31' }
    expect(validateTypedValue('date', spec, [], { kind: 'date', value: '2026-06-15' }).ok).toBe(true)
    expect(reason(validateTypedValue('date', spec, [], { kind: 'date', value: '2025-12-31' }))).toBe('too_early')
    expect(reason(validateTypedValue('date', spec, [], { kind: 'date', value: '2027-01-01' }))).toBe('too_late')
    expect(reason(validateTypedValue('date', spec, [], { kind: 'date', value: '2026-13-01' }))).toBe('invalid')
    expect(reason(validateTypedValue('text', undefined, [], { kind: 'text', value: '   ' }))).toBe('required')
    expect(reason(validateTypedValue('text', { max: 3 }, [], { kind: 'text', value: 'abcd' }))).toBe('too_long')
  })
  it('değerin türü sorunun türüne eşit olmalı', () => {
    expect(reason(validateTypedValue('multi', undefined, opts, { kind: 'yesno', value: true }))).toBe('mismatch')
  })
})

describe('WP-12 cevap ve taslak kuralları', () => {
  const q = { key: 'S-1', status: 'open' as const, kind: 'multi' as const, typeSpec: { max: 2 }, options: opts }
  it('yalnız CEO cevaplar; ajan 403', () => {
    expect(canAnswerTyped(q, { kind: 'multi', optionIds: ['a'] }, ceo).ok).toBe(true)
    const r = canAnswerTyped(q, { kind: 'multi', optionIds: ['a'] }, agent)
    expect(r.ok === false && r.code).toBe('agent_not_allowed')
  })
  it('kapalı soru 409, tek seçim tipli yoldan cevaplanmaz', () => {
    const r = canAnswerTyped({ ...q, status: 'answered' }, { kind: 'multi', optionIds: ['a'] }, ceo)
    expect(r.ok === false && r.sub).toBe('question_closed')
    expect(canAnswerTyped({ ...q, kind: 'single' }, { kind: 'multi', optionIds: ['a'] }, ceo).ok).toBe(false)
  })
  it('taslak eksik olabilir (min altı) ama biçim bozuk olamaz', () => {
    expect(canSaveDraft({ ...q, typeSpec: { min: 2 } }, { kind: 'multi', optionIds: ['a'] }, ceo).ok).toBe(true)
    expect(canSaveDraft(q, null, ceo).ok).toBe(true)
    expect(canSaveDraft(q, { kind: 'multi', optionIds: ['x'] }, ceo).ok).toBe(false)
    expect(canSaveDraft(q, { kind: 'multi', optionIds: ['a'] }, agent).ok).toBe(false)
  })
  it('değişiklik bildirimi: yalnız ajan, soru cevaplanmış, özet dolu', () => {
    expect(canReportChange({ key: 'S-1', status: 'answered' }, 'x', agent).ok).toBe(true)
    expect(canReportChange({ key: 'S-1', status: 'open' }, 'x', agent).ok).toBe(false)
    expect(canReportChange({ key: 'S-1', status: 'answered' }, 'x', ceo).ok).toBe(false)
    expect(canReportChange({ key: 'S-1', status: 'answered' }, '  ', agent).ok).toBe(false)
  })
  it('yetki matrisi: taslak CEO, değişiklik bildirimi ajan (write:questions)', () => {
    expect(authorize(ceo, 'saveQuestionDraft', {}).ok).toBe(true)
    expect(authorize(agent, 'saveQuestionDraft', {}).ok).toBe(false)
    expect(authorize(agent, 'reportChangeFromAnswer', {}).ok).toBe(true)
  })
})

describe('WP-12 özet ve hayalet öneri', () => {
  it('özetler Türkçe okunur', () => {
    expect(summarizeTyped({ kind: 'ranking', optionIds: ['c', 'a', 'b'] }, opts)).toBe('1. C > 2. A > 3. B')
    expect(summarizeTyped({ kind: 'multi', optionIds: ['a', 'c'] }, opts)).toBe('A, C')
    expect(summarizeTyped({ kind: 'yesno', value: false }, [])).toBe('Hayır')
    expect(summarizeTyped({ kind: 'number', value: 12 }, [], { unit: 'saat' })).toBe('12 saat')
  })
  it('hayalet: şıklı türlerde önerilen şık, sıralamada önerilen sıra; metinde yok; tür uyuşmazsa yok', () => {
    const rec: TypedValue = { kind: 'ranking', optionIds: ['b', 'c', 'a'] }
    expect(typedGhost({ kind: 'ranking', options: opts, recommendedValue: rec, recommendation: 'Önce B' })).toEqual({ value: rec, text: 'Önce B' })
    expect(typedGhost({ kind: 'ranking', options: opts, recommendedValue: rec })?.text).toBe('1. B > 2. C > 3. A')
    expect(typedGhost({ kind: 'multi', options: opts, recommendedValue: rec })).toBeNull()
    expect(typedGhost({ kind: 'text', options: [], recommendedValue: { kind: 'text', value: 'x' } })).toBeNull()
    expect(typedGhost({ kind: 'single', options: opts, recommendedValue: { kind: 'single', optionId: 'a' } })).toBeNull()
  })
})
