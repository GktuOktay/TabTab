import { useMemo } from 'react'
import type { Goal, Requirement } from '@tabtab/domain'
import { DATA_SOURCE } from '../repo'
import { visibleRecords } from '../mocks/selectors'
import { useCustomerView, useProjectRecords } from './records'
import { usePlanRecords } from './planning'
import { usePlanServerList } from './pages'
import { useProjectOverview } from './summary'

// Amaç sekmesi ve durum çubuğu "tüm listeyi çek, istemcide süz" yapmaz (http): faz bilgisi proje özeti ucundan
// (`GET /projects/{id}/overview`), amaç ve isterler yalnız o projenin sunucu sayfalarından gelir. Mock: eski yerel okuma.

export interface PhaseBrief {
  id: string
  key: string
  title: string
  progress: number
}

const usePhaseBriefMock = (projectId: string | undefined, phaseId: string | null | undefined): PhaseBrief | undefined => {
  const phases = usePlanRecords('phases')
  return useMemo(() => {
    const p = phaseId ? phases.find((x) => x.id === phaseId && (!projectId || x.projectId === projectId)) : undefined
    return p ? { id: p.id, key: p.key, title: p.title, progress: p.progress } : undefined
  }, [phases, projectId, phaseId])
}
const usePhaseBriefHttp = (projectId: string | undefined, phaseId: string | null | undefined): PhaseBrief | undefined => {
  const ov = useProjectOverview(projectId ?? '')
  return useMemo(() => {
    const p = phaseId ? ov.data?.phases.find((x) => x.id === phaseId) : undefined
    return p ? { id: p.id, key: p.key, title: p.title, progress: p.progress } : undefined
  }, [ov.data, phaseId])
}
/** Bir fazın kısa bilgisi (anahtar, ad, ilerleme). `projectId` http'de zorunludur (özet ucu proje başınadır). */
export const usePhaseBrief: (projectId: string | undefined, phaseId: string | null | undefined) => PhaseBrief | undefined = DATA_SOURCE === 'http' ? usePhaseBriefHttp : usePhaseBriefMock

export interface GoalData {
  goal: Goal | undefined
  reqs: Requirement[]
}

function useGoalDataMock(projectId: string): GoalData {
  const reqs = useProjectRecords('requirements', projectId)
  const all = usePlanRecords('goals')
  const cv = useCustomerView()
  const goal = useMemo(() => visibleRecords(all.filter((g) => g.projectId === projectId), cv)[0], [all, projectId, cv])
  return { goal, reqs }
}
function useGoalDataHttp(projectId: string): GoalData {
  const goals = usePlanServerList('goals', { project: projectId }, { enabled: !!projectId, pageSize: 1 })
  const reqs = usePlanServerList('requirements', { project: projectId }, { enabled: !!projectId, pageSize: 200 })
  return useMemo(() => ({ goal: goals.rows[0], reqs: reqs.rows }), [goals.rows, reqs.rows])
}
/** Amaç sekmesinin verisi: bu projenin amacı ve isterleri (http: yalnız bu projenin sunucu sayfaları). */
export const useGoalData: (projectId: string) => GoalData = DATA_SOURCE === 'http' ? useGoalDataHttp : useGoalDataMock
