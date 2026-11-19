import { describe, expect, it } from 'vitest'
import { emptyFilter, type FilterState } from '../ui'
import { issueParams } from '../features/issues/serverRows'
import { approvalParams, specParams } from '../features/specs/rows'
import { decisionParams, questionParams } from '../features/questions/rows'
import { csv, dateBounds, onlySortable, sortParam } from './serverFilter'

const f = (p: Partial<FilterState> = {}): FilterState => ({ ...emptyFilter(), ...p })
const UPDATED = { key: 'updated', dir: 'desc' } as const
const NOW = new Date(2026, 5, 15, 13, 0, 0) // 15 Haziran 2026 yerel öğleden sonra

describe('WP-18 sunucu sorgusu: yardımcılar', () => {
  it('dateBounds: son N gün ve aralık yerel gün sınırlarından UTC anına çevrilir; ikisi varsa dar olan', () => {
    expect(dateBounds({ days: null, from: '', to: '' }, NOW)).toEqual({})
    expect(dateBounds({ days: 1, from: '', to: '' }, NOW).from).toBe(new Date(2026, 5, 15).toISOString())
    expect(dateBounds({ days: 7, from: '', to: '' }, NOW).from).toBe(new Date(2026, 5, 9).toISOString())
    expect(dateBounds({ days: 30, from: '2026-06-10', to: '2026-06-12' }, NOW)).toEqual({ from: new Date(2026, 5, 10).toISOString(), to: new Date(2026, 5, 12, 23, 59, 59, 999).toISOString() })
  })

  it('sortParam: eşleme, öncelikte yön ters, bilinmeyen anahtar gönderilmez', () => {
    const map = { updated: 'updated', priority: 'priority' }
    expect(sortParam(UPDATED, map)).toBe('updated:desc')
    expect(sortParam({ key: 'priority', dir: 'desc' }, map, ['priority'])).toBe('priority:asc')
    expect(sortParam({ key: 'phase', dir: 'asc' }, map)).toBeUndefined()
    expect(sortParam(null, map)).toBeUndefined()
  })

  it('csv ve onlySortable', () => {
    expect(csv(['a', '', 'b'])).toBe('a,b')
    expect(csv([])).toBeUndefined()
    expect(csv(['x', 'high'], ['high'])).toBe('high')
    const cols = [{ key: 'a', sortValue: () => 1 }, { key: 'b', sortValue: () => 2 }, { key: 'c' }]
    expect(onlySortable(cols, ['a']).map((c) => !!c.sortValue)).toEqual([true, false, false])
  })
})

describe('WP-18 sunucu sorgusu: işler', () => {
  const states = [
    { slug: 'backlog', group: 'backlog' },
    { slug: 'todo', group: 'unstarted' },
    { slug: 'doing', group: 'started' },
    { slug: 'review', group: 'started' },
    { slug: 'done', group: 'completed' },
  ] as never
  const base = { sort: UPDATED, ctx: { states }, scope: [], showSub: true, now: NOW }

  it('boş süzgeç yalnız sunucu varsayılanı: istek parametresi yok', () => {
    const p = issueParams({ ...base, filter: f() })!
    expect(Object.values(p).filter((v) => v !== undefined)).toEqual(['updated:desc'])
  })

  it('facet, çip, koşul, kapsam ve alt iş gizleme parametreye çevrilir', () => {
    const p = issueParams({
      ...base,
      scope: ['P1', 'P2'],
      showSub: false,
      filter: f({ q: ' giriş ', facets: { status: ['todo', 'doing'], priority: ['urgent', 'bozuk'], assignee: ['ceo', 'none'], label: ['bug'], cycle: ['c1'], module: ['m1', 'm2'] }, quick: ['overdue'], conditions: [{ field: 'title', op: 'contains', value: 'x' }, { field: 'status', op: 'equals', value: 'y' }] }),
    })!
    expect(p).toMatchObject({ project: 'P1,P2', 'f.q': 'giriş', 'f.status': 'todo,doing', 'f.priority': 'urgent', 'f.assignee': 'ceo,none', 'f.label': 'bug', 'f.cycle': 'c1', 'f.module': 'm1,m2', 'f.overdue': 'true', 'f.root': 'true' })
    expect(JSON.parse(p['f.cond']!)).toEqual([{ f: 'title', o: 'contains', v: 'x' }]) // yalnız title/key koşulu
  })

  it('durum grubu kısa adlara açılır; durumla kesişir; çelişki null', () => {
    expect(issueParams({ ...base, filter: f({ facets: { group: ['started'] } }) })!['f.status']).toBe('doing,review')
    expect(issueParams({ ...base, filter: f({ facets: { group: ['started'], status: ['doing', 'done'] } }) })!['f.status']).toBe('doing')
    expect(issueParams({ ...base, filter: f({ facets: { group: ['completed'], status: ['todo'] } }) })).toBeNull()
    expect(issueParams({ ...base, filter: f({ facets: { status: ['bozuk'] } }) })).toBeNull()
  })

  it('"Bana atanan" çipi atananı CEO yapar; başka atananla çelişirse null; öncelik sırası ters', () => {
    expect(issueParams({ ...base, filter: f({ quick: ['mine'] }) })!['f.assignee']).toBe('ceo')
    expect(issueParams({ ...base, filter: f({ quick: ['mine'], facets: { assignee: ['qa'] } }) })).toBeNull()
    expect(issueParams({ ...base, filter: f(), sort: { key: 'priority', dir: 'desc' } })!.sort).toBe('priority:asc')
  })

  it('proje facet kapsamı ezer; tarih aralığı gönderilir', () => {
    const p = issueParams({ ...base, scope: ['P1'], filter: f({ facets: { project: ['P2'] }, days: 1 }) })!
    expect(p.project).toBe('P2')
    expect(p.from).toBe(new Date(2026, 5, 15).toISOString())
  })
})

describe('WP-18 sunucu sorgusu: sorular, kararlar, spec, onay', () => {
  it('sorular: decided -> converted, fazsız -> none, mine -> open', () => {
    const p = questionParams(f({ facets: { status: ['open', 'decided'], phase: ['', 'ph1'], asker: ['qa-engineer'] } }), { key: 'name', dir: 'asc' }, ['P1'], NOW)!
    expect(p).toMatchObject({ 'f.status': 'open,converted', 'f.phase': 'none,ph1', 'f.asker': 'qa-engineer', sort: 'name:asc', project: 'P1' })
    expect(questionParams(f({ quick: ['mine'] }), UPDATED, [])!['f.status']).toBe('open')
    expect(questionParams(f({ quick: ['mine'], facets: { status: ['answered'] } }), UPDATED, [])).toBeNull()
    expect(questionParams(f(), { key: 'asker', dir: 'asc' }, [])!.sort).toBeUndefined() // sunucunun sıralayamadığı sütun
  })

  it('kararlar ve spec', () => {
    expect(decisionParams(f({ q: 'a', facets: { status: ['accepted'] } }), UPDATED, [], NOW)).toMatchObject({ 'f.q': 'a', 'f.status': 'accepted', sort: 'updated:desc' })
    expect(specParams(f({ facets: { durum: ['signed'], lane: ['2', '9'] }, quick: ['bulgu'] }), UPDATED, [], NOW)).toMatchObject({ 'f.status': 'signed', 'f.lane': '2', 'f.openFindings': 'true' })
    expect(specParams(f({ quick: ['imza'] }), UPDATED, [])!['f.status']).toBe('awaiting_signature')
    expect(specParams(f({ quick: ['imza'], facets: { durum: ['signed'] } }), UPDATED, [])).toBeNull()
  })

  it('onaylar: sekme ve tür durum/tür parametresi olur', () => {
    expect(approvalParams({ filter: f(), sort: UPDATED, mode: 'pending', type: 'all' }, [])).toMatchObject({ 'f.status': 'pending' })
    expect(approvalParams({ filter: f({ q: 'x' }), sort: UPDATED, mode: 'decided', type: 'push' }, ['P1'], NOW)).toMatchObject({ 'f.status': 'approved,rejected', 'f.type': 'push', 'f.q': 'x', project: 'P1' })
  })
})
