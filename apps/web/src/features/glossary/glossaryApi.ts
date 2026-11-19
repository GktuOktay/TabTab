import { CreateGlossaryTermInput, GlossaryTerm, GlossaryTermList, type z } from '@tabtab/api-contract'
import { HttpClient } from '../../repo/http-client'
import { fail, succeed, type Result } from '../../repo/types'
import { DATA_SOURCE } from '../../repo'

// WP-19 (F-85): proje sözlüğü istemcisi. http modunda REST; mock modunda bellek içi liste (aynı arayüz).

export type GlossaryTermT = z.infer<typeof GlossaryTerm>
export type GlossaryInputT = z.input<typeof CreateGlossaryTermInput>
export type GlossaryPatchT = Partial<Pick<GlossaryTermT, 'term' | 'definition' | 'aliases' | 'links'>>

export interface GlossaryApi {
  list(q: { project?: string | undefined; q?: string | undefined }): Promise<Result<GlossaryTermT[]>>
  add(input: GlossaryInputT): Promise<Result<GlossaryTermT>>
  patch(id: string, patch: GlossaryPatchT): Promise<Result<GlossaryTermT>>
  remove(id: string): Promise<Result<null>>
}

export function createGlossaryApi(client: HttpClient): GlossaryApi {
  return {
    async list(q) {
      const p = new URLSearchParams()
      if (q.project) p.set('project', q.project)
      if (q.q) p.set('q', q.q)
      const qs = p.toString()
      const r = await client.request('GET', `/glossary${qs ? `?${qs}` : ''}`, { schema: GlossaryTermList })
      return r.ok ? succeed(r.data.items) : r
    },
    add: (input) => client.request('POST', '/glossary', { body: input, schema: GlossaryTerm }),
    patch: (id, patch) => client.request('PATCH', `/glossary/${id}`, { body: patch, schema: GlossaryTerm }),
    remove: (id) => client.request('DELETE', `/glossary/${id}`),
  }
}

const key = (s: string): string => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr')

/** Mock modu: bellek içi sözlük (sayfa yenilenince sıfırlanır). */
export function createMockGlossaryApi(): GlossaryApi {
  let rows: GlossaryTermT[] = []
  let n = 0
  return {
    async list({ project, q }) {
      const needle = q ? key(q) : ''
      return succeed(
        rows
          .filter((t) => (!project || t.projectId === project) && (!needle || key(t.term).includes(needle) || key(t.definition).includes(needle) || t.aliases.some((a) => key(a).includes(needle))))
          .sort((a, b) => key(a.term).localeCompare(key(b.term), 'tr')),
      )
    },
    async add(input) {
      if (rows.some((t) => t.projectId === input.projectId && key(t.term) === key(input.term))) return fail('validation_failed', 'Bu terim zaten var.', 422)
      const now = new Date().toISOString()
      const t: GlossaryTermT = { id: `gl-${++n}`, projectId: input.projectId, term: input.term.trim(), definition: input.definition.trim(), aliases: input.aliases ?? [], links: input.links ?? [], createdBy: 'ceo', createdAt: now, updatedAt: now }
      rows = [...rows, t]
      return succeed(t)
    },
    async patch(id, patch) {
      const cur = rows.find((t) => t.id === id)
      if (!cur) return fail('not_found', 'Terim bulunamadı.', 404)
      if (patch.term !== undefined && rows.some((t) => t.id !== id && t.projectId === cur.projectId && key(t.term) === key(patch.term!))) return fail('validation_failed', 'Bu terim zaten var.', 422)
      const next = { ...cur, ...patch, updatedAt: new Date().toISOString() }
      rows = rows.map((t) => (t.id === id ? next : t))
      return succeed(next)
    },
    async remove(id) {
      rows = rows.filter((t) => t.id !== id)
      return succeed(null)
    },
  }
}

let shared: GlossaryApi | undefined
/** Uygulama tekili: http modunda REST, mock modunda bellek içi. */
export const glossaryApi = (): GlossaryApi => (shared ??= DATA_SOURCE === 'http' ? createGlossaryApi(new HttpClient({ baseUrl: import.meta.env.VITE_API_BASE })) : createMockGlossaryApi())
