import { describe, expect, it } from 'vitest'
import { blockRecord, canArchive, canStart, changedFields, checkLabelName, planBulk, planCreateIssue, planModuleSet, planRelation, planSetParent, unsignedBound } from '../src/index.js'
import { mkIssue, mkSpec } from './fixtures.js'

const unsigned = mkSpec({ id: 'spec-0004', key: 'spec-0004', status: 'awaiting_signature', links: { from: [], to: ['sri-1'] } })
const signed = mkSpec({ id: 'spec-0003', key: 'spec-0003', status: 'signed' })
const w = (specs = [unsigned], issues = [mkIssue({ specRef: 'spec-0004' })]) => ({ specs, issues })

describe('K-2 canStart (F-1): her durumdan, tek kural', () => {
  it('backlog dahil todo/doing/review/done reddedilir; backlog/blocked/canceled serbest', () => {
    const t = mkIssue({ specRef: 'spec-0004' })
    for (const to of ['todo', 'doing', 'review', 'done'] as const) expect(canStart(t, to, w()), to).toMatchObject({ ok: false, status: 409, code: 'rule_violation', sub: 'spec_unsigned' })
    for (const to of ['backlog', 'blocked', 'canceled'] as const) expect(canStart(t, to, w()).ok, to).toBe(true)
    expect(canStart(t, undefined, w()).ok).toBe(true)
  })
  it('bağsız iş ve imzalı spec serbest; refs ve spec.links.to bağı da sayılır', () => {
    expect(canStart(mkIssue({ id: 'zzz' }), 'doing', w()).ok).toBe(true)
    expect(canStart(mkIssue({ specRef: 'spec-0003' }), 'doing', w([signed])).ok).toBe(true)
    expect(canStart(mkIssue({ refs: [{ kind: 'spec', id: 'spec-0004', label: 'x' }] }), 'doing', w()).ok).toBe(false)
    expect(canStart(mkIssue({ id: 'sri-1' }), 'doing', { specs: [unsigned], issues: [mkIssue()] }).ok).toBe(false) // spec.links.to
  })
  it('ebeveynden devralma (§20.2, derinlik <= 8)', () => {
    const parent = mkIssue({ id: 'p', key: 'SRI-9', specRef: 'spec-0004' })
    const child = mkIssue({ id: 'c', key: 'SRI-10', parentId: 'p' })
    expect(unsignedBound(child, [unsigned], [parent, child]).map((s) => s.id)).toEqual(['spec-0004'])
    expect(canStart(child, 'doing', { specs: [unsigned], issues: [parent, child] }).ok).toBe(false)
  })
  it('blockedBySpecId dolu iş spec imzasızken elle açılamaz (backlog dahil), iptal edilebilir', () => {
    const t = mkIssue({ status: 'blocked', blockedBySpecId: 'spec-0004', blockedPrevStatus: 'todo' })
    const ww = { specs: [unsigned], issues: [t] }
    expect(canStart(t, 'backlog', ww)).toMatchObject({ ok: false, sub: 'spec_unsigned' })
    expect(canStart(t, 'canceled', ww).ok).toBe(true)
    expect(canStart(t, 'backlog', { specs: [{ ...unsigned, status: 'signed' as const }], issues: [t] }).ok).toBe(true)
  })
})

describe('K-3 oluşturma: engelli doğar, engel kaydı yazılır', () => {
  it('todo/doing/review/done -> blocked + önceki durum; backlog serbest; imzalı serbest', () => {
    const draft = mkIssue({ id: 'new', key: 'SRI-2', specRef: 'spec-0004' })
    for (const st of ['todo', 'doing', 'review', 'done'] as const) expect(planCreateIssue(draft, st, w()), st).toEqual({ status: 'blocked', blockedBySpecId: 'spec-0004', blockedPrevStatus: st })
    expect(planCreateIssue(draft, 'backlog', w())).toEqual({ status: 'backlog', blockedBySpecId: null, blockedPrevStatus: null })
    expect(planCreateIssue({ ...draft, specRef: 'spec-0003' }, 'doing', w([signed]))).toMatchObject({ status: 'doing' })
    expect(blockRecord(draft, 'canceled', w())).toBeNull()
  })
})

describe('K-22 ebeveyn', () => {
  const a = mkIssue({ id: 'a', key: 'A-1' })
  const b = mkIssue({ id: 'b', key: 'A-2', parentId: 'a' })
  const other = mkIssue({ id: 'o', key: 'O-1', projectId: 'ia' })
  const ww = { specs: [unsigned], issues: [a, b, other] }
  it('kendisi, döngü ve başka proje reddedilir', () => {
    expect(planSetParent(a, 'a', ww)).toMatchObject({ ok: false, code: 'validation_failed' })
    expect(planSetParent(a, 'b', ww)).toMatchObject({ ok: false, code: 'rule_violation', sub: 'cycle_in_parent' })
    expect(planSetParent(a, 'o', ww)).toMatchObject({ ok: false, code: 'validation_failed' })
    expect(planSetParent(a, 'yok', ww)).toMatchObject({ ok: false, code: 'not_found' })
    expect(planSetParent(b, null, ww)).toMatchObject({ ok: true, block: null })
  })
  it('spec\'li ebeveyne bağlanan başlangıç durumundaki iş blocked olur', () => {
    const p = mkIssue({ id: 'p', key: 'P-1', specRef: 'spec-0004' })
    const c = mkIssue({ id: 'c', key: 'C-1', status: 'doing' })
    expect(planSetParent(c, 'p', { specs: [unsigned], issues: [p, c] })).toMatchObject({ ok: true, block: { blockedBySpecId: 'spec-0004', blockedPrevStatus: 'doing' } })
    expect(planSetParent({ ...c, status: 'backlog' }, 'p', { specs: [unsigned], issues: [p, c] })).toMatchObject({ ok: true, block: null })
  })
})

describe('K-23 ilişki, K-20 no-op, K-21 toplu, K-24, K-26', () => {
  const a = mkIssue({ id: 'a' })
  const b = mkIssue({ id: 'b', relations: [{ type: 'relates', issueId: 'x' }] })
  it('ters tür, tekrar, kendine', () => {
    expect(planRelation(a, b, 'blocks')).toMatchObject({ ok: true, inverse: 'blocked_by' })
    expect(planRelation(a, a, 'relates')).toMatchObject({ ok: false, code: 'validation_failed' })
    expect(planRelation(mkIssue({ id: 'a', relations: [{ type: 'relates', issueId: 'b' }] }), b, 'relates')).toMatchObject({ ok: false })
    expect(planRelation(a, undefined, 'relates')).toMatchObject({ code: 'not_found' })
  })
  it('changedFields: değişmeyen alan yok sayılır (no-op)', () => {
    expect(changedFields(a, { title: a.title, priority: 'high' })).toEqual(['priority'])
    expect(changedFields(a, { labelIds: [] })).toEqual([])
  })
  it('planBulk: K-2\'ye takılan atlanır, diğerleri uygulanır', () => {
    const bound = mkIssue({ id: 'bound', specRef: 'spec-0004' })
    const free = mkIssue({ id: 'free' })
    const r = planBulk([bound, free], ['bound', 'free', 'yok'], 'review', { specs: [unsigned], issues: [bound, free] })
    expect(r.applied).toEqual(['free'])
    expect(r.skipped.map((x) => [x.id, x.deny.code])).toEqual([['bound', 'rule_violation'], ['yok', 'not_found']])
  })
  it('arşiv tekrarlanmaz; etiket adı projede benzersiz', () => {
    expect(canArchive(mkIssue({ archived: true })).ok).toBe(false)
    expect(canArchive(mkIssue()).ok).toBe(true)
    expect(checkLabelName([{ projectId: 'sr', name: 'Bug' }], 'sr', ' bug ').ok).toBe(false)
    expect(checkLabelName([{ projectId: 'sr', name: 'Bug' }], 'ia', 'bug').ok).toBe(true)
  })
})

describe('planModuleSet: modül kümesi (sıralı, ilk öğe birincil)', () => {
  it('yama yoksa null; moduleIds kümeyi değiştirir ve yinelenenleri atar', () => {
    expect(planModuleSet(['a'], undefined, undefined)).toBeNull()
    expect(planModuleSet(['a', 'b'], ['c', 'c', 'a'], undefined)).toEqual(['c', 'a'])
    expect(planModuleSet(['a'], [], undefined)).toEqual([])
  })
  it('yalnız moduleId kümeyi silmez: öne alır/ekler; null yalnız birincili çıkarır', () => {
    expect(planModuleSet(['a', 'b'], undefined, 'b')).toEqual(['b', 'a'])
    expect(planModuleSet(['a', 'b'], undefined, 'c')).toEqual(['c', 'a', 'b'])
    expect(planModuleSet(['a', 'b'], undefined, null)).toEqual(['b'])
    expect(planModuleSet([], undefined, null)).toEqual([])
  })
  it('ikisi birlikte: küme moduleIds, birincil kümede yoksa öne eklenir', () => {
    expect(planModuleSet(['x'], ['a', 'b'], 'b')).toEqual(['b', 'a'])
    expect(planModuleSet(['x'], ['a'], 'c')).toEqual(['c', 'a'])
    expect(planModuleSet(['x'], ['a', 'b'], null)).toEqual(['a', 'b'])
  })
})
