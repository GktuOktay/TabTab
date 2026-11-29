import { Button } from './Button'
import { DatePicker } from './Form'
import { ToggleChip } from './ToggleChip'
import { presetRange } from './DateRange.lib'

export interface DateRangeValue {
  from: string
  to: string
}

export interface DateRangeProps {
  from: string
  to: string
  onChange: (range: DateRangeValue) => void
  /** Hazır aralıklar (gün). Varsayılan 7 / 30 / 90. */
  presets?: number[]
  fromLabel?: string
  toLabel?: string
  /** Testler için "bugün". */
  today?: Date
  className?: string
}

/** İki `DatePicker` + hazır aralık çipleri (7g/30g/90g). Başlangıç bitişten sonra olamaz. */
export function DateRange({ from, to, onChange, presets = [7, 30, 90], fromLabel = 'Başlangıç', toLabel = 'Bitiş', today, className }: DateRangeProps) {
  return (
    <div className={['drange', className].filter(Boolean).join(' ')} role="group" aria-label="Tarih aralığı">
      <DatePicker label={fromLabel} value={from} max={to || undefined} onChange={(e) => onChange({ from: e.target.value, to })} />
      <DatePicker label={toLabel} value={to} min={from || undefined} onChange={(e) => onChange({ from, to: e.target.value })} />
      <div className="drange-presets">
        {presets.map((d) => {
          const r = presetRange(d, today)
          return (
            <ToggleChip key={d} pressed={from === r.from && to === r.to} onPressedChange={(on) => onChange(on ? r : { from: '', to: '' })}>
              Son {d} gün
            </ToggleChip>
          )
        })}
        {(from || to) && (
          <Button type="button" size="sm" variant="subtle" onClick={() => onChange({ from: '', to: '' })}>
            Temizle
          </Button>
        )}
      </div>
    </div>
  )
}
