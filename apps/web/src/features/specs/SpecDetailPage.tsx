import { useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { Lock, PenLine, ShieldAlert } from 'lucide-react'
import { AGENCY_GATE_AGENT_ID } from '@tabtab/domain'
import { ArchiveBanner } from '../dashboard/archiveGuard'
import { useArchivedGuard } from '../dashboard/archiveGuardState'
import { t } from '../dashboard/copy'
import { useActions, useAgentAccounts, useCustomerView, useProject, useSpec, useSpecVersionBody } from '../../data'
import { useScopedTo } from '../../mocks/scope'
import { isVisible } from '../../mocks/selectors'
import { fullDate } from '../../mocks/format'
import { Button, Card, DetailLayout, EmptyState, Lozenge, ProjectBadge, RelativeTime, Select, TabPanel, Tabs, LoadingState } from '../../ui'
import { GATE_STATUS, ISSUE_STATUS, SEVERITY, SPEC_STATUS, changedBlocks, diffLines, useSpecsLocal } from './mocks'
import { useSpecRelated } from './useSpecRelated'
import { ReasonModal, SignModal, SpecStepper } from './parts'
import { awaitsTabtab, gateWriters } from './signHelpers'
import { SpecGitCard } from './SpecGitCard'
import { SpecBody } from './SpecBody'
import { ExternalSignedBadge } from './externalSigned'
import { externalLabel } from './externalLabel'
import './specs.css'

export function SpecDetailPage() {
  const { id = '' } = useParams()
  const scoped = useScopedTo()
  const { data: spec, status } = useSpec(id)
  const project = useProject(spec?.projectId)
  const customerView = useCustomerView()
  const guard = useArchivedGuard(spec?.projectId)
  const related = useSpecRelated(spec)
  const accounts = useAgentAccounts().data
  const { requestSpecChange: requestChange, rejectSpec: reject } = useActions()
  const started = useSpecsLocal((s) => s.startedTasks[id])
  const [tab, setTab] = useState('metin')
  const [modal, setModal] = useState<'sign' | 'change' | 'reject' | null>(null)
  // Pano kuyruğunda Tab: yalnız imza penceresini açar (?imzala=1); imzayı yine CEO oturumuyla atar.
  const [params] = useSearchParams()
  const autoSign = useRef(params.get('imzala') === '1')
  useEffect(() => {
    if (autoSign.current && !customerView && spec && awaitsTabtab(spec) && spec.gates.every((g) => g.status === 'passed' || g.status === 'na')) {
      autoSign.current = false
      setModal('sign')
    }
  }, [spec, customerView])
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  const crumbs = [{ label: "Spec'ler", to: scoped('/specler') }, { label: spec?.key ?? id }]

  const links = spec ? related.links : null
  const linkedIssues = related.issues
  const versions = spec?.versions ?? []
  const fromV = from || versions[Math.min(1, versions.length - 1)]?.version || ''
  const toV = to || versions[0]?.version || ''
  const fromBody = useSpecVersionBody(spec?.id, versions.find((v) => v.version === fromV)?.n).data
  const toBody = useSpecVersionBody(spec?.id, versions.find((v) => v.version === toV)?.n).data

  if (status === 'loading') return <LoadingState />
  if (!spec || !isVisible(spec, { customerView })) {
    return (
      <>
        <EmptyState title="Spec bulunamadı" description={customerView ? 'Bu kayıt müşteri görünümünde gösterilmez.' : 'Adres yanlış olabilir; spec listesine dönün.'} action={<Link to={scoped('/specler')}>Spec listesi</Link>} />
      </>
    )
  }

  if (spec.movedTo) {
    return <EmptyState title={`Bu kayıt rapora taşındı: ${spec.movedTo.key}`} description="İnceleme sayfası olduğu için spec değil rapor olarak tutuluyor; eski adres bu rapora yönlenir." action={<Link to={scoped('/raporlar')}>Raporlar</Link>} />
  }

  const diff = diffLines(fromBody ?? '', toBody ?? '')
  const changes = diff.filter((d) => d.kind !== 'same').length
  const openFindings = spec.findings.filter((f) => f.open)
  const writers = gateWriters(spec, accounts)
  // Demo tohumu imzası (`method: 'demo'`) gerçek passkey değildir: "geçersiz" değil "örnek imza" olarak etiketlenir.
  const sampleSig = spec.signature?.method === 'demo'
  const sigInvalid = spec.signature !== null && spec.signatureValid === false && !sampleSig
  const signed = spec.status === 'signed'
  const changedAfterSign = changedBlocks(spec.signature?.body, spec.body).size
  const gitSigned = spec.signatureSource === 'git'
  const canSign = spec.status === 'awaiting_signature' && openFindings.length === 0 && spec.gates.every((g) => g.status === 'passed' || g.status === 'na')
  const optList = versions.map((v) => ({ value: v.version, label: `v${v.version} · ${v.summary}` }))

  const issueStates = linkedIssues.map((t) => ISSUE_STATUS[t.status] ?? t.status)
  const summary = Object.entries(issueStates.reduce<Record<string, number>>((m, l) => ({ ...m, [l]: (m[l] ?? 0) + 1 }), {}))

  const side = customerView ? undefined : (
    <div className="sp-side">
      <Card>
        <h3>Spec</h3>
        {project && <div className="sp-kv"><span>Proje</span><ProjectBadge short={project.short} color={project.color} name={project.title} /></div>}
        <div className="sp-kv"><span>Durum</span><Lozenge tone={SPEC_STATUS[spec.status].tone}>{SPEC_STATUS[spec.status].label}</Lozenge></div>
        {spec.externalSigned && <div className="sp-kv"><span>Kaynak</span><span>{externalLabel(spec.externalSigned)}{spec.externalSigned.at ? ` (${fullDate(spec.externalSigned.at)})` : ''}</span></div>}
        <div className="sp-kv"><span>Sürüm</span><b>v{spec.version}</b></div>
        <div className="sp-kv"><span>Hat</span><span>Lane {spec.lane}</span></div>
      </Card>
      <Card>
        <h3>Kapılar</h3>
        {spec.gates.map((g) => {
          const w = writers.find((x) => x.gate === g.name)
          return (
            <div className="sp-kv" key={g.name}>
              <span>{g.name}</span>
              <span className="u-display-flex_gap-8_align-items-center_flex-wrap-wrap">
                {w && <small className="subtle" title={`token ${w.tokenId}`}>{w.agent ?? 'ajan'} · {w.prefix}</small>}
                {w?.shared && <Lozenge tone="warn">Aynı token (KR-1)</Lozenge>}
                <Lozenge tone={GATE_STATUS[g.status].tone}>{GATE_STATUS[g.status].label}</Lozenge>
                {w?.agent && w.agent !== AGENCY_GATE_AGENT_ID && <Lozenge tone="warn">Eski kapı yetkisiyle yazıldı</Lozenge>}
              </span>
            </div>
          )
        })}
        <h3 className="u-margin-top-12">Açık bulgular ({openFindings.length})</h3>
        {openFindings.length === 0 ? (
          <p className="sp-note u-margin-top-0">Açık bulgu yok.</p>
        ) : (
          <ul className="sp-findings">
            {openFindings.map((f) => (
              <li key={f.id} data-sev={f.severity}>
                {f.text}
                <small>{f.gate} · {SEVERITY[f.severity].label}</small>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card>
        <h3>Bağlı işler ({linkedIssues.length})</h3>
        {linkedIssues.length === 0 ? (
          <p className="sp-note u-margin-top-0">Bağlı iş yok.</p>
        ) : (
          <>
            <p className="sp-note u-margin-top-0">{summary.map(([l, n]) => `${n} ${l}`).join(' · ')}</p>
            <ul className="sp-findings" aria-label="Bağlı işler">
              {linkedIssues.map((t) => (
                <li key={t.id}>
                  <Link to={scoped(`/isler/${t.id}`)}>{t.key}</Link> · {t.title}
                  <small>{ISSUE_STATUS[t.status] ?? t.status}</small>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
      <Card>
        {signed && spec.signature ? (
          <>
            <h3>İmza</h3>
            <div className="sp-kv"><span>Kim</span><span>CEO</span></div>
            <div className="sp-kv"><span>Zaman</span><span>{fullDate(spec.signature.at)}</span></div>
            <div className="sp-kv"><span>Sürüm</span><span>v{spec.signature.version}</span></div>
            <div className="sp-kv"><span>Yöntem</span>{sampleSig ? <Lozenge tone="def">Örnek imza</Lozenge> : <span>{spec.signature?.method === 'session' ? 'Oturum' : 'Passkey'}</span>}</div>
            <p className="sp-note"><Lock size={12} strokeWidth={1.75} aria-hidden="true" /> Metin kilitli. Değişiklik yeni sürüm ve yeniden imza gerektirir.</p>
            <div className="sp-kv"><span>Özet</span><code title={spec.signature.bodyHash}>{spec.signature.bodyHash.slice(0, 12)}</code></div>
          </>
        ) : (
          <div className="sp-acts">
            {gitSigned ? (
              <p className="sp-note u-margin-top-0">Bu projede imza git'te atılır.</p>
            ) : (
              <Button variant="warn" disabled={!canSign || guard.archived} aria-describedby={guard.bannerId} onClick={() => setModal('sign')}>
                <PenLine size={16} strokeWidth={1.75} aria-hidden="true" />
                İmzala
              </Button>
            )}
            <Button onClick={() => setModal('change')} disabled={spec.status === 'rejected' || guard.archived} aria-describedby={guard.bannerId}>Değişiklik iste</Button>
            <Button variant="danger" onClick={() => setModal('reject')} disabled={spec.status === 'rejected' || guard.archived} aria-describedby={guard.bannerId}>Reddet</Button>
            {!gitSigned && !canSign && spec.status !== 'rejected' && <p className="sp-note">İmza için spec "İmza bekliyor" aşamasında, tüm kapılar geçmiş ve açık bulgu 0 olmalı.</p>}
            {!gitSigned && <p className="sp-note">İmza yalnız sizin oturumunuzla atılır; ajan imzalayamaz.</p>}
          </div>
        )}
      </Card>
      <SpecGitCard spec={spec} />
    </div>
  )

  return (
    <>
      <ArchiveBanner projectId={spec.projectId} />
      <DetailLayout
        header={{ crumbs, title: spec.title, meta: <><Lozenge tone={SPEC_STATUS[spec.status].tone}>{SPEC_STATUS[spec.status].label}</Lozenge><ExternalSignedBadge spec={spec} /><span className="subtlest small">{spec.key} · v{spec.version}</span></> }}
        actions={side}
        links={
          links && (links.from.length || links.to.length) ? (
            <div className="u-display-grid_gap-8">
              {([['Nereden geldi', links.from], ['Neyi doğurdu', links.to]] as const).map(([label, list]) =>
                list.length ? (
                  <div key={label}>
                    <div className="sp-note u-margin-top-0">{label}</div>
                    <ul className="u-margin-4-0-0_padding-left-18">
                      {list.map((l) => l && (
                        <li key={l.key}>
                          {l.archived ? <><span>{l.key}</span> <Lozenge tone="def">{t('archive.link.label')}</Lozenge></> : <Link to={l.to}>{l.key}</Link>} · {l.title}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null,
              )}
              {signed && started && started.length > 0 && !customerView && <div className="sp-banner ok" role="status">İmzayla {started.length} bağlı iş Yapılacak'a geçti.</div>}
            </div>
          ) : undefined
        }
        comments={
          !customerView && spec.comments.length > 0 ? (
            <div className="u-display-grid_gap-8">
              {spec.comments.map((c) => (
                <div key={c.id} className="small"><b>{c.author === 'ceo' ? 'Siz' : c.author}</b> · <span className="subtlest"><RelativeTime value={c.at} /></span><div>{c.text}</div></div>
              ))}
            </div>
          ) : undefined
        }
      >
        <Tabs aria-label="Spec bölümleri" idPrefix="spec" value={tab} onChange={setTab} items={[{ id: 'metin', label: 'Metin' }, { id: 'duz', label: 'Düz metin' }, { id: 'fark', label: 'Sürüm farkı', count: versions.length }]} />
        <div className="u-margin-top-16">
          <TabPanel idPrefix="spec" id="metin" value={tab}>
            <SpecStepper status={spec.status} />
            {sigInvalid && (
              <div className="sp-banner warn" role="alert">
                <ShieldAlert className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
                <span>İmza geçersiz: imza sürümü, metin özeti ya da imza kanıtı güncel kayıtla uyuşmuyor. Spec yeniden imzalanmalı.</span>
              </div>
            )}
            {sampleSig && (
              <div className="sp-banner warn" role="note">
                <ShieldAlert className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
                <span>Örnek imza: demo verisi, gerçek bir passkey imzası değildir.</span>
              </div>
            )}
            {signed && !sigInvalid && !sampleSig && (
              <div className="sp-banner ok" role="status">
                <Lock className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
                <span>Kilitli · v{spec.signature?.version ?? spec.version} imzalandı.{started && started.length > 0 ? ` ${started.length} bağlı iş Yapılacak'a geçti.` : ''}</span>
              </div>
            )}
            {changedAfterSign > 0 && (
              <div className="sp-banner warn" role="alert">
                <ShieldAlert className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
                <span>İmzadan sonra {changedAfterSign} paragraf değişti (işaretli). İmza v{spec.signature?.version ?? spec.version} metnine bağlıdır.</span>
              </div>
            )}
            <SpecBody spec={spec} showMeta={!customerView} readOnly={guard.archived} />
          </TabPanel>
          <TabPanel idPrefix="spec" id="duz" value={tab}>
            <p className="sp-note u-margin-top-0">Sunucunun özetlediği (SHA-256) baytların düz metni: imza bu metne bağlanır.</p>
            <pre className="sp-plain sp-plain-tall" tabIndex={0} aria-label="Düz metin">{spec.body}</pre>
          </TabPanel>
          <TabPanel idPrefix="spec" id="fark" value={tab}>
            <div className="sp-difrow">
              <Select label="Eski sürüm" value={fromV} onChange={(e) => setFrom(e.target.value)} options={optList} />
              <Select label="Yeni sürüm" value={toV} onChange={(e) => setTo(e.target.value)} options={optList} />
            </div>
            <p className="sp-note u-margin-top-0" role="status">{changes === 0 ? 'Fark yok.' : `${changes} satır farklı.`}</p>
            <div className="sp-diff" role="region" aria-label="Sürüm farkı" tabIndex={0}>
              {diff.map((d, i) => (
                <div key={i} className={d.kind}>{d.text}</div>
              ))}
            </div>
          </TabPanel>
        </div>
      </DetailLayout>
      <SignModal spec={spec} open={modal === 'sign' && !gitSigned} onClose={() => setModal(null)} />
      <ReasonModal open={modal === 'change'} onClose={() => setModal(null)} title="Değişiklik iste" label="Gerekçe" help="business-analyst yeni sürümü bu gerekçeye göre hazırlar." confirmLabel="Değişiklik iste" onSubmit={(r) => requestChange(spec.id, r)} />
      <ReasonModal open={modal === 'reject'} onClose={() => setModal(null)} title={`${spec.key} reddedilsin mi?`} label="Gerekçe" help={gitSigned ? 'Süren iş yerinde kalır, ilerletilemez.' : undefined} confirmLabel="Reddet" tone="danger" onSubmit={(r) => reject(spec.id, r)} />
    </>
  )
}
