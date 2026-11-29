import { ProgressRing, StackedBar } from '../../ui/charts'

/** Plan özeti: ortalama faz ilerlemesi (halka) ve faz durumu dağılımı (yığın çubuk). */
export function PhaseSummary({ phases }: { phases: Array<{ progress: number; status: 'planned' | 'active' | 'done' }> }) {
  if (phases.length === 0) return null
  const avg = Math.round(phases.reduce((a, p) => a + p.progress, 0) / phases.length)
  const n = (s: 'planned' | 'active' | 'done') => phases.filter((p) => p.status === s).length
  return (
    <div className="wk-sumrow">
      <ProgressRing value={avg} size={56} stroke={6} label="Genel faz ilerlemesi" />
      <div className="wk-viz-bar">
        <StackedBar label="Faz durumları" segments={[{ label: 'Tamamlandı', value: n('done'), tone: 'success' }, { label: 'Yapılıyor', value: n('active'), tone: 'brand' }, { label: 'Planlandı', value: n('planned'), tone: 'neutral' }]} />
      </div>
    </div>
  )
}
