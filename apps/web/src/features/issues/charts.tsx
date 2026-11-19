import type { Cycle, Issue } from '@tabtab/domain'
import { GROUP_NAME, diffDays, parseYmd, todayStr, type Ctx } from './model'
import { dyn, pc } from '../../ui/dyn'

const MONTH = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara']
export const rangeLabel = (a: string, b: string) => {
  const x = parseYmd(a)
  const y = parseYmd(b)
  return `${x.getDate()} ${MONTH[x.getMonth()]} – ${y.getDate()} ${MONTH[y.getMonth()]} ${y.getFullYear()}`
}

export function Progress({ done, total, label = 'İlerleme' }: { done: number; total: number; label?: string }) {
  const pct = total ? Math.round((done / total) * 100) : 0
  return (
    <div className="is-progress">
      <div className="is-bar" role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <i className="dv-w" ref={dyn({ '--dv-w': pc(pct) })} />
      </div>
      <span className="subtle">{done}/{total} iş · %{pct}</span>
    </div>
  )
}

const GROUP_COLOR: Record<string, string> = { backlog: 'var(--text-subtlest)', unstarted: 'var(--border-bold)', started: 'var(--brand)', completed: 'var(--success-bold)', canceled: 'var(--danger-bold)' }

/** Durum grubu dağılımı: renkli şerit + metin dökümü. */
export function Distribution({ issues, ctx }: { issues: Issue[]; ctx: Ctx }) {
  const counts: Record<string, number> = {}
  for (const i of issues) {
    const g = ctx.states.find((s) => s.id === i.stateId)?.group ?? 'backlog'
    counts[g] = (counts[g] ?? 0) + 1
  }
  return <DistributionCounts counts={counts} />
}

/** Aynı şerit, hazır grup sayılarından (http: sunucu toplamı). */
export function DistributionCounts({ counts }: { counts: Record<string, number> }) {
  const order = ['backlog', 'unstarted', 'started', 'completed', 'canceled']
  return (
    <div className="is-dist">
      <div className="is-distbar" role="img" aria-label={order.filter((g) => counts[g]).map((g) => `${GROUP_NAME[g]} ${counts[g]}`).join(', ') || 'İş yok'}>
        {order.map((g) => counts[g] ? <i key={g} className="dv-fx dv-bg" ref={dyn({ '--dv-fx': counts[g], '--dv-bg': GROUP_COLOR[g] })} /> : null)}
      </div>
      <ul className="is-legend">
        {order.filter((g) => counts[g]).map((g) => <li key={g}><span className="is-dot dv-bg" ref={dyn({ '--dv-bg': GROUP_COLOR[g] })} aria-hidden="true" />{GROUP_NAME[g]} {counts[g]}</li>)}
      </ul>
    </div>
  )
}

/** İşin tamamlanma günü: etkinlikteki son "Tamam" geçişi, yoksa güncellenme. */
export function doneDate(i: Issue): string {
  const a = [...i.activity].reverse().find((x) => x.field === 'Durum' && x.to === 'Tamam')
  return (a?.at ?? i.updatedAt).slice(0, 10)
}

/** Basit burndown: ideal çizgi ve gerçek kalan iş sayısı (bugüne kadar). */
export function Burndown({ cycle, issues }: { cycle: Cycle; issues: Issue[] }) {
  const total = issues.length
  const days = Math.max(1, diffDays(cycle.start, cycle.end))
  const W = 360
  const H = 160
  const pad = { l: 28, r: 8, t: 8, b: 20 }
  const x = (d: number) => pad.l + (d / days) * (W - pad.l - pad.r)
  const y = (v: number) => pad.t + (1 - (total ? v / total : 0)) * (H - pad.t - pad.b)
  const today = todayStr()
  const last = Math.min(days, Math.max(0, diffDays(cycle.start, today)))
  const doneDays = issues.filter((i) => i.status === 'done').map((i) => diffDays(cycle.start, doneDate(i)))
  const actual = Array.from({ length: last + 1 }, (_, d) => [x(d), y(total - doneDays.filter((dd) => dd <= d).length)] as const)
  const remaining = total - issues.filter((i) => i.status === 'done').length
  if (total === 0) return <p className="subtle">Burndown için işe ihtiyaç var.</p>
  return (
    <figure className="is-burn">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Burndown: ${total} işten ${remaining} tanesi kaldı`}>
        {[0, 0.5, 1].map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(total * t)} y2={y(total * t)} className="is-grid" />
            <text x={pad.l - 4} y={y(total * t) + 4} textAnchor="end" className="is-axis">{Math.round(total * t)}</text>
          </g>
        ))}
        <line x1={x(0)} y1={y(total)} x2={x(days)} y2={y(0)} className="is-ideal" />
        <polyline points={actual.map(([a, b]) => `${a},${b}`).join(' ')} className="is-actual" fill="none" />
        {actual.length > 0 && <circle cx={actual[actual.length - 1][0]} cy={actual[actual.length - 1][1]} r={3} className="is-actual-dot" />}
        <text x={pad.l} y={H - 4} className="is-axis">{rangeLabel(cycle.start, cycle.start).split(' –')[0]}</text>
        <text x={W - pad.r} y={H - 4} textAnchor="end" className="is-axis">{rangeLabel(cycle.end, cycle.end).split(' –')[0]}</text>
      </svg>
      <figcaption className="subtle">Kesikli: ideal. Düz: gerçek kalan iş ({remaining}).</figcaption>
    </figure>
  )
}

