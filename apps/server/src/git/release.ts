import type { z } from 'zod'
import type { CreateReleaseNotesInput } from '@tabtab/api-contract'
import type { CoreDeps } from '../core/deps.js'
import { validation } from '../core/errors.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { Scope } from '../core/scope.js'
import { asAsync, asyncOf } from '../db/async.js'
import { AppError } from '../http/problem.js'
import type { DocsService } from '../docs/service.js'
import { mustProjectAsync } from '../work/common.js'
import { keysIn } from './ci.js'
import type { GitReader } from './ports.js'
import type { GitRepo } from './repo.js'

// Sürüm notu taslağı (WP-11, F-117). İki ref (etiket) arasındaki commit'lerden; kapanan (done) işler ve birleşen PR'lar çıkarılır,
// müşteri ve teknik bölümlü bir BELGE TASLAĞI açılır. Yayın kararı ve düzenleme CEO'dadır (taslak, iç görünürlük).
// Commit ve PR başlıkları serbest metindir: tek satıra indirilir, işaretleme karakterleri temizlenir.

const clean = (s: string, max = 160): string => s.replace(/[\r\n]+/g, ' ').replace(/[<>`]/g, '').replace(/\s+/g, ' ').trim().slice(0, max)
const PR_REF = /(?:#|pull request #)(\d{1,7})\b/gi

interface IssueRowLite {
  id: string
  key: string
  title: string
  status: string
  visibility: 'customer' | 'internal'
}

export class ReleaseNotesService {
  constructor(
    private readonly d: CoreDeps,
    private readonly repo: GitRepo,
    private readonly reader: GitReader,
    private readonly docs: DocsService,
  ) {}

  private async issuesByKeys(projectId: string, keys: readonly string[]): Promise<IssueRowLite[]> {
    if (keys.length === 0) return []
    const ph = keys.map(() => '?').join(',')
    return (await asyncOf(this.d.db).all(`SELECT id, key, title, status, visibility FROM issue WHERE project_id = ? AND archived_at IS NULL AND key IN (${ph}) ORDER BY key`, [projectId, ...keys])) as IssueRowLite[]
  }

  async create(ctx: WriteCtx, ref: string, input: z.infer<typeof CreateReleaseNotesInput>): Promise<Written<{ documentId: string; documentKey: string; from: string; to: string; issues: number; pulls: number; commits: number }>> {
    const proj = await mustProjectAsync(asAsync(this.d.repo), Scope.of(ctx.principal), ref)
    const conn = await asAsync(this.repo).connection(proj.id)
    if (!conn) throw new AppError(409, 'rule_violation', 'Rule violation', 'The project has no git connection.', { subcode: 'git_not_connected' })
    let commits
    try {
      commits = await this.reader.range(conn.repo_path, input.from, input.to, { limit: 500 })
    } catch {
      throw validation({ path: 'from', code: 'ref_not_found' })
    }

    const keys = new Set<string>()
    const nums = new Set<number>()
    for (const c of commits) {
      for (const k of keysIn(`${c.subject}\n${c.body}`)) keys.add(k)
      for (const m of `${c.subject}\n${c.body}`.matchAll(PR_REF)) nums.add(Number(m[1]))
    }
    const merged = (await asAsync(this.repo).pulls(proj.id)).filter((p) => p.state === 'merged' && (nums.has(p.number) || keysIn(p.title).some((k) => keys.has(k))))
    for (const p of merged) for (const k of keysIn(p.title)) keys.add(k)
    const closed = (await this.issuesByKeys(proj.id, [...keys])).filter((i) => i.status === 'done')

    const title = clean(input.title ?? `Sürüm notu: ${input.to}`, 200)
    const customer = closed.filter((i) => i.visibility === 'customer')
    const lines: string[] = [`# ${title}`, '', `Aralık: \`${input.from}..${input.to}\` · ${commits.length} commit, ${closed.length} kapanan iş, ${merged.length} birleşen PR`, '', '_Taslak: yayımlamadan önce düzenleyin._', '']
    lines.push('## Müşteri notu', '')
    if (customer.length === 0) lines.push('Bu sürümde müşteriye görünür değişiklik kaydı yok.')
    else for (const i of customer) lines.push(`- ${clean(i.title)}`)
    lines.push('', '## Teknik not', '', '### Kapanan işler', '')
    if (closed.length === 0) lines.push('Kapanan iş yok.')
    else for (const i of closed) lines.push(`- ${i.key} ${clean(i.title)}`)
    lines.push('', '### Birleşen PR\'lar', '')
    if (merged.length === 0) lines.push('Birleşen PR yok.')
    else for (const p of merged) lines.push(`- #${p.number} ${clean(p.title)} (${clean(p.author, 60)})`)
    lines.push('', '### Commit\'ler', '')
    if (commits.length === 0) lines.push('Aralıkta commit yok.')
    else for (const c of commits.slice(0, 100)) lines.push(`- \`${c.sha.slice(0, 7)}\` ${clean(c.subject)}`)
    if (commits.length > 100) lines.push(`- … ve ${commits.length - 100} commit daha`)

    const w = await asAsync(this.docs).createDocument(ctx, { projectId: proj.id, title, body: lines.join('\n'), kind: 'rapor', status: 'draft', book: 'Sürüm notları', format: 'markdown', summary: `Sürüm notu taslağı: ${input.from}..${input.to}` })
    return { auditId: w.auditId, value: { documentId: w.value.row.id, documentKey: w.value.row.key, from: input.from, to: input.to, issues: closed.length, pulls: merged.length, commits: commits.length } }
  }
}
