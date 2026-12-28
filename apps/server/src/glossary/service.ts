import { namedScopeAsync } from '../work/named-scope.js'
import type { z } from 'zod'
import type { CreateGlossaryTermInput, GlossaryTermPatch, ListGlossaryQuery } from '@tabtab/api-contract'
import type { Principal } from '@tabtab/domain'
import type { CoreDeps } from '../core/deps.js'
import { asAsync, asyncOf, type AsyncDb } from '../db/async.js'
import { notFound, validation } from '../core/errors.js'
import { Scope } from '../core/scope.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { actorLabel, guardProjectWriteAsync, mustProjectAsync } from '../work/common.js'

// Proje sözlüğü (WP-19, F-85). Kapsam `Scope` ile (varsayılan-red); müşteri görünümünde sözlük yoktur (boş döner, yazma 404).
// Metinler düz metindir; tanım ve takma adlar ekranda yalnız metin olarak gösterilir (HTML yorumlanmaz).

type Input = z.infer<typeof CreateGlossaryTermInput>
type Patch = z.infer<typeof GlossaryTermPatch>
type Query = z.infer<typeof ListGlossaryQuery>

interface Row {
  id: string
  project_id: string
  term: string
  term_key: string
  definition: string
  aliases_json: string
  links_json: string
  created_by: string
  created_at: string
  updated_at: string
}

/** Terim anahtarı: Türkçe büyük/küçük harf kuralıyla küçültülmüş ve boşlukları sadeleştirilmiş. */
export const termKey = (t: string): string => t.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr')
const cleanTerm = (t: string): string => t.trim().replace(/\s+/g, ' ')
const arr = <T>(s: string): T[] => {
  try {
    const v: unknown = JSON.parse(s)
    return Array.isArray(v) ? (v as T[]) : []
  } catch {
    return []
  }
}

export class GlossaryService {
  constructor(private readonly d: CoreDeps) {}

  private get db(): AsyncDb {
    return asyncOf(this.d.db)
  }

  private view(r: Row) {
    return {
      id: r.id,
      projectId: r.project_id,
      term: r.term,
      definition: r.definition,
      aliases: arr<string>(r.aliases_json),
      links: arr<{ label: string; href: string }>(r.links_json),
      createdBy: r.created_by,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }
  }

  async list(p: Principal, q: Query): Promise<Array<ReturnType<GlossaryService['view']>>> {
    // Tek proje adlandırıldıysa arşivliyse yalnız CEO görür (REQ-4); ajan/müşteride `withArchived` etkisiz.
    if (Scope.of(p).customer) return []
    // Kapsam çözümü ile sorgu tek anlık görüntüyü görsün (arada arşivlenen projenin terimi sızmasın).
    return this.db.readTx(async () => {
      const named = await namedScopeAsync(asAsync(this.d.repo), p, q.project ? [q.project] : undefined)
      const w = named.scope.where({ project: 'g.project_id' })
      const sql = [w.sql]
      const params: unknown[] = [...w.params]
      if (named.ids) {
        const ids = named.ids
        if (ids.length === 0) throw notFound()
        sql.push('g.project_id = ?')
        params.push(ids[0])
      }
      if (q.q) {
        const like = `%${termKey(q.q).replace(/[\\%_]/g, '\\$&')}%`
        sql.push("(lower(g.term_key) LIKE lower(?) ESCAPE '\\' OR lower(g.definition) LIKE lower(?) ESCAPE '\\' OR lower(g.aliases_json) LIKE lower(?) ESCAPE '\\')")
        params.push(like, like, like)
      }
      const rows = (await this.db.all(`SELECT g.* FROM glossary_term g WHERE ${sql.join(' AND ')} ORDER BY g.term_key, g.id LIMIT ?`, [...params, q.limit])) as Row[]
      return rows.map((r) => this.view(r))
    })
  }

  /** Kimlikle yazma yolu: arşivli projenin kaydı bulunur (kapsam dışı 404), çağıran `guardProjectWrite` ile 409 verir. */
  private async row(p: Principal, id: string): Promise<Row> {
    const scope = Scope.of(p).forWriteGuard()
    if (scope.customer) throw notFound()
    const w = scope.where({ project: 'g.project_id' })
    const r = (await this.db.get(`SELECT g.* FROM glossary_term g WHERE g.id = ? AND ${w.sql}`, [id, ...w.params])) as Row | undefined
    if (!r) throw notFound()
    return r
  }

  /** Takma ad ya da terim başka bir terimle çakışıyor mu (yalnız terim adları tekildir; takma ad çakışması uyarı değil hata değildir). */
  private async assertFreeTerm(projectId: string, key: string, exceptId?: string): Promise<void> {
    const r = (await this.db.get('SELECT id FROM glossary_term WHERE project_id = ? AND term_key = ?', [projectId, key])) as { id: string } | undefined
    if (r && r.id !== exceptId) throw validation({ path: 'term', code: 'duplicate' })
  }

  async add(ctx: WriteCtx, input: Input): Promise<Written<ReturnType<GlossaryService['view']>>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      if (scope.customer) throw notFound()
      const project = await mustProjectAsync(asAsync(this.d.repo), scope, input.projectId)
      const term = cleanTerm(input.term)
      const key = termKey(term)
      await this.assertFreeTerm(project.id, key)
      const now = this.d.clock.nowIso()
      const row: Row = {
        id: this.d.ids.next('gl'),
        project_id: project.id,
        term,
        term_key: key,
        definition: input.definition,
        aliases_json: JSON.stringify([...new Set(input.aliases.map(cleanTerm))]),
        links_json: JSON.stringify(input.links),
        created_by: actorLabel(ctx.principal),
        created_at: now,
        updated_at: now,
      }
      await this.db.run(
        'INSERT INTO glossary_term (id, project_id, term, term_key, definition, aliases_json, links_json, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
        [row.id, row.project_id, row.term, row.term_key, row.definition, row.aliases_json, row.links_json, row.created_by, row.created_at, row.updated_at],
      )
      await tx.audit({ action: 'addGlossaryTerm', recordType: 'glossary_term', recordId: row.id, after: { term: row.term }, summary: `Sözlüğe terim eklendi: ${row.term}` })
      return this.view(row)
    })
  }

  async patch(ctx: WriteCtx, id: string, input: Patch): Promise<Written<ReturnType<GlossaryService['view']>>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await this.row(ctx.principal, id)
      await guardProjectWriteAsync(asAsync(this.d.repo), cur)
      const term = input.term !== undefined ? cleanTerm(input.term) : cur.term
      const key = termKey(term)
      if (key !== cur.term_key) await this.assertFreeTerm(cur.project_id, key, cur.id)
      const next: Row = {
        ...cur,
        term,
        term_key: key,
        definition: input.definition ?? cur.definition,
        aliases_json: input.aliases ? JSON.stringify([...new Set(input.aliases.map(cleanTerm))]) : cur.aliases_json,
        links_json: input.links ? JSON.stringify(input.links) : cur.links_json,
        updated_at: this.d.clock.nowIso(),
      }
      await this.db.run('UPDATE glossary_term SET term = ?, term_key = ?, definition = ?, aliases_json = ?, links_json = ?, updated_at = ? WHERE id = ?', [next.term, next.term_key, next.definition, next.aliases_json, next.links_json, next.updated_at, id])
      await tx.audit({ action: 'updateGlossaryTerm', recordType: 'glossary_term', recordId: id, before: { term: cur.term }, after: { term: next.term }, summary: `Sözlük terimi güncellendi: ${next.term}` })
      return this.view(next)
    })
  }

  async remove(ctx: WriteCtx, id: string): Promise<Written<{ id: string }>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await this.row(ctx.principal, id)
      await guardProjectWriteAsync(asAsync(this.d.repo), cur)
      await this.db.run('DELETE FROM glossary_term WHERE id = ?', [id])
      await tx.audit({ action: 'removeGlossaryTerm', recordType: 'glossary_term', recordId: id, before: { term: cur.term }, summary: `Sözlük terimi silindi: ${cur.term}` })
      return { id }
    })
  }
}
