import { useMemo } from 'react'
import type { Project } from '@tabtab/domain'
import { useScope } from '../mocks/scope'
import { useAllProjects } from './allProjects'
import type { Read } from './types'

const EMPTY: Project[] = []

/** Müşteri görünümü + global kapsam (`?p=`) uygulanmış projeler. Sunucu görünürlüğü süzer; kapsam istemcide uygulanır. */
export function useProjects(): Read<Project[]> {
  const { scope } = useScope()
  const all = useAllProjects()
  const data = useMemo(() => (scope.length ? all.data.filter((p) => scope.includes(p.id)) : (all.data.length ? all.data : EMPTY)), [all.data, scope])
  return { ...all, data }
}
