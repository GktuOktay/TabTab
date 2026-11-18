import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Project } from '@tabtab/domain'
import { visibleRecords } from '../mocks/selectors'
import { useScope } from '../mocks/scope'
import { useStore } from '../mocks/store'
import type { ProjectInput } from '../mocks/store'
import { DATA_SOURCE, repo, type Result } from '../repo'
import { keys } from './keys'
import { ready, type Read } from './types'

/** Müşteri görünümü + global kapsam uygulanmış projeler (bugünkü `useDashData().projects` ile aynı). */
function useMockProjects(): Read<Project[]> {
  const cv = useStore((s) => s.customerView)
  const all = useStore((s) => s.projects)
  const { ids } = useScope()
  return useMemo(() => {
    const inScope = new Set(ids)
    return ready(visibleRecords(all, cv).filter((p) => inScope.has(p.id)))
  }, [all, cv, ids])
}

const EMPTY: Project[] = []

/** Sunucu görünürlüğü süzer (müşteri görünümü oturumda); kapsam (`?p=`) istemcide uygulanır. */
function useHttpProjects(): Read<Project[]> {
  const { scope } = useScope()
  const q = useQuery({
    queryKey: keys.projects,
    queryFn: async () => {
      const r = await repo.projects.list()
      if (!r.ok) throw new Error(r.reason)
      return r.data
    },
  })
  const data = useMemo(() => (scope.length ? (q.data ?? EMPTY).filter((p) => scope.includes(p.id)) : (q.data ?? EMPTY)), [q.data, scope])
  if (q.isPending) return { data, status: 'loading' }
  if (q.isError) return { data, status: 'error', error: q.error.message }
  return { data, status: 'ready' }
}

export const useProjects: () => Read<Project[]> = DATA_SOURCE === 'http' ? useHttpProjects : useMockProjects

export interface ProjectActions {
  createProject(input: ProjectInput): Promise<Result<Project>>
  updateProject(id: string, patch: Partial<ProjectInput>): Promise<Result<Project>>
}

function useMockActions(): ProjectActions {
  return useMemo(() => ({ createProject: repo.projects.create, updateProject: repo.projects.update }), [])
}

function useHttpActions(): ProjectActions {
  const qc = useQueryClient()
  const create = useMutation({ mutationFn: (i: ProjectInput) => repo.projects.create(i), onSuccess: (r) => r.ok && qc.invalidateQueries({ queryKey: keys.projects }) })
  const update = useMutation({
    mutationFn: (a: { id: string; patch: Partial<ProjectInput> }) => repo.projects.update(a.id, a.patch),
    // 412'de önbellek eskidir: yine de yenile; bileşen `reason` ile çakışma iletisini gösterir.
    onSettled: () => qc.invalidateQueries({ queryKey: keys.projects }),
  })
  const { mutateAsync: doCreate } = create
  const { mutateAsync: doUpdate } = update
  return useMemo(() => ({ createProject: (i) => doCreate(i), updateProject: (id, patch) => doUpdate({ id, patch }) }), [doCreate, doUpdate])
}

/** Yazma eylemleri (mutasyon + ilgili anahtarların geçersiz kılınması). T-28'de diğer modüller eklenir. */
export const useActions: () => ProjectActions = DATA_SOURCE === 'http' ? useHttpActions : useMockActions
