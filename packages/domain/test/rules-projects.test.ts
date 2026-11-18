import { describe, expect, it } from 'vitest'
import { authorize, checkCreateProject, checkProjectCode, DEFAULT_STATES, keyFor, planScaffold, stateGroupOf } from '../src/index.js'
import { CEO, agent } from './fixtures.js'

describe('K-27 proje kuralları', () => {
  it('kod: 2-5 büyük harf (422), benzersiz (409; eski kod dahil)', () => {
    for (const bad of ['S', 'sr', 'ABCDEF', 'A1', 'S R', '']) expect(checkProjectCode(bad, []), bad).toMatchObject({ ok: false, status: 422, fields: [{ path: 'code', code: 'pattern' }] })
    expect(checkProjectCode('SR', ['SR'])).toMatchObject({ ok: false, status: 409, code: 'rule_violation', fields: [{ path: 'code', code: 'taken' }] })
    expect(checkProjectCode('SR', ['IA']).ok).toBe(true)
    expect(checkProjectCode('ABCDE', []).ok).toBe(true)
  })

  it('oluşturma: başlık, tarih biçimi ve aralık alan yoluyla; sonra kod', () => {
    const ok = { code: 'SR', title: 'Sosyal', startDate: '2026-01-01', targetDate: '2026-12-31' }
    expect(checkCreateProject(ok, []).ok).toBe(true)
    expect(checkCreateProject({ ...ok, title: ' ' }, [])).toMatchObject({ fields: [{ path: 'title', code: 'required' }] })
    expect(checkCreateProject({ ...ok, targetDate: '2025-01-01' }, [])).toMatchObject({ fields: [{ path: 'targetDate', code: 'range' }] })
    expect(checkCreateProject({ ...ok, startDate: 'yarın' }, [])).toMatchObject({ fields: [{ path: 'startDate', code: 'bad_date' }] })
    expect(checkCreateProject(ok, ['SR'])).toMatchObject({ status: 409 })
  })

  it('iskele: yedi durum sırayla, etiketler, ilk faz proje aralığında, sayaçlar', () => {
    const p = planScaffold({ startDate: '2026-01-01', targetDate: '2026-06-30' })
    expect(p.states.map((s) => s.slug)).toEqual(['backlog', 'blocked', 'todo', 'doing', 'review', 'done', 'canceled'])
    expect(p.states.map((s) => s.position)).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(p.labels.length).toBeGreaterThan(0)
    expect(p.phase).toMatchObject({ status: 'active', start: '2026-01-01', end: '2026-06-30', progress: 0 })
    expect(p.counters).toEqual(expect.arrayContaining(['issue', 'question', 'decision', 'expectation', 'approval']))
    expect(DEFAULT_STATES.every((s) => stateGroupOf(s.slug) === s.group)).toBe(true)
  })

  it('anahtar biçimleri §20.3', () => {
    expect(keyFor.issue('SR', 12)).toBe('SR-12')
    expect(keyFor.question('SR', 3)).toBe('SR-S3')
    expect(keyFor.approval('SR', 1)).toBe('SR-ONY1')
    expect(keyFor.spec(4)).toBe('spec-0004')
  })

  it('yetki: proje oluşturma/güncelleme ve bağlantı yalnız CEO; okuma ajanda read kapsamı ister', () => {
    for (const a of ['createProject', 'updateProject', 'addProjectLink', 'removeProjectLink']) {
      expect(authorize(CEO, a).ok, a).toBe(true)
      expect(authorize(agent('ba', ['write:issues', 'read']), a), a).toMatchObject({ code: 'agent_not_allowed' })
    }
    expect(authorize(agent('ba', ['read']), 'readRecords').ok).toBe(true)
    expect(authorize(agent('ba', ['write:issues']), 'readRecords')).toMatchObject({ code: 'scope_missing' })
    expect(authorize({ kind: 'ceo', customerView: true }, 'readRecords').ok).toBe(true)
  })
})
