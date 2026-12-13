import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, TriangleAlert } from 'lucide-react'
import { Button } from './Button'
import { Checkbox, Segmented } from './Form'
import { EmptyState } from './EmptyState'
import { Skeleton } from './Skeleton'
import { cx } from './cx'
import { dyn, px } from './dyn'

export interface Column<T> {
  key: string
  header: string
  /** Hücre içeriği; verilmezse `row[key]` yazılır. */
  render?: (row: T) => ReactNode
  /** Verilirse sütun sıralanabilir. */
  sortValue?: (row: T) => string | number | undefined
  width?: number | string
  align?: 'left' | 'right'
  /** Dar ekranda gizle. */
  hideOnSmall?: boolean
}

export interface SortState {
  key: string
  dir: 'asc' | 'desc'
}

export interface DataTableProps<T> {
  columns: Column<T>[]
  rows: T[]
  getRowId: (row: T) => string
  /** Ekran okuyucu için tablo adı. */
  caption: string
  loading?: boolean
  /** Hata metni; verilirse tablo yerine hata satırı çıkar. */
  error?: string
  onRetry?: () => void
  /** Boş durum (F-0h); verilmezse genel boş durum. */
  empty?: ReactNode
  defaultSort?: SortState
  sort?: SortState | null
  onSortChange?: (s: SortState | null) => void
  pageSizes?: number[]
  /** Sayfa boyutunu localStorage'da hatırlamak için anahtar (F-0a). */
  pageSizeKey?: string
  /** Kontrollü sayfa (1'den). */
  page?: number
  onPageChange?: (p: number) => void
  selectable?: boolean
  selected?: string[]
  onSelectedChange?: (ids: string[]) => void
  /** Yeni gelen satırlar: sarı vurgu animasyonu. */
  highlightIds?: string[]
  /** Satır tıklaması / Enter. Verilirse satır odaklanabilir olur. */
  onRowClick?: (row: T) => void
  /** Süzgeç öncesi toplam; verilirse "n / toplam sonuç" yazılır. */
  totalCount?: number
  /** Sıralamayı sunucu yaptı (WP-18): satırlar gelen sırada gösterilir. */
  serverSort?: boolean
  /** Sunucuda daha fazla satır var: son sayfada "Sonraki" bunları ister. */
  hasMore?: boolean
  onLoadMore?: () => void
  /** Sunucu isteği sürüyor (süzgeç değişimi ya da daha fazla): tablo soluk gösterilir. */
  fetching?: boolean
}

const SKELETON_ROWS = 5
const ID_HEADERS = ['No', 'Anahtar', 'ID']
const ID_KEYS = ['k', 'key', 'id']

/** Kimlik sütunu (KYZ-S1 gibi): satır sonunda kırılmaz. */
function isIdCol<T>(c: Column<T>): boolean {
  return ID_HEADERS.includes(c.header) || ID_KEYS.includes(c.key)
}

function readSize(key: string | undefined, sizes: number[]): number {
  if (!key) return sizes[0]
  try {
    const n = Number(localStorage.getItem(`tabtab-sayfa-${key}`))
    return sizes.includes(n) ? n : sizes[0]
  } catch {
    return sizes[0]
  }
}

/** Sıralama, sayfalama, satır seçimi, yeni satır vurgusu, boş / yükleniyor / hata durumlu liste tablosu. */
export function DataTable<T>(props: DataTableProps<T>) {
  const { columns, rows, getRowId, caption, loading, error, onRetry, empty, pageSizes = [20, 50, 100], pageSizeKey, selectable, highlightIds = [], onRowClick, totalCount } = props
  const [innerSort, setInnerSort] = useState<SortState | null>(props.defaultSort ?? null)
  const sort = props.sort !== undefined ? props.sort : innerSort
  const [size, setSize] = useState(() => readSize(pageSizeKey, pageSizes))
  const [innerPage, setInnerPage] = useState(1)
  const page = props.page ?? innerPage
  const [innerSel, setInnerSel] = useState<string[]>([])
  const selected = props.selected ?? innerSel

  const sorted = useMemo(() => {
    const col = columns.find((c) => c.key === sort?.key)
    if (props.serverSort || !col?.sortValue || !sort) return rows
    const get = col.sortValue
    const sign = sort.dir === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => {
      const x = get(a)
      const y = get(b)
      // Bilinmeyen değer (undefined) her yönde sona gider: 0 gibi sıralanmaz.
      if (x === undefined || y === undefined) return x === y ? 0 : x === undefined ? 1 : -1
      const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'tr', { numeric: true })
      return r * sign
    })
  }, [rows, columns, sort, props.serverSort])

  const pages = Math.max(1, Math.ceil(sorted.length / size))
  const current = Math.min(page, pages)
  const setPage = (p: number) => (props.onPageChange ? props.onPageChange(p) : setInnerPage(p))
  const more = !!props.hasMore
  const visible = sorted.slice((current - 1) * size, current * size)

  const setSort = (s: SortState | null) => (props.onSortChange ? props.onSortChange(s) : setInnerSort(s))
  const toggleSort = (key: string) => {
    if (sort?.key !== key) setSort({ key, dir: 'asc' })
    else if (sort.dir === 'asc') setSort({ key, dir: 'desc' })
    else setSort(null)
  }
  const setSelected = (ids: string[]) => (props.onSelectedChange ? props.onSelectedChange(ids) : setInnerSel(ids))
  const visibleIds = visible.map(getRowId)
  const allOn = visibleIds.length > 0 && visibleIds.every((id) => selected.includes(id))
  const someOn = visibleIds.some((id) => selected.includes(id))

  const onRowKey = (e: KeyboardEvent, row: T) => {
    if (!onRowClick || e.target !== e.currentTarget) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onRowClick(row)
    }
  }
  const colSpan = columns.length + (selectable ? 1 : 0)

  return (
    <div aria-busy={props.fetching || undefined} className={props.fetching ? 'dt-busy' : undefined}>
      <div className="dt-wrap">
        <table className="dt">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {selectable && (
                <th className="u-width-36">
                  <Checkbox label={<span className="sr-only">Bu sayfadaki tümünü seç</span>} checked={allOn} indeterminate={!allOn && someOn} onChange={(e) => setSelected(e.target.checked ? [...new Set([...selected, ...visibleIds])] : selected.filter((id) => !visibleIds.includes(id)))} />
                </th>
              )}
              {columns.map((c) => {
                const active = sort?.key === c.key
                return (
                  <th key={c.key} scope="col" ref={dyn({ '--dv-w': px(c.width) })} className={cx('dv-w', c.align && `ta-${c.align}`, c.sortValue && 'sortable', c.hideOnSmall && 'hide-sm')} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : c.sortValue ? 'none' : undefined}>
                    {c.sortValue ? (
                      <button type="button" onClick={() => toggleSort(c.key)}>
                        {c.header}
                        {active && (sort.dir === 'asc' ? <ArrowUp size={12} strokeWidth={1.75} aria-hidden="true" /> : <ArrowDown size={12} strokeWidth={1.75} aria-hidden="true" />)}
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {loading &&
              Array.from({ length: SKELETON_ROWS }, (_, i) => (
                <tr key={`sk${i}`} aria-hidden="true">
                  {selectable && <td />}
                  {columns.map((c) => (
                    <td key={c.key} className={cx(c.hideOnSmall && 'hide-sm')}>
                      <Skeleton height={14} width={i % 2 ? '70%' : '90%'} />
                    </td>
                  ))}
                </tr>
              ))}
            {!loading && error && (
              <tr>
                <td colSpan={colSpan}>
                  <div className="empty" role="alert">
                    <TriangleAlert className="i ei" size={32} strokeWidth={1.75} aria-hidden="true" />
                    <b>Liste yüklenemedi</b>
                    <div className="small">{error}</div>
                    {onRetry && (
                      <Button onClick={onRetry} className="u-margin-top-8">
                        Yeniden dene
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            )}
            {!loading && !error && rows.length === 0 && (
              <tr>
                <td colSpan={colSpan}>{empty ?? <EmptyState title="Kayıt yok" description="Süzgeçleri gevşetin ya da yeni kayıt ekleyin." />}</td>
              </tr>
            )}
            {!loading &&
              !error &&
              visible.map((row) => {
                const id = getRowId(row)
                const on = selected.includes(id)
                return (
                  <tr
                    key={id}
                    className={cx(highlightIds.includes(id) && 'new', on && 'sel', onRowClick && 'clickable')}
                    tabIndex={onRowClick ? 0 : undefined}
                    aria-selected={selectable ? on : undefined}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    onKeyDown={(e) => onRowKey(e, row)}
                  >
                    {selectable && (
                      <td onClick={(e) => e.stopPropagation()}>
                        <Checkbox label={<span className="sr-only">Satırı seç</span>} checked={on} onChange={(e) => setSelected(e.target.checked ? [...selected, id] : selected.filter((x) => x !== id))} />
                      </td>
                    )}
                    {columns.map((c) => (
                      <td key={c.key} data-label={c.header || undefined} className={cx(c.align && `ta-${c.align}`, c.hideOnSmall && 'hide-sm', isIdCol(c) && 'dt-id')}>
                        {c.render ? c.render(row) : String((row as Record<string, unknown>)[c.key] ?? '')}
                      </td>
                    ))}
                  </tr>
                )
              })}
          </tbody>
        </table>
      </div>
      {!loading && !error && rows.length > 0 && (
        <div className="dt-foot">
          <span className="subtle small" aria-live="polite">
            {totalCount !== undefined ? `${rows.length} / ${totalCount} sonuç` : `${rows.length} sonuç`}
            {selected.length > 0 && ` · ${selected.length} seçili`}
          </span>
          <div className="row">
            <span className="subtle small">Sayfa başına</span>
            <Segmented
              aria-label="Sayfa başına satır"
              options={pageSizes.map((n) => ({ value: String(n), label: String(n) }))}
              value={String(size)}
              onChange={(v) => {
                const n = Number(v)
                setSize(n)
                setPage(1)
                if (pageSizeKey) {
                  try {
                    localStorage.setItem(`tabtab-sayfa-${pageSizeKey}`, String(n))
                  } catch {
                    /* depolama kapalı: boyut yalnız bu oturumda geçerli */
                  }
                }
              }}
            />
            <Button size="sm" variant="subtle" icon aria-label="Önceki sayfa" disabled={current <= 1} onClick={() => setPage(current - 1)}>
              <ChevronLeft size={14} strokeWidth={1.75} aria-hidden="true" />
            </Button>
            <span className="small">
              {current} / {pages}
              {more ? '+' : ''}
            </span>
            <Button
              size="sm"
              variant="subtle"
              icon
              aria-label="Sonraki sayfa"
              disabled={current >= pages && !more}
              onClick={() => {
                if (current >= pages && more) props.onLoadMore?.()
                setPage(current + 1)
              }}
            >
              <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
