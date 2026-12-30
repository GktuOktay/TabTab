import { useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { AUDIT_CSV_MAX, AUDIT_SEARCH_WINDOW } from '@tabtab/api-contract'
import { AUDIT_PAGE_SIZE, useAuditFacets, useAuditRows, useAuditVerify, type AuditParams } from '../../data'
import { dateBounds, csv } from '../../data/serverFilter'
import type { AuditEvent } from '@tabtab/domain'
import type { AcceptedLoss } from '../../repo/types'
import { Button, FilterBar, Lozenge, Skeleton, SortMenu, useUrlFilter, useUrlSort, type FacetDef, type FilterState } from '../../ui'
import type { SortOption, SortState } from '../../ui'
import { fullDate, timeOfDay } from '../../mocks/format'
import { A11Y, t, tf } from './copy'

/** Sunucu yalnız zamana göre sıralar (`sort=at:asc|desc`); başka sütun menüde yok. */
const AUDIT_SORT: SortOption[] = [{ key: 'at', label: 'Zaman' }]
const DEFAULT: SortState = { key: 'at', dir: 'desc' }
const MAX_Q = 100
const DEBOUNCE_MS = 300
const nf = new Intl.NumberFormat('tr-TR')
const RESULTS = [
  { value: 'ok', label: 'Başarılı' },
  { value: 'denied', label: 'Reddedildi' },
]
const CSV_FACETS = [
  { key: 'actor', noun: 'aktör' },
  { key: 'action', noun: 'eylem' },
] as const

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

/** Süzgeç durumu -> sunucu sorgusu. Arama kırpılır ve 100 karaktere kesilir; aktör/eylem listesi 20 ile sınırlıdır. */
function auditParams(filter: FilterState, q: string, sort: SortState): AuditParams {
  const results = (filter.facets.result ?? []).filter((r) => RESULTS.some((o) => o.value === r))
  return {
    actor: csv(filter.facets.actor?.slice(0, AUDIT_CSV_MAX)),
    action: csv(filter.facets.action?.slice(0, AUDIT_CSV_MAX)),
    result: results.length === 1 ? results[0] : undefined,
    q: q.trim().slice(0, MAX_Q) || undefined,
    ...dateBounds(filter),
    sort: `at:${sort.dir}`,
  }
}

/** Kabul edilmiş kayıp işaretleri: kapatılamaz; boşsa hiçbir şey çizilmez. Yalnız kanıtlı etkisizler (yinelenen kesintiler) tek satırda toplanır. */
function LossNotes({ losses }: { losses: AcceptedLoss[] }) {
  if (losses.length === 0) return null
  const quiet = losses.filter((l) => l.state === 'inactive' && !l.unproven)
  const folded = quiet.length > 1 ? quiet : []
  const latest = folded.reduce((a, l) => (l.at > a ? l.at : a), '')
  return (
    <ul className="dash-warn dash-losses" aria-label="Kabul edilmiş kayıp">
      {losses.filter((l) => !folded.includes(l)).map((l) => (
        <li key={`${l.fromSeq}-${l.toSeq}-${l.at}`}>
          {l.unproven && <><b>Kanıtsız</b>{' '}</>}
          {l.state === 'accepted'
            ? `Kabul edilmiş kayıp: ${fullDate(l.at)}, ${l.toSeq < l.fromSeq ? `#${l.fromSeq} ve sonrası, kayıt sayısı bilinmiyor` : `#${l.fromSeq}–#${l.toSeq}`}. Bunu siz yapmadıysanız inceleyin.`
            : `Tamamlanmamış ya da geride kalmış kabul: ${fullDate(l.at)} (etkisiz)`}
        </li>
      ))}
      {folded.length > 0 && <li>{`Tamamlanmamış ya da geride kalmış ${folded.length} kabul, sonuncusu ${fullDate(latest)} (etkisiz)`}</li>}
    </ul>
  )
}

function VerifyLine() {
  const v = useAuditVerify()
  return (
    <>
      <VerifyStatus v={v} />
      {(v.status === 'ok' || v.status === 'broken') && <LossNotes losses={v.losses} />}
    </>
  )
}

function VerifyStatus({ v }: { v: ReturnType<typeof useAuditVerify> }) {
  if (v.status === 'pending') return <p className="subtle" role="status">Zincir doğrulanıyor…</p>
  if (v.status === 'ok') return <p className="subtle" role="status">{`Zincir doğrulandı (${nf.format(v.checked)} kayıt).`}</p>
  if (v.status === 'broken') return <p className="dash-warn" role="alert">{`Zincir uyuşmazlığı: ${v.brokenAtSeq ? `#${v.brokenAtSeq} kaydında` : 'tespit edildi'}.`}</p>
  return (
    <p className="subtle" role="status">
      Doğrulama yapılamadı.{' '}
      <Button size="sm" variant="subtle" onClick={v.retry}>Doğrulamayı yeniden dene</Button>
    </p>
  )
}

const COLS: Array<{ key: string; header: string; small?: boolean }> = [
  { key: 'at', header: 'Zaman' },
  { key: 'actor', header: 'Aktör' },
  { key: 'action', header: 'Eylem' },
  { key: 'rec', header: 'Kayıt' },
  { key: 'summary', header: 'Özet', small: true },
  { key: 'result', header: 'Sonuç' },
]

const when = (iso: string) => `${fullDate(iso)} ${timeOfDay(iso)}`

/** Kuyruktan gelen satır (spec-0044): etiket ve ajanın beyan ettiği zaman; ekran okuyucu ayrı metni okur. */
function QueuedMark({ at }: { at: string }) {
  const claimed = when(at)
  return (
    <div>
      <Lozenge><span aria-hidden="true">{t('audit.queued.label')}</span></Lozenge>
      <span className="sr-only">{A11Y['audit.queued.label']}</span>
      <div className="subtle small" aria-hidden="true">{tf('audit.queued.claim', { when: claimed })}</div>
      <span className="sr-only">{A11Y['audit.queued.claim.a11y'].replace('{when}', claimed)}</span>
    </div>
  )
}

function Row({ e }: { e: AuditEvent }) {
  const summary = e.before !== null || e.after !== null ? `${e.summary} (${e.before ?? '—'} → ${e.after ?? '—'})` : e.summary
  return (
    <tr>
      <td data-label="Zaman">{when(e.at)}</td>
      <td data-label="Aktör">{e.actor}</td>
      <td data-label="Eylem">{e.queuedAt ? <div>{e.action}<QueuedMark at={e.queuedAt} /></div> : e.action}</td>
      <td data-label="Kayıt">{`${e.recordType} · ${e.recordId}`}</td>
      <td data-label="Özet" className="hide-sm">{summary}</td>
      <td data-label="Sonuç"><Lozenge tone={e.result === 'başarılı' ? 'done' : 'err'}>{e.result}</Lozenge></td>
    </tr>
  )
}

/** Ayarlar > Denetim: genel denetim kaydı (salt okunur; eklenir, değiştirilmez, silinmez). Süzgeç, arama ve sıra sunucuda; sayfalar "Daha fazla yükle" ile gelir. */
export function AuditTab() {
  const [filter, setFilterRaw] = useUrlFilter()
  const [sort, setSort] = useUrlSort({ ...DEFAULT }, AUDIT_SORT.map((o) => o.key))
  const [limitNote, setLimitNote] = useState<string | null>(null)
  const q = useDebounced(filter.q, DEBOUNCE_MS)
  const params = useMemo(() => auditParams(filter, q, sort), [filter, q, sort])
  const list = useAuditRows(params)
  const fac = useAuditFacets()

  // Seçim üst sınırı: aşan değişiklik uygulanmaz, gerekçe görünür kalır (sunucu 20'den fazlasını 422 ile reddeder).
  const setFilter = (next: FilterState) => {
    for (const f of CSV_FACETS) {
      if ((next.facets[f.key]?.length ?? 0) > AUDIT_CSV_MAX) {
        setLimitNote(`En çok ${AUDIT_CSV_MAX} ${f.noun} seçilebilir; yeni seçim eklenmedi.`)
        return
      }
    }
    setLimitNote(null)
    setFilterRaw(next)
  }
  const overUrl = CSV_FACETS.find((f) => (filter.facets[f.key]?.length ?? 0) > AUDIT_CSV_MAX)
  const note = limitNote ?? (overUrl ? `En çok ${AUDIT_CSV_MAX} ${overUrl.noun} aranır; fazlası yok sayıldı.` : null)

  const facets = useMemo<FacetDef[]>(() => {
    const opts = (all: string[], selected: string[] | undefined) => [...new Set([...all, ...(selected ?? [])])].map((value) => ({ value }))
    return [
      { key: 'actor', label: 'Aktör', options: opts(fac.actors, filter.facets.actor) },
      { key: 'action', label: 'Eylem', options: opts(fac.actions, filter.facets.action) },
      { key: 'result', label: 'Sonuç', options: RESULTS },
    ]
  }, [fac.actors, fac.actions, filter.facets.actor, filter.facets.action])

  const searching = Boolean(params.q)
  const tooLong = filter.q.trim().length > MAX_Q
  const { rows, total, status, stale, fetching, nextPageError } = list
  const initialLoading = status === 'loading'
  const failed = status === 'error' && !nextPageError
  const empty = status === 'ready' && !stale && !fetching && rows.length === 0 && total === 0
  const switching = stale && fetching
  const asc = sort.dir === 'asc'

  return (
    <>
      <p className="subtle">Her CEO ve ajan eylemi burada kayıtlıdır; kayıtlar yalnız eklenir, değiştirilemez ve silinemez.</p>
      <VerifyLine />
      <FilterBar value={filter} onChange={setFilter} facets={facets} dateFilter searchLabel="Denetim kaydında ara" sort={<SortMenu value={sort} onChange={setSort} options={AUDIT_SORT} />} />
      {note && <p className="dash-warn small" role="status">{note}</p>}
      {fac.failed && <p className="subtle small">Aktör ve eylem seçenekleri okunamadı; liste etkilenmez.</p>}
      {tooLong && <p className="subtle small" role="status">Arama en çok {MAX_Q} karakterdir; ilk {MAX_Q} karakter aranıyor.</p>}
      {searching && <p className="subtle small">{`Arama yalnız son ${nf.format(AUDIT_SEARCH_WINDOW)} denetim satırında yapılır.`}</p>}

      <div className="u-margin-top-8">
        {initialLoading && (
          <div role="status" aria-label="Denetim kaydı yükleniyor">
            <span className="sr-only">Denetim kaydı yükleniyor…</span>
            {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} height={14} width={i % 2 ? '70%' : '90%'} />)}
          </div>
        )}
        {failed && (
          <div role="alert" className="empty">
            <b>Denetim kaydı okunamadı.</b>
            <div>
              <Button onClick={list.retry} className="u-margin-top-8">Yeniden dene</Button>
            </div>
          </div>
        )}
        {empty && <p className="subtle u-padding-16">Kayıt yok.</p>}
        {switching && <p className="subtle small" role="status">Süzgeç uygulanıyor…</p>}
        {rows.length > 0 && (
          <div aria-busy={fetching || undefined} className={fetching ? 'dt-busy' : undefined}>
            <div className="dt-wrap">
              <table className="dt">
                <caption className="sr-only">Denetim kaydı</caption>
                <thead>
                  <tr>
                    {COLS.map((c) =>
                      c.key === 'at' ? (
                        <th key={c.key} scope="col" className="sortable" aria-sort={asc ? 'ascending' : 'descending'}>
                          <button type="button" onClick={() => setSort({ key: 'at', dir: asc ? 'desc' : 'asc' })}>
                            {c.header}
                            {asc ? <ArrowUp size={12} strokeWidth={1.75} aria-hidden="true" /> : <ArrowDown size={12} strokeWidth={1.75} aria-hidden="true" />}
                          </button>
                        </th>
                      ) : (
                        <th key={c.key} scope="col" className={c.small ? 'hide-sm' : undefined}>{c.header}</th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((e) => <Row key={e.id} e={e} />)}
                </tbody>
              </table>
            </div>
            <div className="dt-foot">
              <span className="subtle small" aria-live="polite">{`${nf.format(rows.length)} / ${nf.format(total)} kayıt`}</span>
            </div>
          </div>
        )}
        {nextPageError && (
          <div role="alert" className="u-margin-top-8">
            <span>Sonraki kayıtlar yüklenemedi. </span>
            <Button size="sm" onClick={list.retry}>Yeniden dene</Button>
          </div>
        )}
        {list.hasMore && !nextPageError && rows.length > 0 && (
          <div className="u-margin-top-8">
            <Button onClick={list.loadMore} disabled={fetching}>{fetching && !stale ? 'Yükleniyor…' : 'Daha fazla yükle'}</Button>
            <span className="subtle small"> {`Her seferinde en çok ${AUDIT_PAGE_SIZE} kayıt.`}</span>
          </div>
        )}
      </div>
    </>
  )
}
