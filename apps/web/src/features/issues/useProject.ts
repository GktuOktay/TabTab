import type { Ctx } from './model'

export function useProject(ctx: Ctx, id: string) {
  return ctx.projects.find((p) => p.id === id)
}
