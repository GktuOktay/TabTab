import { describe, expect, it } from 'vitest'
import { buildProjectRows } from './projectRows'
import type { DashData } from './mocks'

const p = (id: string, title: string) => ({ id, title, short: id, color: '#000', activePhaseId: 'f1' }) as never
const d = {
  projects: [p('a', 'Alfa'), p('b', 'Beta')],
  openQuestions: [{ projectId: 'b' }, { projectId: 'b' }],
  pendingApprovals: [{ projectId: 'b', type: 'imza' }, { projectId: 'b', type: 'push' }],
  issues: [
    { projectId: 'a', cycleId: 'c1', status: 'done', dueDate: null },
    { projectId: 'a', cycleId: 'c1', status: 'blocked', dueDate: '2000-01-01' },
    { projectId: 'a', cycleId: 'c1', status: 'canceled', dueDate: null },
  ],
} as unknown as DashData

describe('buildProjectRows', () => {
  const rows = buildProjectRows(d, [{ id: 'c1', projectId: 'a', name: 'Cycle 1', status: 'active' } as never], [{ id: 'f1', title: 'Faz 1' }], '2026-01-01')
  it('sizi bekleyen proje üstte', () => expect(rows.map((r) => r.project.id)).toEqual(['b', 'a']))
  it('bekleyenleri ayırır', () => expect(rows[0]).toMatchObject({ questions: 2, signatures: 1, approvals: 1, needs: 4, cycle: null, phase: 'Faz 1' }))
  it('cycle ilerlemesi iptali saymaz; geciken/engelli', () => {
    expect(rows[1].cycle).toEqual({ name: 'Cycle 1', done: 1, total: 2, pct: 50 })
    expect(rows[1]).toMatchObject({ overdue: 1, blocked: 1, needs: 0 })
  })
})
