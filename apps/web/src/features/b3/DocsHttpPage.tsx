import { ArchiveBanner } from '../dashboard/archiveGuard'
import { useArchivedGuard } from '../dashboard/archiveGuardState'
import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { FileText } from 'lucide-react'
import { useCustomerView, useRawProjects } from '../../data'
import { useScope, useScopeSettled } from '../../mocks/scope'
import type { DiffLine, DocFull, DocSummary, ProposalInfo, VersionInfo } from '../../repo'
import { Button, EmptyState, Lozenge, PageHeader, RelativeTime, Select, Skeleton, Tabs } from '../../ui'
import { MarkdownView } from './MarkdownView'
import { useGlossaryTerms } from '../glossary/useGlossaryTerms'
import type { WikiTarget } from './wiki'
import { useDoc, useDocActions, useDocBacklinks, useDocDiff, useDocLinks, useDocPage, useDocProposals, useDocVersions } from './hooks'
import './b3.css'
import { PageGuideButton } from '../tour/PageGuideButton'

// Belgeler (http modu, salt okunur): liste, süzülmüş markdown görünümü (mermaid/dot, [[bağ]]), sürüm geçmişi + fark, geri bağlantılar.
// İnsan belge oluşturmaz/düzenlemez; yalnız ajan değişiklik önerilerini kabul/ret eder (CEO). Belgeyi ajanlar MCP ile yazar.
// Ham HTML hiçbir yerde yorumlanmaz; öneri metni ve sürüm farkı düz metindir.

const KIND_LABEL: Record<DocSummary['kind'], string> = { belge: 'Belge', mimari: 'Mimari', adr: 'ADR', plan: 'Plan', rapor: 'Rapor', diger: 'Diğer', musteri_plani: 'Müşteri planı', teknik_plan: 'Teknik plan' }

export function DiffView({ lines }: { lines: DiffLine[] }) {
  return (
    <div className="b3-diff" role="group" aria-label="Sürüm farkı">
      {lines.map((l, i) => (
        <div key={i} className={l.op === 'eq' ? undefined : l.op}>
          {l.op === 'add' ? '+ ' : l.op === 'del' ? '- ' : '  '}
          {l.text}
        </div>
      ))}
    </div>
  )
}

export function ProposalList({ items, canDecide, onDecide, busy }: { items: ProposalInfo[]; canDecide: boolean; onDecide: (id: string, d: 'accept' | 'reject') => void; busy: boolean }) {
  const pending = items.filter((p) => p.status === 'pending')
  if (!pending.length) return <p className="small">Bekleyen öneri yok.</p>
  return (
    <div>
      {pending.map((p) => (
        <div key={p.id} className="b3-prop">
          <div className="b3-row">
            <b>{p.by}</b>
            <Lozenge tone={p.source === 'repo' ? 'warn' : 'prog'}>{p.source === 'repo' ? 'Repo çakışması' : 'Ajan önerisi'}</Lozenge>
            {p.stale && <Lozenge tone="err">Eskimiş</Lozenge>}
            <RelativeTime value={p.at} />
          </div>
          {p.summary && <p>{p.summary}</p>}
          <pre className="b3-body" aria-label="Önerilen metin">{p.body}</pre>
          {canDecide && (
            <div className="b3-row">
              <Button variant="primary" size="sm" disabled={busy || p.stale} onClick={() => onDecide(p.id, 'accept')}>Kabul et (yeni sürüm)</Button>
              <Button size="sm" variant="danger" disabled={busy} onClick={() => onDecide(p.id, 'reject')}>Reddet</Button>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

export function VersionPicker({ versions, from, to, setFrom, setTo }: { versions: VersionInfo[]; from: number | null; to: number | null; setFrom: (n: number) => void; setTo: (n: number) => void }) {
  return (
    <div className="b3-row">
      <Select label="Önce" value={from ?? ''} onChange={(e) => setFrom(Number(e.target.value))} aria-label="Karşılaştırılacak eski sürüm" options={versions.map((v) => ({ value: String(v.n), label: `v${v.n}` }))} />
      <Select label="Sonra" value={to ?? ''} onChange={(e) => setTo(Number(e.target.value))} aria-label="Karşılaştırılacak yeni sürüm" options={versions.map((v) => ({ value: String(v.n), label: `v${v.n}` }))} />
    </div>
  )
}

function DocDetail({ doc, customer }: { doc: DocFull; customer: boolean }) {
  const guard = useArchivedGuard(doc.projectId)
  const [tab, setTab] = useState('metin')
  const glossary = useGlossaryTerms(doc.projectId, !customer).terms
  const [msg, setMsg] = useState('')
  // [[bağ]] çözümü yalnız sunucunun kararı (`target` anahtarıyla); yüklenirken ve hatada hedef yok: bağlar düz metin kalır.
  const links = useDocLinks(doc.id, doc.versionN)
  const targets = useMemo<WikiTarget[]>(() => (links.data ?? []).map((l) => ({ kind: l.kind, id: l.id, key: l.key, title: l.title, target: l.target })), [links.data])
  const versions = useDocVersions(doc.id)
  const proposals = useDocProposals(doc.id)
  const backlinks = useDocBacklinks(doc.id)
  const actions = useDocActions()
  const vs = versions.data ?? []
  const [fromSel, setFrom] = useState<number | null>(null)
  const [toSel, setTo] = useState<number | null>(null)
  const to = toSel ?? vs[0]?.n ?? null
  const from = fromSel ?? (to !== null ? Math.max(1, to - 1) : null)
  const diff = useDocDiff(doc.id, from, to)

  const markdown = doc.format === 'markdown'
  return (
    <section aria-label={doc.title}>
      <ArchiveBanner projectId={doc.projectId} />
      <div className="b3-row">
        <h2 className="u-margin-bottom-0">{doc.title}</h2>
        <Lozenge>{doc.key}</Lozenge>
        <Lozenge tone={doc.status === 'published' ? 'done' : 'def'}>{doc.status === 'published' ? 'Yayında' : 'Taslak'}</Lozenge>
        <Lozenge tone="prog">v{doc.versionN}</Lozenge>
        {doc.syncState === 'conflict' && <Lozenge tone="err">Repo çakışması</Lozenge>}
      </div>
      <Tabs
        aria-label="Belge bölümleri"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'metin', label: 'Metin' },
          { id: 'surumler', label: 'Sürümler', count: vs.length },
          { id: 'oneriler', label: 'Öneriler', count: proposals.data?.filter((p) => p.status === 'pending').length ?? 0 },
          { id: 'baglar', label: 'Geri bağlantılar', count: backlinks.data?.length ?? 0 },
        ]}
      />
      {tab === 'metin' && (
        <div>
          {markdown ? <MarkdownView md={doc.body || 'Boş belge.'} targets={targets} glossary={glossary} testId="doc-body" /> : <pre className="b3-body" data-testid="doc-body">{doc.body || 'Boş belge.'}</pre>}
          {msg && <p role="alert" className="small">{msg}</p>}
        </div>
      )}
      {tab === 'surumler' && (
        <div>
          <ul className="b3-list">
            {vs.map((v) => (
              <li key={v.n}>
                <b>v{v.n}</b> · {v.author} · {v.source} · <RelativeTime value={v.createdAt} />
                {v.summary && <div className="small">{v.summary}</div>}
              </li>
            ))}
          </ul>
          {vs.length > 1 && (
            <>
              <h3>Sürüm farkı</h3>
              <VersionPicker versions={vs} from={from} to={to} setFrom={setFrom} setTo={setTo} />
              {diff.data ? <DiffView lines={diff.data.lines} /> : <Skeleton lines={3} />}
              {diff.data && <p className="small">+{diff.data.added} / −{diff.data.removed} satır</p>}
            </>
          )}
        </div>
      )}
      {tab === 'baglar' && (
        <div>
          {backlinks.data && backlinks.data.length > 0 ? (
            <ul className="b3-list" aria-label="Geri bağlantılar">
              {backlinks.data.map((b) => (
                <li key={b.id}>
                  <Link to={`/belgeler/${b.id}`}>
                    <b>{b.title}</b>
                    <span className="meta"><span>{b.key}</span><span>{KIND_LABEL[b.kind]}</span></span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="small">Bu belgeye <code>[[{doc.key}]]</code> ile bağlanan belge yok.</p>
          )}
        </div>
      )}
      {tab === 'oneriler' && (
        <ProposalList
          items={proposals.data ?? []}
          canDecide={!customer && !guard.archived}
          busy={actions.decide.isPending}
          onDecide={(proposalId, decision) => actions.decide.mutate({ kind: 'doc', id: doc.id, proposalId, decision }, { onError: (e) => setMsg(e.message) })}
        />
      )}
    </section>
  )
}

export function DocsHttpPage() {
  const { id } = useParams()
  const { ids, isAll } = useScope()
  // Tüm projeler kapsamdayken `project` gönderilmez (yüzlerce kimlik CSV sınırını aşar, 422); yalnız gerçek seçim kimlik taşır.
  // Kapsam (proje kimlikleri) yüklenmeden istek gitmez: süzgeçsiz ilk istek olmasın.
  const projects = useRawProjects()
  const settled = useScopeSettled()
  const list = useDocPage(isAll ? [] : ids, projects.status !== 'loading' && settled)
  const one = useDoc(id)
  const customerView = useCustomerView()
  const rows = list.rows

  return (
    <>
      <PageHeader meta={<PageGuideButton id="belgeler" />} title="Belgeler" description="Sürümlü belgeler: her kayıt yeni bir sürüm üretir, ajan değişiklikleri öneri olarak gelir." />
      <div className="b3-split">
        <nav aria-label="Belge listesi">
          {list.status === 'loading' ? (
            <Skeleton lines={4} />
          ) : list.status === 'error' ? (
            <p role="alert" className="small">Belge listesi yüklenemedi. Sayfayı yenileyin; sorun sürerse yöneticiye bildirin.</p>
          ) : rows.length === 0 ? (
            <EmptyState icon={FileText} title="Belge yok" description="Belgeleri ajanlar açar; repo senkronu ya da aktarım da belge getirir." />
          ) : (
            <ul className="b3-list">
              {rows.map((d) => (
                <li key={d.id}>
                  <Link to={`/belgeler/${d.id}`} aria-current={d.id === id ? 'page' : undefined}>
                    <b>{d.title}</b>
                    <span className="meta">
                      <span>{d.key}</span>
                      <span>{KIND_LABEL[d.kind]}</span>
                      <span>v{d.versionN}</span>
                      {d.pendingProposals > 0 && <span>{d.pendingProposals} öneri</span>}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {list.status === 'ready' && list.hasMore && (
            <div className="u-margin-top-8">
              <Button onClick={list.loadMore} disabled={list.fetching}>{list.fetching ? 'Yükleniyor…' : 'Daha fazla yükle'}</Button>
            </div>
          )}
        </nav>
        <div>
          {!id ? (
            <EmptyState icon={FileText} title="Bir belge seçin" description="Soldaki listeden bir belge açın." />
          ) : one.isPending ? (
            <Skeleton lines={6} />
          ) : one.isError || !one.data ? (
            <EmptyState title="Belge bulunamadı" description="Adres yanlış olabilir ya da belge görünür değil." />
          ) : (
            <DocDetail key={`${one.data.id}:${one.data.versionN}`} doc={one.data} customer={customerView} />
          )}
        </div>
      </div>
    </>
  )
}
