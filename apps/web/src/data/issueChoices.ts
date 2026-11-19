import { useMemo } from 'react'
import type { Issue } from '@tabtab/domain'
import { DATA_SOURCE } from '../repo'
import { useServerList } from './pages'
import { useIssues } from './records'

// WP-18: seçici (üst iş, ilişki hedefi) ve alt iş listeleri tüm işleri çekmez. http: yalnız ilgili projenin ilk 200 işi (ya da
// üst işe göre süzülmüş alt işler); mock: store.

const NONE: Issue[] = []

function useMockChoices(projectId: string | undefined): Issue[] {
  const { data } = useIssues()
  return useMemo(() => data.filter((x) => x.projectId === projectId && !x.archived), [data, projectId])
}
function useHttpChoices(projectId: string | undefined, enabled = true): Issue[] {
  const l = useServerList('issues', { project: projectId, sort: 'updated:desc' }, { enabled: enabled && !!projectId, pageSize: 200 })
  return enabled && projectId ? l.rows : NONE
}
/** Bir projenin işleri (seçici adayları). `enabled=false`: http'de istek yok. */
export const useIssueChoices: (projectId: string | undefined, enabled?: boolean) => Issue[] = DATA_SOURCE === 'http' ? useHttpChoices : useMockChoices

function useMockSubIssues(parentId: string): Issue[] {
  const { data } = useIssues()
  return useMemo(() => data.filter((x) => x.parentId === parentId && !x.archived), [data, parentId])
}
function useHttpSubIssues(parentId: string): Issue[] {
  return useServerList('issues', { 'f.parent': parentId, sort: 'sequence:asc' }, { pageSize: 200 }).rows
}
/** Bir işin alt işleri. */
export const useSubIssues: (parentId: string) => Issue[] = DATA_SOURCE === 'http' ? useHttpSubIssues : useMockSubIssues
