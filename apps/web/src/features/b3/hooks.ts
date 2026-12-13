import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { unwrap } from '../../data/records'
import { useInfinite, type PagedList } from '../../data/pages'
import { repo, type DiagramFull, type DocSummary } from '../../repo'

// B3 (spec-0003) http modu okuma/yazma kancaları: belgeler, diyagramlar. Tüm anahtarlar `['b3', …]` altındadır; her yazma hepsini geçersiz kılar.

export const b3 = {
  all: ['b3'] as const,
  docs: ['b3', 'docs'] as const,
  doc: (id: string) => ['b3', 'doc', id] as const,
  docPage: (project: string, size: number) => ['b3', 'docs', 'page', project, size] as const,
  docLinks: (id: string, versionN: number) => ['b3', 'doc', id, 'links', versionN] as const,
  docVersions: (id: string) => ['b3', 'doc', id, 'versions'] as const,
  docDiff: (id: string, from: number, to: number) => ['b3', 'doc', id, 'diff', from, to] as const,
  docProposals: (id: string) => ['b3', 'doc', id, 'proposals'] as const,
  docBacklinks: (id: string) => ['b3', 'doc', id, 'backlinks'] as const,
  docTemplates: ['b3', 'doc-templates'] as const,
  diagrams: ['b3', 'diagrams'] as const,
  diagramTemplates: ['b3', 'diagram-templates'] as const,
  diagram: (id: string) => ['b3', 'diagram', id] as const,
  diagramVersions: (id: string) => ['b3', 'diagram', id, 'versions'] as const,
  diagramDiff: (id: string, from: number, to: number) => ['b3', 'diagram', id, 'diff', from, to] as const,
  diagramProposals: (id: string) => ['b3', 'diagram', id, 'proposals'] as const,
  diagramPins: (id: string) => ['b3', 'diagram', id, 'pins'] as const,
  diagramMarks: (id: string) => ['b3', 'diagram', id, 'marks'] as const,
}

export const useDocList = () => useQuery({ queryKey: b3.docs, queryFn: () => unwrap(repo.docs.list()) })
/** Belge listesi: sunucu sayfaları, proje süzgeci sunucuda (CSV). Süzgeç değişince anahtar değişir: sayfalama başa döner. */
export function useDocPage(projectIds: readonly string[], enabled = true, pageSize = 50): PagedList<DocSummary> {
  const project = [...projectIds].sort().join(',')
  return useInfinite<DocSummary>(b3.docPage(project, pageSize), (cursor) => repo.docs.page(project ? { project } : {}, cursor, pageSize), enabled)
}
/** Çözülmüş `[[bağ]]` hedefleri; yeni sürüm yeniden ister, `['b3']` geçersizliği de yeniler. */
export const useDocLinks = (id: string | undefined, versionN: number | undefined) =>
  useQuery({ queryKey: b3.docLinks(id ?? '', versionN ?? 0), enabled: !!id && versionN !== undefined, queryFn: () => unwrap(repo.docs.links(id!)) })
export const useDoc = (id: string | undefined) => useQuery({ queryKey: b3.doc(id ?? ''), enabled: !!id, queryFn: () => unwrap(repo.docs.get(id!)) })
export const useDocVersions = (id: string | undefined) => useQuery({ queryKey: b3.docVersions(id ?? ''), enabled: !!id, queryFn: () => unwrap(repo.docs.versions(id!)) })
export const useDocDiff = (id: string | undefined, from: number | null, to: number | null) =>
  useQuery({ queryKey: b3.docDiff(id ?? '', from ?? 0, to ?? 0), enabled: !!id && from !== null && to !== null, queryFn: () => unwrap(repo.docs.diff(id!, from!, to!)) })
export const useDocProposals = (id: string | undefined) => useQuery({ queryKey: b3.docProposals(id ?? ''), enabled: !!id, queryFn: () => unwrap(repo.docs.proposals(id!)) })

export const useDocBacklinks = (id: string | undefined) => useQuery({ queryKey: b3.docBacklinks(id ?? ''), enabled: !!id, queryFn: () => unwrap(repo.docs.backlinks(id!)) })
export const useDocTemplates = () => useQuery({ queryKey: b3.docTemplates, staleTime: 5 * 60_000, queryFn: () => unwrap(repo.docs.templates()) })

export const useDiagramList = () => useQuery({ queryKey: b3.diagrams, queryFn: () => unwrap(repo.diagrams.list()) })
export const useDiagramTemplates = () => useQuery({ queryKey: b3.diagramTemplates, staleTime: 5 * 60_000, queryFn: () => unwrap(repo.diagrams.templates()) })
export const useDiagram = (id: string | undefined) => useQuery({ queryKey: b3.diagram(id ?? ''), enabled: !!id, queryFn: () => unwrap(repo.diagrams.get(id!)) })
export const useDiagramVersions = (id: string | undefined) => useQuery({ queryKey: b3.diagramVersions(id ?? ''), enabled: !!id, queryFn: () => unwrap(repo.diagrams.versions(id!)) })
export const useDiagramDiff = (id: string | undefined, from: number | null, to: number | null) =>
  useQuery({ queryKey: b3.diagramDiff(id ?? '', from ?? 0, to ?? 0), enabled: !!id && from !== null && to !== null, queryFn: () => unwrap(repo.diagrams.diff(id!, from!, to!)) })
export const useDiagramProposals = (id: string | undefined) => useQuery({ queryKey: b3.diagramProposals(id ?? ''), enabled: !!id, queryFn: () => unwrap(repo.diagrams.proposals(id!)) })

export const useDiagramPins = (id: string | undefined) => useQuery({ queryKey: b3.diagramPins(id ?? ''), enabled: !!id, queryFn: () => unwrap(repo.diagrams.pinThreads(id!)) })
export const useDiagramMarks = (id: string | undefined) => useQuery({ queryKey: b3.diagramMarks(id ?? ''), enabled: !!id, queryFn: () => unwrap(repo.diagrams.marks(id!)) })

/** WP-6 tuval eylemleri: kaydet (yeni sürüm, If-Match), iğne, iğne yanıtı, CEO işareti. */
export function useCanvasActions() {
  const qc = useQueryClient()
  const done = () => qc.invalidateQueries({ queryKey: b3.all })
  return {
    save: useMutation({ mutationFn: (i: { id: string; body: Pick<DiagramFull, 'kind' | 'nodes' | 'edges' | 'steps' | 'mermaid'>; summary?: string }) => unwrap(repo.diagrams.save(i.id, i.body, i.summary)), onSuccess: done }),
    pin: useMutation({ mutationFn: (i: { id: string; projectId: string; target: { nodeId?: string; edgeId?: string }; title: string }) => unwrap(repo.diagrams.pin(i.id, i.projectId, i.target, i.title)), onSuccess: done }),
    reply: useMutation({ mutationFn: (i: { id: string; pinId: string; text: string }) => unwrap(repo.diagrams.reply(i.id, i.pinId, i.text)), onSuccess: done }),
    mark: useMutation({ mutationFn: (i: { id: string; nodeIds: string[]; text: string }) => unwrap(repo.diagrams.mark(i.id, i.nodeIds, i.text)), onSuccess: done }),
    fromTemplate: useMutation({ mutationFn: (i: { projectId: string; templateId: string }) => unwrap(repo.diagrams.createFromTemplate(i.projectId, i.templateId)), onSuccess: done }),
    fromDrawio: useMutation({ mutationFn: (i: { projectId: string; xml: string; title?: string }) => unwrap(repo.diagrams.importDrawio(i.projectId, i.xml, i.title)), onSuccess: done }),
    fromCompose: useMutation({ mutationFn: (i: { projectId: string; yaml: string; title?: string }) => unwrap(repo.diagrams.importCompose(i.projectId, i.yaml, i.title)), onSuccess: done }),
  }
}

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
