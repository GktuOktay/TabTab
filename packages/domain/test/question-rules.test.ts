import { describe, expect, it } from 'vitest'
import { isAgentQuestion, QUESTION_RULE_CODES, questionRuleViolations, type QuestionRuleInput } from '../src/index.js'

// spec-0042 §3 kurallar tablosu, AC-2.
const ok: QuestionRuleInput = { title: 'Örnek soru?', body: 'Gövde', recommendation: 'Evet', source: 'belge', rollbackCost: 'az', hasRecommended: false, explicitSingle: false, optionCount: 0 }
const check = (patch: Partial<QuestionRuleInput>) => questionRuleViolations({ ...ok, ...patch })
const lines = (n: number) => Array.from({ length: n }, (_, i) => `satır ${i + 1}`)

describe('spec-0042 soru kuralları', () => {
  it('kodlar sabit sırada', () => {
    expect(QUESTION_RULE_CODES).toEqual(['recommendation_missing', 'source_missing', 'rollback_missing', 'options_missing', 'question_multiple', 'question_too_long'])
  })
  it('kurallara uyan soru ihlal vermez', () => {
    expect(check({})).toEqual([])
  })
  it('hepsi ihlalse kodlar sırayla döner', () => {
    expect(questionRuleViolations({ title: 'A? B?', body: lines(9).join('\n'), hasRecommended: false, explicitSingle: true, optionCount: 0 })).toEqual([...QUESTION_RULE_CODES])
  })
  it.each([
    ['yok', undefined],
    ['null', null],
    ['boş', ''],
    ['yalnız boşluk', ' \n\t '],
  ])('öneri, kaynak ve maliyet: %s "yok" sayılır', (_name, v) => {
    expect(check({ recommendation: v })).toEqual(['recommendation_missing'])
    expect(check({ source: v })).toEqual(['source_missing'])
    expect(check({ rollbackCost: v })).toEqual(['rollback_missing'])
  })
  it('yalnız recommended öneri sayılır', () => {
    expect(check({ recommendation: undefined, hasRecommended: true })).toEqual([])
  })
  it.each([
    [true, 0, ['options_missing']],
    [true, 1, ['options_missing']],
    [true, 2, []],
    [false, 0, []],
    [false, 1, []],
  ])('açık single=%s, şık sayısı %i', (explicitSingle, optionCount, expected) => {
    expect(check({ explicitSingle, optionCount })).toEqual(expected)
  })
  it.each([
    ['Soru', []],
    ['Soru?', []],
    ['Bir? İki?', ['question_multiple']],
    ['Soru??', ['question_multiple']],
  ])('başlık %s', (title, expected) => {
    expect(check({ title })).toEqual(expected)
  })
  it('8 dolu satır geçer, 9 kalır; boş ve boşluklu satır sayılmaz; CRLF bölünür', () => {
    expect(check({ body: lines(8).join('\n') })).toEqual([])
    expect(check({ body: lines(9).join('\n') })).toEqual(['question_too_long'])
    expect(check({ body: lines(8).join('\r\n\r\n   \r\n') + '\n\n' })).toEqual([])
    expect(check({ body: lines(9).join('\r\n') })).toEqual(['question_too_long'])
  })
  it('tablo ve kod satırları sayılır', () => {
    expect(check({ body: ['| a |', '|---|', '| 1 |', '```', 'x', 'y', 'z', 'w', '```'].join('\n') })).toEqual(['question_too_long'])
  })
  it('gövde yoksa uzunluk ihlali yok', () => {
    expect(check({ body: undefined })).toEqual([])
  })
  it.each([
    ['agent-a', true],
    ['ceo', false],
    ['system:import-bookstack', false],
  ])('ajan sorusu: %s', (askedBy, expected) => {
    expect(isAgentQuestion(askedBy)).toBe(expected)
  })
})
