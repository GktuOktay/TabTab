import { createMockRepo } from './mock'
import type { Repo } from './types'

export type DataSource = 'mock' | 'http'

/** `VITE_DATA_SOURCE=mock|http` (varsayılan mock). Derleme zamanı sabiti: kancalar koşulsuz seçilir. */
export const DATA_SOURCE: DataSource = import.meta.env.VITE_DATA_SOURCE === 'http' ? 'http' : 'mock'

/** http modunda 401 olunca çağrılır (AuthGate/DataProvider abone olur). */
const unauth = new Set<() => void>()
export const onUnauthenticated = (f: () => void) => {
  unauth.add(f)
  return () => {
    unauth.delete(f)
  }
}

/**
 * HttpRepo (zod + api-contract) yalnız http modunda ve ilk çağrıda yüklenir:
 * mock paketi sözleşme/zod ağırlığını taşımaz.
 */
function lazyHttpRepo(): Repo {
  let loaded: Promise<Repo> | undefined
  const load = () =>
    (loaded ??= import('./http').then((m) => m.createHttpRepo({ baseUrl: import.meta.env.VITE_API_BASE, onUnauthenticated: () => unauth.forEach((f) => f()) })))
  /** Her modülün yöntemleri çağrıldığında gerçek HttpRepo yüklenir ve çağrı ona aktarılır. */
  const lazyModule = <K extends keyof Repo>(name: K): Repo[K] =>
    new Proxy({} as Repo[K], {
      get:
        (_t, method: string) =>
        async (...args: unknown[]) => {
          const mod = (await load())[name] as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>
          return mod[method]!(...args)
        },
    })
  /** `exportUrl` eşzamanlıdır (bağlantı adresi): proxy'nin async çağrısı yerine adres doğrudan kurulur. */
  const lazyPlans = (): Repo['plans'] => {
    const base = (import.meta.env.VITE_API_BASE ?? '/api/v1').replace(/\/$/, '')
    const lazy = lazyModule('plans')
    const exportUrl: Repo['plans']['exportUrl'] = (id, download) => `${base}/projects/${encodeURIComponent(id)}/plans/customer-export?format=html${download ? '&download=1' : ''}`
    return new Proxy(lazy, { get: (t, k) => (k === 'exportUrl' ? exportUrl : Reflect.get(t, k)) })
  }
  return {
    auth: lazyModule('auth'),
    projects: lazyModule('projects'),
    issues: lazyModule('issues'),
    questions: lazyModule('questions'),
    decisions: lazyModule('decisions'),
    specs: lazyModule('specs'),
    approvals: lazyModule('approvals'),
    expectations: lazyModule('expectations'),
    notifications: lazyModule('notifications'),
    audit: lazyModule('audit'),
    counters: lazyModule('counters'),
    agents: lazyModule('agents'),
    chat: lazyModule('chat'),
    planning: lazyModule('planning'),
    docs: lazyModule('docs'),
    diagrams: lazyModule('diagrams'),
    search: lazyModule('search'),
    agentWork: lazyModule('agentWork'),
    runner: lazyModule('runner'),
    dashboard: lazyModule('dashboard'),
    summary: lazyModule('summary'),
    plans: lazyPlans(),
    views: lazyModule('views'),
  }
}

export const repo: Repo = DATA_SOURCE === 'http' ? lazyHttpRepo() : createMockRepo()

export type * from './types'
