import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Scope } from '../../../src/core/scope.js'
import { asyncOf } from '../../../src/db/async.js'
import { WorkRepo, type IssueFilter } from '../../../src/work/repo.js'
import type { IssueRow } from '../../../src/work/rows.js'
import { asSystem } from '../../helpers.js'
import { tempDb } from '../testdb.js'
import { checkInsert, sourceSql } from './kit.js'

// Spec 0030 T2: work, plans, specs, approvals. project_counter INSERT'i core/rowops'tadır (kit.test.ts).
const NOW = '2026-11-18T10:00:00.000Z'

describe('çakışma biçimleri (T2)', () => {
  it('plan_item_link: tekrar satır eklemez; NULL ve CHECK hata verir', () => {
    const [sql] = sourceSql('plans/repo.ts', 'plan_item_link')
    expect(checkInsert(sql!, ['i', 'issue', 't'], [['i', 'x', 't']]).constant).toEqual([])
  })

  it('record_link: tekrar satır eklemez; NULL hata verir', () => {
    const [sql] = sourceSql('work/repo.ts', 'record_link')
    expect(checkInsert(sql!, ['l', 'spec', 's', 'issue', 'i', 'implements', 'ceo', NOW]).constant).toEqual([])
  })

  it('webauthn_credential (oturum sentinel satırı): tekrar satır eklemez; NULL hata verir', () => {
    const [sql] = sourceSql('specs/repo.ts', 'webauthn_credential')
    expect(checkInsert(sql!, [Buffer.alloc(0), NOW, NOW]).constant).toEqual(['webauthn_credential.id NOT NULL', 'webauthn_credential.sign_count NOT NULL'])
  })
})

describe('sayaç ve arama sonuçları değişmez (T2)', () => {
  let t: ReturnType<typeof tempDb>
  let repo: WorkRepo
  beforeEach(() => {
    t = tempDb()
    t.db.pragma('foreign_keys = OFF')
    repo = new WorkRepo(asyncOf(t.db))
  })
  afterEach(() => t.cleanup())

  const answered = (table: 'question_answer' | 'question_clarification', seq: number): void => {
    const cols = (t.db.pragma(`table_info(${table})`) as Array<{ name: string; notnull: number; type: string }>).filter((c) => c.notnull || c.name === 'seq')
    t.db.pragma('ignore_check_constraints = ON')
    t.db.prepare(`INSERT INTO ${table} (${cols.map((c) => `"${c.name}"`).join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => (c.name === 'seq' ? seq : c.name === 'id' ? `${table}-${seq}` : /int/i.test(c.type) ? 1 : 'x')))
  }

  it('boş projede 1\'den başlar; initCounters ilerlemiş sayacı geri almaz', () => asSystem(() => asyncOf(t.db).tx(async () => {
    await repo.initCounters('p', ['issue', 'phase'])
    expect([await repo.nextCounter('p', 'issue'), await repo.nextCounter('p', 'issue'), await repo.nextCounter('p', 'spec')]).toEqual([1, 2, 1])
    await repo.initCounters('p', ['issue', 'phase'])
    expect([await repo.nextCounter('p', 'issue'), await repo.nextCounter('p', 'phase')]).toEqual([3, 1])
  })))

  it('answer: kayıtlı en büyük yanıt ya da netleştirme numarasının üstünden verir, geride kalan sayacı çeker', () => asSystem(() => asyncOf(t.db).tx(async () => {
    expect(await repo.nextCounter('p', 'answer')).toBe(1)
    answered('question_answer', 7)
    expect(await repo.nextCounter('p', 'answer')).toBe(8)
    answered('question_clarification', 12)
    expect(await repo.nextCounter('p', 'answer')).toBe(13)
    expect(await repo.nextCounter('p', 'answer')).toBe(14)
    expect(await repo.nextCounter('yeni', 'answer')).toBe(13)
  })))

  const scope = { where: () => ({ sql: '1 = 1', params: [] }) } as unknown as Scope
  const issues = async (titles: string[]): Promise<void> => {
    for (const [n, title] of titles.entries())
      await repo.insertIssue({ id: `01JC000000000000000000000${n}`, key: `K-${n}`, project_id: 'p', phase_id: null, title, status: 'todo', visibility: 'internal', created_at: NOW, updated_at: NOW, version: 1, archived_at: null, created_by: 'ceo', sequence: n, body: '', state_id: 's', priority: 'none', assignee: null, cycle_id: null, parent_id: null, spec_ref: null, start_date: null, due: null, estimate: 0, paused: 0, blocked_by_spec_id: null, blocked_prev_status: null, sort_key: 'a' } as unknown as IssueRow)
  }
  const titles = async (f: IssueFilter): Promise<string[]> => (await repo.listIssues(scope, { sort: [{ key: 'name', dir: 'asc' }], ...f })).items.map((i) => i.title)

  it('% ve _ düz karakterdir, ASCII harf büyüklüğü ayırmaz; ad sıralaması sayfalarda korunur', () => asSystem(async () => {
    await issues(['beta_2', 'Alfa %50', 'alfa 50', 'Beta x2', '_gizli', 'ÇAY'])
    expect(await titles({ q: '%' })).toEqual(['Alfa %50'])
    expect(await titles({ q: '_' })).toEqual(['_gizli', 'beta_2'])
    expect(await titles({ q: 'ALFA' })).toEqual(['Alfa %50', 'alfa 50'])
    expect(await titles({ cond: [{ f: 'title', o: 'contains', v: 'A_' }] })).toEqual(['beta_2'])
    expect(await titles({ cond: [{ f: 'title', o: 'notContains', v: 'a' }] })).toEqual(['_gizli'])
    expect(await titles({ cond: [{ f: 'title', o: 'equals', v: 'ALFA 50' }] })).toEqual(['alfa 50'])
    expect(await titles({ cond: [{ f: 'title', o: 'equals', v: 'çay' }] })).toEqual([])
    expect(await titles({ cond: [{ f: 'title', o: 'notEquals', v: 'BETA X2' }] })).toHaveLength(5)

    const all = ['_gizli', 'Alfa %50', 'alfa 50', 'Beta x2', 'beta_2', 'ÇAY']
    const sort: IssueFilter['sort'] = [{ key: 'name', dir: 'asc' }]
    const seen: string[] = []
    let cursor: string | undefined
    do {
      const page = await repo.listIssues(scope, { sort, limit: 2, cursor })
      seen.push(...page.items.map((i) => i.title))
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    expect(seen).toEqual(all)
  }))
})
