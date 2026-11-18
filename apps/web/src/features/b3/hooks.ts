import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { unwrap } from '../../data/records'
import { repo, type DocSummary } from '../../repo'

// B3 (spec-0003) http modu okuma/yazma kancaları: belgeler, diyagramlar. Tüm anahtarlar `['b3', …]` altındadır; her yazma hepsini geçersiz kılar.

export const b3 = {
  all: ['b3'] as const,
  docs: ['b3', 'docs'] as const,
  doc: (id: string) => ['b3', 'doc', id] as const,
  docVersions: (id: string) => ['b3', 'doc', id, 'versions'] as const,
  docDiff: (id: string, from: number, to: number) => ['b3', 'doc', id, 'diff', from, to] as const,
  docProposals: (id: string) => ['b3', 'doc', id, 'proposals'] as const,
  docBacklinks: (id: string) => ['b3', 'doc', id, 'backlinks'] as const,
  docTemplates: ['b3', 'doc-templates'] as const,
  diagrams: ['b3', 'diagrams'] as const,
  diagram: (id: string) => ['b3', 'diagram', id] as const,
  diagramVersions: (id: string) => ['b3', 'diagram', id, 'versions'] as const,
  diagramDiff: (id: string, from: number, to: number) => ['b3', 'diagram', id, 'diff', from, to] as const,
  diagramProposals: (id: string) => ['b3', 'diagram', id, 'proposals'] as const,
}

export const useDocList = () => useQuery({ queryKey: b3.docs, queryFn: () => unwrap(repo.docs.list()) })
export const useDoc = (id: string | undefined) => useQuery({ queryKey: b3.doc(id ?? ''), enabled: !!id, queryFn: () => unwrap(repo.docs.get(id!)) })
export const useDocVersions = (id: string | undefined) => useQuery({ queryKey: b3.docVersions(id ?? ''), enabled: !!id, queryFn: () => unwrap(repo.docs.versions(id!)) })
export const useDocDiff = (id: string | undefined, from: number | null, to: number | null) =>
  useQuery({ queryKey: b3.docDiff(id ?? '', from ?? 0, to ?? 0), enabled: !!id && from !== null && to !== null, queryFn: () => unwrap(repo.docs.diff(id!, from!, to!)) })
export const useDocProposals = (id: string | undefined) => useQuery({ queryKey: b3.docProposals(id ?? ''), enabled: !!id, queryFn: () => unwrap(repo.docs.proposals(id!)) })

export const useDocBacklinks = (id: string | undefined) => useQuery({ queryKey: b3.docBacklinks(id ?? ''), enabled: !!id, queryFn: () => unwrap(repo.docs.backlinks(id!)) })
export const useDocTemplates = () => useQuery({ queryKey: b3.docTemplates, staleTime: 5 * 60_000, queryFn: () => unwrap(repo.docs.templates()) })

export const useDiagramList = () => useQuery({ queryKey: b3.diagrams, queryFn: () => unwrap(repo.diagrams.list()) })
export const useDiagram = (id: string | undefined) => useQuery({ queryKey: b3.diagram(id ?? ''), enabled: !!id, queryFn: () => unwrap(repo.diagrams.get(id!)) })
export const useDiagramVersions = (id: string | undefined) => useQuery({ queryKey: b3.diagramVersions(id ?? ''), enabled: !!id, queryFn: () => unwrap(repo.diagrams.versions(id!)) })
export const useDiagramDiff = (id: string | undefined, from: number | null, to: number | null) =>
  useQuery({ queryKey: b3.diagramDiff(id ?? '', from ?? 0, to ?? 0), enabled: !!id && from !== null && to !== null, queryFn: () => unwrap(repo.diagrams.diff(id!, from!, to!)) })
export const useDiagramProposals = (id: string | undefined) => useQuery({ queryKey: b3.diagramProposals(id ?? ''), enabled: !!id, queryFn: () => unwrap(repo.diagrams.proposals(id!)) })

/** Yazma eylemleri: başarıda tüm B3 sorguları yeniden yüklenir; hata `Error.message` (Türkçe) olarak döner. */
export function useDocActions() {
  const qc = useQueryClient()
  const done = () => qc.invalidateQueries({ queryKey: b3.all })
  return {
    create: useMutation({ mutationFn: (i: { projectId: string; title: string; body: string; kind?: DocSummary['kind'] }) => unwrap(repo.docs.create(i)), onSuccess: done }),
    update: useMutation({ mutationFn: (i: { id: string; title?: string; body?: string; summary?: string; status?: DocSummary['status'] }) => unwrap(repo.docs.update(i.id, { ...(i.title !== undefined ? { title: i.title } : {}), ...(i.body !== undefined ? { body: i.body } : {}), ...(i.summary ? { summary: i.summary } : {}), ...(i.status ? { status: i.status } : {}) })), onSuccess: done }),
    decide: useMutation({ mutationFn: (i: { kind: 'doc' | 'diagram'; id: string; proposalId: string; decision: 'accept' | 'reject' }) => unwrap(i.kind === 'doc' ? repo.docs.decide(i.id, i.proposalId, i.decision) : repo.diagrams.decide(i.id, i.proposalId, i.decision)), onSuccess: done }),
  }
}
