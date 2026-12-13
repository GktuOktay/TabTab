import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Button, Checkbox, ConfirmDialog, Lozenge, ProjectBadge, RelativeTime, Segmented, cx } from '../../ui'
import { usePreferences } from '../../app/preferences'
import { useActions } from '../../data'
import { useScope, useScopedTo } from '../../mocks/scope'
import { recommendedAnswer } from '../questions/answerInput'
import { buildQueue, QUEUE_KIND_LABEL, type QueueItem, type QueueKind } from './queueLib'
import type { PanoData } from './mocks'
import { useProjectRows } from './projectRows'
import { isTabConfirmed, markTabConfirmed } from './tabConfirm'
import { Bar, DoneButton, ProjectDot, Section } from './parts'

const PAGE = 8


export function DecisionQueue({ d, filter, onFilter, onReject }: { d: PanoData; filter: QueueKind | 'all'; onFilter: (k: QueueKind | 'all') => void; onReject: (a: { id: string; title: string }) => void }) {
  const nav = useNavigate()
  const { multi } = useScope()
  const { answerQuestion, answerTyped, decideApproval } = useActions()
  const [shown, setShown] = useState(PAGE)
  const all = useMemo(() => buildQueue({ questions: d.openQuestions, approvals: d.pendingApprovals, expectations: d.waiting, notifications: d.notifications }), [d])
  const tab = usePreferences((p) => p.tab)
  const setTab = usePreferences((p) => p.setTab)
  const listRef = useRef<HTMLUListElement>(null)
  const [note, setNote] = useState('')
  const [pending, setPending] = useState<{ q: NonNullable<QueueItem['question']>; next: string | null } | null>(null)
  const [never, setNever] = useState(false)
  const items = filter === 'all' ? all : all.filter((x) => x.kind === filter)
  // http: toplamlar sunucudan (kuyrukta her türden en eski 50 kayıt yüklenir); mock: kuyruk tamdır.
  const totalOf = (k: QueueKind): number => (d.totals ? { soru: d.totals.openQuestions, onay: d.totals.pendingApprovals, beklenen: d.totals.openExpectations }[k] : all.filter((x) => x.kind === k).length)
  const grand = totalOf('soru') + totalOf('onay') + totalOf('beklenen')
  const options: Array<{ value: QueueKind | 'all'; label: string }> = [{ value: 'all', label: `Hepsi ${grand}` }, ...(['soru', 'onay', 'beklenen'] as QueueKind[]).map((k) => ({ value: k, label: `${QUEUE_KIND_LABEL[k]} ${totalOf(k)}` }))]
  const truncated = !!d.totals && grand > all.length

  const visibleItems = items.slice(0, shown)
  // Cevaptan sonra kuyruk yeniden yüklenir ve onay penceresi kapanırken odağı tetikleyen satıra geri verir; tek rAF bu ikisinden
  // önce çalışıp kaybolabilir. Hedef saklanır ve her render'dan sonra (satır yerindeyken ve odak orada değilken) yeniden uygulanır.
  const wantFocus = useRef<{ id: string } | null>(null)
  const applyFocus = () => {
    const w = wantFocus.current
    if (!w) return
    const el = listRef.current?.querySelector<HTMLElement>(`[data-qid="${CSS.escape(w.id)}"]`)
    if (!el || document.querySelector('[role="dialog"]')) return
    el.focus()
    if (document.activeElement === el) wantFocus.current = null // bir kez yerleşti; kullanıcının sonraki odak hareketine karışma
  }
  useEffect(applyFocus)
  const focusRow = (id: string | null) => {
    if (!id) return
    const w = { id }
    wantFocus.current = w
    requestAnimationFrame(applyFocus)
    window.setTimeout(applyFocus, 100)
    window.setTimeout(() => { if (wantFocus.current === w) wantFocus.current = null }, 1500)
  }
  /** Tab / "Öneriyi seç": öneri tek seçimde şık, diğer türlerde önerilen değer (çoklu seçim, sıra, evet/hayır, sayı, tarih). */
  const answerRecommended = (q: NonNullable<QueueItem['question']>) => {
    const rec = recommendedAnswer(q)
    // Öneri yoksa hiçbir şey gönderilmez ("Hiçbiri" varsayılan cevap olmaz).
    if (!rec) return Promise.resolve({ ok: false as const, code: 'no_recommendation', reason: 'Öneri yok.', status: 0 })
    return 'typed' in rec ? answerTyped(q.id, { value: rec.typed }) : answerQuestion(q.id, { optionId: rec.optionId })
  }
  const sendAnswer = async (q: NonNullable<QueueItem['question']>, next: string | null) => {
    const r = await answerRecommended(q)
    setNote(r.ok ? `${q.key} önerilen şıkla cevaplandı.` : `${q.key} cevaplanamadı.`)
    focusRow(next)
  }
  /** Tab: odaktaki satırın öneriyi kabulü. Onay ve imza asla otomatik verilmez; yalnız pencere açılır. */
  const accept = (x: QueueItem, next: string | null): 'moved' | 'left' => {
    if (x.question) {
      const q = x.question
      if (q.status !== 'open') setNote(`${x.key} netleştirme bekliyor; Tab ile cevaplanmaz.`)
      else if (!recommendedAnswer(q)) setNote(`${x.key} için öneri yok.`)
      else if (tab.skipConfirm || isTabConfirmed()) void sendAnswer(q, next)
      else {
        setNever(false)
        setPending({ q, next })
        return 'left'
      }
    } else if (x.approval) {
      const a = x.approval
      if (a.type === 'imza' && a.specId) {
        nav(`${x.to}${x.to.includes('?') ? '&' : '?'}imzala=1`)
        return 'left'
      }
      setNote(`${x.key} Tab ile onaylanmaz; Enter ile açın.`)
    } else setNote(`${x.key} beklenen kayıt; Tab bir şey yapmaz.`)
    return 'moved'
  }
  const onRowKey = (e: KeyboardEvent<HTMLLIElement>, x: QueueItem, i: number) => {
    if (!tab.enabled || e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey) return
    const prev = visibleItems[i - 1]
    const next = visibleItems[i + 1]
    if (e.key === 'Enter') {
      e.preventDefault()
      nav(x.to)
    } else if (e.key === 'Tab' && e.shiftKey) {
      if (!prev) return
      e.preventDefault()
      focusRow(prev.id)
    } else if (e.key === 'Tab') {
      // Son satırda Tab odağı olağan akışa bırakır (tuzak yok).
      const r = accept(x, next?.id ?? null)
      if (r === 'moved' && next) {
        e.preventDefault()
        focusRow(next.id)
      } else if (r === 'left') e.preventDefault()
    }
  }

  const actions = (x: QueueItem) => {
    if (x.question) {
      const q = x.question
      return (
        <>
          <Button size="sm" variant="primary" aria-label={`${x.key} cevapla`} onClick={() => nav(x.to)}>Cevapla</Button>
          {recommendedAnswer(q) && <Button size="sm" aria-label={`${x.key} için öneriyi seç`} onClick={() => void answerRecommended(q)}>Öneriyi seç</Button>}
        </>
      )
    }
    if (x.approval) {
      const a = x.approval
      if (a.type === 'imza' && a.specId) return <Button size="sm" variant="primary" aria-label={`İmzala: ${x.key}`} onClick={() => nav(x.to)}>İmzala</Button>
      return (
        <>
          <Button size="sm" variant="primary" aria-label={`${a.title} onayla`} onClick={() => void decideApproval(a.id, 'approved')}>Onayla</Button>
          <Button size="sm" variant="danger" aria-label={`${a.title} reddet`} onClick={() => onReject({ id: a.id, title: a.title })}>Reddet</Button>
        </>
      )
    }
    return x.expectation ? (
      <>
        <DoneButton e={x.expectation} />
        <Button size="sm" variant="subtle" onClick={() => nav(x.to)}>Aç</Button>
      </>
    ) : null
  }

  return (
    <Section id="q-list" title="Sıradaki kararların" count={grand} tone="n">
      <div className="dash-q-h">
        <Segmented<QueueKind | 'all'> aria-label="Karar türü" value={filter} onChange={onFilter} options={options} />
      </div>
      {tab.enabled && items.length > 0 && <p className="dash-tabbar" id="q-tabhint"><kbd>⇥</kbd> öneriyi kabul et · <kbd>⇧⇥</kbd> geri · <kbd>↵</kbd> aç</p>}
      <span className="sr-only" role="status" aria-live="polite">{note}</span>
      {items.length === 0 ? <p className="subtle">Bekleyen karar yok.</p> : (
        <ul ref={listRef} className={cx('dash-list', tab.enabled && 'dash-tri')} aria-label="Sıradaki kararlar" aria-describedby={tab.enabled ? 'q-tabhint' : undefined}>
          {visibleItems.map((x, i) => (
            <li key={x.id} data-qid={x.id} tabIndex={tab.enabled ? 0 : undefined} onKeyDown={(e) => onRowKey(e, x, i)}>
              <div className="t">
                {multi && <ProjectDot projectId={x.projectId} />} <Link to={x.to}>{x.key} · {x.title}</Link>
                <div className="m">
                  <Lozenge tone={x.kind === 'soru' ? 'q' : x.kind === 'onay' ? 'warn' : 'def'}>{QUEUE_KIND_LABEL[x.kind]}</Lozenge> {x.urgency === 2 && <Lozenge tone="err">Acil</Lozenge>} {x.meta} · <RelativeTime value={x.createdAt} />
                </div>
              </div>
              <div className="dash-acts">{actions(x)}</div>
            </li>
          ))}
        </ul>
      )}
      {truncated && items.length <= shown && <p className="subtle small" role="note">Her türden en eski kayıtlar listelendi; kalanlar Sorular ve Onaylar sayfalarında.</p>}
      {items.length > shown && <div className="dash-more"><Button size="sm" variant="subtle" onClick={() => setShown(shown + PAGE)}>Daha fazla göster ({items.length - shown})</Button></div>}
      <ConfirmDialog
        open={!!pending}
        onClose={() => setPending(null)}
        title="Tab ile cevap gönderilecek"
        description={pending && (
          <>
            <p>{pending.q.key} önerilen {pending.q.kind && pending.q.kind !== 'single' ? 'cevapla' : 'şıkla'} cevaplanacak. Cevap geri alınamaz.</p>
            <Checkbox label="Bir daha sorma" checked={never} onChange={(e) => setNever(e.target.checked)} />
          </>
        )}
        confirmLabel="Cevapla"
        onConfirm={async () => {
          const p = pending
          setPending(null)
          if (!p) return
          markTabConfirmed()
          if (never) setTab({ skipConfirm: true })
          await sendAnswer(p.q, p.next)
        }}
      />
    </Section>
  )
}

export function ProjectList({ d }: { d: PanoData }) {
  const to = useScopedTo()
  const rows = useProjectRows(d)
  return (
    <Section id="h-list" title="Projeler" actions={<Link to={to('/projeler')}>Tümü</Link>}>
      {rows.length === 0 ? <p className="subtle">Kapsamda proje yok.</p> : (
        <ul className="dash-prj" aria-label="Projeler">
          {rows.map((r) => (
            <li key={r.project.id}>
              <div className="dash-prj-h">
                <ProjectBadge short={r.project.short} color={r.project.color} logo={r.project.logo} size="sm" />
                <Link to={`/projeler/${r.project.id}`}>{r.project.title}</Link>
                <span className="dash-prj-ph subtle">{r.phase ?? 'Aktif faz yok'}</span>
              </div>
              {r.cycle && (
                <div className="dash-prj-c">
                  <Bar value={r.cycle.pct} label={`${r.project.title} ${r.cycle.name} ilerlemesi`} />
                  <span className="subtle">{r.cycle.name}: {r.cycle.done}/{r.cycle.total} iş · %{r.cycle.pct}</span>
                </div>
              )}
              <div className="dash-prj-b">
                {r.needs === 0 ? <span className="subtle">Sizden bekleyen yok</span> : (
                  <span className="dash-prj-need">
                    {[
                      r.questions > 0 && <Link key="q" to={`/sorular?p=${r.project.id}`}>{r.questions} soru</Link>,
                      r.signatures > 0 && <Link key="s" to={`/onaylar?p=${r.project.id}`}>{r.signatures} imza</Link>,
                      r.approvals > 0 && <Link key="a" to={`/onaylar?p=${r.project.id}`}>{r.approvals} onay</Link>,
                    ].filter(Boolean).flatMap((x, i) => (i ? [', ', x] : [x]))}{' bekliyor'}
                  </span>
                )}
                {r.overdue > 0 && <Link className="dash-prj-bad" to={`/isler?p=${r.project.id}&qk=overdue`}>{r.overdue} geciken</Link>}
                {r.blocked > 0 && <Link className="dash-prj-bad" to={`/isler?p=${r.project.id}&f.status=blocked`}>{r.blocked} engelli</Link>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}
