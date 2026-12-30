import { ArchiveBanner } from '../dashboard/archiveGuard'
import { useArchivedGuard } from '../dashboard/archiveGuardState'
import { useMemo, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'
import { Button, DetailLayout, EmptyState, PageHeader, RelativeTime, Segmented, buttonClass, LoadingState, Input, Select } from '../../ui'
import { useScopedTo } from '../../mocks/scope'
import { commitsOfIssue, isVisible, pullRequestsOfIssue } from '../../mocks/selectors'
import { useActions, useCustomerView, useGit, useIssue, useSubIssues } from '../../data'
import type { Issue, IssueRef, RelationType } from '@tabtab/domain'
import { IssueEditor } from './IssueEditor'
import { PenpotLinks } from '../penpot/PenpotLinks'
import { useCtxForProject } from './hooks'
import { KeyLine, PropertyPanel } from './panels'
import { PRIORITY_LABEL, dep, personOf, subCounts, type Ctx } from './model'
import { StateChip } from './pickers'
import { ClaimBadge } from '../work/ClaimBadge'
import { DATA_SOURCE, repo, type Result } from '../../repo'
import { PROJECT_ARCHIVED_TEXT, RELATION_CYCLE_TEXT, RELATION_FORBIDDEN_TEXT, RULE_FALLBACK_TEXT } from '../../repo/messages'
import { useIssueActivity } from '../../data/activity'
import './issues.css'
import { dyn, pc } from '../../ui/dyn'

const REL_KEY = { blocked_by: 'blockedBy', blocks: 'blocks', relates: 'relates', duplicate: 'duplicate' } as const
const REL_TYPES = Object.keys(REL_KEY) as RelationType[]
const REL_LABEL = Object.fromEntries(REL_TYPES.map((t) => [t, dep(`issue.relations.type.${REL_KEY[t]}`)])) as Record<RelationType, string>
const REF_ROUTE: Record<IssueRef['kind'], string> = { spec: '/specler', question: '/sorular', decision: '/kararlar', delivery: '/teslimler', doc: '/belgeler' }
const REF_KIND: Record<IssueRef['kind'], string> = { spec: 'Spec', question: 'Soru', decision: 'Karar', delivery: 'Teslim', doc: 'Belge' }

const PR_STATE = { open: 'Açık', merged: 'Birleşti', closed: 'Kapandı' } as const
const CI_LABEL = { passed: 'Geçti', failed: 'Kaldı', running: 'Çalışıyor', none: 'Yok' } as const
const CI_TONE = { passed: 'done', failed: 'err', running: 'prog', none: 'def' } as const

/** Etkinlik cümlesi: "<kim> durumu Yapılacak → Devam ediyor yaptı". Alan adı hem mock (Türkçe) hem sunucu (İngilizce) biçiminde gelir. */
const FIELD_TR: Record<string, string> = {
  status: 'durumu', Durum: 'durumu', priority: 'önceliği', Öncelik: 'önceliği', assignee: 'atananı', Atanan: 'atananı', labels: 'etiketleri', Etiketler: 'etiketleri',
  cycleId: "cycle'ı", Cycle: "cycle'ı", moduleIds: 'modülleri', Modül: 'modülü', estimate: 'tahmini', Tahmin: 'tahmini', startDate: 'başlangıcı', Başlangıç: 'başlangıcı',
  due: 'bitişi', Bitiş: 'bitişi', title: 'başlığı', Başlık: 'başlığı', body: 'açıklamayı', Açıklama: 'açıklamayı', paused: 'duraklatmayı', Duraklat: 'duraklatmayı',
}

type Filter = 'all' | 'comments' | 'activity'
interface Entry {
  id: string
  at: string
  actor: string
  kind: 'comment' | 'activity'
  text: string
}

function timeline(issue: Issue): Entry[] {
  const acts: Entry[] = issue.activity
    .filter((a) => a.kind !== 'comment')
    .map((a) => ({
      id: a.id,
      at: a.at,
      actor: a.actor,
      kind: 'activity' as const,
      text:
        a.kind === 'created' ? 'işi oluşturdu'
        : a.kind === 'archived' ? 'işi arşivledi'
        : a.kind === 'relation' ? `ilişki ekledi: ${REL_LABEL[a.field as RelationType] ?? a.field} ${a.to ?? ''}`
        : `${FIELD_TR[a.field ?? ''] ?? `${a.field} alanını`} ${a.from ?? '—'} → ${a.to ?? '—'} yaptı`,
    }))
  const cs: Entry[] = issue.comments.map((c) => ({ id: c.id, at: c.at, actor: c.author, kind: 'comment', text: c.text }))
  return [...acts, ...cs].sort((a, b) => a.at.localeCompare(b.at))
}

export function IssueDetailPage() {
  const { id = '' } = useParams()
  // Adres hem iç id'yi hem okunur anahtarı (SRI-51) kabul eder.
  const { data: issue, status } = useIssue(id)
  const customer = useCustomerView()
  const to = useScopedTo()
  if (status === 'loading') return <LoadingState />
  if (status === 'error' && !issue) return <LoadError />
  if (!issue || issue.archived || !isVisible(issue, { customerView: customer })) {
    return (
      <>
        <PageHeader title="İş bulunamadı" />
        <EmptyState title="İş bulunamadı" description="Adres yanlış olabilir ya da iş arşivlenmiş olabilir." action={<Link className={buttonClass()} to={to('/isler')}>İşlere dön</Link>} />
      </>
    )
  }
  return <Detail issue={issue} customer={customer} />
}

/** Yalnız http modunda görülür (mock okuması hata vermez). */
function LoadError() {
  const qc = useQueryClient()
  return (
    <div role="alert">
      <EmptyState
        title={dep('issue.load.error')}
        action={<Button aria-label={dep('issue.load.retry.a11y')} onClick={() => void qc.refetchQueries({ type: 'active' })}>{dep('issue.load.retry')}</Button>}
      />
    </div>
  )
}

function Detail({ issue, customer }: { issue: Issue; customer: boolean }) {
  const guard = useArchivedGuard(issue.projectId)
  const ctx = useCtxForProject(issue.projectId)
  const to = useScopedTo()
  const parent = useIssue(issue.parentId ?? undefined).data
  const subsAll = useSubIssues(issue.id).filter((x) => !customer || x.visibility === 'customer')
  return (
    <>
    <ArchiveBanner projectId={issue.projectId} />
    <DetailLayout
      header={{
        crumbs: [{ label: 'İşler', to: to('/isler') }, ...(parent ? [{ label: parent.key, to: `/isler/${parent.id}` }] : []), { label: issue.key }],
        title: <KeyLine issue={issue} ctx={ctx} />,
        meta: <>{issue.paused && <span className="loz warn">Duraklatıldı</span>}<ClaimBadge issueId={issue.id} link /></>,
            }}
      actions={<PropertyPanel issue={issue} ctx={ctx} customer={customer} full />}
      links={!customer ? <IssueLinks issue={issue} /> : undefined}
      comments={!customer ? <Activity issue={issue} ctx={ctx} /> : undefined}
    >
      <h2 className="is-titleinput big">{issue.title}</h2>
      {!customer && <DependencyBand issue={issue} />}
      <section className="is-sec" aria-label="Açıklama">
        <h2 className="is-h3">Açıklama</h2>
        <IssueEditor value={issue.description} />
      </section>
      <SubIssues parent={issue} subs={subsAll} ctx={ctx} />
      {!customer && <TaskDetails task={issue.task} />}
      {!customer && <Relations issue={issue} readOnly={guard.archived} />}
      <PenpotLinks recordType="issue" recordId={issue.id} hidden={customer} readOnly={guard.archived} />
    </DetailLayout>
    </>
  )
}

function SubIssues({ parent, subs, ctx }: { parent: Issue; subs: Issue[]; ctx: Ctx }) {
  const [c0, c1] = subCounts(subs.map((s) => ({ ...s, parentId: parent.id }))).get(parent.id) ?? [0, 0]
  return (
    <section className="is-sec" aria-label="Alt işler">
      <h2 className="is-h3">
        Alt işler {c1 > 0 && <span className="subtle">{c0}/{c1} tamamlandı</span>}
      </h2>
      {c1 > 0 && <div className="is-bar" role="progressbar" aria-label="Alt iş ilerlemesi" aria-valuenow={Math.round((c0 / c1) * 100)} aria-valuemin={0} aria-valuemax={100}><i className="dv-w" ref={dyn({ '--dv-w': pc((c0 / c1) * 100) })} /></div>}
      <ul className="is-rows">
        {subs.map((s) => (
          <li key={s.id} className="is-row">
            <span className="is-key">{s.key}</span>
            <Link className="is-title" to={`/isler/${s.id}`}>{s.title}</Link>
            <span className="is-props"><StateChip ctx={ctx} issue={s} /></span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** spec-0043: açık bağımlılık uyarısı; `done` ve `canceled` işte yoktur. */
function DependencyBand({ issue }: { issue: Issue }) {
  const open = issue.openDependencies
  if (!open || (!open.keys.length && !open.hidden) || issue.status === 'done' || issue.status === 'canceled') return null
  const started = issue.status === 'doing' || issue.status === 'review'
  return (
    <div className="is-depband" role="status">
      <strong>{dep(started ? 'issue.dependency.band.started' : 'issue.dependency.band.notStarted')}</strong>
      {open.keys.length > 0 ? (
        <span>
          <span>{dep('issue.dependency.band.list', { keys: open.keys.join(', ') })}</span>
          {open.hidden > 0 && (
            <>
              {' '}
              <span aria-hidden="true">{dep('issue.dependency.band.hiddenCount', { count: open.hidden })}</span>
              <span className="sr-only">{dep('issue.dependency.band.hiddenCount.a11y', { count: open.hidden })}</span>
            </>
          )}
        </span>
      ) : (
        <span>{dep('issue.dependency.band.hiddenOnly', { count: open.hidden })}</span>
      )}
    </div>
  )
}

/** spec-0043: görev alanları salt okunur düz metindir; boş alan çizilmez. */
function TaskDetails({ task }: { task: Issue['task'] }) {
  const text = (label: string, value: string | undefined, hint?: string) =>
    value ? (
      <>
        <dt>{label}</dt>
        <dd>{value}</dd>
        {hint && <dd className="subtle small">{hint}</dd>}
      </>
    ) : null
  const list = (label: string, items: string[] | undefined) =>
    items?.length ? (
      <>
        <dt>{label}</dt>
        <dd>
          <ul>
            {items.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
        </dd>
      </>
    ) : null
  const rows = [
    text(dep('issue.task.code'), task?.taskCode),
    list(dep('issue.task.files'), task?.fileOwnership),
    list(dep('issue.task.skills'), task?.skillsRequired),
    task?.checklist?.length ? (
      <>
        <dt>{dep('issue.task.checklist')}</dt>
        {(['dor', 'dod'] as const).map((kind) => {
          const items = task.checklist!.filter((c) => c.kind === kind)
          if (!items.length) return null
          return (
            <dd key={kind}>
              <span className="subtle small">{dep(`issue.task.checklist.${kind}`)}</span>
              <ul>
                {items.map((c, i) => (
                  <li key={i}>
                    <span>{c.text}</span> <span className={`loz ${c.done ? 'done' : 'def'}`}>{dep(c.done ? 'issue.task.checklist.done' : 'issue.task.checklist.open')}</span>
                  </li>
                ))}
              </ul>
            </dd>
          )
        })}
      </>
    ) : null,
    text(dep('issue.task.verifyCmd'), task?.verifyCmd, dep('issue.task.verifyCmd.hint')),
    list(dep('issue.task.deliverables'), task?.deliverableRefs),
  ]
  return (
    <section className="is-sec" aria-label={dep('issue.task.title')}>
      <h2 className="is-h3">{dep('issue.task.title')}</h2>
      {rows.some(Boolean) ? (
        <dl className="is-task">
          {rows.map((r, i) => (
            <div key={i}>{r}</div>
          ))}
        </dl>
      ) : (
        <p className="subtle">{dep('issue.task.empty')}</p>
      )}
    </section>
  )
}

function RelationRow({ rel, busy, onRemove }: { rel: Issue['relations'][number]; busy: boolean; onRemove: ((key: string) => void) | undefined }) {
  const t = useIssue(rel.issueId).data
  const key = t?.key ?? rel.issueId
  return (
    <li className="is-row">
      <span className="loz def">{REL_LABEL[rel.type]}</span>
      <span className="is-key">{t?.key}</span>
      <Link className="is-title" to={`/isler/${rel.issueId}`}>{t?.title ?? rel.issueId}</Link>
      {onRemove && (
        <Button size="sm" variant="subtle" disabled={busy} aria-label={busy ? dep('issue.relations.remove.busy.a11y') : dep('issue.relations.remove.button.a11y', { type: REL_LABEL[rel.type], key })} onClick={() => onRemove(key)}>
          {dep(busy ? 'issue.relations.remove.busy' : 'issue.relations.remove.button')}
        </Button>
      )}
    </li>
  )
}

/** `Result` alt kod taşımaz: neden, kod ve `messageFor` metninden ayrılır. */
function relationError(r: Extract<Result<unknown>, { ok: false }>, fallback: 'addFailed' | 'removeFailed') {
  if (r.reason === PROJECT_ARCHIVED_TEXT) return dep('issue.relations.error.archived')
  if (r.status === 403 || r.reason === RELATION_FORBIDDEN_TEXT) return dep('issue.relations.error.forbidden')
  if (fallback === 'addFailed') {
    if (r.reason === RELATION_CYCLE_TEXT) return dep('issue.relations.error.cycle')
    if (r.code === 'rule_violation' && r.reason === RULE_FALLBACK_TEXT) return dep('issue.relations.error.exists')
    if (r.code === 'not_found') return dep('issue.relations.error.notFound')
  }
  return dep(`issue.relations.error.${fallback}`)
}

function Relations({ issue, readOnly }: { issue: Issue; readOnly: boolean }) {
  const { addRelation, removeRelation } = useActions()
  const [type, setType] = useState<RelationType>('blocked_by')
  const [target, setTarget] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [announce, setAnnounce] = useState('')
  const typeRef = useRef<HTMLDivElement>(null)

  const run = async (id: string, work: () => Promise<string | undefined>) => {
    setBusy(id)
    setError('')
    setAnnounce('')
    const failed = await work()
    if (failed) setError(failed)
    setBusy(null)
  }
  const add = (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    const key = target.trim().toUpperCase()
    if (!key) return setError(dep('issue.relations.error.emptyKey'))
    void run('add', async () => {
      const found = await repo.issues.get(key)
      if (!found.ok) return relationError(found, 'addFailed')
      if (found.data.id === issue.id) return dep('issue.relations.error.self')
      if (found.data.projectId !== issue.projectId) return dep('issue.relations.error.otherProject')
      const r = await addRelation(issue.id, type, found.data.id)
      if (!r.ok) return relationError(r, 'addFailed')
      setTarget('')
      setAnnounce(dep('issue.relations.add.announce', { key: found.data.key }))
    })
  }
  const remove = (targetId: string, key: string) =>
    void run(targetId, async () => {
      const r = await removeRelation(issue.id, targetId)
      if (!r.ok) return relationError(r, 'removeFailed')
      setAnnounce(dep('issue.relations.remove.announce', { key }))
      // Kaldırılan satırın düğmesiyle odak kaybolmasın.
      typeRef.current?.querySelector('select')?.focus()
    })

  return (
    <section className="is-sec" aria-label={dep('issue.relations.title')}>
      <h2 className="is-h3">{dep('issue.relations.title')}</h2>
      {issue.relations.length === 0 && <p className="subtle">{dep('issue.relations.empty')}</p>}
      <ul className="is-rows">
        {issue.relations.map((r) => (
          <RelationRow key={`${r.type}-${r.issueId}`} rel={r} busy={busy === r.issueId} onRemove={readOnly ? undefined : (key) => !busy && remove(r.issueId, key)} />
        ))}
      </ul>
      {!readOnly && (
        <form className="is-reladd" onSubmit={add} noValidate>
          <div ref={typeRef}>
            <Select label={dep('issue.relations.add.type')} help={dep(`issue.relations.typeHint.${REL_KEY[type]}`)} value={type} onChange={(e) => setType(e.target.value as RelationType)} options={REL_TYPES.map((t) => ({ value: t, label: REL_LABEL[t] }))} />
          </div>
          <Input label={dep('issue.relations.add.target')} aria-label={dep('issue.relations.add.target.a11y')} placeholder={dep('issue.relations.add.placeholder')} value={target} onChange={(e) => setTarget(e.target.value)} />
          <Button type="submit" disabled={busy === 'add'} aria-label={dep(busy === 'add' ? 'issue.relations.add.busy.a11y' : 'issue.relations.add.button.a11y')}>
            {dep(busy === 'add' ? 'issue.relations.add.busy' : 'issue.relations.add.button')}
          </Button>
        </form>
      )}
      {error && <p className="is-relerr" role="alert">{error}</p>}
      <p className="sr-only" aria-live="polite">{announce}</p>
    </section>
  )
}

/**
 * Sunucu modunda "Kod" bölümü (WP-11): işin CI durumu (son sha'nın kontrolleri), PR geri bağı (başlık, numara, durum, CI) ve commit'ler.
 * Boşsa çizilmez. CI, webhook ya da yoklamayla gelir; 20 sn'de bir tazelenir.
 */
function IssueGitSection({ issue }: { issue: Issue }) {
  const q = useQuery({ queryKey: ['issue-git', issue.id], queryFn: async () => { const { captureApi } = await import('../capture/captureApi'); const r = await captureApi().issueGit(issue.id); if (!r.ok) throw new Error(r.reason); return r.data }, refetchInterval: 20_000, retry: false })
  const g = q.data
  if (!g || (g.ci === 'none' && g.pulls.length === 0 && g.commits.length === 0)) return null
  return (
    <section className="is-code" aria-label="Kod">
      <h4>
        Kod <span className={`loz ${CI_TONE[g.ci]}`} data-testid="issue-ci">CI: {CI_LABEL[g.ci]}</span>
      </h4>
      <ul className="is-refs">
        {g.checks.map((c) => (
          <li key={c.name}>
            <span className="loz def">Kontrol</span> {c.url ? <a href={c.url} target="_blank" rel="noreferrer noopener">{c.name}</a> : c.name}{' '}
            <span className={`loz ${c.status !== 'completed' ? 'prog' : c.conclusion === 'success' || c.conclusion === 'neutral' || c.conclusion === 'skipped' ? 'done' : 'err'}`}>{c.status !== 'completed' ? 'Çalışıyor' : c.conclusion ?? ''}</span>
          </li>
        ))}
        {g.pulls.map((p) => (
          <li key={p.number}>
            <span className="loz def">PR</span> {p.url ? <a href={p.url} target="_blank" rel="noreferrer noopener">#{p.number} {p.untrusted.title.replace(/^(\[[A-Za-z]+-\d+\])+\s*/, '')}</a> : <>#{p.number} {p.untrusted.title}</>}{' '}
            <span className="loz def">{PR_STATE[p.state]}</span> <span className={`loz ${CI_TONE[p.ci]}`}>CI: {CI_LABEL[p.ci]}</span>
          </li>
        ))}
        {g.commits.map((c) => (
          <li key={c.sha}>
            <span className="loz def">Commit</span> <code>{c.sha.slice(0, 7)}</code> {c.untrusted.subject.replace(/^(\[[A-Za-z]+-\d+\])+\s*/, '')}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Bağlantılar: spec/soru/karar/teslim ve "Kod" alt bölümü (işin anahtarıyla bağlı PR ve commit'ler). Boşsa bölüm çizilmez. */
function IssueLinks({ issue }: { issue: Issue }) {
  const { pullRequests: prs, commits } = useGit()
  const mine = pullRequestsOfIssue(prs, issue.key)
  const mineCommits = commitsOfIssue(commits, issue.key)
  const http = DATA_SOURCE === 'http'
  if (issue.refs.length === 0 && mine.length === 0 && mineCommits.length === 0 && !http) return null
  return (
    <>
      {issue.refs.length > 0 && <RefList refs={issue.refs} />}
      {http && <IssueGitSection issue={issue} />}
      {(mine.length > 0 || mineCommits.length > 0) && (
        <section className="is-code" aria-label="Kod">
          <h4>Kod</h4>
          <ul className="is-refs">
            {mine.map((p) => (
              <li key={`${p.repoId}-${p.number}`}>
                <span className="loz def">PR</span>{' '}
                <a href={p.url} target="_blank" rel="noreferrer noopener">
                  #{p.number} {p.title.replace(/^(\[[A-Za-z]+-\d+\])+\s*/, '')}
                </a>{' '}
                <span className="loz def">{PR_STATE[p.state]}</span> <span className={`loz ${CI_TONE[p.ciStatus]}`}>CI: {CI_LABEL[p.ciStatus]}</span>
              </li>
            ))}
            {mineCommits.map((c) => (
              <li key={c.sha}>
                <span className="loz def">Commit</span> <code>{c.sha.slice(0, 7)}</code> {c.message.replace(/^(\[[A-Za-z]+-\d+\])+\s*/, '')}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

function RefList({ refs }: { refs: IssueRef[] }) {
  return (
    <ul className="is-refs">
      {refs.map((r) => (
        <li key={`${r.kind}-${r.id}`}>
          <span className="loz def">{REF_KIND[r.kind]}</span> <Link to={r.kind === 'delivery' ? REF_ROUTE.delivery : `${REF_ROUTE[r.kind]}/${r.id}`}>{r.label}</Link>
        </li>
      ))}
    </ul>
  )
}

const VIA_LABEL = { rest: '', mcp: 'MCP üzerinden', job: 'Zamanlı iş', cli: 'CLI üzerinden' } as const

/** Sunucu alan değerini okunur yazıya çevirir (durum adı, öncelik etiketi, kişi adı). */
function showValue(ctx: Ctx, field: string, v: string | null): string {
  if (v === null || v === '') return '—'
  if (field === 'status') return ctx.states.find((s) => s.slug === v)?.name ?? v
  if (field === 'priority') return PRIORITY_LABEL[v as keyof typeof PRIORITY_LABEL] ?? v
  if (field === 'assignee') return personOf(ctx, v).name
  return v
}

/** Birleşik akış (http): denetim günlüğü + yorumlar; kim, hangi kanaldan, alan farkları eski → yeni. */
export function FeedList({ issueId, ctx, filter }: { issueId: string; ctx: Ctx; filter: Filter }) {
  const feed = useIssueActivity(issueId)
  const rows = feed.items.filter((e) => filter === 'all' || (filter === 'comments' ? e.kind === 'comment' : e.kind !== 'comment'))
  return (
    <>
      <ol className="is-tl-feed">
        {rows.map((e) => (
          <li key={e.id} className={e.kind === 'comment' ? 'comment' : 'activity'} data-testid="activity-entry">
            <strong>{e.actor.name}</strong> {e.kind === 'comment' ? <span className="subtle">yorum yaptı</span> : <span>{e.summary}</span>}
            {VIA_LABEL[e.via] && <span className={`is-via ${e.via}`} data-testid="activity-via">{VIA_LABEL[e.via]}</span>} · <RelativeTime value={e.at} />
            {e.kind === 'comment' && <p className="is-comment">{e.text}</p>}
            {e.changes.length > 0 && (
              <ul className="is-diff">
                {e.changes.map((c) => (
                  <li key={c.field}>
                    <span className="subtle">{FIELD_TR[c.field] ?? c.field}</span> {c.field === 'body' ? 'güncellendi' : <><del>{showValue(ctx, c.field, c.from)}</del> → <ins>{showValue(ctx, c.field, c.to)}</ins></>}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
        {feed.status === 'loading' && <li className="subtle">Yükleniyor…</li>}
        {feed.status === 'error' && <li className="subtle" role="alert">Etkinlik okunamadı: {feed.error}</li>}
        {feed.status === 'ready' && rows.length === 0 && <li className="subtle">Kayıt yok.</li>}
      </ol>
      {feed.hasMore && <Button size="sm" variant="subtle" onClick={feed.loadMore}>Daha fazla ({feed.total - feed.items.length})</Button>}
    </>
  )
}

export function Activity({ issue, ctx }: { issue: Issue; ctx: Ctx }) {
  const [f, setF] = useState<Filter>('all')
  const http = DATA_SOURCE === 'http'
  const entries = useMemo(() => (http ? [] : timeline(issue).filter((e) => f === 'all' || (f === 'comments' ? e.kind === 'comment' : e.kind === 'activity'))), [http, issue, f])
  return (
    <div className="is-activity">
      <Segmented<Filter> aria-label="Etkinlik süzgeci" value={f} onChange={setF} options={[{ value: 'all', label: 'Tümü' }, { value: 'comments', label: 'Yorumlar' }, { value: 'activity', label: 'Geçmiş' }]} />
      {http ? (
        <FeedList issueId={issue.id} ctx={ctx} filter={f} />
      ) : (
        <ol className="is-tl-feed">
          {entries.map((e) => {
            const p = personOf(ctx, e.actor)
            return (
              <li key={e.id} className={e.kind}>
                <strong>{p.name}</strong>{' '}
                {e.kind === 'comment' ? <span className="subtle">yorum yaptı</span> : <span>{e.text}</span>} · <RelativeTime value={e.at} />
                {e.kind === 'comment' && <p className="is-comment">{e.text}</p>}
              </li>
            )
          })}
          {entries.length === 0 && <li className="subtle">Kayıt yok.</li>}
        </ol>
      )}
    </div>
  )
}
