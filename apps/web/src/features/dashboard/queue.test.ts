import { describe, expect, it } from 'vitest'
import type { Approval, Expectation, Question } from '@tabtab/domain'
import { buildQueue } from './queueLib'

const base = { phaseId: null, projectId: 'sr', visibility: 'internal', links: {}, updatedAt: '' } as const
const q = (id: string, createdAt: string) => ({ ...base, id, key: id, title: id, status: 'open', createdAt, askedBy: 'a' }) as unknown as Question
const a = (id: string, createdAt: string, reversible: boolean) => ({ ...base, id, key: id, title: id, status: 'pending', type: 'deploy', createdAt, reversible, specId: null }) as unknown as Approval
const e = (id: string, createdAt: string) => ({ ...base, id, key: id, title: id, status: 'open', kind: 'is', createdAt, hint: '', to: '/' }) as unknown as Expectation

describe('buildQueue', () => {
  it('acil önce, sonra en eski üstte; üç tür birleşir', () => {
    const out = buildQueue({
      questions: [q('s-new', '2026-02-01'), q('s-old', '2026-01-01')],
      approvals: [a('irrev', '2026-03-01', false)],
      expectations: [e('b-1', '2026-01-15')],
      notifications: [],
    })
    expect(out.map((x) => x.id)).toEqual(['irrev', 's-old', 'b-1', 's-new'])
    expect(new Set(out.map((x) => x.kind))).toEqual(new Set(['soru', 'onay', 'beklenen']))
  })
})
