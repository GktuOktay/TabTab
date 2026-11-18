import { describe, expect, it } from 'vitest'
import { checkDeliveryTransition, checkObjectiveIndex, checkPhaseShape, checkPhaseTransition, checkRequirementTransition, checkRiskScale, checkRiskTransition, orphanRequirements, riskLevelOf } from '../src/index.js'

describe('planlama kuralları (WP-3)', () => {
  it('faz: tarih aralığı, geçişler, done -> %100', () => {
    expect(checkPhaseShape({ start: '2026-02-01', end: '2026-01-01' }).ok).toBe(false)
    expect(checkPhaseShape({ start: '2026-01-01', end: '2026-01-01', progress: 101 }).ok).toBe(false)
    expect(checkPhaseTransition('planned', 'done').ok).toBe(false)
    expect(checkPhaseTransition('done', 'active').ok).toBe(false)
    expect(checkPhaseTransition('active', 'done')).toMatchObject({ ok: true, progress: 100 })
  })
  it('ister: makine, teslim şartı, hedef sırası, bağsız işaretleme', () => {
    expect(checkRequirementTransition('new', 'delivered', { deliveryId: 'd' }).ok).toBe(false)
    expect(checkRequirementTransition('in_progress', 'delivered', { deliveryId: null }).ok).toBe(false)
    expect(checkRequirementTransition('in_progress', 'delivered', { deliveryId: 'd' }).ok).toBe(true)
    expect(checkObjectiveIndex(2, 2).ok).toBe(false)
    expect(checkObjectiveIndex(null, 0).ok).toBe(true)
    expect(orphanRequirements([{ goalId: null, status: 'new' as const }, { goalId: null, status: 'rejected' as const }, { goalId: 'g', status: 'new' as const }])).toHaveLength(1)
  })
  it('risk: ölçek, eşikler, kapalıdan yalnız açık', () => {
    expect(checkRiskScale({ probability: 0 }).ok).toBe(false)
    expect([riskLevelOf(5, 3), riskLevelOf(2, 4), riskLevelOf(1, 2)]).toEqual(['high', 'medium', 'low'])
    expect(checkRiskTransition('closed', 'mitigating').ok).toBe(false)
    expect(checkRiskTransition('closed', 'open').ok).toBe(true)
  })
  it('teslim: makine, CI ve bağlı iş şartı', () => {
    expect(checkDeliveryTransition('planned', 'delivered', { ci: 'passed', linkedIssues: 1 }).ok).toBe(false)
    expect(checkDeliveryTransition('in_review', 'delivered', { ci: 'running', linkedIssues: 1 }).ok).toBe(false)
    expect(checkDeliveryTransition('in_review', 'delivered', { ci: 'passed', linkedIssues: 0 }).ok).toBe(false)
    expect(checkDeliveryTransition('in_review', 'delivered', { ci: 'none', linkedIssues: 2 }).ok).toBe(true)
  })
})
