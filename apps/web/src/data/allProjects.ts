import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { Project } from '@tabtab/domain'
import { visibleRecords } from '../mocks/selectors'
import { useStore } from '../mocks/store'
import { DATA_SOURCE, repo } from '../repo'
import { keys } from './keys'
import { ready, type Read } from './types'

const EMPTY: Project[] = []

/** Arşivli = `archivedAt` dolu (http) ya da durum 'archived' (mock; spec-0018 REQ-1). */
export const isArchivedProject = (p: { status?: string; archivedAt?: string | null } | undefined | null): boolean => !!p && (!!p.archivedAt || p.status === 'archived')

function useMockAllProjects(): Read<Project[]> {
  const cv = useStore((s) => s.customerView)
  const all = useStore((s) => s.projects)
  return useMemo(() => ready(visibleRecords(all, cv).filter((p) => !isArchivedProject(p))), [all, cv])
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
  const all = useStore((s) => s.projects)
  return useMemo(() => ready(all.filter((p) => !isArchivedProject(p))), [all])
}

/** Kapsam seçici için: mock'ta görünürlük süzülmeden store'daki tüm projeler (bugünkü davranış); http'de `useAllProjects` ile aynı. */
export const useRawProjects: () => Read<Project[]> = DATA_SOURCE === 'http' ? useHttpAllProjects : useMockRawProjects

/** Kapsam uygulanmamış, görünürlüğü süzülmüş tüm projeler (mock: store, http: sunucu). */
export const useAllProjects: () => Read<Project[]> = DATA_SOURCE === 'http' ? useHttpAllProjects : useMockAllProjects

/** Varsayılan liste arşivlileri içermez; kayıt sayfası bağlantıyla açılan arşivli projenin adını yine de bulmalı (REQ-4): id ile tek `GET`. */
function useMockProject(id: string | undefined): Project | undefined {
  const cv = useStore((s) => s.customerView)
  const all = useStore((s) => s.projects)
  return useMemo(() => visibleRecords(all, cv).find((p) => p.id === id && !(cv && isArchivedProject(p))), [all, cv, id])
}
function useHttpProjectLookup(id: string | undefined): { project: Project | undefined; loading: boolean } {
  const list = useHttpAllProjects()
  const inList = useMemo(() => list.data.find((p) => p.id === id), [list.data, id])
  const enabled = !!id && !inList && list.status !== 'loading'
  const q = useQuery({
    queryKey: [...keys.projects, 'detail', id ?? ''],
    enabled,
    retry: false,
    queryFn: async (): Promise<Project | null> => {
      const r = await repo.projects.get(id as string)
      if (r.ok) return r.data
      if (r.code === 'not_found') return null
      throw new Error(r.reason)
    },
  })
  const project = inList ?? q.data ?? undefined
  // Liste ya da tek GET sürerken "bulunamadı" gösterilmez (yükleniyor ≠ yok).
  const loading = !!id && !project && (list.status === 'loading' || (enabled && q.isPending))
  return { project, loading }
}
function useMockProjectLookup(id: string | undefined): { project: Project | undefined; loading: boolean } {
  return { project: useMockProject(id), loading: false }
}
/** Tek proje + yükleniyor bayrağı: yükleme sırasında bulunamadı sayfasına düşmemek için. */
export const useProjectLookup: (id: string | undefined) => { project: Project | undefined; loading: boolean } = DATA_SOURCE === 'http' ? useHttpProjectLookup : useMockProjectLookup
function useHttpProject(id: string | undefined): Project | undefined {
  return useHttpProjectLookup(id).project
}
/** Tek proje (id); arşivli de bulunur (yalnız CEO okuyabilir, sunucu karar verir). */
export const useProject: (id: string | undefined) => Project | undefined = DATA_SOURCE === 'http' ? useHttpProject : useMockProject

function useMockProjectsWithArchived(): Read<Project[]> {
  const cv = useStore((s) => s.customerView)
  const all = useStore((s) => s.projects)
  return useMemo(() => ready(visibleRecords(all, cv).filter((p) => !cv || !isArchivedProject(p))), [all, cv])
}
function useHttpProjectsWithArchived(enabled: boolean): Read<Project[]> {
  const q = useQuery({
    queryKey: [...keys.projects, 'withArchived'],
    enabled,
    queryFn: async (): Promise<Project[]> => {
      const r = await repo.projects.list({ includeArchived: true })
      if (!r.ok) throw new Error(r.reason)
      return r.data
    },
  })
  if (!enabled) return { data: EMPTY, status: 'ready' }
  if (q.isPending) return { data: q.data ?? EMPTY, status: 'loading' }
  if (q.isError) return { data: q.data ?? EMPTY, status: 'error', error: q.error.message }
  return { data: q.data, status: 'ready' }
}
/** Projeler sayfası "Arşivlenenleri göster" açıkken: etkin + arşivli projeler (http: `?includeArchived=true`; yalnız açıkken istenir). */
export const useProjectsWithArchived: (enabled: boolean) => Read<Project[]> = DATA_SOURCE === 'http' ? useHttpProjectsWithArchived : useMockProjectsWithArchived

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
