import { useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import { applyFilter, sortRows, useUrlFilter, useUrlSort, type FilterSpec, type SortAccessors, type SortOption, type SortState } from '../../ui'
import { keyNumber } from '../../mocks/format'
import { useScope, useScopedRecords } from '../../mocks/scope'
import { DATA_SOURCE, type RefInfo } from '../../repo'
import { useServerList } from '../../data/pages'
import { useRefs, usePhaseBrief, usePlanRecords, useCustomerView, useDecisions, useIssues, useProject, useQuestions, useSpecs } from '../../data'
import type { Decision, Project, Question, Visibility } from '@tabtab/domain'
import { QUESTION_STATUS } from './labels'

export interface ResolvedLink {
  id: string
  key: string
  title: string
  kind: string
  to: string
  visibility: Visibility
  /** Başka projedeki arşivli kayıt: düz metin + `archive.link.label`. */
  archived?: boolean
}

/** Yeni adresler: `/sorular/:id`, `/kararlar/:id`, `/specler/:id`, `/isler/:id`; proje ayrımı yok. */
const SEG: Record<string, string> = {
  questions: 'sorular',
  decisions: 'kararlar',
  specs: 'specler',
  docs: 'belgeler',
  issues: 'isler',
}
/** Liste sayfaları: kapsam `?p=` ile taşınır. */
const PLAIN: Record<string, string> = {
  requirements: 'isterler',
  deliveries: 'teslimler',
  risks: 'riskler',
  reports: 'raporlar',
}
const KIND: Record<string, string> = {
  questions: 'Soru',
  decisions: 'Karar',
  specs: 'Spec',
  docs: 'Belge',
  issues: 'İş',
  requirements: 'İster',
  goals: 'Amaç',
  deliveries: 'Teslim',
  risks: 'Risk',
  reports: 'Rapor',
}

type Rec = {
  id: string
  key: string
  title: string
  projectId: string
  visibility: Visibility
}

/** Neden zinciri bağlantılarını kayıt adına çevirir; müşteri görünümünde iç kayıtlar düşer. */
function useMockResolvedLinks(ids: string[]): ResolvedLink[] {
  const customerView = useCustomerView()
  const questions = useQuestions().data
  const decisions = useDecisions().data
  const specs = useSpecs().data
  const issues = useIssues().data
  const docs = usePlanRecords('docs')
  const requirements = usePlanRecords('requirements')
  const goals = usePlanRecords('goals')
  const deliveries = usePlanRecords('deliveries')
  const risks = usePlanRecords('risks')
  const reports = usePlanRecords('reports')
  const key = ids.join('|')
  return useMemo(() => {
    const colls: Record<string, Rec[]> = { questions, decisions, specs, docs, issues, requirements, goals, deliveries, risks, reports }
    const out: ResolvedLink[] = []
    for (const id of ids) {
      for (const coll of Object.keys(KIND)) {
        const rec = (colls[coll] ?? []).find((r) => r.id === id || r.key === id)
        if (!rec) continue
        if (customerView && rec.visibility !== 'customer') break
        const to = SEG[coll] ? `/${SEG[coll]}/${rec.id}` : coll === 'goals' ? `/projeler/${rec.projectId}?t=amac` : `/${PLAIN[coll]}?p=${rec.projectId}`
        out.push({
          id,
          key: rec.key,
          title: rec.title,
          kind: KIND[coll],
          to,
          visibility: rec.visibility,
        })
        break
      }
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, customerView, questions, decisions, specs, docs, issues, requirements, goals, deliveries, risks, reports])
}

const COLL_OF: Record<RefInfo['kind'], string> = { question: 'questions', decision: 'decisions', spec: 'specs', doc: 'docs', issue: 'issues', requirement: 'requirements', goal: 'goals', delivery: 'deliveries', risk: 'risks', report: 'reports' }

/** http: bağlar tek istekle sunucuda çözülür (`GET /refs`, görünürlük sunucuda); tüm kayıt listeleri çekilmez (WP-18). */
function useHttpResolvedLinks(ids: string[]): ResolvedLink[] {
  const refs = useRefs(ids).data
  const key = ids.join('|')
  return useMemo(() => {
    const out: ResolvedLink[] = []
    for (const id of ids) {
      const rec = refs.find((r) => r.id === id || r.key === id)
      if (!rec) continue
      const coll = COLL_OF[rec.kind]
      const to = SEG[coll] ? `/${SEG[coll]}/${rec.id}` : coll === 'goals' ? `/projeler/${rec.projectId}?t=amac` : `/${PLAIN[coll]}?p=${rec.projectId}`
      out.push({ id, key: rec.key, title: rec.title, kind: KIND[coll]!, to, visibility: rec.visibility, archived: rec.archived })
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, refs])
}
export const useResolvedLinks: (ids: string[]) => ResolvedLink[] = DATA_SOURCE === 'http' ? useHttpResolvedLinks : useMockResolvedLinks

function useMockRoundQuestions(roundId: string | undefined): Question[] {
  const all = useQuestions().data
  return useMemo(() => (roundId ? all.filter((x) => x.roundId === roundId) : []), [all, roundId])
}
/** http: yalnız turdaki sorular (`f.round`, sunucu süzgeci); tüm sorular çekilmez, turu olmayan soruda istek yok (WP-18). */
function useHttpRoundQuestions(roundId: string | undefined): Question[] {
  return useServerList('questions', { 'f.round': roundId, sort: 'key:asc' }, { enabled: !!roundId, pageSize: 200 }).rows
}
/** Bir soru turunun soruları (görünürlük çağıranda). */
export const useRoundQuestions: (roundId: string | undefined) => Question[] = DATA_SOURCE === 'http' ? useHttpRoundQuestions : useMockRoundQuestions

/** Fazın adı. http: proje özeti ucundan (tüm faz listesi çekilmez); `projectId` o yüzden gerekir. */
export function usePhaseName(phaseId: string | null, projectId?: string): string {
  return usePhaseBrief(projectId, phaseId)?.title ?? ''
}

export function useProjectOf(projectId: string | undefined): Project | undefined {
  return useProject(projectId)
}

/* ---------- sıralama ---------- */

export const QUESTION_SORT: SortOption[] = [
  { key: 'updated', label: 'Güncellenme' },
  { key: 'created', label: 'Soruldu' },
  { key: 'name', label: 'Ad' },
]
export const DECISION_SORT: SortOption[] = [
  { key: 'updated', label: 'Güncellenme' },
  { key: 'created', label: 'Karar tarihi' },
  { key: 'name', label: 'Ad' },
]
export const REQUIREMENT_SORT: SortOption[] = [
  { key: 'updated', label: 'Güncellenme' },
  { key: 'created', label: 'Oluşturma' },
  { key: 'name', label: 'Ad' },
]
/** Sütun başlığı sıralaması da adreste tutulabilsin diye sütun anahtarları. */
export const SORT_KEYS = ['updated', 'created', 'name', 'key', 'status', 'phase', 'asker', 'project', 'kind', 'goal', 'delivery']

type Dated = {
  key: string
  title: string
  createdAt: string
  updatedAt: string
}
export const recordAccessors = <T extends Dated>(): SortAccessors<T> => ({
  updated: (r) => r.updatedAt,
  created: (r) => r.createdAt,
  name: (r) => r.title,
  key: (r) => keyNumber(r.key),
})

/* ---------- süzgeç tanımları (liste ve detay gezinmesi aynı kuralı kullanır) ---------- */

export const QUESTION_SPEC: FilterSpec<Question> = {
  search: (q) => `${q.key} ${q.title} ${q.body}`,
  facets: {
    status: (q) => q.status,
    phase: (q) => q.phaseId ?? '',
    asker: (q) => q.askedBy,
    project: (q) => q.projectId,
  },
  date: (q) => q.createdAt,
  fields: {
    title: (q) => q.title,
    key: (q) => q.key,
    asker: (q) => q.askedBy,
    status: (q) => QUESTION_STATUS[q.status].label,
  },
  quick: { mine: (q) => q.status === 'open' },
}

export const DECISION_SPEC: FilterSpec<Decision> = {
  search: (d) => `${d.key} ${d.title} ${d.context}`,
  facets: {
    status: (d) => d.status,
    kind: (d) => d.kind,
    project: (d) => d.projectId,
  },
  date: (d) => d.createdAt,
  fields: { title: (d) => d.title, key: (d) => d.key },
}

/** Adresteki (`?p=`, `?s=`, süzgeç) durumu detay adresine taşımak için. */
export function useCarrySearch(): string {
  return useLocation().search
}

export interface RecordNav<T> {
  prev: T | null
  next: T | null
  index: number
  total: number
}

/** Detaydaki önceki/sonraki: kapsam + adresteki süzgeç ve sıralamaya uyar (liste ile aynı sıra). */
export function useMockRecordNav(type: 'questions', id: string | undefined): RecordNav<Question>
export function useMockRecordNav(type: 'decisions', id: string | undefined): RecordNav<Decision>
export function useMockRecordNav(type: 'questions' | 'decisions', id: string | undefined): RecordNav<Question | Decision> {
  const all = useScopedRecords(type) as Array<Question | Decision>
  const [filter] = useUrlFilter()
  const [sort] = useUrlSort(undefined, SORT_KEYS)
  return useMemo(() => {
    const spec = (type === 'questions' ? QUESTION_SPEC : DECISION_SPEC) as FilterSpec<Question | Decision>
    const rows = sortRows(applyFilter(all, filter, spec), sort as SortState, recordAccessors<Question | Decision>())
    const index = rows.findIndex((r) => r.id === id)
    return {
      prev: index > 0 ? rows[index - 1] : null,
      next: index >= 0 && index < rows.length - 1 ? rows[index + 1] : null,
      index,
      total: rows.length,
    }
  }, [all, filter, sort, type, id])
}

export { useScope }
