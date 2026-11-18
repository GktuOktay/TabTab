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
  return {
    auth: {
      me: async () => (await load()).auth.me(),
      login: async () => (await load()).auth.login(),
      enroll: async (c) => (await load()).auth.enroll(c),
      recover: async (c) => (await load()).auth.recover(c),
      logout: async () => (await load()).auth.logout(),
    },
    projects: {
      list: async () => (await load()).projects.list(),
      get: async (id) => (await load()).projects.get(id),
      create: async (i) => (await load()).projects.create(i),
      update: async (id, p) => (await load()).projects.update(id, p),
    },
  }
}

export const repo: Repo = DATA_SOURCE === 'http' ? lazyHttpRepo() : createMockRepo()

export type { Repo, Result, Session } from './types'
