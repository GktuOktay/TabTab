import type { Doc, Project } from '../../mocks/types'

export const docAccessors = {
  updated: (d: Doc) => d.updatedAt,
  created: (d: Doc) => d.createdAt,
  name: (d: Doc) => d.title,
}

export const PROJECT_PREFIX = 'proj:'

/** Belge ağacı: `k` = null (kök) | `proj:<id>` (proje düğümü) | klasör id'si. Saf işlev: testlenir. */
export function docTreeRows(docs: Doc[], projects: Project[], multi: boolean, k: string | null) {
  const folder = docs.find((d) => d.id === k && d.isFolder) ?? null
  const projectId = k?.startsWith(PROJECT_PREFIX) ? k.slice(PROJECT_PREFIX.length) : folder?.projectId ?? (multi ? null : projects[0]?.id ?? null)
  const atProjects = multi && !folder && !projectId
  const docRows = docs.filter((d) => (folder ? d.parentId === folder.id : projectId ? d.projectId === projectId && d.parentId === null : false))
  const projectRows = atProjects ? projects.map((p) => ({ project: p, count: docs.filter((d) => d.projectId === p.id).length })) : []
  return { folder, projectId, atProjects, docRows, projectRows }
}

