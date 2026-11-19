import { useEffect, useMemo, useState } from 'react'
import { create } from 'zustand'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Agent as DomainAgent, AgentRole, AppNotification, Approval, AuditEvent, Counts, Decision, Expectation, Issue, Question } from '@tabtab/domain'
import { computeCounts, visibleRecords } from '../mocks/selectors'
import { useStore, type MockData } from '../mocks/store'
import { DATA_SOURCE, repo, type AgentAccount, type IssueMeta, type Result, type SpecView } from '../repo'
import { toSpecView } from '../repo/mock'
import { versionBody } from '../features/specs/mocks'
import { projectsQuery } from './allProjects'
import { usePlanRecords, type PlanKey } from './planning'
import { keys } from './keys'
import { useSession } from './session'
import { ready, type Read } from './types'

/** Sunucudan okunan kayıt türleri (spec-0001 §12.2). Diğer türler (belge, sohbet, diyagram, git, ister, risk...) B2'dedir. */
export interface Migrated {
  issues: Issue
  questions: Question
  decisions: Decision
  specs: SpecView
  approvals: Approval
  expectations: Expectation
  notifications: AppNotification
  audit: AuditEvent
}
export type MigratedKey = keyof Migrated

const LISTERS: { [K in MigratedKey]: () => Promise<Result<Array<Migrated[K]>>> } = {
  issues: () => repo.issues.list(),
  questions: () => repo.questions.list(),
  decisions: () => repo.decisions.list(),
  specs: () => repo.specs.list(),
  approvals: () => repo.approvals.list(),
  expectations: () => repo.expectations.list(),
  notifications: () => repo.notifications.list(),
  audit: () => repo.audit.list(),
}

export class RepoError extends Error {
  constructor(
    readonly code: string,
    reason: string,
    readonly status: number,
  ) {
    super(reason)
  }
}

export async function unwrap<T>(p: Promise<Result<T>>): Promise<T> {
  const r = await p
  if (!r.ok) throw new RepoError(r.code, r.reason, r.status)
  return r.data
}

const EMPTY: never[] = []

/** Her şey bir `Read`: yüklenirken `data` boş dizi (liste) ya da undefined (tek kayıt). */
function fromQuery<T>(q: { isPending: boolean; isError: boolean; error: Error | null; data: T | undefined }, empty: T): Read<T> {
  if (q.isPending) return { data: q.data ?? empty, status: 'loading' }
  if (q.isError) return { data: q.data ?? empty, status: 'error', error: q.error?.message }
  return { data: q.data ?? empty, status: 'ready' }
}

function useHttpRecords<K extends MigratedKey>(key: K, enabled = true): Read<Array<Migrated[K]>> {
  const q = useQuery({ queryKey: keys.list(key), enabled, queryFn: () => unwrap(LISTERS[key]() as Promise<Result<Array<Migrated[K]>>>) })
  return fromQuery(q, EMPTY as Array<Migrated[K]>)
}

function useMockRecords<K extends MigratedKey>(key: K): Read<Array<Migrated[K]>> {
  const all = useStore((s) => (key === 'specs' ? s.specs : s[key as keyof MockData])) as unknown as Array<Migrated[K]>
  const cv = useStore((s) => s.customerView)
  return useMemo(() => {
    const rows = key === 'specs' ? (all as unknown as import('@tabtab/domain').Spec[]).map(toSpecView) : all
    return ready(key === 'audit' ? (rows as Array<Migrated[K]>) : visibleRecords(rows as unknown as Array<{ visibility?: 'customer' | 'internal' }>, cv) as unknown as Array<Migrated[K]>)
  }, [all, cv, key])
}

/** Taşınan modüllerin liste kancası: http -> TanStack Query, mock -> store. Sunucu/mock görünürlüğü süzer (kapsam çağıranda). */
export const useRecords: <K extends MigratedKey>(key: K, enabled?: boolean) => Read<Array<Migrated[K]>> = DATA_SOURCE === 'http' ? useHttpRecords : useMockRecords

export const useIssues = () => useRecords('issues')
export const useQuestions = () => useRecords('questions')
export const useDecisions = () => useRecords('decisions')
export const useSpecs = () => useRecords('specs')
export const useApprovals = () => useRecords('approvals')
export const useExpectations = () => useRecords('expectations')
export const useNotifications = () => useRecords('notifications')
export const useAudit = () => useRecords('audit')

/* ---------- tek kayıt ---------- */

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/

function useHttpOne<K extends 'issues' | 'questions' | 'decisions' | 'specs'>(key: K, id: string | undefined): Read<Migrated[K] | undefined> {
  const getters: { [P in 'issues' | 'questions' | 'decisions' | 'specs']: (i: string) => Promise<Result<Migrated[P]>> } = {
    issues: (i) => repo.issues.get(i),
    questions: (i) => repo.questions.get(i),
    decisions: (i) => repo.decisions.get(i),
    specs: (i) => repo.specs.get(i),
  }
  const q = useQuery({
    queryKey: keys.detail(key, id ?? ''),
    enabled: !!id,
    queryFn: async () => {
      try {
        return await unwrap(getters[key](id as string) as Promise<Result<Migrated[K]>>)
      } catch (e) {
        if (e instanceof RepoError && e.code === 'not_found') return null
        throw e
      }
    },
  })
  const r = fromQuery<Migrated[K] | null | undefined>(q, undefined)
  return { ...r, data: r.data ?? undefined }
}

function useMockOne<K extends 'issues' | 'questions' | 'decisions' | 'specs'>(key: K, id: string | undefined): Read<Migrated[K] | undefined> {
  const found = useStore((s) => (id ? (s[key] as Array<{ id: string; key?: string }>).find((x) => x.id === id || (key === 'issues' && x.key?.toLowerCase() === id.toLowerCase())) : undefined))
  return useMemo(() => ready((found ? (key === 'specs' ? toSpecView(found as unknown as import('@tabtab/domain').Spec) : found) : undefined) as Migrated[K] | undefined), [found, key])
}

type One = 'issues' | 'questions' | 'decisions' | 'specs'
const useRecordHttp = <K extends One>(key: K, idOrKey: string | undefined) => {
  // Anahtar (SRI-42) ile açılan işler önce listeden id'ye çözülür.
  // Liste yalnız anahtarla (SRI-42) açılan işte gerekir; kimliksiz ya da ULID ile açılışta (örn. her sayfadaki ekmek kırıntısı) hiç çekilmez.
  const list = useHttpRecords('issues', key === 'issues' && !!idOrKey && !ULID.test(idOrKey))
  const id = idOrKey && !ULID.test(idOrKey) && key === 'issues' ? list.data.find((x) => x.key.toLowerCase() === idOrKey.toLowerCase())?.id : idOrKey
  const one = useHttpOne(key, id)
  if (idOrKey && !id && list.status === 'loading') return { data: undefined, status: 'loading' as const }
  return one
}
const useRecordOne: <K extends One>(key: K, id: string | undefined) => Read<Migrated[K] | undefined> = DATA_SOURCE === 'http' ? useRecordHttp : useMockOne

export const useIssue = (id: string | undefined) => useRecordOne('issues', id)
export const useQuestion = (id: string | undefined) => useRecordOne('questions', id)
export const useDecision = (id: string | undefined) => useRecordOne('decisions', id)
export const useSpec = (id: string | undefined) => useRecordOne('specs', id)

/* ---------- diğer okumalar ---------- */

const EMPTY_META: IssueMeta = { states: [], labels: [], cycles: [], modules: [] }

function useMockIssueMeta(): Read<IssueMeta> {
  const states = useStore((s) => s.issueStates)
  const labels = useStore((s) => s.labels)
  const cycles = useStore((s) => s.cycles)
  const modules = useStore((s) => s.modules)
  return useMemo(() => ready({ states, labels, cycles, modules }), [states, labels, cycles, modules])
}
function useHttpIssueMeta(enabled = true): Read<IssueMeta> {
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: keys.issueMeta,
    enabled,
    queryFn: async () => unwrap(repo.issues.meta((await qc.fetchQuery(projectsQuery)).map((p) => p.id))),
  })
  return fromQuery(q, EMPTY_META)
}
/** Durumlar, etiketler, cycle ve modüller (tüm projeler). */
export const useIssueMeta: (enabled?: boolean) => Read<IssueMeta> = DATA_SOURCE === 'http' ? useHttpIssueMeta : useMockIssueMeta

const ZERO: Counts = { questions: 0, approvals: 0, expectations: 0, notifications: 0 }
function useMockCounts(): Read<Counts> {
  const questions = useStore((s) => s.questions)
  const approvals = useStore((s) => s.approvals)
  const expectations = useStore((s) => s.expectations)
  const notifications = useStore((s) => s.notifications)
  const customerView = useStore((s) => s.customerView)
  const scope = useStore((s) => s.scope)
  return useMemo(() => ready(computeCounts({ questions, approvals, expectations, notifications }, { customerView, scope })), [questions, approvals, expectations, notifications, customerView, scope])
}
function useHttpCounts(): Read<Counts> {
  const scope = useStore((s) => s.scope)
  const q = useQuery({ queryKey: [...keys.counters, ...scope], queryFn: () => unwrap(repo.counters.get(scope)) })
  return fromQuery(q, ZERO)
}
const useCountsRead = DATA_SOURCE === 'http' ? useHttpCounts : useMockCounts
/** Üst çubuk ve sol menü sayaçları. mock: kapsama ve müşteri görünümüne uyar; http: `GET /counters?project=` (sunucu; görünürlük ve seçili proje kapsamıyla süzülü). */
export function useCounts(): Counts {
  return useCountsRead().data
}

/* ---------- eşzamansız okumalar (mock'ta QueryClient gerekmez) ---------- */

/** Mock modunda yazma eylemleri `bump()` ile bunu tetikler; http modunda sorgu geçersiz kılınır. */
export const useMockTick = create<{ n: number; bump: () => void }>()((set) => ({ n: 0, bump: () => set((s) => ({ n: s.n + 1 })) }))

function useHttpAsync<T>(key: readonly unknown[], fn: () => Promise<Result<T>>, empty: T, enabled: boolean): Read<T> {
  const q = useQuery({ queryKey: key, enabled, queryFn: () => unwrap(fn()) })
  return fromQuery<T>(q, empty)
}

function useMockAsync<T>(key: readonly unknown[], fn: () => Promise<Result<T>>, empty: T, enabled: boolean): Read<T> {
  const tick = useMockTick((s) => s.n)
  const [state, setState] = useState<Read<T>>({ data: empty, status: enabled ? 'loading' : 'ready' })
  const k = JSON.stringify(key)
  useEffect(() => {
    if (!enabled) return
    let live = true
    void fn().then((r) => {
      if (live) setState(r.ok ? { data: r.data, status: 'ready' } : { data: empty, status: 'error', error: r.reason })
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k, tick, enabled])
  return state
}

const useAsyncRead: <T>(key: readonly unknown[], fn: () => Promise<Result<T>>, empty: T, enabled: boolean) => Read<T> = DATA_SOURCE === 'http' ? useHttpAsync : useMockAsync

function useHttpSpecVersionBody(id: string | undefined, n: number | undefined): Read<string | undefined> {
  return useHttpAsync<string | undefined>(keys.specVersion(id ?? '', n ?? 0), async () => (id && n ? repo.specs.versionBody(id, n) : { ok: true as const, data: undefined }), undefined, !!id && !!n)
}
function useMockSpecVersionBody(id: string | undefined, n: number | undefined): Read<string | undefined> {
  const spec = useStore((s) => s.specs.find((x) => x.id === id))
  return useMemo(() => {
    if (!spec || !n) return ready<string | undefined>(undefined)
    const v = toSpecView(spec).versions.find((x) => x.n === n)
    return ready<string | undefined>(v ? versionBody(spec, v.version) : undefined)
  }, [spec, n])
}
/** Spec sürümünün gövdesi (fark sekmesi); `n` = versionN. mock: store'dan türetilir (eşzamanlı); http: `GET /specs/{id}/versions/{n}`. */
export const useSpecVersionBody: (id: string | undefined, n: number | undefined) => Read<string | undefined> = DATA_SOURCE === 'http' ? useHttpSpecVersionBody : useMockSpecVersionBody

const NO_AGENTS: AgentAccount[] = []
/** Ayarlar > Ajanlar: ajan hesapları ve token'ları. */
export function useAgentAccounts(): Read<AgentAccount[]> {
  return useAsyncRead(keys.agents, () => repo.agents.list(), NO_AGENTS, true)
}

const NO_VERIFY = { ok: true, checked: 0 } as { ok: boolean; checked: number; brokenAtSeq?: number }
/** Denetim zinciri doğrulaması (`GET /audit/verify`). */
export function useAuditVerify(): Read<{ ok: boolean; checked: number; brokenAtSeq?: number }> {
  return useAsyncRead(keys.auditVerify, () => repo.audit.verify(), NO_VERIFY, true)
}

/** Müşteri görünümü açık mı. mock: store; http: oturum (`GET /me`; anahtar `PUT /me/customer-view`). */
function useMockCustomerView(): boolean {
  return useStore((s) => s.customerView)
}
function useHttpCustomerView(): boolean {
  const { session } = useSession()
  return session?.kind === 'ceo' ? session.customerView : false
}
export const useCustomerView: () => boolean = DATA_SOURCE === 'http' ? useHttpCustomerView : useMockCustomerView

/* ---------- ajan listesi (atama, filtre) ---------- */

const ROLES: readonly AgentRole[] = ['business-analyst', 'software-architect', 'qa-engineer', 'appsec', 'react-engineer', 'devops-sre', 'delivery-manager', 'spec-critic']
const NO_ROLE_AGENTS: DomainAgent[] = []

function useMockAgentList(): DomainAgent[] {
  return useStore((s) => s.agents)
}
function useHttpAgentList(): DomainAgent[] {
  const { data } = useAgentAccounts()
  return useMemo(
    () =>
      data.length === 0
        ? NO_ROLE_AGENTS
        : data.map((a) => ({
            id: a.id,
            role: ROLES.find((r) => r === a.id) ?? 'business-analyst',
            short: a.displayName.slice(0, 2).toUpperCase(),
            color: '#6b7a90',
            status: 'idle' as const,
            paused: a.pausedAt !== null,
            currentTaskId: null,
            currentLabel: null,
            minutes: 0,
          })),
    [data],
  )
}
/** Atama ve süzgeçlerde kullanılan ajan listesi (mock: store; http: `/agents`, müşteri görünümünde 404 -> boş). */
export const useAgentList: () => DomainAgent[] = DATA_SOURCE === 'http' ? useHttpAgentList : useMockAgentList

/* ---------- tür kaynağı: taşınan türler veri katmanından, B2 türleri mock store'dan ---------- */

export type SourceKey = MigratedKey | PlanKey | 'cycles' | 'modules' | 'labels' | 'issueStates'
const MIGRATED_KEYS: ReadonlySet<string> = new Set<MigratedKey>(['issues', 'questions', 'decisions', 'specs', 'approvals', 'expectations', 'notifications', 'audit'])
const META_KEYS: ReadonlySet<string> = new Set(['cycles', 'modules', 'labels', 'issueStates'])

/**
 * Bir türün tüm kayıtları (görünürlük süzülü; kapsam çağıranda). Taşınan türler (§12.2): mock store / http sunucu;
 * durum, etiket, cycle, modül: `useIssueMeta`; kalanlar planlama kayıtlarıdır (usePlanRecords).
 */
export function useSource<K extends SourceKey>(type: K): K extends MigratedKey ? Array<Migrated[K]> : K extends PlanKey ? MockData[K] : K extends 'cycles' | 'modules' | 'labels' ? IssueMeta[K] : IssueMeta['states'] {
  const migrated = MIGRATED_KEYS.has(type)
  const meta = META_KEYS.has(type)
  const fromData = useRecords((migrated ? type : 'audit') as MigratedKey, migrated).data
  const fromMeta = useIssueMeta(meta).data
  const fromB2 = usePlanRecords((migrated || meta ? 'docs' : type) as PlanKey, !(migrated || meta))
  const out = migrated ? fromData : meta ? (type === 'issueStates' ? fromMeta.states : fromMeta[type as 'cycles' | 'modules' | 'labels']) : fromB2
  return out as never
}

/** Bir projeye ait kayıtlar (örn. `useProjectRecords('questions', 'sr')`). Müşteri görünümü uygulanır. */
export function useProjectRecords<K extends MigratedKey | PlanKey>(key: K, projectId: string) {
  const all = useSource(key) as unknown as Array<{ projectId: string; visibility: 'customer' | 'internal' }>
  const customerView = useCustomerView()
  return useMemo(() => visibleRecords(all.filter((r) => r.projectId === projectId), customerView), [all, projectId, customerView]) as unknown as ReturnType<typeof useSource<K>>
}
