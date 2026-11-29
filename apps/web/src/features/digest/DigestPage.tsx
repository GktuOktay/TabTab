import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Button, EmptyState, Lozenge, PageHeader, Skeleton, buttonClass } from '../../ui'
import { pushFlag } from '../../ui/flags'
import { useActions, useCustomerView } from '../../data'
import { digestApi, type DigestApi, type DigestDataT } from './digestApi'
import './digest.css'

// Haftalık CEO özeti görünümü: bölümler ve ilgili kayıtlara bağlantılar. Veri sunucudan yapısal gelir (kayıt gövdesi markdown dökümüdür).

const fmtDay = (iso: string, tz: string): string => new Intl.DateTimeFormat('tr-TR', { timeZone: tz, day: 'numeric', month: 'long' }).format(new Date(iso))
const LEVEL = { high: 'Yüksek', medium: 'Orta', low: 'Düşük' } as const

type Data = DigestDataT

function Sec({ id, title, count, children }: { id: string; title: string; count?: number; children: React.ReactNode }) {
  return (
    <section className="dg-sec" aria-labelledby={id}>
      <h2 id={id}>
        {title}
        {count !== undefined && <Lozenge tone="def">{count}</Lozenge>}
      </h2>
      {children}
    </section>
  )
}

const Empty = ({ text }: { text: string }) => <p className="dg-empty">{text}</p>

function Body({ d }: { d: Data }) {
  const code = new Map(d.projects.map((p) => [p.id, p.code]))
  const pc = (id: string): string => code.get(id) ?? '?'
  const w = d.waiting
  return (
    <div className="dg-sections">
      <Sec id="dg-done" title="Tamamlanan işler" count={d.completed.total}>
        {d.completed.groups.length === 0 ? <Empty text="Bu hafta biten iş yok." /> : d.completed.groups.map((g) => (
          <div key={g.projectId}>
            <h3>{pc(g.projectId)} ({g.count})</h3>
            <ul className="dg-list">
              {g.items.map((i) => <li key={i.id}><Link className="dg-k" to={`/isler/${i.id}`}>{i.key}</Link>{i.title}</li>)}
              {g.count > g.items.length && <li className="dg-m">... ve {g.count - g.items.length} iş daha</li>}
            </ul>
          </div>
        ))}
      </Sec>
      <Sec id="dg-del" title="Teslimler" count={d.deliveries.length}>
        {d.deliveries.length === 0 ? <Empty text="Bu hafta teslim yok." /> : (
          <ul className="dg-list">{d.deliveries.map((x) => <li key={x.id}><Link className="dg-k" to={`/teslimler?p=${x.projectId}`}>{x.key}</Link>{x.title}{x.version ? <span className="dg-m"> · {x.version}</span> : null} <span className="dg-m">({pc(x.projectId)})</span></li>)}</ul>
        )}
      </Sec>
      <Sec id="dg-dec" title="Verilen kararlar" count={d.decisions.length}>
        {d.decisions.length === 0 ? <Empty text="Bu hafta karar verilmedi." /> : (
          <ul className="dg-list">{d.decisions.map((x) => <li key={x.id}><Link className="dg-k" to={`/kararlar/${x.id}`}>{x.key}</Link>{x.title} <span className="dg-m">({pc(x.projectId)})</span></li>)}</ul>
        )}
      </Sec>
      <Sec id="dg-sig" title="İmzalanan spec'ler" count={d.signedSpecs.length}>
        {d.signedSpecs.length === 0 ? <Empty text="Bu hafta imzalanan spec yok." /> : (
          <ul className="dg-list">{d.signedSpecs.map((x) => <li key={x.id}><Link className="dg-k" to={`/specler/${x.id}`}>{x.key}</Link>{x.title} <span className="dg-m">({pc(x.projectId)})</span></li>)}</ul>
        )}
      </Sec>
      <Sec id="dg-wait" title="Bekleyen sorular ve onaylar" count={w.questions.count + w.approvals.count}>
        <ul className="dg-list">
          <li>
            Açık soru: <b>{w.questions.count}</b>
            {w.questions.oldest && <span className="dg-m"> · en eskisi <Link to={`/sorular/${w.questions.oldest.id}`}>{w.questions.oldest.key}</Link> ({fmtDay(w.questions.oldest.createdAt, d.timezone)})</span>}
          </li>
          <li>
            Bekleyen onay: <b>{w.approvals.count}</b> <span className="dg-m">({w.approvals.signatures} imza)</span>
            {w.approvals.oldest && <span className="dg-m"> · en eskisi <Link to="/onaylar">{w.approvals.oldest.key}</Link> ({fmtDay(w.approvals.oldest.createdAt, d.timezone)})</span>}
          </li>
        </ul>
      </Sec>
      <Sec id="dg-stuck" title="Takılan ve engelli işler" count={d.stuck.length}>
        {d.stuck.length === 0 ? <Empty text="Takılan iş yok." /> : (
          <ul className="dg-list">{d.stuck.map((x) => <li key={x.id}><Link className="dg-k" to={`/isler/${x.id}`}>{x.key}</Link>{x.title} <span className="dg-m">· {x.reason === 'blocked' ? 'engelli' : 'hareketsiz'} {x.days} gün ({pc(x.projectId)})</span></li>)}</ul>
        )}
      </Sec>
      <Sec id="dg-risk" title="Risk değişimleri" count={d.risks.length}>
        {d.risks.length === 0 ? <Empty text="Risk değişimi yok." /> : (
          <ul className="dg-list">{d.risks.map((x) => <li key={x.id}><Link className="dg-k" to={`/riskler?p=${x.projectId}`}>{x.key}</Link>{x.title} <span className="dg-m">· {x.change === 'new' ? 'yeni' : 'güncellendi'} · {LEVEL[x.level]} ({x.score}) ({pc(x.projectId)})</span></li>)}</ul>
        )}
      </Sec>
      <Sec id="dg-agents" title="Ajan özeti">
        {d.agents.length === 0 ? <Empty text="Kayıtlı ajan yok." /> : (
          <ul className="dg-list">
            {d.agents.map((a) => (
              <li key={a.agentId}>
                <b>{a.displayName}</b> <span className="dg-m">({a.agentId})</span>: {a.completed} iş bitirdi, {a.questionsAsked} soru sordu
                {a.tokens ? <span className="dg-m"> · {a.tokens.inputTokens + a.tokens.outputTokens} token ({a.tokens.runs} çalışma)</span> : null}
              </li>
            ))}
          </ul>
        )}
      </Sec>
      <Sec id="dg-next" title="Gelecek hafta" count={d.nextWeek.issues.length}>
        {d.nextWeek.overdue > 0 && <p className="dg-m"><Link to="/isler?qk=overdue">Vadesi geçmiş açık iş: {d.nextWeek.overdue}</Link></p>}
        {d.nextWeek.issues.length === 0 ? <Empty text="Gelecek hafta vadesi gelen iş yok." /> : (
          <ul className="dg-list">{d.nextWeek.issues.map((x) => <li key={x.id}><span className="dg-m">{x.due} · </span><Link className="dg-k" to={`/isler/${x.id}`}>{x.key}</Link>{x.title} <span className="dg-m">({pc(x.projectId)})</span></li>)}</ul>
        )}
      </Sec>
    </div>
  )
}

/** `/raporlar/haftalik/:id`: haftalık özet. */
export function DigestPage({ api }: { api?: DigestApi | undefined }) {
  const { id = '' } = useParams()
  const customerView = useCustomerView()
  const actions = useActions()
  const q = useQuery({
    queryKey: ['digest', 'view', id],
    enabled: !customerView && id !== '',
    queryFn: async () => {
      const r = await (api ?? digestApi()).get(id)
      if (!r.ok) throw new Error(r.reason)
      return r.data
    },
  })
  const crumbs = [{ label: 'Raporlar', to: '/raporlar' }, { label: 'Haftalık özet' }]
  if (customerView) return <><PageHeader crumbs={crumbs} title="Haftalık özet" /><EmptyState title="Haftalık özet müşteri görünümünde gizli" /></>
  const d = q.data?.data
  return (
    <>
      <PageHeader
        crumbs={crumbs}
        title={q.data ? q.data.report.title : 'Haftalık özet'}
        description="Dahili rapor: yalnız CEO görür. Sayılar denetim kaydı ve kayıt tablolarından toplanır."
        actions={
          <>
            {q.data && (
              <Button
                disabled={q.data.report.status === 'read'}
                onClick={() => {
                  void actions.markReportRead(q.data!.report.id).then((r) => {
                    if (r.ok) {
                      pushFlag({ channel: 'basari', title: 'Okundu olarak işaretlendi', description: q.data!.report.title })
                      void q.refetch()
                    }
                  })
                }}
              >
                {q.data.report.status === 'read' ? 'Okundu' : 'Okudum'}
              </Button>
            )}
            <Link className={buttonClass({ variant: 'link' })} to="/raporlar?k=haftalik">Tüm özetler</Link>
          </>
        }
      />
      {q.isError ? (
        <div className="dash-warn" role="alert">{q.error instanceof Error ? q.error.message : 'Özet yüklenemedi.'}</div>
      ) : !d ? (
        <Skeleton lines={6} />
      ) : (
        <>
          <p className="dg-meta">
            {fmtDay(d.from, d.timezone)} - {fmtDay(new Date(Date.parse(d.to) - 1).toISOString(), d.timezone)} ({d.week}, {d.timezone}){d.partial ? ' · hafta bitmeden üretildi' : ''}
          </p>
          <Body d={d} />
        </>
      )}
    </>
  )
}
