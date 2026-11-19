import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { CheckCheck } from 'lucide-react'
import { useActions, useCustomerView, useSpecs } from '../../data'
import { useScope, useScopedRecords, useScopedTo } from '../../mocks/scope'
import type { Approval, ApprovalType } from '@tabtab/domain'
import { ChatWithClaudeButton } from '../chatdock/RecordChat'
import { applyFilter, Button, Card, ConfirmDialog, EmptyState, FilterBar, Lozenge, PageHeader, ProjectBadge, RelativeTime, Segmented, sortRows, SortMenu, useUrlFilter, useUrlSort, type FilterSpec } from '../../ui'
import { APPROVAL_SORT, approvalAccessors, sortKeys } from './scoped'
import { ReasonModal, SignModal } from './parts'
import './specs.css'

const TYPE_LABEL: Record<ApprovalType, string> = { imza: 'İmza', push: 'Push', deploy: 'Dağıtım', silme: 'Silme' }
const TYPE_TONE: Record<ApprovalType, 'warn' | 'prog' | 'q' | 'err'> = { imza: 'warn', push: 'prog', deploy: 'q', silme: 'err' }

const FILTER: FilterSpec<Approval> = {
  search: (a) => `${a.key} ${a.title} ${a.action} ${a.requestedBy}`,
  facets: { project: (a) => a.projectId },
  date: (a) => a.createdAt,
}

type TypeFilter = 'all' | ApprovalType
type Mode = 'pending' | 'decided'

export function ApprovalsPage() {
  const approvals = useScopedRecords('approvals')
  const { projects, multi } = useScope()
  const to = useScopedTo()
  const [filter, setFilter] = useUrlFilter()
  const [sort, setSort] = useUrlSort(undefined, sortKeys(APPROVAL_SORT))
  const specs = useSpecs().data
  const customerView = useCustomerView()
  const { decideApproval } = useActions()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [errFor, setErrFor] = useState<{ id: string; reason: string } | null>(null)
  /** Karar; zarf onayları passkey ister: bekleme ve hata (iptal, geçersiz imza) kartta gösterilir. */
  const decide = async (id: string, d: 'approved' | 'rejected', note?: string) => {
    setBusyId(id)
    setErrFor(null)
    const r = await decideApproval(id, d, note)
    setBusyId(null)
    if (!r.ok) setErrFor({ id, reason: r.reason })
  }
  const [mode, setMode] = useState<Mode>('pending')
  const [type, setType] = useState<TypeFilter>('all')
  const [signFor, setSignFor] = useState<string | null>(null)
  const [rejectFor, setRejectFor] = useState<Approval | null>(null)
  const [deleteFor, setDeleteFor] = useState<Approval | null>(null)

  const pending = approvals.filter((a) => a.status === 'pending')
  const rows = useMemo(
    () =>
      sortRows(
        applyFilter(
          approvals.filter((a) => (mode === 'pending' ? a.status === 'pending' : a.status !== 'pending')).filter((a) => type === 'all' || a.type === type),
          filter,
          FILTER,
        ),
        sort,
        approvalAccessors,
      ),
    [approvals, mode, type, filter, sort],
  )
  const signSpec = specs.find((s) => s.id === signFor)

  if (customerView) {
    return (
      <>
        <PageHeader title="Onaylar" />
        <EmptyState title="Onaylar müşteri görünümünde gizli" description="Müşteri görünümünü kapatın." />
      </>
    )
  }

  const approve = (a: Approval) => {
    if (a.type === 'imza' && a.specId) setSignFor(a.specId)
    else if (a.type === 'silme') setDeleteFor(a)
    else void decide(a.id, 'approved')
  }

  return (
    <>
      <PageHeader title="Onaylar" description="Kapsamdaki projelerde sizi bekleyen imza, push, dağıtım ve silme istekleri. Her onay yalnız kendi eylemi içindir." />
      <div className="u-display-flex_gap-12_flex-wrap-wrap_align-items-center">
        <Segmented<Mode>
          aria-label="Durum"
          value={mode}
          onChange={setMode}
          options={[{ value: 'pending', label: `Bekleyen (${pending.length})` }, { value: 'decided', label: 'Karara bağlanan' }]}
        />
        <Segmented<TypeFilter>
          aria-label="Tür"
          value={type}
          onChange={setType}
          options={[{ value: 'all', label: 'Tümü' }, ...(Object.keys(TYPE_LABEL) as ApprovalType[]).map((t) => ({ value: t, label: TYPE_LABEL[t] }))]}
        />
      </div>
      <div className="u-margin-top-12">
        <FilterBar value={filter} onChange={setFilter} searchLabel="Onay ara" dateFilter projects={projects} sort={<SortMenu value={sort} onChange={setSort} options={APPROVAL_SORT} />} />
      </div>
      <ul className="ap-list u-list-style-none_padding-0" aria-label="Onay istekleri">
        {rows.length === 0 && (
          <li>
            <EmptyState icon={CheckCheck} title={mode === 'pending' ? 'Bekleyen onay yok' : 'Karara bağlanan onay yok'} description={mode === 'pending' ? 'Ajanlar izin istediğinde burada görünür.' : undefined} />
          </li>
        )}
        {rows.map((a) => {
          const p = projects.find((x) => x.id === a.projectId)
          return (
            <li key={a.id}>
              <Card className="ap-card">
                <div className="ap-top">
                  <Lozenge tone={TYPE_TONE[a.type]}>{TYPE_LABEL[a.type]}</Lozenge>
                  <h2>{a.title}</h2>
                  {a.status !== 'pending' && <Lozenge tone={a.status === 'approved' ? 'done' : 'err'}>{a.status === 'approved' ? 'Onaylandı' : 'Reddedildi'}</Lozenge>}
                  <ChatWithClaudeButton size="sm" recordType="approval" recordId={a.id} />
                </div>
                <div className="ap-meta">
                  {p && (multi ? <ProjectBadge short={p.short} color={p.color} size="sm" name={p.title} /> : null)}
                  <span>{a.key}</span>
                  <span>İsteyen: {a.requestedBy}</span>
                  <span>İstendi <RelativeTime value={a.createdAt} /></span>
                  <span>{a.reversible ? 'Geri alınabilir' : 'Geri alınamaz'}</span>
                </div>
                <div><b>Ne yapılacak:</b> {a.action}</div>
                <div className="subtle"><b>Etki:</b> {a.impact}</div>
                {a.evidence.length > 0 && (
                  <ul className="ap-ev" aria-label="Kanıtlar">
                    {a.evidence.map((e) => <li key={e}>{e}</li>)}
                  </ul>
                )}
                {a.specId && <div className="small"><Link to={to(`/specler/${a.specId}`)}>Spec'i oku</Link></div>}
                {errFor?.id === a.id && <div className="sp-banner warn" role="alert"><span>{errFor.reason}</span></div>}
                {busyId === a.id && <p className="sp-note" role="status">Passkey doğrulaması bekleniyor…</p>}
                {a.status === 'pending' ? (
                  <div className="ap-acts">
                    <Button disabled={busyId === a.id} onClick={() => setRejectFor(a)} aria-label={`Reddet: ${a.title}`}>Reddet</Button>
                    <Button disabled={busyId === a.id} variant={a.type === 'imza' ? 'warn' : a.type === 'silme' ? 'danger' : 'primary'} onClick={() => approve(a)} aria-label={`${a.type === 'imza' ? 'İmzala' : 'Onayla'}: ${a.title}`}>
                      {a.type === 'imza' ? 'İmzala' : 'Onayla'}
                    </Button>
                  </div>
                ) : (
                  <div className="ap-decided">{a.decision && <><RelativeTime value={a.decision.at} />{a.decision.note ? ` · Not: ${a.decision.note}` : ''}</>}</div>
                )}
              </Card>
            </li>
          )
        })}
      </ul>
      {signSpec && <SignModal spec={signSpec} open onClose={() => setSignFor(null)} />}
      <ReasonModal
        open={!!rejectFor}
        onClose={() => setRejectFor(null)}
        title={rejectFor ? `Reddet: ${rejectFor.title}` : 'Reddet'}
        label="Not (gerekçe)"
        help={rejectFor?.type === 'imza' ? 'Spec "Değişiklik istendi" durumuna döner; ajan bu notla yeni sürüm hazırlar. Kalıcı ret spec sayfasındadır.' : 'Ajan bu notu görür.'}
        confirmLabel="Reddet"
        tone="danger"
        onSubmit={(note) => {
          if (!rejectFor) return
          // İmza onayında ret kalıcı değildir: store spec'i "Değişiklik istendi"ye alır (kalıcı ret spec sayfasındaki ayrı eylem).
          void decide(rejectFor.id, 'rejected', note)
        }}
      />
      <ConfirmDialog
        open={!!deleteFor}
        onClose={() => setDeleteFor(null)}
        title="Kalıcı silmeyi onayla"
        description={deleteFor ? `${deleteFor.action}. ${deleteFor.reversible ? '' : 'Bu işlem geri alınamaz.'}` : ''}
        confirmLabel="Silmeyi onayla"
        tone="danger"
        typeToConfirm="SİL"
        onConfirm={() => {
          if (deleteFor) void decide(deleteFor.id, 'approved', 'Silme onaylandı.')
          setDeleteFor(null)
        }}
      />
    </>
  )
}
