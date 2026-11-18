import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { FileText, Folder, Plus } from 'lucide-react'
import { useStore } from '../../mocks/store'
import { useScope, useScopedRecords, useScopedTo } from '../../mocks/scope'
import type { Doc, Project } from '../../mocks/types'
import { applyFilter, Button, DataTable, EmptyState, FilterBar, isFilterActive, Lozenge, Modal, PageHeader, ProjectBadge, RelativeTime, Select, sortRows, SortMenu, useUrlFilter, useUrlSort, type Column, type FilterSpec } from '../../ui'
import { DOC_KINDS, DOC_TEMPLATE_BODY, docKind } from './mocks'
import { DOC_SORT, sortKeys } from './scoped'
import { docAccessors, docTreeRows, PROJECT_PREFIX } from './docTree'
import './specs.css'

const SPEC: FilterSpec<Doc> = {
  search: (d) => `${d.key} ${d.title} ${d.body}`,
  facets: { tur: (d) => docKind(d), gorunurluk: (d) => d.visibility, project: (d) => d.projectId },
  date: (d) => d.updatedAt,
}

/** Liste satırı: proje düğümü (kapsam çoklu iken kök) ya da belge/klasör. */
interface Row {
  id: string
  doc: Doc | null
  project: Project | null
  count: number
}

export function DocsListPage() {
  const navigate = useNavigate()
  const to = useScopedTo()
  const [params, setParams] = useSearchParams()
  const { projects, multi } = useScope()
  const docs = useScopedRecords('docs')
  const customerView = useStore((s) => s.customerView)
  const addDoc = useStore((s) => s.addDoc)
  const [filter, setFilter] = useUrlFilter()
  const [sort, setSort] = useUrlSort(undefined, sortKeys(DOC_SORT))
  const [pick, setPick] = useState<string | null>(null)

  const k = params.get('k')
  const flat = isFilterActive(filter)
  const tree = docTreeRows(docs, projects, multi, k)
  const { folder, projectId, atProjects } = tree
  const currentProject = projects.find((p) => p.id === projectId) ?? null

  const rows: Row[] = useMemo(() => {
    if (flat) {
      return sortRows(applyFilter(docs.filter((d) => !d.isFolder), filter, SPEC), sort, docAccessors).map((d) => ({ id: d.id, doc: d, project: null, count: 0 }))
    }
    if (atProjects) {
      return sortRows(tree.projectRows, sort, { updated: (r) => r.project.title, created: (r) => r.project.title, name: (r) => r.project.title }).map((r) => ({ id: PROJECT_PREFIX + r.project.id, doc: null, project: r.project, count: r.count }))
    }
    const sorted = sortRows(applyFilter(tree.docRows, filter, SPEC), sort, docAccessors)
    return [...sorted.filter((d) => d.isFolder), ...sorted.filter((d) => !d.isFolder)].map((d) => ({ id: d.id, doc: d, project: null, count: 0 }))
  }, [docs, filter, flat, sort, atProjects, tree.projectRows, tree.docRows])

  const open = (id: string | null) =>
    setParams((p) => {
      const n = new URLSearchParams(p)
      if (id) n.set('k', id)
      else n.delete('k')
      n.delete('page')
      return n
    })
  const up = () => open(folder ? (folder.parentId ?? (multi ? PROJECT_PREFIX + folder.projectId : null)) : null)

  const create = (pid: string) => {
    const now = new Date().toISOString()
    const id = `doc-new-${Date.now().toString(36)}`
    addDoc({
      id,
      key: id.toUpperCase(),
      title: 'Adsız belge',
      status: 'draft',
      phaseId: null,
      projectId: pid,
      visibility: 'internal',
      links: { from: [], to: [] },
      createdAt: now,
      updatedAt: now,
      parentId: folder?.id ?? null,
      isFolder: false,
      body: DOC_TEMPLATE_BODY,
    })
    navigate(to(`/belgeler/${id}`))
  }
  const onNew = () => {
    if (projectId) create(projectId)
    else setPick(projects[0]?.id ?? null)
  }

  const ancestors: Doc[] = []
  for (let f = folder; f; f = docs.find((d) => d.id === f.parentId) ?? null) ancestors.unshift(f)
  const toK = (id: string | null) => {
    const u = to('/belgeler')
    return id ? `${u}${u.includes('?') ? '&' : '?'}k=${encodeURIComponent(id)}` : u
  }
  const crumbs = [
    { label: 'Belgeler', to: folder || projectId ? toK(null) : undefined },
    ...(multi && currentProject ? [{ label: currentProject.title, to: ancestors.length ? toK(PROJECT_PREFIX + currentProject.id) : undefined }] : []),
    ...ancestors.map((a, i) => ({ label: a.title, to: i < ancestors.length - 1 ? toK(a.id) : undefined })),
  ]

  const columns: Column<Row>[] = [
    {
      key: 'name',
      header: 'Belge',
      render: (r) => {
        if (r.project) {
          return (
            <button type="button" className="sp-folder" style={{ all: 'unset', cursor: 'pointer', fontWeight: 500, display: 'inline-flex', gap: 8, alignItems: 'center' }} onClick={(e) => { e.stopPropagation(); open(r.id) }}>
              <ProjectBadge short={r.project.short} color={r.project.color} />
              {r.project.title}
            </button>
          )
        }
        const d = r.doc!
        return d.isFolder ? (
          <button type="button" className="sp-folder" style={{ all: 'unset', cursor: 'pointer', fontWeight: 500, display: 'inline-flex', gap: 6, alignItems: 'center' }} onClick={(e) => { e.stopPropagation(); open(d.id) }}>
            <Folder size={16} strokeWidth={1.75} aria-hidden="true" />
            {d.title}
          </button>
        ) : (
          <Link className="sp-folder" to={to(`/belgeler/${d.id}`)} onClick={(e) => e.stopPropagation()} style={{ fontWeight: 500 }}>
            <FileText size={16} strokeWidth={1.75} aria-hidden="true" />
            {d.title}
          </Link>
        )
      },
    },
    ...(flat && multi
      ? [{
          key: 'project',
          header: 'Proje',
          hideOnSmall: true,
          render: (r: Row) => {
            const p = projects.find((x) => x.id === r.doc?.projectId)
            return p ? <ProjectBadge short={p.short} color={p.color} title={p.title} /> : null
          },
        }]
      : []),
    { key: 'kind', header: 'Tür', render: (r) => (r.project ? `${r.count} belge` : r.doc!.isFolder ? 'Klasör' : docKind(r.doc!)), hideOnSmall: true },
    { key: 'vis', header: 'Görünürlük', render: (r) => (!r.doc || r.doc.isFolder ? '–' : <Lozenge tone={r.doc.visibility === 'customer' ? 'prog' : 'def'}>{r.doc.visibility === 'customer' ? 'Müşteri' : 'İç'}</Lozenge>), hideOnSmall: true },
    { key: 'updated', header: 'Güncellenme', render: (r) => (r.doc ? <RelativeTime value={r.doc.updatedAt} /> : '–') },
  ]

  return (
    <>
      <PageHeader
        crumbs={crumbs.length > 1 ? crumbs : undefined}
        title={folder ? folder.title : currentProject && multi ? currentProject.title : 'Belgeler'}
        description="Kılavuzlar, analizler ve teknik notlar. Ajan aynı belgeleri MCP'den okur ve yazar."
        actions={!customerView && <Button variant="primary" onClick={onNew}><Plus size={16} strokeWidth={1.75} aria-hidden="true" /> Yeni belge</Button>}
      />
      {(folder || (multi && projectId)) && !flat && (
        <p style={{ marginTop: 0 }}>
          <button type="button" className="btn subtle sm" onClick={up}>{folder ? '← Üst klasör' : '← Projeler'}</button>
        </p>
      )}
      <FilterBar
        value={filter}
        onChange={setFilter}
        searchLabel="Belge ara"
        projects={projects}
        sort={<SortMenu value={sort} onChange={setSort} options={DOC_SORT} />}
        facets={[
          { key: 'tur', label: 'Tür', options: DOC_KINDS.map((kd) => ({ value: kd, label: kd, count: docs.filter((d) => !d.isFolder && docKind(d) === kd).length })) },
          { key: 'gorunurluk', label: 'Görünürlük', options: [{ value: 'customer', label: 'Müşteri' }, { value: 'internal', label: 'İç' }] },
        ]}
      />
      {flat && <p className="sp-note" role="status">Süzgeç açıkken tüm klasörlerdeki belgeler aranır.</p>}
      <div style={{ marginTop: 16 }}>
        <DataTable
          caption="Belgeler"
          columns={columns}
          rows={rows}
          getRowId={(r) => r.id}
          pageSizeKey="belgeler"
          onRowClick={(r) => (r.project || r.doc?.isFolder ? open(r.id) : navigate(to(`/belgeler/${r.doc!.id}`)))}
          empty={<EmptyState icon={FileText} title="Belge yok" description={customerView ? 'Müşteriye açık belge yok.' : 'Yeni belge ile başlayın.'} />}
        />
      </div>
      <Modal
        open={pick !== null}
        onClose={() => setPick(null)}
        title="Yeni belge: proje seçin"
        size="sm"
        footer={
          <>
            <Button onClick={() => setPick(null)}>Vazgeç</Button>
            <Button variant="primary" disabled={!pick} onClick={() => { if (pick) create(pick); setPick(null) }}>Oluştur</Button>
          </>
        }
      >
        <Select label="Proje" value={pick ?? ''} onChange={(e) => setPick(e.target.value)} options={projects.map((p) => ({ value: p.id, label: p.title }))} />
      </Modal>
    </>
  )
}
