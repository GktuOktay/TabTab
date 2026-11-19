import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useCustomerView } from '../../data'
import { usePlanServerList, useServerList } from '../../data/pages'
import { useScope } from '../../mocks/scope'
import { fullDate } from '../../mocks/format'
import { repo, type CustomerSummaryInfo, type PlanItemInfo, type PlanLinkInfo, type PlanLinkType } from '../../repo'
import { Button, Card, EmptyState, Input, Lozenge, Select, Skeleton, Textarea, pushFlag, type LozengeTone } from '../../ui'
import { dyn, pc } from '../../ui/dyn'
import { usePlanActions, useCustomerSummary, usePlanSet } from './planHooks'
import './work.css'

// WP-8 (F-40, F-43, F-77, F-97) http modu: Plan sayfasının "Müşteri planı" ve "Teknik plan" sekmelerinin sunucu verisi.
// Müşteri özeti sunucuda YALNIZ müşteriye açık kayıtlardan derlenir (CEO bile aynı özeti görür = müşterinin gördüğü). Kalemleri
// yönetme (CEO) teknik kayıtlara bağlar; her bağ iki yönde gezilir. Dışa aktarma: statik HTML (indirme); PDF için
// sunucuda üretim yok: bu sayfa baskı için biçimlenmiştir (`@media print`, work.css) ve tarayıcının "PDF olarak kaydet"i kullanılır.

const PHASE: Record<CustomerSummaryInfo['phases'][number]['status'], { label: string; tone: LozengeTone }> = {
  planned: { label: 'Planlandı', tone: 'def' },
  active: { label: 'Yapılıyor', tone: 'prog' },
  done: { label: 'Tamamlandı', tone: 'done' },
}
const REQ = { new: 'Alındı', planned: 'Planlandı', in_progress: 'Yapılıyor', delivered: 'Teslim edildi' } as const
const DEL = { planned: 'Planlandı', in_review: 'Kontrol ediliyor', delivered: 'Teslim edildi' } as const
const LEVEL: Record<'low' | 'medium' | 'high', { label: string; tone: LozengeTone }> = { low: { label: 'Düşük', tone: 'def' }, medium: { label: 'Orta', tone: 'warn' }, high: { label: 'Yüksek', tone: 'err' } }
const TYPE_LABEL: Record<PlanLinkType, string> = { phase: 'Faz', requirement: 'İster', issue: 'İş', document: 'Belge' }

/** Bağın gezileceği adres (teknik kayda). */
const linkHref = (l: Pick<PlanLinkInfo, 'type' | 'id'>): string =>
  l.type === 'issue' ? `/isler/${l.id}` : l.type === 'document' ? `/belgeler/${l.id}` : l.type === 'requirement' ? '/isterler' : '/plan?plan=teknik'

/** Kapsamdaki projeyi seçer (tek proje ya da seçici). Seçim adreste (`?pp=`) durur: iki plan sekmesi aynı projeyi gösterir. */
function useProjectPick() {
  const { projects } = useScope()
  const [params, setParams] = useSearchParams()
  const pick = params.get('pp') ?? ''
  const setPick = (id: string) =>
    setParams(
      (cur) => {
        const n = new URLSearchParams(cur)
        n.set('pp', id)
        return n
      },
      { replace: true },
    )
  const project = projects.find((p) => p.id === pick) ?? projects[0]
  const picker =
    projects.length > 1 ? (
      <div className="wk-bar wk-noprint">
        <Select label="Proje" value={project?.id ?? ''} onChange={(e) => setPick(e.target.value)} options={projects.map((p) => ({ value: p.id, label: `${p.short} · ${p.title}` }))} />
      </div>
    ) : null
  return { project, picker }
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : '')

/* ---------- müşteri planı sekmesi ---------- */

export function CustomerPlanHttp() {
  const customerView = useCustomerView()
  const { project, picker } = useProjectPick()
  const set = usePlanSet(project?.id)
  const summary = useCustomerSummary(project?.id)
  const actions = usePlanActions(project?.id)
  if (!project) return <EmptyState title="Proje yok" description="Kapsamda proje yok." />
  const ensure = () => actions.ensure.mutate(undefined, { onError: (e) => pushFlag({ channel: 'hata', title: 'Plan belgeleri açılamadı', description: errText(e) }) })
  return (
    <div>
      {picker}
      {summary.status === 'pending' && <Skeleton />}
      {summary.status === 'error' && (
        <EmptyState title="Müşteri özeti yok" description="Bu proje müşteriye açık değil. Projeyi müşteriye açınca müşterinin göreceği plan burada derlenir." />
      )}
      {summary.data && (
        <>
          <div className="wk-bar wk-noprint" role="group" aria-label="Dışa aktarma">
            <span className="wk-note">Aşağıdaki sayfa müşterinin göreceği plandır (iç kayıt yok).</span>
            <Button onClick={() => window.print()}>Yazdır / PDF olarak kaydet</Button>
            <a className="btn" href={repo.plans.exportUrl(project.id, true)} download>HTML olarak indir</a>
          </div>
          <SummaryView s={summary.data} />
        </>
      )}
      {!customerView && (
        <section aria-label="Plan belgeleri ve kalemler" className="u-margin-top-16 wk-noprint">
          {set.data && !set.data.customerDocId ? (
            <EmptyState
              title="Plan belgeleri henüz açılmadı"
              description="Müşteri planı (müşteriye açık) ve teknik plan (iç) belgelerini şablondan açın; ikisi birbirine bağlanır."
              action={<Button variant="primary" loading={actions.ensure.isPending} onClick={ensure}>Plan belgelerini aç</Button>}
            />
          ) : set.data ? (
            <ManageItems projectId={project.id} projectCode={project.short} set={set.data} />
          ) : null}
        </section>
      )}
    </div>
  )
}

function SummaryView({ s }: { s: CustomerSummaryInfo }) {
  const empty = !s.goal && !s.items.length && !s.phases.length && !s.requirements.length && !s.deliveries.length && !s.decisions.length && !s.risks.length
  if (empty) return <EmptyState title="Müşteriye açık kayıt yok" description="Faz, ister, teslim ya da karar müşteriye açılınca müşteri planında görünür." />
  return (
    <div className="wk-sum">
      {s.goal && (s.goal.purpose || s.goal.objectives.length > 0) && (
        <Card className="wk-phase">
          <h3>Amaç ve kapsam</h3>
          {s.goal.purpose && <p className="u-margin-0">{s.goal.purpose}</p>}
          {s.goal.objectives.length > 0 && (
            <ul className="wk-ul" aria-label="Hedefler">
              {s.goal.objectives.map((o) => (
                <li key={o}>{o}</li>
              ))}
            </ul>
          )}
        </Card>
      )}
      {s.items.length > 0 && (
        <section aria-label="Planlanan teslimler">
          <h3 className="wk-sh">Planlanan teslimler</h3>
          {s.items.map((i) => (
            <Card key={i.id} className="wk-phase">
              <h3>{i.title}</h3>
              {i.detail && <p className="wk-note u-margin-0">{i.detail}</p>}
              {i.links.length > 0 && <p className="wk-note">İlgili: {i.links.map((l) => `${TYPE_LABEL[l.type]} ${l.title}`).join(' · ')}</p>}
            </Card>
          ))}
        </section>
      )}
      {s.phases.length > 0 && (
        <section aria-label="Takvim ve ilerleme">
          <h3 className="wk-sh">Takvim ve ilerleme</h3>
          {s.phases.map((f) => (
            <Card key={f.key} className="wk-phase">
              <h3>
                {f.title}
                <Lozenge tone={PHASE[f.status].tone}>{PHASE[f.status].label}</Lozenge>
                {f.late && <Lozenge tone="err">Gecikti</Lozenge>}
              </h3>
              <p className="wk-note u-margin-0">
                {f.summary && `${f.summary} · `}
                {fullDate(f.start)} – {fullDate(f.end)}
              </p>
              <div className={`wk-prog${f.late ? ' late' : ''}`} role="progressbar" aria-valuenow={f.progress} aria-valuemin={0} aria-valuemax={100} aria-label={`${f.title} ilerleme`}>
                <i className="dv-w" ref={dyn({ '--dv-w': pc(f.progress) })} />
              </div>
            </Card>
          ))}
        </section>
      )}
      {s.requirements.length > 0 && (
        <section aria-label="İstekler">
          <h3 className="wk-sh">İstekler</h3>
          <ul className="wk-ul">
            {s.requirements.map((r) => (
              <li key={r.key}>
                <span>{r.title}</span>
                <Lozenge tone={r.status === 'delivered' ? 'done' : r.status === 'in_progress' ? 'prog' : 'def'}>{REQ[r.status]}</Lozenge>
              </li>
            ))}
          </ul>
        </section>
      )}
      {s.deliveries.length > 0 && (
        <section aria-label="Teslimler">
          <h3 className="wk-sh">Teslimler</h3>
          <ul className="wk-ul">
            {s.deliveries.map((d) => (
              <li key={d.key}>
                <span>
                  {d.title}
                  {d.version && ` · ${d.version}`}
                </span>
                <Lozenge tone={d.status === 'delivered' ? 'done' : 'def'}>{DEL[d.status]}</Lozenge>
              </li>
            ))}
          </ul>
        </section>
      )}
      {s.decisions.length > 0 && (
        <section aria-label="Kararlar ve nedenleri">
          <h3 className="wk-sh">Kararlar ve nedenleri</h3>
          {s.decisions.map((d) => (
            <Card key={d.key} className="wk-phase">
              <h3>{d.title}</h3>
              {d.chosen && <p className="u-margin-0"><b>Karar:</b> {d.chosen}</p>}
              {d.why && <p className="u-margin-0"><b>Neden:</b> {d.why}</p>}
            </Card>
          ))}
        </section>
      )}
      {s.risks.length > 0 && (
        <section aria-label="Riskler">
          <h3 className="wk-sh">Riskler</h3>
          <ul className="wk-ul">
            {s.risks.map((r) => (
              <li key={r.key}>
                <span>
                  {r.title}
                  {r.mitigation && <span className="wk-note"> · Önlem: {r.mitigation}</span>}
                </span>
                <Lozenge tone={LEVEL[r.level].tone}>{LEVEL[r.level].label}</Lozenge>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/* ---------- kalem yönetimi (CEO) ---------- */

function ManageItems({ projectId, projectCode, set }: { projectId: string; projectCode: string; set: { customerDocId: string | null; technicalDocId: string | null; items: PlanItemInfo[] } }) {
  const actions = usePlanActions(projectId)
  // Bağ seçicisi: yalnız bu projenin kayıtları, sunucu sayfası (tüm kayıtlar çekilmez; WP-18).
  const phases = usePlanServerList('phases', { project: projectId }).rows
  const reqs = usePlanServerList('requirements', { project: projectId }).rows
  const issues = useServerList('issues', { project: projectId, sort: 'updated:desc' }, { pageSize: 100 }).rows
  const [title, setTitle] = useState('')
  const [detail, setDetail] = useState('')
  const [links, setLinks] = useState<Array<{ type: PlanLinkType; id: string; label: string }>>([])
  const options = useMemo(
    () => [
      ...phases.filter((p) => p.projectId === projectId).map((p) => ({ value: `phase:${p.id}`, label: `Faz · ${p.key} ${p.title}` })),
      ...reqs.filter((r) => r.projectId === projectId).map((r) => ({ value: `requirement:${r.id}`, label: `İster · ${r.key} ${r.title}` })),
      ...issues.filter((t) => t.projectId === projectId).slice(0, 200).map((t) => ({ value: `issue:${t.id}`, label: `İş · ${t.key} ${t.title}` })),
    ],
    [phases, reqs, issues, projectId],
  )
  const add = () => {
    actions.createItem.mutate(
      { title: title.trim(), detail: detail.trim(), links: links.map(({ type, id }) => ({ type, id })) },
      {
        onSuccess: () => {
          setTitle('')
          setDetail('')
          setLinks([])
        },
        onError: (e) => pushFlag({ channel: 'hata', title: 'Kalem eklenemedi', description: errText(e) }),
      },
    )
  }
  return (
    <Card>
      <h3 className="wk-sh">Müşteri planı kalemleri ({projectCode})</h3>
      <p className="wk-note">
        Müşteri dilinde yazın; her kalemi ilgili faz, ister ya da işe bağlayın.
        {set.customerDocId && <> <Link to={`/belgeler/${set.customerDocId}`}>Müşteri planı belgesi</Link></>}
        {set.technicalDocId && <> · <Link to={`/belgeler/${set.technicalDocId}`}>Teknik plan belgesi</Link></>}
      </p>
      {set.items.length === 0 ? (
        <p className="wk-note">Henüz kalem yok.</p>
      ) : (
        <ul className="wk-ul" aria-label="Kalemler">
          {set.items.map((i) => (
            <li key={i.id}>
              <span>
                <b>{i.title}</b>
                {i.links.map((l) => (
                  <span key={`${l.type}:${l.id}`}>
                    {' · '}
                    <Link to={linkHref(l)} aria-label={`Teknik kayıt ${l.key}`}>{TYPE_LABEL[l.type]} {l.key}</Link>
                    {!l.customerVisible && <span className="wk-note"> (iç)</span>}
                  </span>
                ))}
              </span>
              <Button size="sm" variant="subtle" aria-label={`${i.title} kalemini sil`} onClick={() => actions.deleteItem.mutate(i.id, { onError: (e) => pushFlag({ channel: 'hata', title: 'Kalem silinemedi', description: errText(e) }) })}>
                Sil
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="wk-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (title.trim()) add()
        }}
      >
        <Input label="Kalem başlığı" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
        <Textarea label="Ayrıntı (müşteri dilinde)" value={detail} onChange={(e) => setDetail(e.target.value)} maxLength={2000} rows={2} />
        <Select
          label="Teknik kayda bağla"
          value=""
          placeholder="Seçin…"
          onChange={(e) => {
            const [type, id] = e.target.value.split(':') as [PlanLinkType, string]
            const label = options.find((o) => o.value === e.target.value)?.label ?? id
            if (id && !links.some((l) => l.id === id)) setLinks([...links, { type, id, label }])
          }}
          options={options}
        />
        {links.length > 0 && (
          <ul className="wk-ul" aria-label="Seçilen bağlar">
            {links.map((l) => (
              <li key={l.id}>
                <span>{l.label}</span>
                <Button size="sm" variant="subtle" aria-label={`${l.label} bağını kaldır`} onClick={() => setLinks(links.filter((x) => x.id !== l.id))}>
                  Kaldır
                </Button>
              </li>
            ))}
          </ul>
        )}
        <Button type="submit" variant="primary" loading={actions.createItem.isPending} disabled={!title.trim()}>
          Kalem ekle
        </Button>
      </form>
    </Card>
  )
}

/* ---------- teknik plan sekmesi: müşteri planı eşlemesi ---------- */

export function TechnicalLinksHttp({ onOpenCustomer }: { onOpenCustomer: () => void }) {
  const { project, picker } = useProjectPick()
  const set = usePlanSet(project?.id)
  if (!project) return null
  const s = set.data
  return (
    <Card className="u-margin-top-16">
      {picker}
      <h3 className="wk-sh">Müşteri planı ile eşleşme</h3>
      {!s ? (
        <Skeleton />
      ) : (
        <>
          <p className="wk-note">
            <Button size="sm" variant="subtle" onClick={onOpenCustomer}>Müşteri planı sekmesi</Button>
            {s.technicalDocId && <> · <Link to={`/belgeler/${s.technicalDocId}`}>Teknik plan belgesi</Link></>}
            {s.customerDocId && <> · <Link to={`/belgeler/${s.customerDocId}`}>Müşteri planı belgesi</Link></>}
            {!s.technicalDocId && ' · Plan belgeleri Müşteri planı sekmesinden açılır.'}
          </p>
          {s.items.length === 0 ? (
            <p className="wk-note">Müşteri planında kalem yok.</p>
          ) : (
            <ul className="wk-ul" aria-label="Müşteri planı kalemleri ve teknik karşılıkları">
              {s.items.map((i) => (
                <li key={i.id}>
                  <span>
                    <b>{i.title}</b> →{' '}
                    {i.links.length === 0
                      ? 'bağ yok'
                      : i.links.map((l, n) => (
                          <span key={`${l.type}:${l.id}`}>
                            {n > 0 && ', '}
                            <Link to={linkHref(l)}>{l.key}</Link> <span className="wk-note">{l.title}</span>
                          </span>
                        ))}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  )
}
