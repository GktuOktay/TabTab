import { useRawProjects } from '../data/allProjects'
import { cx } from './cx'
import { dyn } from './dyn'
import { readableTextOn } from './contrast'

export interface ProjectBadgeProps {
  /** Kısa kod (SR, IA, TW, TT). */
  short: string
  /** Proje rengi. */
  color: string
  /** Logo dataURL'si. Verilmezse `short`+`color` ile projenin kayıtlı logosu aranır; logo yoksa renkli kod karesi çizilir. */
  logo?: string | null
  size?: 'md' | 'sm'
  /** Verilirse rozetin yanında yazılır (ör. proje adı). */
  name?: string
  /** Ekran okuyucu adı; `name` yoksa verin, yoksa süs sayılır. */
  title?: string
  className?: string
}

/** Proje logosu (yuvarlatılmış kare, `--r-sm`) ya da logo yoksa proje rengi + kısa kod karesi. Avatar, satır rozeti, kanban kartı, sohbet kanalı: her yerde aynı. */
export function ProjectBadge({ short, color, logo, size = 'md', name, title, className }: ProjectBadgeProps) {
  const projects = useRawProjects().data
  const stored = logo === undefined ? projects.find((p) => p.short === short && p.color === color)?.logo : undefined
  const src = logo === undefined ? stored : logo
  const labelled = title && !name
  const badge = (
    <span className={cx('pbadge', size === 'sm' && 'sm', src ? 'logo' : 'dv-bg')} ref={dyn({ '--dv-bg': src ? undefined : color, '--dv-fg': src ? undefined : readableTextOn(color) })} role={labelled ? 'img' : undefined} aria-label={labelled ? title : undefined} aria-hidden={labelled ? undefined : true}>
      {src ? <img src={src} alt="" draggable={false} /> : short}
    </span>
  )
  if (!name) return <span className={cx('pbadge-wrap', className)}>{badge}</span>
  return (
    <span className={cx('pbadge-wrap', className)}>
      {badge}
      <span className="pbadge-name">{name}</span>
    </span>
  )
}
