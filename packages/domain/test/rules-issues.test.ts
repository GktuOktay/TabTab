import { describe, expect, it } from 'vitest'
import { blockRecord, canArchive, canChangeVerifyCmd, canRebind, canRemoveRelation, canStart, changedFields, checkDependencyLock, cycleInDependency, isOpenDependency, planDependencyPair, checkLabelName, planBulk, planCreateIssue, planModuleSet, planRelation, planSetParent, unsignedBound } from '../src/index.js'
import type { Issue, Principal, RelationType } from '../src/index.js'
import { agent, CEO, mkIssue, mkSpec } from './fixtures.js'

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

describe('iş-spec bağı güncelleme kuralı', () => {
  const specC = mkSpec({ id: 'spec-0005', key: 'spec-0005', status: 'review' })
  const specs = [unsigned, signed, specC]
  const bot = agent('dev-a')
  const node = (id: string, parentId: string | null = null, specRef: string | null = null): Issue => mkIssue({ id, key: id.toUpperCase(), parentId, specRef })
  /** `from` altında `n` adımlık zincir: `z1..zn` (zn, `from`'dan n adım aşağıdadır). */
  const chain = (from: string, n: number): Issue[] => Array.from({ length: n }, (_, k) => node(`z${k + 1}`, k ? `z${k}` : from))
  const check = (who: Principal, issues: Issue[], id: string, patch: Partial<Issue>, height = 0) => {
    const prev = issues.find((x) => x.id === id)!
    const next = { ...prev, ...patch }
    return canRebind(who, { specs, issues, issue: prev }, { specs, issues: issues.map((x) => (x.id === id ? next : x)), issue: next }, height)
  }
  const denied = { ok: false, status: 409, code: 'rule_violation', sub: 'spec_unsigned' }
  const own = [node('x', null, 'spec-0004')]

  it('kendi bağı: kaldırma ve değiştirme ajan ve sistem için reddedilir, CEO için serbest', () => {
    for (const specRef of [null, 'spec-0003', 'spec-0005']) {
      expect(check(bot, own, 'x', { specRef }), String(specRef)).toMatchObject(denied)
      expect(check({ kind: 'system', job: 'j' }, own, 'x', { specRef }), String(specRef)).toMatchObject(denied)
      expect(check(CEO, own, 'x', { specRef }).ok, String(specRef)).toBe(true)
    }
    const r = check(bot, own, 'x', { specRef: null })
    expect(r.ok ? '' : r.reason).toMatch(/X .*spec-0004.*yalnız CEO/)
  })

  it('devralınan bağ: üst işten ayrılma reddedilir, aynı spec\'i taşıyan üst işe geçiş serbest', () => {
    const issues = [node('p', null, 'spec-0004'), node('q'), node('r', null, 'spec-0004'), node('x', 'p')]
    expect(check(bot, issues, 'x', { parentId: null })).toMatchObject(denied)
    expect(check(bot, issues, 'x', { parentId: 'q' })).toMatchObject(denied)
    expect(check(bot, issues, 'x', { parentId: 'r' }).ok).toBe(true)
  })

  it.each([
    ['en derin alt iş 8 adımda kalır', 1, 4, true],
    ['en derin alt iş 9 adıma çıkar', 1, 5, false],
    ['ara alt iş sınır dışına çıkar', 5, 6, false],
  ] as const)('alt ağaç (yükseklik 3): %s', (_ad, from, to, allowed) => {
    // `x`, A taşıyıcısı `c`'den `n + 1` adım aşağıdadır (`n` = bağlandığı zincir düğümü).
    const issues = [node('c', null, 'spec-0004'), ...chain('c', 6), node('x', `z${from}`)]
    expect(check(bot, issues, 'x', { parentId: `z${to}` }, 3).ok).toBe(allowed)
  })

  it('imzalı bağ kaldırılabilir; imzası düşen spec bağı kaldırılamaz', () => {
    expect(check(bot, [node('x', null, 'spec-0003')], 'x', { specRef: null }).ok).toBe(true)
    expect(check(bot, [node('x', null, 'spec-0005')], 'x', { specRef: null })).toMatchObject(denied)
  })

  it('aynı spec üst işte de bağlıysa kendi bağı kaldırılabilir', () => {
    const issues = [node('p', null, 'spec-0004'), node('x', 'p', 'spec-0004')]
    expect(check(bot, issues, 'x', { specRef: null }).ok).toBe(true)
    expect(check(bot, [issues[0]!, node('x', 'p')], 'x', { parentId: null })).toMatchObject(denied)
  })

  it('bağı 8 adım yukarıdan da gelen işte kendi bağı, alt iş varken kaldırılamaz', () => {
    const issues = [node('g', null, 'spec-0004'), ...chain('g', 7), node('x', 'z7', 'spec-0004')]
    expect(check(bot, issues, 'x', { specRef: null }, 0).ok).toBe(true)
    expect(check(bot, issues, 'x', { specRef: null }, 1)).toMatchObject(denied)
  })

  it('iki bağ: kendi bağı da üst iş de ayrı ayrı korunur', () => {
    const issues = [node('p', null, 'spec-0005'), node('x', 'p', 'spec-0004')]
    expect(check(bot, issues, 'x', { specRef: null })).toMatchObject(denied)
    expect(check(bot, issues, 'x', { parentId: null })).toMatchObject(denied)
  })

  it('alt işe zaten ulaşmayan bağ, iş daha yakına taşınırken engel sayılmaz', () => {
    const issues = [node('c', null, 'spec-0004'), ...chain('c', 6), node('x', 'z6')]
    expect(check(bot, issues, 'x', { parentId: 'z5' }, 3).ok).toBe(true)
  })
})

describe('spec-0043 bağımlılık kilidi', () => {
  const bot = agent('claude-a')
  const open = { keys: ['SR-1'], hidden: 0 }
  const none = { keys: [], hidden: 0 }
  const lock = { ok: false, status: 409, code: 'rule_violation', sub: 'dependency_open' }

  it.each([
    ['backlog', 'doing'],
    ['backlog', 'review'],
    ['backlog', 'done'],
    ['todo', 'doing'],
    ['todo', 'review'],
    ['todo', 'done'],
    ['blocked', 'doing'],
    ['canceled', 'done'],
    ['done', 'doing'],
    ['done', 'review'],
  ] as const)('ajan başlangıcı reddedilir: %s -> %s', (from, to) => {
    expect(checkDependencyLock(bot, from, to, open)).toMatchObject(lock)
    expect(checkDependencyLock(bot, from, to, none).ok).toBe(true)
    expect(checkDependencyLock(CEO, from, to, open).ok).toBe(true)
  })

  it.each([
    ['backlog', 'backlog'],
    ['backlog', 'todo'],
    ['todo', 'blocked'],
    ['todo', 'canceled'],
    ['done', 'done'],
    ['done', 'todo'],
    ['doing', 'doing'],
    ['doing', 'review'],
    ['doing', 'done'],
    ['review', 'doing'],
    ['review', 'done'],
  ] as const)('başlangıç sayılmaz: %s -> %s', (from, to) => {
    expect(checkDependencyLock(bot, from, to, open).ok).toBe(true)
  })

  it('hedef yoksa kural çalışmaz', () => {
    expect(checkDependencyLock(bot, 'todo', undefined, open).ok).toBe(true)
  })

  it('metin: görünen anahtarlar ve görünmeyenlerin sayısı', () => {
    const reason = (keys: string[], hidden: number) => {
      const r = checkDependencyLock(bot, 'todo', 'doing', { keys, hidden })
      return r.ok ? '' : r.reason
    }
    expect(reason(['SR-1', 'SR-2'], 0)).toBe('The issue cannot be started until its dependencies are done. Open: SR-1, SR-2. Pick other work or ask the CEO.')
    expect(reason(['SR-1'], 2)).toBe('The issue cannot be started until its dependencies are done. Open: SR-1. Not visible to you: 2. Pick other work or ask the CEO.')
    expect(reason([], 3)).toBe('The issue cannot be started until its dependencies are done. Open dependencies not visible to you: 3. Pick other work or ask the CEO.')
  })

  it('açık bağımlılık yalnız done dışındaki durumdur', () => {
    for (const s of ['backlog', 'blocked', 'todo', 'doing', 'review', 'canceled'] as const) expect(isOpenDependency(s), s).toBe(true)
    expect(isOpenDependency('done')).toBe(false)
  })

  const rel = (...types: RelationType[]) => ({ relations: types.map((type) => ({ type, issueId: 'b' })) })
  const cycle = { ok: false, status: 409, code: 'rule_violation', sub: 'cycle_in_dependency' }

  it('çift durumları: ekle, atla, döngü, yerine geç', () => {
    for (const type of ['blocked_by', 'blocks'] as const) {
      const inverse = type === 'blocks' ? 'blocked_by' : 'blocks'
      expect(planDependencyPair(rel(), 'b', type)).toEqual({ ok: true, action: 'add', replaces: [] })
      expect(planDependencyPair(rel(type), 'b', type)).toEqual({ ok: true, action: 'exists', replaces: [] })
      expect(planDependencyPair(rel(inverse), 'b', type)).toMatchObject(cycle)
      expect(planDependencyPair(rel('relates', inverse), 'b', type)).toMatchObject(cycle)
      expect(planDependencyPair(rel('relates'), 'b', type)).toEqual({ ok: true, action: 'replace', replaces: ['relates'] })
      expect(planDependencyPair(rel('duplicate'), 'b', type)).toEqual({ ok: true, action: 'replace', replaces: ['duplicate'] })
    }
    expect(planDependencyPair({ relations: [{ type: 'blocks', issueId: 'c' }] }, 'b', 'blocked_by')).toMatchObject({ action: 'add' })
  })

  it('döngü metni anahtar taşımaz', () => {
    expect(cycleInDependency()).toMatchObject({ ...cycle, reason: 'This relation would create a dependency cycle. Nothing was changed.' })
  })

  it('bağımlılık çiftini ajan kaldıramaz; CEO ve diğer ilişkiler serbest', () => {
    const protectedDeny = { ok: false, status: 409, code: 'rule_violation', sub: 'dependency_protected', reason: 'Only the CEO can remove a dependency relation. Nothing was changed.' }
    for (const type of ['blocks', 'blocked_by'] as const) {
      expect(canRemoveRelation(bot, rel(type), 'b')).toMatchObject(protectedDeny)
      expect(canRemoveRelation(CEO, rel(type), 'b').ok).toBe(true)
    }
    for (const type of ['relates', 'duplicate'] as const) expect(canRemoveRelation(bot, rel(type), 'b').ok).toBe(true)
    expect(canRemoveRelation(bot, rel('blocks'), 'c').ok).toBe(true)
  })

  it('dolu verifyCmd: açan ajan ve CEO değiştirir; başka ajan değiştiremez ve temizleyemez', () => {
    const me = 'claude-a'
    const deny = { ok: false, status: 409, code: 'rule_violation', sub: 'verify_cmd_protected' }
    for (const next of ['npm run x', null]) {
      expect(canChangeVerifyCmd(bot, 'other', 'npm test', next)).toMatchObject(deny)
      expect(canChangeVerifyCmd(bot, null, 'npm test', next)).toMatchObject(deny)
      expect(canChangeVerifyCmd(bot, me, 'npm test', next).ok).toBe(true)
      expect(canChangeVerifyCmd(CEO, 'other', 'npm test', next).ok).toBe(true)
    }
    expect(canChangeVerifyCmd(bot, 'other', 'npm test', 'npm test').ok).toBe(true)
    expect(canChangeVerifyCmd(bot, 'other', 'npm test', undefined).ok).toBe(true)
    expect(canChangeVerifyCmd(bot, 'other', undefined, 'npm test').ok).toBe(true)
  })
})
