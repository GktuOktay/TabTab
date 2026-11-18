import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { Project } from '@tabtab/domain'
import { visibleRecords } from '../mocks/selectors'
import { useStore } from '../mocks/store'
import { DATA_SOURCE, repo } from '../repo'
import { keys } from './keys'
import { ready, type Read } from './types'

const EMPTY: Project[] = []

function useMockAllProjects(): Read<Project[]> {
  const cv = useStore((s) => s.customerView)
  const all = useStore((s) => s.projects)
  return useMemo(() => ready(visibleRecords(all, cv)), [all, cv])
}

/** Proje listesi sorgusu: `useAllProjects` ve `issueMeta` aynı önbelleği/uçuştaki isteği paylaşır (tek `GET /projects`). */
export const projectsQuery = {
  queryKey: keys.projects,
  queryFn: async (): Promise<Project[]> => {
    const r = await repo.projects.list()
    if (!r.ok) throw new Error(r.reason)
    return r.data
  },
}

function useHttpAllProjects(): Read<Project[]> {
  const q = useQuery(projectsQuery)
  const data = q.data ?? EMPTY
  if (q.isPending) return { data, status: 'loading' }
  if (q.isError) return { data, status: 'error', error: q.error.message }
  return { data, status: 'ready' }
}

function useMockRawProjects(): Read<Project[]> {
  return ready(useStore((s) => s.projects))
}

/** Kapsam seçici için: mock'ta görünürlük süzülmeden store'daki tüm projeler (bugünkü davranış); http'de `useAllProjects` ile aynı. */
export const useRawProjects: () => Read<Project[]> = DATA_SOURCE === 'http' ? useHttpAllProjects : useMockRawProjects

/** Kapsam uygulanmamış, görünürlüğü süzülmüş tüm projeler (mock: store, http: sunucu). */
export const useAllProjects: () => Read<Project[]> = DATA_SOURCE === 'http' ? useHttpAllProjects : useMockAllProjects

/** Tek proje (id). */
export function useProject(id: string | undefined): Project | undefined {
  const { data } = useAllProjects()
  return useMemo(() => data.find((p) => p.id === id), [data, id])
}

/**
 * Etkin proje: tek proje kapsamında o proje, aksi hâlde son seçilen (mock: store `activeProjectId`;
 * http: kapsamın ilk projesi, yoksa listedeki ilk proje).
 */
function useMockActiveProject(): Project | undefined {
  const id = useStore((s) => s.activeProjectId)
  return useStore((s) => s.projects.find((p) => p.id === id))
}
function useHttpActiveProject(): Project | undefined {
  const { data } = useHttpAllProjects()
  const scope = useStore((s) => s.scope)
  return useMemo(() => data.find((p) => p.id === scope[0]) ?? data[0], [data, scope])
}
export const useActiveProject: () => Project | undefined = DATA_SOURCE === 'http' ? useHttpActiveProject : useMockActiveProject
