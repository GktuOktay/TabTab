import { DocLinkList, CreateQuestionResponse, Diagram, DiagramDiff, DiagramMark, DiagramMarkList, DiagramPin, DiagramPinThreadList, PinMessage, DiagramPage, DiagramVersionList, Document, DocumentDiff, DocumentPage, DocumentVersionList, Proposal, ProposalList, SearchResponse, z, BacklinkList, DocTemplateList, RenderDotResponse, DiagramTemplateList } from '@tabtab/api-contract'
import type { HttpClient } from './http-client'
import { fetchAll, fetchPage } from './http-modules'
import { succeed, type DiagramFull, type DiagramsRepo, type DocFull, type DocsRepo, type DocSummary, type Result, type SearchHitInfo, type SearchRepo } from './types'

// B3 HttpRepo modülleri (spec-0003): belgeler, diyagramlar, arama. Yanıtlar api-contract şemasıyla doğrulanır.

const enc = encodeURIComponent
type DocRaw = z.infer<typeof Document>
type DiagramRaw = z.infer<typeof Diagram>

const toSummary = (d: Omit<DocRaw, 'body' | 'bodyHash' | 'sanitized'>): DocSummary => ({
  id: d.id,
  key: d.key,
  title: d.title,
  projectId: d.projectId,
  visibility: d.visibility,
  status: d.status,
  kind: d.kind,
  book: d.book,
  format: d.format,
  versionN: d.versionN,
  rowVersion: d.rowVersion,
  sourcePath: d.sourcePath,
  syncState: d.syncState,
  pendingProposals: d.pendingProposals,
  createdAt: d.createdAt,
  updatedAt: d.updatedAt,
})
const toDoc = (d: DocRaw): DocFull => ({ ...toSummary(d), body: d.body, bodyHash: d.bodyHash })
const toDiagram = (d: DiagramRaw): DiagramFull => ({
  id: d.id,
  key: d.key,
  title: d.title,
  projectId: d.projectId,
  visibility: d.visibility,
  versionN: d.versionN,
  rowVersion: d.rowVersion,
  nodeCount: d.nodeCount,
  pendingProposals: d.pendingProposals,
  updatedAt: d.updatedAt,
  ...(d.body.kind ? { kind: d.body.kind } : {}),
  nodes: d.body.nodes.map((n) => ({ id: n.id, label: n.label, kind: n.kind, status: n.status, x: n.x, y: n.y, ...(n.issueKey ? { issueKey: n.issueKey } : {}), ...(n.shape ? { shape: n.shape } : {}), ...(n.parentId ? { parentId: n.parentId } : {}), ...(n.w !== undefined ? { w: n.w } : {}), ...(n.h !== undefined ? { h: n.h } : {}), ...(n.topo ? { topo: n.topo } : {}) })),
  edges: d.body.edges.map((e) => ({ id: e.id, source: e.source, target: e.target, ...(e.label ? { label: e.label } : {}), ...(e.topo ? { topo: e.topo } : {}) })),
  steps: d.body.steps.map((s) => ({ nodes: s.nodes, edges: s.edges, text: s.text })),
  ...(d.body.mermaid ? { mermaid: d.body.mermaid } : {}),
})

const proposals = async (c: HttpClient, base: string, id: string) => {
  const r = await c.request('GET', `${base}/${enc(id)}/proposals`, { schema: ProposalList })
  return r.ok ? succeed(r.data.map((p) => ({ id: p.id, baseVersion: p.baseVersion, summary: p.summary, status: p.status, source: p.source, by: p.by, at: p.at, stale: p.stale, body: p.body ?? '' }))) : r
}
const decide = async (c: HttpClient, base: string, id: string, pid: string, d: 'accept' | 'reject'): Promise<Result<null>> => {
  const path = `${base}/${enc(id)}/proposals/${enc(pid)}:${d}`
  // Kabul satır sürümüyle korunur (If-Match, kaynağın ETag'i); ret yalnız öneriyi kapatır.
  if (d === 'accept') {
    const o = { body: {}, ifMatch: true, resource: `${base}/${enc(id)}` }
    const r = base === '/documents' ? await c.request('POST', path, { ...o, schema: Document }) : await c.request('POST', path, { ...o, schema: Diagram })
    return r.ok ? succeed(null) : r
  }
  const r = await c.request('POST', path, { body: {}, schema: Proposal })
  return r.ok ? succeed(null) : r
}
const diffQuery = (from?: number, to?: number): string => {
  const q = [from !== undefined ? `from=${from}` : '', to !== undefined ? `to=${to}` : ''].filter(Boolean).join('&')
  return q ? `?${q}` : ''
}

export function makeDocs(c: HttpClient): DocsRepo {
  return {
    list: () => fetchAll(c, '/documents', DocumentPage, toSummary),
    page: (params, cursor, limit) => fetchPage(c, '/documents', DocumentPage, toSummary, params, cursor, limit),
    async links(id) {
      const r = await c.request('GET', `/documents/${enc(id)}/links`, { schema: DocLinkList })
      return r.ok ? succeed(r.data.items.map((l) => ({ target: l.target, kind: l.kind, id: l.id, key: l.key, title: l.title }))) : r
    },
    async get(id) {
      const r = await c.request('GET', `/documents/${enc(id)}`, { schema: Document })
      return r.ok ? succeed(toDoc(r.data)) : r
    },
    async versions(id) {
      const r = await c.request('GET', `/documents/${enc(id)}/versions`, { schema: DocumentVersionList })
      return r.ok ? succeed(r.data.map((v) => ({ n: v.n, summary: v.summary, author: v.author, source: v.source, createdAt: v.createdAt, bodyHash: v.bodyHash })).reverse()) : r
    },
    async diff(id, from, to) {
      const r = await c.request('GET', `/documents/${enc(id)}/diff${diffQuery(from, to)}`, { schema: DocumentDiff })
      return r.ok ? succeed(r.data) : r
    },
    async create(input) {
      const r = await c.request('POST', '/documents', { body: input, schema: Document })
      return r.ok ? succeed(toDoc(r.data)) : r
    },
    async update(id, patch) {
      const r = await c.request('PATCH', `/documents/${enc(id)}`, { body: patch, schema: Document, ifMatch: true })
      return r.ok ? succeed(toDoc(r.data)) : r
    },
    proposals: (id) => proposals(c, '/documents', id),
    decide: (id, pid, d) => decide(c, '/documents', id, pid, d),
    async backlinks(id) {
      const r = await c.request('GET', `/documents/${enc(id)}/backlinks`, { schema: BacklinkList })
      return r.ok ? succeed(r.data) : r
    },
    async templates() {
      const r = await c.request('GET', '/document-templates', { schema: DocTemplateList })
      return r.ok ? succeed(r.data) : r
    },
    async renderDot(source) {
      const r = await c.request('POST', '/render/dot', { body: { source }, schema: RenderDotResponse })
      return r.ok ? succeed(r.data) : r
    },
  }
}

export function makeDiagrams(c: HttpClient): DiagramsRepo {
  return {
    list: () =>
      fetchAll(c, '/diagrams', DiagramPage, (d) => ({ id: d.id, key: d.key, title: d.title, projectId: d.projectId, visibility: d.visibility, versionN: d.versionN, rowVersion: d.rowVersion, nodeCount: d.nodeCount, pendingProposals: d.pendingProposals, updatedAt: d.updatedAt })),
    async get(id) {
      const r = await c.request('GET', `/diagrams/${enc(id)}`, { schema: Diagram })
      return r.ok ? succeed(toDiagram(r.data)) : r
    },
    async versions(id) {
      const r = await c.request('GET', `/diagrams/${enc(id)}/versions`, { schema: DiagramVersionList })
      return r.ok ? succeed(r.data.map((v) => ({ n: v.n, summary: v.summary, author: v.author, source: v.source, createdAt: v.createdAt, bodyHash: v.bodyHash })).reverse()) : r
    },
    async diff(id, from, to) {
      const r = await c.request('GET', `/diagrams/${enc(id)}/diff${diffQuery(from, to)}`, { schema: DiagramDiff })
      return r.ok ? succeed(r.data) : r
    },
    proposals: (id) => proposals(c, '/diagrams', id),
    decide: (id, pid, d) => decide(c, '/diagrams', id, pid, d),
    async save(id, body, summary) {
      const r = await c.request('PATCH', `/diagrams/${enc(id)}`, { body: { body, ...(summary ? { summary } : {}) }, schema: Diagram, ifMatch: true })
      return r.ok ? succeed(toDiagram(r.data)) : r
    },
    async templates() {
      const r = await c.request('GET', '/diagram-templates', { schema: DiagramTemplateList })
      return r.ok ? succeed(r.data) : r
    },
    async createFromTemplate(projectId, templateId) {
      const r = await c.request('POST', '/diagrams:from-template', { body: { projectId, templateId }, schema: Diagram })
      return r.ok ? succeed(toDiagram(r.data)) : r
    },
    async importCompose(projectId, yaml, title) {
      const r = await c.request('POST', '/diagrams:from-compose', { body: { projectId, yaml, ...(title ? { title } : {}) }, schema: Diagram })
      return r.ok ? succeed(toDiagram(r.data)) : r
    },
    async importDrawio(projectId, xml, title) {
      const r = await c.request('POST', '/diagrams:from-drawio', { body: { projectId, xml, ...(title ? { title } : {}) }, schema: Diagram })
      return r.ok ? succeed(toDiagram(r.data)) : r
    },
    async pinThreads(id) {
      const r = await c.request('GET', `/diagrams/${enc(id)}/pin-threads`, { schema: DiagramPinThreadList })
      return r.ok ? succeed(r.data) : r
    },
    async pin(id, projectId, target, title) {
      const q = await c.request('POST', '/questions', { body: { projectId, title, source: 'diyagram' }, schema: CreateQuestionResponse })
      if (!q.ok) return q
      const r = await c.request('POST', `/diagrams/${enc(id)}/pins`, { body: { ...target, questionId: q.data.id }, schema: DiagramPin })
      return r.ok ? succeed(null) : r
    },
    async reply(id, pinId, text) {
      const r = await c.request('POST', `/diagrams/${enc(id)}/pins/${enc(pinId)}/messages`, { body: { text }, schema: PinMessage })
      return r.ok ? succeed(null) : r
    },
    async marks(id) {
      const r = await c.request('GET', `/diagrams/${enc(id)}/marks`, { schema: DiagramMarkList })
      return r.ok ? succeed(r.data) : r
    },
    async mark(id, nodeIds, text) {
      const r = await c.request('POST', `/diagrams/${enc(id)}/marks`, { body: { nodeIds, text }, schema: DiagramMark })
      return r.ok ? succeed(r.data) : r
    },
  }
}

export function makeSearch(c: HttpClient): SearchRepo {
  const hit = (h: z.infer<typeof SearchResponse>['items'][number]): SearchHitInfo => ({ type: h.type, id: h.id, key: h.key, projectId: h.projectId, title: h.title, titleMarked: h.titleMarked, snippet: h.snippet, status: h.status, date: h.date, parentId: h.parentId })
  return {
    async query(q) {
      const r = await c.request('GET', `/search?q=${enc(q)}&limit=12`, { schema: SearchResponse })
      return r.ok ? succeed(r.data.items.map(hit)) : r
    },
    async run(p) {
      const qs = [`q=${enc(p.q)}`, `limit=${p.limit ?? 20}`]
      if (p.offset) qs.push(`offset=${p.offset}`)
      if (p.type?.length) qs.push(`type=${p.type.join(',')}`)
      if (p.project?.length) qs.push(`project=${p.project.map(enc).join(',')}`)
      if (p.status?.length) qs.push(`status=${p.status.join(',')}`)
      if (p.from) qs.push(`from=${p.from}`)
      if (p.to) qs.push(`to=${p.to}`)
      if (p.sort && p.sort !== 'relevance') qs.push(`sort=${p.sort}`)
      const r = await c.request('GET', `/search?${qs.join('&')}`, { schema: SearchResponse })
      return r.ok ? succeed({ items: r.data.items.map(hit), total: r.data.total, counts: r.data.counts, ...(r.data.capped ? { capped: true } : {}), ...(r.data.cappedTypes.length ? { cappedTypes: r.data.cappedTypes } : {}) }) : r
    },
  }
}
