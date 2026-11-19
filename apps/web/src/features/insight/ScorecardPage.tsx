import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useAgentList, useCustomerView, useIssues } from '../../data'
import { DATA_SOURCE } from '../../repo'
import { EmptyState, Lozenge, PageHeader, Skeleton } from '../../ui'
import { insightApi, type InsightApi, type ScorecardT } from './insightApi'
import { fmtHours, fmtPct, fmtTokens, scorecardFromMock } from './insightLib'
import './insight.css'

// Ajan karnesi (F-106): ajan başına tamamlanan iş, ortalama çevrim süresi, soru gecikmesi, kapı geçme oranı, red ve token harcaması.
// Salt okunur; sayılar denetim, iş alımı, soru, kapı ve Runner ölçümlerinden türetilir. Runner verisi yoksa token "veri yok" görünür.

const PERIODS = [7, 30, 90] as const

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="ins-stat">
      <dt>{label}</dt>
      <dd title={hint}>{value}</dd>
    </div>
  )
}

function Card({ c }: { c: ScorecardT }) {
  const t = c.tokens
  return (
    <li className="ins-score" aria-label={`${c.displayName} karnesi`}>
      <div className="ins-head">
        <b>{c.displayName}</b>
        <span className="mono small">{c.agentId}</span>
        {c.paused && <Lozenge tone="warn">Duraklatıldı</Lozenge>}
      </div>
      <dl className="ins-stats">
        <Stat label="Tamamlanan iş" value={String(c.completedIssues)} />
        <Stat label="Ort. çevrim süresi" value={fmtHours(c.avgCycleHours)} hint="İşi alma ile bırakma arası ortalama" />
        <Stat label="Sorulan soru" value={`${c.questions.asked} (${c.questions.answered} cevaplı)`} />
        <Stat label="Ort. cevap gecikmesi" value={fmtHours(c.questions.avgAnswerHours)} hint="Soru açıldıktan CEO cevabına kadar" />
        <Stat label="Kapı geçme oranı" value={c.gates.passed + c.gates.failed === 0 ? '-' : `${fmtPct(c.gates.passRate)} (${c.gates.passed}/${c.gates.passed + c.gates.failed})`} />
        <Stat label="Red / değişiklik istenen" value={String(c.rejections)} hint="Yazarı bu ajan olan spec'ler" />
        <Stat label="İş alma" value={`${c.claims.total} (${c.claims.expired} süresi doldu, ${c.claims.forced} zorla)`} />
        <Stat label="Token" value={t ? `${fmtTokens(t.inputTokens + t.outputTokens)} (${t.runs} çalışma)` : 'Veri yok'} hint={t ? `Girdi ${t.inputTokens}, çıktı ${t.outputTokens}, önbellek okuma ${t.cacheReadTokens}, yazma ${t.cacheWriteTokens}` : 'Runner ölçümü yok'} />
      </dl>
    </li>
  )
}

function Grid({ items }: { items: ScorecardT[] | undefined }) {
  if (items === undefined) return <Skeleton lines={4} />
  if (items.length === 0) return <EmptyState title="Henüz ajan yok" description="Ayarlar > Ajanlar'dan ajan oluşturun." />
  return (
    <ul className="ins-scores" aria-label="Ajan karneleri">
      {items.map((c) => (
        <Card key={c.agentId} c={c} />
      ))}
    </ul>
  )
}

function HttpBody({ api, days }: { api?: InsightApi | undefined; days: number }) {
  const q = useQuery({
    queryKey: ['insight', 'scorecards', days],
    queryFn: async () => {
      const r = await (api ?? insightApi()).scorecards(days)
      if (!r.ok) throw new Error(r.reason)
      return r.data.items
    },
  })
  if (q.isError) return <div className="dash-warn" role="alert">{q.error instanceof Error ? q.error.message : 'Karneler yüklenemedi.'}</div>
  return <Grid items={q.data} />
}

function MockBody() {
  const agents = useAgentList()
  const issues = useIssues().data
  const items = useMemo(() => agents.map((a) => scorecardFromMock({ id: a.id, name: a.id }, issues.filter((i) => i.status === 'done' && i.assignees.includes(a.id)).length)), [agents, issues])
  return <Grid items={items} />
}

export function AgentScorecardPage({ api }: { api?: InsightApi }) {
  const http = api !== undefined || DATA_SOURCE === 'http'
  const customerView = useCustomerView()
  const [days, setDays] = useState<number>(30)
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Çalışma' }, { label: 'Ajanlar', to: '/ajanlar' }, { label: 'Karne' }]}
        title="Ajan karnesi"
        description="Ajan başına iş, süre, soru, kapı ve harcama özeti. Salt okunur."
        actions={<Link className="btn" to="/ajanlar">Ajan masası</Link>}
      />
      {customerView ? (
        <EmptyState title="Ajan karnesi müşteri görünümünde gizli" />
      ) : (
        <>
          <div className="ins-bar" role="group" aria-label="Dönem">
            {PERIODS.map((p) => (
              <button key={p} type="button" className="btn" aria-pressed={days === p} onClick={() => setDays(p)}>
                Son {p} gün
              </button>
            ))}
          </div>
          {http ? <HttpBody api={api} days={days} /> : <MockBody />}
        </>
      )}
    </>
  )
}
