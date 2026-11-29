import { PRIORITIES, peopleOf, type Ctx } from './model'

export interface Opt {
  value: string
  label: string
  color?: string
  avatar?: { short: string; color: string }
}

/* ---------- seçenek üreticiler ---------- */

export const stateOptions = (ctx: Ctx, projectId?: string): Opt[] => {
  const seen = new Set<string>()
  return ctx.states
    .filter((s) => (projectId ? s.projectId === projectId : true))
    .sort((a, b) => a.order - b.order)
    .filter((s) => (seen.has(s.slug) ? false : (seen.add(s.slug), true)))
    .map((s) => ({ value: s.slug, label: s.name, color: s.color }))
}
export const priorityOptions: Opt[] = PRIORITIES.map((p) => ({ value: p.value, label: p.label, color: p.color }))
export const peopleOptions = (ctx: Ctx): Opt[] => peopleOf(ctx).map((p) => ({ value: p.id, label: p.name, avatar: { short: p.short, color: p.color } }))
export const labelOptions = (ctx: Ctx, projectId: string): Opt[] => ctx.labels.filter((l) => l.projectId === projectId).map((l) => ({ value: l.id, label: l.name, color: l.color }))
export const cycleOptions = (ctx: Ctx, projectId: string): Opt[] => [{ value: '', label: 'Cycle yok' }, ...ctx.cycles.filter((c) => c.projectId === projectId).map((c) => ({ value: c.id, label: c.name }))]
export const moduleOptions = (ctx: Ctx, projectId: string): Opt[] => ctx.modules.filter((m) => m.projectId === projectId).map((m) => ({ value: m.id, label: m.name }))
