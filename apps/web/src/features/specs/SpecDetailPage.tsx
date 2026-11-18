import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Lock, PenLine, ShieldAlert } from 'lucide-react'
import { useStore } from '../../mocks/store'
import { useScopedTo } from '../../mocks/scope'
import { isVisible } from '../../mocks/selectors'
import { fullDate } from '../../mocks/format'
import { Button, Card, DetailLayout, EmptyState, Lozenge, ProjectBadge, RelativeTime, Select, TabPanel, Tabs } from '../../ui'
import { GATE_STATUS, ISSUE_STATUS, SEVERITY, SPEC_STATUS, changedBlocks, diffLines, linkedIssuesOf, useSpecsLocal, versionBody } from './mocks'
import { ReasonModal, SignModal, SpecStepper } from './parts'
import { SpecBody } from './SpecBody'
import './specs.css'

export function SpecDetailPage() {
  const { id = '' } = useParams()
  const scoped = useScopedTo()
  const spec = useStore((s) => s.specs.find((x) => x.id === id))
  const project = useStore((s) => s.projects.find((p) => p.id === spec?.projectId))
  const customerView = useStore((s) => s.customerView)
  const tasks = useStore((s) => s.issues)
  const questions = useStore((s) => s.questions)
  const decisions = useStore((s) => s.decisions)
  const requestChange = useStore((s) => s.requestSpecChange)
  const reject = useStore((s) => s.rejectSpec)
  const started = useSpecsLocal((s) => s.startedTasks[id])
  const [tab, setTab] = useState('metin')
  const [modal, setModal] = useState<'sign' | 'change' | 'reject' | null>(null)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  const crumbs = [{ label: "Spec'ler", to: scoped('/specler') }, { label: spec?.key ?? id }]

  const links = useMemo(() => {
    if (!spec) return null
    const resolve = (rid: string) => {
      const q = questions.find((x) => x.id === rid)
      if (q) return { key: q.key, title: q.title, to: `/sorular/${q.id}` }
      const d = decisions.find((x) => x.id === rid)
      if (d) return { key: d.key, title: d.title, to: `/kararlar/${d.id}` }
      return null
    }
    return { from: spec.links.from.map(resolve).filter(Boolean), to: spec.links.to.map(resolve).filter(Boolean) }
  }, [spec, questions, decisions])

  const linkedIssues = useMemo(() => (spec ? linkedIssuesOf(spec, tasks) : []), [spec, tasks])

  if (!spec || !isVisible(spec, { customerView })) {
    return (
      <>
        <EmptyState title="Spec bulunamadı" description={customerView ? 'Bu kayıt müşteri görünümünde gösterilmez.' : 'Adres yanlış olabilir; spec listesine dönün.'} action={<Link to={scoped('/specler')}>Spec listesi</Link>} />
      </>
    )
  }

  const versions = spec.versions
  const fromV = from || versions[Math.min(1, versions.length - 1)].version
  const toV = to || versions[0].version
  const diff = diffLines(versionBody(spec, fromV), versionBody(spec, toV))
  const changes = diff.filter((d) => d.kind !== 'same').length
  const openFindings = spec.findings.filter((f) => f.open)
  const signed = spec.status === 'signed'
  const changedAfterSign = changedBlocks(spec.signature?.body, spec.body).size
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
        <div className="sp-kv"><span>Sürüm</span><b>v{spec.version}</b></div>
        <div className="sp-kv"><span>Hat</span><span>Lane {spec.lane}</span></div>
      </Card>
      <Card>
        <h3>Kapılar</h3>
        {spec.gates.map((g) => (
          <div className="sp-kv" key={g.name}>
            <span>{g.name}</span>
            <Lozenge tone={GATE_STATUS[g.status].tone}>{GATE_STATUS[g.status].label}</Lozenge>
          </div>
        ))}
        <h3 style={{ marginTop: 12 }}>Açık bulgular ({openFindings.length})</h3>
        {openFindings.length === 0 ? (
          <p className="sp-note" style={{ marginTop: 0 }}>Açık bulgu yok.</p>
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
          <p className="sp-note" style={{ marginTop: 0 }}>Bağlı iş yok.</p>
        ) : (
          <>
            <p className="sp-note" style={{ marginTop: 0 }}>{summary.map(([l, n]) => `${n} ${l}`).join(' · ')}</p>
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
            <div className="sp-kv"><span>Yöntem</span><span>Passkey</span></div>
            <p className="sp-note"><Lock size={12} strokeWidth={1.75} aria-hidden="true" /> Metin kilitli. Değişiklik yeni sürüm ve yeniden imza gerektirir.</p>
            <div className="sp-kv"><span>Özet</span><code title={spec.signature.bodyHash}>{spec.signature.bodyHash.slice(0, 12)}</code></div>
          </>
        ) : (
          <div className="sp-acts">
            <Button variant="warn" disabled={!canSign} onClick={() => setModal('sign')}>
              <PenLine size={16} strokeWidth={1.75} aria-hidden="true" />
              İmzala
            </Button>
            <Button onClick={() => setModal('change')} disabled={spec.status === 'rejected'}>Değişiklik iste</Button>
            <Button variant="danger" onClick={() => setModal('reject')} disabled={spec.status === 'rejected'}>Reddet</Button>
            {!canSign && spec.status !== 'rejected' && <p className="sp-note">İmza için spec "İmza bekliyor" aşamasında, tüm kapılar geçmiş ve açık bulgu 0 olmalı.</p>}
            <p className="sp-note">İmza yalnız passkey ile, sizin oturumunuzla atılır; ajan imzalayamaz.</p>
          </div>
        )}
      </Card>
    </div>
  )

  return (
    <>
      <DetailLayout
        header={{ crumbs, title: spec.title, meta: <><Lozenge tone={SPEC_STATUS[spec.status].tone}>{SPEC_STATUS[spec.status].label}</Lozenge><span className="subtlest small">{spec.key} · v{spec.version}</span></> }}
        actions={side}
        links={
          links && (links.from.length || links.to.length) ? (
            <div style={{ display: 'grid', gap: 8 }}>
              {([['Nereden geldi', links.from], ['Neyi doğurdu', links.to]] as const).map(([label, list]) =>
                list.length ? (
                  <div key={label}>
                    <div className="sp-note" style={{ marginTop: 0 }}>{label}</div>
                    <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                      {list.map((l) => l && (
                        <li key={l.key}>
                          <Link to={l.to}>{l.key}</Link> · {l.title}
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
            <div style={{ display: 'grid', gap: 8 }}>
              {spec.comments.map((c) => (
                <div key={c.id} className="small"><b>{c.author === 'ceo' ? 'Siz' : c.author}</b> · <span className="subtlest"><RelativeTime value={c.at} /></span><div>{c.text}</div></div>
              ))}
            </div>
          ) : undefined
        }
      >
        <Tabs aria-label="Spec bölümleri" idPrefix="spec" value={tab} onChange={setTab} items={[{ id: 'metin', label: 'Metin' }, { id: 'fark', label: 'Sürüm farkı', count: versions.length }]} />
        <div style={{ marginTop: 16 }}>
          <TabPanel idPrefix="spec" id="metin" value={tab}>
            <SpecStepper status={spec.status} />
            {signed && (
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
            <SpecBody spec={spec} showMeta={!customerView} />
          </TabPanel>
          <TabPanel idPrefix="spec" id="fark" value={tab}>
            <div className="sp-difrow">
              <Select label="Eski sürüm" value={fromV} onChange={(e) => setFrom(e.target.value)} options={optList} />
              <Select label="Yeni sürüm" value={toV} onChange={(e) => setTo(e.target.value)} options={optList} />
            </div>
            <p className="sp-note" style={{ marginTop: 0 }} role="status">{changes === 0 ? 'Fark yok.' : `${changes} satır farklı.`}</p>
            <div className="sp-diff" role="region" aria-label="Sürüm farkı" tabIndex={0}>
              {diff.map((d, i) => (
                <div key={i} className={d.kind}>{d.text}</div>
              ))}
            </div>
          </TabPanel>
        </div>
      </DetailLayout>
      <SignModal spec={spec} open={modal === 'sign'} onClose={() => setModal(null)} />
      <ReasonModal open={modal === 'change'} onClose={() => setModal(null)} title="Değişiklik iste" label="Gerekçe" help="business-analyst yeni sürümü bu gerekçeye göre hazırlar." confirmLabel="Değişiklik iste" onSubmit={(r) => requestChange(spec.id, r)} />
      <ReasonModal open={modal === 'reject'} onClose={() => setModal(null)} title={`${spec.key} reddedilsin mi?`} label="Gerekçe" confirmLabel="Reddet" tone="danger" onSubmit={(r) => reject(spec.id, r)} />
    </>
  )
}
