import { Check, ChevronDown, Layers } from 'lucide-react'
import { Checkbox } from './Form'
import { Popover } from './Popover'
import { ProjectBadge } from './ProjectBadge'
import { cx } from './cx'

export interface ScopeProject {
  id: string
  title: string
  short: string
  color: string
}

export interface ScopePickerProps {
  projects: ScopeProject[]
  /** Seçili proje id'leri. Boş = tüm projeler. */
  value: string[]
  onChange: (ids: string[]) => void
  /** Yalnız ikon (dar ekranda üst çubuk). */
  compact?: boolean
  className?: string
}

/** Kapsam seçici: çoklu seçim, proje rengi + kısa kod, "Tüm projeler". Sol menünün başında durur. */
export function ScopePicker({ projects, value, onChange, compact, className }: ScopePickerProps) {
  const all = value.length === 0 || value.length >= projects.length
  const picked = projects.filter((p) => value.includes(p.id))
  const toggle = (id: string) => {
    const cur = all ? projects.map((p) => p.id) : value
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
    // Hiçbiri kalmazsa tıklanan kalır; hepsi seçilirse "tüm projeler".
    onChange(next.length === 0 ? [id] : next.length >= projects.length ? [] : next)
  }
  const summary = all ? 'Tüm projeler' : picked.length === 1 ? picked[0].title : `${picked.length} proje`

  return (
    <Popover
      label="Proje kapsamı"
      className={className}
      trigger={(p) =>
        compact ? (
          <button type="button" className="ibtn" aria-label={`Kapsam: ${summary}`} {...p}>
            <Layers className="i" size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
        ) : (
          <button type="button" className="scope-btn" aria-label={`Kapsam: ${summary}. Değiştir`} {...p}>
            {all ? (
              <Layers className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <span className="scope-stack" aria-hidden="true">
                {picked.slice(0, 3).map((pr) => (
                  <ProjectBadge key={pr.id} short={pr.short} color={pr.color} size="sm" />
                ))}
              </span>
            )}
            <span className="txt">{summary}</span>
            <ChevronDown className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
        )
      }
      panelClassName="fpop scope-pop"
    >
      <div className="list" role="group" aria-label="Projeler">
        <Checkbox
          checked={all}
          onChange={() => onChange([])}
          label={
            <>
              <Layers className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
              <span className="grow">Tüm projeler</span>
            </>
          }
        />
        <div className="sep" />
        {projects.map((p) => {
          const on = all || value.includes(p.id)
          return (
            <Checkbox
              key={p.id}
              className={cx(on && 'on')}
              checked={on}
              onChange={() => toggle(p.id)}
              label={
                <>
                  <ProjectBadge short={p.short} color={p.color} size="sm" />
                  <span className="grow">{p.title}</span>
                  {on && !all && <Check className="i" size={14} strokeWidth={1.75} aria-hidden="true" />}
                </>
              }
            />
          )
        })}
      </div>
    </Popover>
  )
}
