import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'
import { Archive, X } from 'lucide-react'
import { ChatWithClaudeButton, RecordChatSection } from '../chatdock/RecordChat'
import { Button, DetailLayout, EmptyState, PageHeader, RelativeTime, Segmented, Select, Textarea } from '../../ui'
import { pushFlag } from '../../ui/flags'
import { useScopedTo } from '../../mocks/scope'
import { commitsOfIssue, isVisible, pullRequestsOfIssue } from '../../mocks/selectors'
import { useActions, useCustomerView, useGit, useIssue, useIssueChoices, useSubIssues } from '../../data'
import type { Issue, IssueRef, RelationType } from '@tabtab/domain'
import { IssueEditor } from './IssueEditor'
import { PenpotLinks } from '../penpot/PenpotLinks'
import { useCtxForProject } from './hooks'
import { KeyLine, PropertyPanel } from './panels'
import { PRIORITY_LABEL, moduleIdsOf, personOf, subCounts, type Ctx } from './model'
import { StateChip } from './pickers'
import { ClaimBadge } from '../work/ClaimBadge'
import { DATA_SOURCE } from '../../repo'
import { useIssueActivity } from '../../data/activity'
import './issues.css'
import { dyn, pc } from '../../ui/dyn'

const REL_LABEL: Record<RelationType, string> = { blocks: 'Engelliyor', blocked_by: 'Engellenen', relates: 'İlgili', duplicate: 'Kopya' }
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
  if (status === 'loading') return <p role="status" className="subtle">Yükleniyor…</p>
  if (!issue || issue.archived || !isVisible(issue, { customerView: customer })) {
    return (
      <>
        <PageHeader title="İş bulunamadı" />
        <EmptyState title="İş bulunamadı" description="Adres yanlış olabilir ya da iş arşivlenmiş olabilir." action={<Link className="btn" to={to('/isler')}>İşlere dön</Link>} />
      </>
    )
  }
  return <Detail issue={issue} customer={customer} />
}

function Detail({ issue, customer }: { issue: Issue; customer: boolean }) {
  const ctx = useCtxForProject(issue.projectId)
  const to = useScopedTo()
  const { updateIssue: update, archiveIssue: archive } = useActions()
  const [title, setTitle] = useState<string | null>(null)
  const parent = useIssue(issue.parentId ?? undefined).data
  const subsAll = useSubIssues(issue.id).filter((x) => !customer || x.visibility === 'customer')
  return (
    <DetailLayout
      header={{
        crumbs: [{ label: 'İşler', to: to('/isler') }, ...(parent ? [{ label: parent.key, to: `/isler/${parent.id}` }] : []), { label: issue.key }],
        title: <KeyLine issue={issue} ctx={ctx} />,
        meta: <>{issue.paused && <span className="loz warn">Duraklatıldı</span>}<ClaimBadge issueId={issue.id} link /></>,
        actions: !customer && (
          <>
            <ChatWithClaudeButton recordType="issue" recordId={issue.id} />
            <Button
              onClick={async () => {
                if (!(await archive(issue.id)).ok) return
                pushFlag({ channel: 'basari', title: `${issue.key} arşivlendi`, description: 'Silinmedi; arşivden geri alınabilir.' })
              }}
            >
              <Archive size={16} strokeWidth={1.75} aria-hidden="true" /> Arşivle
            </Button>
          </>
        ),
      }}
      actions={<PropertyPanel issue={issue} ctx={ctx} customer={customer} full />}
      links={!customer ? <IssueLinks issue={issue} /> : undefined}
      comments={!customer ? <Activity issue={issue} ctx={ctx} /> : undefined}
    >
      <input
        className="is-titleinput big"
        aria-label="Başlık"
        value={title ?? issue.title}
        readOnly={customer}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => {
          if (title !== null && title.trim()) update(issue.id, { title: title.trim() })
          setTitle(null)
        }}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
      <section className="is-sec" aria-label="Açıklama">
        <h2 className="is-h3">Açıklama</h2>
        <IssueEditor value={issue.description} readOnly={customer} onSave={(md) => update(issue.id, { description: md })} />
      </section>
      <SubIssues parent={issue} subs={subsAll} ctx={ctx} customer={customer} />
      {!customer && <Relations issue={issue} />}
      <PenpotLinks recordType="issue" recordId={issue.id} hidden={customer} />
      {!customer && <RecordChatSection recordType="issue" recordId={issue.id} />}
    </DetailLayout>
  )
}

function SubIssues({ parent, subs, ctx, customer }: { parent: Issue; subs: Issue[]; ctx: Ctx; customer: boolean }) {
  const { createIssue: create } = useActions()
  const [v, setV] = useState('')
  const [c0, c1] = subCounts(subs.map((s) => ({ ...s, parentId: parent.id }))).get(parent.id) ?? [0, 0]
  const add = () => {
    if (!v.trim()) return
    void create({ projectId: parent.projectId, title: v.trim(), parentId: parent.id, status: 'todo', moduleIds: moduleIdsOf(parent), cycleId: parent.cycleId, visibility: parent.visibility })
    setV('')
  }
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
      {!customer && (
        <form className="is-addsub" onSubmit={(e) => { e.preventDefault(); add() }}>
          <input aria-label="Alt iş başlığı" placeholder="Alt iş ekle…" value={v} onChange={(e) => setV(e.target.value)} />
          <Button size="sm" type="submit">Alt iş ekle</Button>
        </form>
      )}
    </section>
  )
}

function RelationRow({ rel, onRemove }: { rel: Issue['relations'][number]; onRemove: () => void }) {
  const t = useIssue(rel.issueId).data
  return (
    <li className="is-row">
      <span className="loz def">{REL_LABEL[rel.type]}</span>
      <span className="is-key">{t?.key}</span>
      <Link className="is-title" to={`/isler/${rel.issueId}`}>{t?.title ?? rel.issueId}</Link>
      <Button size="sm" variant="subtle" icon aria-label={`${t?.key ?? ''} ilişkisini kaldır`} onClick={onRemove}>
        <X size={14} strokeWidth={1.75} aria-hidden="true" />
      </Button>
    </li>
  )
}

function Relations({ issue }: { issue: Issue }) {
  const [armed, setArmed] = useState(false)
  const choices = useIssueChoices(issue.projectId, armed)
  const { addRelation: add, removeRelation: remove } = useActions()
  const [type, setType] = useState<RelationType>('blocks')
  const [target, setTarget] = useState('')
  const options = choices.filter((x) => x.id !== issue.id && !issue.relations.some((r) => r.issueId === x.id))
  return (
    <section className="is-sec" aria-label="İlişkiler">
      <h2 className="is-h3">İlişkiler</h2>
      {issue.relations.length === 0 && <p className="subtle">İlişki yok.</p>}
      <ul className="is-rows">
        {issue.relations.map((r) => (
          <RelationRow key={r.issueId} rel={r} onRemove={() => void remove(issue.id, r.issueId)} />
        ))}
      </ul>
      <div className="is-reladd">
        <Select aria-label="İlişki türü" value={type} onChange={(e) => setType(e.target.value as RelationType)} options={(Object.keys(REL_LABEL) as RelationType[]).map((k) => ({ value: k, label: REL_LABEL[k] }))} />
        <Select aria-label="Hedef iş" onFocus={() => setArmed(true)} onMouseDown={() => setArmed(true)} value={target} onChange={(e) => setTarget(e.target.value)} placeholder="İş seçin" options={options.map((o) => ({ value: o.id, label: `${o.key} · ${o.title}` }))} />
        <Button size="sm" disabled={!target} onClick={() => void add(issue.id, type, target).then((r) => r.ok && setTarget(''))}>İlişki ekle</Button>
      </div>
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
  const { addIssueComment: addComment } = useActions()
  const [f, setF] = useState<Filter>('all')
  const [text, setText] = useState('')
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
      <form onSubmit={(e) => { e.preventDefault(); if (!text.trim()) return; const t = text; setText(''); void addComment(issue.id, t).then((r) => { if (!r.ok) setText(t) }) }}>
        <Textarea label="Yorum yaz" value={text} onChange={(e) => setText(e.target.value)} rows={3} />
        <Button type="submit" variant="primary" size="sm" disabled={!text.trim()}>Yorum ekle</Button>
      </form>
    </div>
  )
}
