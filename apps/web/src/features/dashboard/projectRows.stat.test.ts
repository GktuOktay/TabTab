import { describe, expect, it } from 'vitest'
import type { Project } from '@tabtab/domain'
import { buildStatRows } from './projectRows'
import type { PanoData } from './mocks'

const prj = (id: string, title: string) => ({ id, title, short: id, color: '#000', logo: null }) as unknown as Project

describe('Pano proje satırları (sunucu istatistiklerinden)', () => {
  it('sunucu sayıları satıra yansır; en çok bekleyen üstte, eşitlikte geciken+engelli, sonra ad', () => {
    const d = {
      projects: [prj('a', 'Alfa'), prj('b', 'Beta'), prj('c', 'Ceyda')],
      projectStats: new Map([
        ['a', { projectId: 'a', phaseTitle: 'Faz 1', cycle: { name: 'C1', done: 1, total: 4 }, questions: 1, signatures: 0, approvals: 0, overdue: 0, blocked: 0 }],
        ['b', { projectId: 'b', phaseTitle: null, cycle: null, questions: 2, signatures: 1, approvals: 1, overdue: 3, blocked: 1 }],
      ]),
    } as unknown as PanoData
    const rows = buildStatRows(d)
    expect(rows.map((r) => r.project.id)).toEqual(['b', 'a', 'c'])
    expect(rows[0]).toMatchObject({ needs: 4, questions: 2, signatures: 1, approvals: 1, overdue: 3, blocked: 1, phase: null, cycle: null })
    expect(rows[1]).toMatchObject({ phase: 'Faz 1', cycle: { name: 'C1', done: 1, total: 4, pct: 25 } })
    expect(rows[2]).toMatchObject({ needs: 0, questions: 0 }) // istatistiği olmayan proje sıfırlarla
  })
})
