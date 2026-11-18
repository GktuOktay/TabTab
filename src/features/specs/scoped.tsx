import type { Approval, Project, Report, Spec } from '../../mocks/types'
import { ProjectBadge, type Column, type SortAccessors, type SortOption } from '../../ui'

/** Proje sütunu (yalnız kapsam çoklu iken eklenir). */
export function projectColumn<T extends { projectId: string }>(projects: Project[], multi: boolean): Column<T>[] {
  if (!multi) return []
  return [
    {
      key: 'project',
      header: 'Proje',
      sortValue: (r) => projects.find((p) => p.id === r.projectId)?.short ?? '',
      render: (r) => {
        const p = projects.find((x) => x.id === r.projectId)
        return p ? <ProjectBadge short={p.short} color={p.color} title={p.title} /> : null
      },
      hideOnSmall: true,
    },
  ]
}

export const SPEC_SORT: SortOption[] = [
  { key: 'updated', label: 'Güncellenme' },
  { key: 'signed', label: 'İmza tarihi' },
  { key: 'created', label: 'Oluşturma' },
  { key: 'name', label: 'Ad' },
]
export const APPROVAL_SORT: SortOption[] = [
  { key: 'updated', label: 'Güncellenme' },
  { key: 'created', label: 'İstenme' },
  { key: 'name', label: 'Ad' },
]
export const REPORT_SORT: SortOption[] = [
  { key: 'updated', label: 'Güncellenme' },
  { key: 'created', label: 'Yayın' },
  { key: 'name', label: 'Ad' },
]
export const DOC_SORT: SortOption[] = [
  { key: 'updated', label: 'Güncellenme' },
  { key: 'created', label: 'Oluşturma' },
  { key: 'name', label: 'Ad' },
]
/** Menü anahtarları + başlıkla sıralanabilir ek sütun anahtarları (adres bunları kabul etsin). */
export const sortKeys = (o: SortOption[], extra: string[] = []) => [...o.map((x) => x.key), ...extra]


export const specAccessors: SortAccessors<Spec> = {
  updated: (s) => s.updatedAt,
  created: (s) => s.createdAt,
  signed: (s) => s.signature?.at ?? null,
  name: (s) => s.title,
}
export const approvalAccessors: SortAccessors<Approval> = {
  updated: (a) => a.updatedAt,
  created: (a) => a.createdAt,
  name: (a) => a.title,
}
export const reportAccessors: SortAccessors<Report> = {
  updated: (r) => r.updatedAt,
  created: (r) => r.createdAt,
  name: (r) => r.title,
}
