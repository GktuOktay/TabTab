import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { CircleHelp, FileText, Folder, Hash, Network, Pin, Scale, Search, SquareCheck, type LucideIcon } from 'lucide-react'
import { useAllProjects, useCustomerView } from '../../data'
import { unwrap } from '../../data/records'
import { DATA_SOURCE, repo, type SearchHitInfo, type SearchHitType } from '../../repo'
import { Button, cx, EmptyState, Input, Lozenge, PageHeader, RelativeTime, Select, Skeleton } from '../../ui'
import { Marked, stripMarks } from './marked'
import './search.css'

// Genel arama (`/ara?q=`): sunucu FTS5 araması; görünürlük ve proje kapsamı sunucuda uygulanır (müşteri görünümü sohbeti hiç görmez).
// Süzgeçler adres çubuğundadır (paylaşılabilir). Sonuçlar türe göre gruplanır; ↑↓ gezer, Enter açar.

export const PAGE_SIZE = 20

interface TypeDef {
  label: string
  plural: string
  icon: LucideIcon
  to: (h: SearchHitInfo) => string
}
export const TYPES: Record<SearchHitType, TypeDef> = {
  issue: { label: 'İş', plural: 'İşler', icon: SquareCheck, to: (h) => `/isler/${h.id}` },
  question: { label: 'Soru', plural: 'Sorular', icon: CircleHelp, to: (h) => `/sorular/${h.id}` },
  decision: { label: 'Karar', plural: 'Kararlar', icon: Scale, to: (h) => `/kararlar/${h.id}` },
  spec: { label: 'Spec', plural: 'Specler', icon: FileText, to: (h) => `/specler/${h.id}` },
  document: { label: 'Belge', plural: 'Belgeler', icon: FileText, to: (h) => `/belgeler/${h.id}` },
  diagram: { label: 'Diyagram', plural: 'Diyagramlar', icon: Network, to: (h) => `/mimari?d=${h.id}` },
  chat: { label: 'Mesaj', plural: 'Sohbet mesajları', icon: Hash, to: (h) => `/sohbet?c=${h.parentId ?? ''}` },
  pin: { label: 'İğne', plural: 'Diyagram iğneleri', icon: Pin, to: (h) => `/mimari?d=${h.parentId ?? h.id}` },
}
const TYPE_ORDER = Object.keys(TYPES) as SearchHitType[]
const isType = (s: string): s is SearchHitType => s in TYPES

export const STATUS_LABEL: Record<string, string> = {
  backlog: 'Backlog',
  todo: 'Yapılacak',
  doing: 'Sürüyor',
  review: 'İncelemede',
  done: 'Bitti',
  blocked: 'Engelli',
  canceled: 'İptal',
  open: 'Açık',
  answered: 'Cevaplandı',
  withdrawn: 'Geri çekildi',
  converted: 'Dönüştü',
  proposed: 'Önerildi',
  accepted: 'Kabul edildi',
  superseded: 'Geçersiz',
  draft: 'Taslak',
  awaiting_signature: 'İmza bekliyor',
  signed: 'İmzalandı',
  changes_requested: 'Değişiklik istendi',
  rejected: 'Reddedildi',
  published: 'Yayında',
}
const STATUS_OPTIONS = Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))
const DAY = /^\d{4}-\d{2}-\d{2}$/

function Hit({ h, active, onOpen, id }: { h: SearchHitInfo; active: boolean; onOpen: () => void; id: string }) {
  const t = TYPES[h.type]
  const Icon = t.icon
  const ref = useRef<HTMLAnchorElement>(null)
  useEffect(() => {
    if (active) ref.current?.scrollIntoView?.({ block: 'nearest' })
  }, [active])
  return (
    <Link ref={ref} id={id} role="option" aria-selected={active} tabIndex={-1} className={cx('sr-hit', active && 'act')} to={t.to(h)} onClick={onOpen} aria-label={`${t.label}: ${h.key} ${stripMarks(h.titleMarked)}`}>
      <Icon className="i sr-ico" size={16} strokeWidth={1.75} aria-hidden="true" />
      <span className="sr-body">
        <span className="sr-head">
          <span className="sr-key">{h.key}</span>
          {h.type !== 'chat' && (
            <span className="sr-title">
              <Marked text={h.titleMarked} />
            </span>
          )}
          {h.status && <Lozenge tone="def">{STATUS_LABEL[h.status] ?? h.status}</Lozenge>}
          <RelativeTime value={h.date} />
        </span>
        {h.type === 'chat' && <span className="sr-title sr-from">{stripMarks(h.title)}</span>}
        {h.snippet && (
          <span className="sr-snip">
            <Marked text={h.snippet} />
          </span>
        )}
      </span>
    </Link>
  )
}

export function SearchPage() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const customerView = useCustomerView()
  const projects = useAllProjects().data
  const q = (params.get('q') ?? '').trim()
  const types = useMemo(() => (params.get('type') ?? '').split(',').filter(isType), [params])
  const project = params.get('project') ?? ''
  const status = params.get('status') ?? ''
  const from = DAY.test(params.get('from') ?? '') ? params.get('from')! : ''
  const to = DAY.test(params.get('to') ?? '') ? params.get('to')! : ''
  const sort = params.get('sort') === 'recent' ? 'recent' : 'relevance'
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1)

  // Taslak metin adres çubuğundaki q'ya bağlıdır: q değişince (ör. palet, geri tuşu) taslak sıfırlanır.
  const [typed, setTyped] = useState<{ for: string; text: string }>({ for: q, text: q })
  const draft = typed.for === q ? typed.text : q
  const setDraft = (text: string) => setTyped({ for: q, text })
  const [act, setAct] = useState<{ items: unknown; i: number }>({ items: null, i: -1 })

  const set = (patch: Record<string, string | null>, keepPage = false) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    if (!keepPage) next.delete('page')
    setParams(next)
  }

  const enabled = q.length > 0 && DATA_SOURCE === 'http'
  const res = useQuery({
    queryKey: ['search', 'page', { q, types, project, status, from, to, sort, page, customerView }],
    enabled,
    placeholderData: keepPreviousData,
    retry: false,
    queryFn: () =>
      unwrap(
        repo.search.run({
          q,
          ...(types.length ? { type: types } : {}),
          ...(project ? { project: [project] } : {}),
          ...(status ? { status: [status] } : {}),
          ...(from ? { from } : {}),
          ...(to ? { to } : {}),
          sort,
          limit: PAGE_SIZE,
          offset: (page - 1) * PAGE_SIZE,
        }),
      ),
  })
  const items = useMemo(() => res.data?.items ?? [], [res.data])

  // Türe göre grup (sunucu sırası korunur: grup içinde de en ilgili önce).
  const groups = useMemo(() => TYPE_ORDER.map((t) => ({ type: t, rows: items.filter((h) => h.type === t) })).filter((g) => g.rows.length), [items])
  const flat = useMemo(() => groups.flatMap((g) => g.rows), [groups])
  // Seçili satır yalnız bu sonuç kümesi için geçerlidir; yeni sonuç gelince -1'e döner.
  const active = act.items === items ? act.i : -1
  const setActive = (f: (i: number) => number) => setAct({ items, i: f(active) })
  const idOf = (h: SearchHitInfo) => `sr-${h.type}-${h.id}`

  const total = res.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const counts = res.data?.counts ?? {}
  const sum = TYPE_ORDER.reduce((n, t) => n + (counts[t] ?? 0), 0)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const h = flat[active]
    if (h && q === draft.trim()) return void navigate(TYPES[h.type].to(h))
    set({ q: draft.trim() || null })
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    if ((e.target as HTMLElement).tagName === 'SELECT') return
    if (!flat.length) return
    e.preventDefault()
    setActive((i) => (e.key === 'ArrowDown' ? Math.min(i + 1, flat.length - 1) : Math.max(i - 1, 0)))
  }
  const hasFilter = types.length > 0 || !!project || !!status || !!from || !!to
  const clear = () => set({ type: null, project: null, status: null, from: null, to: null })
  const activeHit = flat[active]
  const err = res.error instanceof Error ? res.error.message : 'Sunucuya ulaşılamadı.'

  return (
    <div className="sr-page" onKeyDown={onKey}>
      <PageHeader title="Arama" description="İşler, sorular, kararlar, specler, belgeler, diyagramlar ve sohbet mesajlarında tam metin arama." />
      <form role="search" className="sr-form" onSubmit={submit} aria-label="Genel arama">
        <Input
          type="search"
          aria-label="Aranacak metin"
          placeholder="Ara…"
          autoComplete="off"
          autoFocus
          maxLength={200}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          icon={<Search className="i" size={16} strokeWidth={1.75} aria-hidden="true" />}
          role="combobox"
          aria-expanded={flat.length > 0}
          aria-controls="sr-list"
          aria-activedescendant={activeHit ? idOf(activeHit) : undefined}
          className="sr-q"
        />
        <Button type="submit" variant="primary">
          Ara
        </Button>
      </form>

      <div className="sr-filters" role="group" aria-label="Süzgeçler">
        <Select
          label="Proje"
          placeholder="Tüm projeler"
          value={project}
          onChange={(e) => set({ project: e.target.value || null })}
          options={projects.map((p) => ({ value: p.id, label: p.title }))}
        />
        <Select label="Durum" placeholder="Tüm durumlar" value={status} onChange={(e) => set({ status: e.target.value || null })} options={STATUS_OPTIONS} />
        <Input label="Başlangıç" type="date" value={from} max={to || undefined} onChange={(e) => set({ from: e.target.value || null })} />
        <Input label="Bitiş" type="date" value={to} min={from || undefined} onChange={(e) => set({ to: e.target.value || null })} />
        <Select
          label="Sıralama"
          value={sort}
          onChange={(e) => set({ sort: e.target.value === 'recent' ? 'recent' : null })}
          options={[
            { value: 'relevance', label: 'İlgi' },
            { value: 'recent', label: 'En yeni' },
          ]}
        />
        {hasFilter && (
          <Button variant="subtle" onClick={clear}>
            Süzgeçleri temizle
          </Button>
        )}
      </div>

      <div className="sr-types" role="group" aria-label="Tür">
        <button type="button" className={cx('sr-chip', types.length === 0 && 'on')} aria-pressed={types.length === 0} onClick={() => set({ type: null })}>
          Tümü <span className="sr-n">{enabled ? sum : 0}</span>
        </button>
        {TYPE_ORDER.filter((t) => !(customerView && t === 'chat')).map((t) => (
          <button key={t} type="button" className={cx('sr-chip', types.length === 1 && types[0] === t && 'on')} aria-pressed={types.length === 1 && types[0] === t} onClick={() => set({ type: t })}>
            {TYPES[t].plural} <span className="sr-n">{counts[t] ?? 0}</span>
          </button>
        ))}
      </div>

      <div className="sr-results" aria-live="polite" aria-busy={res.isFetching}>
        {DATA_SOURCE !== 'http' ? (
          <EmptyState icon={Folder} title="Arama sunucu modunda çalışır" description="Bu kurulum yerel örnek verilerle çalışıyor; tam metin arama için sunucuya bağlanın." />
        ) : !q ? (
          <EmptyState icon={Search} title="Aramak için yazın" description="Birden çok sözcük birlikte aranır; son sözcük önek olarak eşleşir. Türkçe harfler (ı, İ, ş, ğ…) aksansız da bulunur." />
        ) : res.isPending ? (
          <Skeleton lines={5} height={18} />
        ) : res.isError ? (
          <EmptyState
            icon={Search}
            title="Arama yapılamadı"
            description={err}
            action={
              <Button onClick={() => void res.refetch()}>Yeniden dene</Button>
            }
          />
        ) : flat.length === 0 ? (
          <EmptyState
            icon={Search}
            title={`“${q}” için sonuç yok`}
            description={hasFilter ? 'Süzgeçleri gevşetmeyi ya da başka sözcük denemeyi deneyin.' : 'Yazımı kontrol edin ya da daha kısa/başka bir sözcük deneyin.'}
            action={hasFilter ? <Button onClick={clear}>Süzgeçleri temizle</Button> : undefined}
          />
        ) : (
          <>
            <p className="sr-count small subtle" role="status">
              {total} sonuç{total > PAGE_SIZE ? ` · ${(page - 1) * PAGE_SIZE + 1}–${(page - 1) * PAGE_SIZE + flat.length}` : ''}
            </p>
            <div id="sr-list" role="listbox" aria-label="Arama sonuçları" className={cx('sr-list', res.isFetching && 'busy')}>
              {groups.map((g) => (
                <section key={g.type} className="sr-group" aria-label={`${TYPES[g.type].plural}, ${counts[g.type] ?? g.rows.length} sonuç`}>
                  <h2 className="sr-gh" role="presentation">
                    {TYPES[g.type].plural} <span className="sr-n">{counts[g.type] ?? g.rows.length}</span>
                  </h2>
                  {g.rows.map((h) => (
                    <Hit key={idOf(h)} id={idOf(h)} h={h} active={flat[active] === h} onOpen={() => undefined} />
                  ))}
                </section>
              ))}
            </div>
            {pages > 1 && (
              <nav className="sr-pager" aria-label="Sayfalar">
                <Button disabled={page <= 1} onClick={() => set({ page: page > 2 ? String(page - 1) : null }, true)}>
                  Önceki
                </Button>
                <span className="small" aria-current="page">
                  Sayfa {page} / {pages}
                </span>
                <Button disabled={page >= pages} onClick={() => set({ page: String(page + 1) }, true)}>
                  Sonraki
                </Button>
              </nav>
            )}
            <p className="sr-keys small subtlest" aria-hidden="true">
              <kbd>↑</kbd>
              <kbd>↓</kbd> gez · <kbd>↵</kbd> aç
            </p>
          </>
        )}
      </div>
    </div>
  )
}
