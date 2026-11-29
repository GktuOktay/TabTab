import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Lozenge,
  PageHeader,
  DataTable,
  FilterBar,
  ProjectBadge,
  RelativeTime,
  SortMenu,
  emptyFilter,
  useUrlFilter,
  useUrlSort,
  EmptyState,
  CsvExportButton,
  type Column,
  type CsvColumn,
  type SavedView,
  type FilterState,
} from '../../ui'
import { SavedViewsMenu } from '../views/SavedViewsMenu'
import { useScope } from '../../mocks/scope'
import { usePlanRecords, useCustomerView, useAgentList } from '../../data'
import { onlySortable } from '../../data/serverFilter'
import { DATA_SOURCE } from '../../repo'
import type { Question } from '@tabtab/domain'
import { QUESTION_SORT, SORT_KEYS, useCarrySearch } from './hooks'
import { RECORD_SERVER_SORT, useQuestionRows } from './rows'
import { QUESTION_STATUS, keyNumber } from './labels'
import './questions.css'
import { PageGuideButton } from '../tour/PageGuideButton'

const STORE_KEY = 'tabtab-sorular-gorunumler'
const PINNED: SavedView[] = [
  {
    id: 'acik',
    label: 'Cevap bekleyenler',
    pinned: true,
    state: { ...emptyFilter(), facets: { status: ['open'] } },
  },
  { id: 'hepsi', label: 'Tümü', pinned: true, state: emptyFilter() },
  { id: 'geri', label: 'Geri çekilenler', pinned: true, state: { ...emptyFilter(), facets: { status: ['withdrawn'] } } },
]

function loadViews(): SavedView[] {
  try {
    const raw = localStorage.getItem(STORE_KEY)
    return raw ? (JSON.parse(raw) as SavedView[]) : []
  } catch {
    return []
  }
}

const NO_ROWS: Question[] = []

export function QuestionsListPage() {
  const navigate = useNavigate()
  const search = useCarrySearch()
  const { projects, ids, multi } = useScope()
  const customerView = useCustomerView()
  const [filter, setFilter] = useUrlFilter()
  const [sort, setSort] = useUrlSort(undefined, SORT_KEYS)
  const data = useQuestionRows(filter, sort)
  const rows = data.rows
  const all = data.all ?? NO_ROWS
  // Fazlar ayrı istekle gelir (api-budget: liste SPA ≤ 2). Yalnız gerektiğinde yükle: listede fazlı soru varsa,
  // URL'de faz süzgeci seçiliyse ya da kullanıcı "Faz" menüsünü açmak üzereyse.
  const [phaseMenu, setPhaseMenu] = useState(false)
  const needPhases = phaseMenu || (filter.facets.phase ?? []).length > 0 || rows.some((q) => q.phaseId) || all.some((q) => q.phaseId)
  const allPhases = usePlanRecords('phases', needPhases)
  const phases = useMemo(() => allPhases.filter((p) => ids.includes(p.projectId)), [allPhases, ids])
  const projectOf = (id: string) => projects.find((p) => p.id === id)
  const [saved, setSaved] = useState<SavedView[]>(loadViews)
  const [activeView, setActiveView] = useState<string | undefined>()

  const phaseName = (id: string | null) => phases.find((p) => p.id === id)?.title ?? '—'
  const phaseLabel = (p: (typeof phases)[number]) => (multi ? `${projectOf(p.projectId)?.short ?? ''} · ${p.title}` : p.title)
  const http = DATA_SOURCE === 'http'
  const agents = useAgentList()
  // http: tüm sorular çekilmez; soran listesi ajan hesaplarından (+ CEO) gelir ve facet sayaçları gösterilmez.
  const askers = useMemo(() => (http ? ['ceo', ...agents.map((a) => a.id)] : [...new Set(all.map((q) => q.askedBy))].sort()), [http, agents, all])

  // Yeni gelen soru satırı vurgulanır (liste açıldıktan sonra eklenenler).
  const known = useRef<Set<string> | null>(null)
  const knownFor = useRef('')
  const [fresh, setFresh] = useState<string[]>([])
  const sig = JSON.stringify([filter, sort])
  useEffect(() => {
    // Yükleniyorken ve süzgeç/sıralama değişince (http: satırlar başka kümeden gelir) vurgu üretilmez; küme yeniden tohumlanır.
    if (data.status === 'loading' || data.fetching) return
    const ids = rows.map((q) => q.id)
    if (known.current === null || knownFor.current !== sig) {
      known.current = new Set(ids)
      knownFor.current = sig
      return
    }
    const added = ids.filter((i) => !known.current!.has(i))
    if (added.length) {
      added.forEach((i) => known.current!.add(i))
      setFresh((f) => [...f, ...added])
    }
  }, [rows, data.status, data.fetching, sig])

  const columns: Column<Question>[] = [
    {
      key: 'key',
      header: 'No',
      width: 80,
      sortValue: (q) => keyNumber(q.key),
      render: (q) => <span className="mono">{q.key}</span>,
    },
    ...(multi
      ? [
          {
            key: 'project',
            header: 'Proje',
            width: 70,
            sortValue: (q: Question) => projectOf(q.projectId)?.short ?? '',
            render: (q: Question) => {
              const p = projectOf(q.projectId)
              return p ? <ProjectBadge short={p.short} color={p.color} title={p.title} /> : '—'
            },
          } as Column<Question>,
        ]
      : []),
    {
      key: 'name',
      header: 'Soru',
      sortValue: (q) => q.title,
      render: (q) => <span className="qa-title">{q.title}</span>,
    },
    {
      key: 'status',
      header: 'Durum',
      sortValue: (q) => QUESTION_STATUS[q.status].label,
      render: (q) => <Lozenge tone={QUESTION_STATUS[q.status].tone}>{QUESTION_STATUS[q.status].label}</Lozenge>,
    },
    {
      key: 'phase',
      header: 'Faz',
      hideOnSmall: true,
      sortValue: (q) => phaseName(q.phaseId),
      render: (q) => phaseName(q.phaseId),
    },
    ...(customerView
      ? []
      : [
          {
            key: 'asker',
            header: 'Soran',
            hideOnSmall: true,
            sortValue: (q: Question) => q.askedBy,
            render: (q: Question) => q.askedBy,
          } as Column<Question>,
        ]),
    {
      key: 'created',
      header: 'Soruldu',
      align: 'right',
      hideOnSmall: true,
      sortValue: (q) => q.createdAt,
      render: (q) => <RelativeTime value={q.createdAt} />,
    },
    {
      key: 'updated',
      header: 'Güncellenme',
      align: 'right',
      sortValue: (q) => q.updatedAt,
      render: (q) => <RelativeTime value={q.updatedAt} />,
    },
  ]

  const csvColumns: CsvColumn<Question>[] = [
    { header: 'No', value: (q) => q.key },
    { header: 'Soru', value: (q) => q.title },
    { header: 'Durum', value: (q) => QUESTION_STATUS[q.status].label },
    { header: 'Faz', value: (q) => phaseName(q.phaseId) },
    ...(customerView ? [] : [{ header: 'Soran', value: (q: Question) => q.askedBy }]),
    { header: 'Soruldu', value: (q) => q.createdAt },
    { header: 'Güncellenme', value: (q) => q.updatedAt },
  ]

  const views = [...PINNED, ...saved]
  const counts = (key: (q: Question) => string) => {
    const m: Record<string, number> = {}
    for (const q of all) m[key(q)] = (m[key(q)] ?? 0) + 1
    return m
  }
  const count = (m: Record<string, number>, k: string) => (http ? undefined : (m[k] ?? 0))
  const sc = counts((q) => q.status)
  const pc = counts((q) => q.phaseId ?? '')
  const ac = counts((q) => q.askedBy)

  const onSave = (state: FilterState) => {
    const v: SavedView = {
      id: `v-${Date.now()}`,
      label: `Görünüm ${saved.length + 1}`,
      state,
    }
    const next = [...saved, v]
    setSaved(next)
    setActiveView(v.id)
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(next))
    } catch {
      /* kalıcı depo yoksa oturumda kalır */
    }
  }

  return (
    <>
      <PageHeader meta={<PageGuideButton id="sorular" />} crumbs={[{ label: 'Sorular' }]} title="Sorular" description="Kararınızı bekleyen ve cevaplanmış sorular, son güncellenen üstte." />
      <FilterBar
        value={filter}
        onChange={(f) => {
          setActiveView(undefined)
          setFilter(f)
        }}
        searchLabel="Sorularda ara"
        projects={projects}
        sort={<SortMenu value={sort} onChange={setSort} options={QUESTION_SORT} />}
        facets={[
          {
            key: 'status',
            label: 'Durum',
            options: (Object.keys(QUESTION_STATUS) as Question['status'][]).map((v) => ({
              value: v,
              label: QUESTION_STATUS[v].label,
              count: count(sc, v),
            })),
          },
          {
            key: 'phase',
            label: 'Faz',
            onOpen: () => setPhaseMenu(true),
            options: phases.map((p) => ({
              value: p.id,
              label: phaseLabel(p),
              count: count(pc, p.id),
            })),
          },
          ...(customerView
            ? []
            : [
                {
                  key: 'asker',
                  label: 'Soran',
                  options: askers.map((a) => ({
                    value: a,
                    label: a,
                    count: count(ac, a),
                  })),
                },
              ]),
        ]}
        dateFilter
        advancedFields={[{ key: 'title', label: 'Başlık' }, { key: 'key', label: 'No' }, ...(customerView ? [] : [{ key: 'asker', label: 'Soran' }])]}
        views={views}
        activeViewId={activeView}
        onViewChange={(v) => {
          setActiveView(v.id)
          setFilter(v.state)
        }}
        onSaveView={onSave}
      />
      <div className="list-tools">
        <SavedViewsMenu list="sorular" />
        <CsvExportButton filename="sorular" columns={csvColumns} rows={rows} />
      </div>
      <DataTable
        caption="Sorular"
        columns={http ? onlySortable(columns, RECORD_SERVER_SORT) : columns}
        rows={rows}
        totalCount={http ? data.total : all.length}
        serverSort={http}
        loading={data.status === 'loading' && rows.length === 0}
        error={data.status === 'error' ? data.error : undefined}
        fetching={data.fetching}
        hasMore={data.hasMore}
        onLoadMore={data.loadMore}
        getRowId={(q) => q.id}
        sort={sort}
        onSortChange={setSort}
        pageSizeKey="sorular"
        highlightIds={fresh}
        onRowClick={(q) => navigate(`/sorular/${q.id}${search}`)}
        empty={<EmptyState title="Soru yok" description="Süzgeçleri gevşetin. Ajanlar karar gerektiren bir şey bulunca burada görünür." />}
      />
    </>
  )
}
