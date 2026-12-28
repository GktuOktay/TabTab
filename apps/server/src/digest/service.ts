import type { z } from 'zod'
import type { GenerateDigestInput } from '@tabtab/api-contract'
import type { Principal } from '@tabtab/domain'
import type { CoreDeps } from '../core/deps.js'
import { asAsync, asyncOf, type AsyncDb } from '../db/async.js'
import { notFound } from '../core/errors.js'
import { AppError } from '../http/problem.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { auditDiff } from '../work/common.js'
import { mapReport, type PlanningService } from '../planning/service.js'
import type { ReportRow } from '../planning/repo.js'
import { computeDigest, countsOf, type DigestData } from './aggregate.js'
import { digestMarkdown, digestTitle } from './markdown.js'
import { DEFAULT_TZ, isValidTz, parseWeekKey, previousWeek, weekOf, weekWindow, type IsoWeek } from './tz.js'

// Haftalık CEO özeti: ISO hafta başına tek `report` kaydı (tür `haftalik_ozet`, dahili). Üretim idempotenttir (hafta anahtarı kısmi tekil
// indekste), kayıt + denetim + bildirim tek işlemde yazılır. Özet çok projelidir; kayıt en eski aktif projeye bağlanır ama projesiz sayılır:
// proje süzgeci ve arşiv süzgeci onu saklamaz (barındıran proje arşivlense de CEO görür, yenileyebilir), ajana hiç görünmez (PlanningRepo).

export type GenerateInput = z.infer<typeof GenerateDigestInput>
export type DigestTrigger = 'manual' | 'job'
export interface GenerateResult {
  created: boolean
  refreshed: boolean
  row: ReportRow
}

const SYSTEM: Principal = { kind: 'system', job: 'digest' }

export class DigestService {
  constructor(
    private readonly d: CoreDeps,
    private readonly planning: PlanningService,
    private readonly tz: string = DEFAULT_TZ,
  ) {
    if (!isValidTz(tz)) throw new Error(`invalid digest timezone: ${tz}`)
  }

  private get db(): AsyncDb {
    return asyncOf(this.d.db)
  }

  get timezone(): string {
    return this.tz
  }

  private async existing(week: string): Promise<ReportRow | null> {
    return (await this.db.get("SELECT * FROM report WHERE kind = 'haftalik_ozet' AND period_key = ?", [week]) as ReportRow | undefined) ?? null
  }

  private currentWeek(): IsoWeek {
    return weekOf(new Date(this.d.clock.nowIso()), this.tz)
  }

  private data(w: IsoWeek): Promise<DigestData> {
    return computeDigest(this.db, { win: weekWindow(w, this.tz), tz: this.tz, now: this.d.clock.nowIso() })
  }

  /** Pano kartı: içinde bulunulan haftanın canlı sayıları ve son özet. */
  thisWeek() {
    return this.db.readTx(() => this.readThisWeek())
  }

  private async readThisWeek() {
    const w = this.currentWeek()
    const data = await this.data(w)
    const latest = await this.db.get("SELECT id, key, period_key AS week, created_at AS \"createdAt\" FROM report WHERE kind = 'haftalik_ozet' AND archived_at IS NULL ORDER BY period_key DESC NULLS LAST LIMIT 1") as { id: string; key: string; week: string; createdAt: string } | undefined
    return { week: data.week, from: data.from, to: data.to, counts: countsOf(data), latest: latest ?? null }
  }

  /** Özet kaydı ve yapısal verisi (CEO). */
  async get(p: Principal, ref: string): Promise<{ row: ReportRow; body: ReturnType<typeof mapReport>; data: DigestData }> {
    const { row, body } = (await asAsync(this.planning).get('reports', p, ref)) as { row: ReportRow; body: unknown }
    if (row.kind !== 'haftalik_ozet' || !row.data_json) throw notFound()
    return { row, body: body as ReturnType<typeof mapReport>, data: JSON.parse(row.data_json) as DigestData }
  }

  /**
   * Özeti üretir. `week` verilmezse içinde bulunulan hafta (hafta başından bugüne); zamanlanmış iş bir önceki tam haftayı ister.
   * Mevcut özet `refresh` olmadan olduğu gibi döner. İş çalıştırıcı, hafta bitmeden üretilmiş özeti hafta bitince tamamlar.
   */
  async generate(ctx: WriteCtx, input: GenerateInput, trigger: DigestTrigger = 'manual'): Promise<Written<GenerateResult>> {
    const wk = input.week ? parseWeekKey(input.week) : this.currentWeek()
    if (!wk) throw new AppError(422, 'validation_failed', 'Validation failed', 'Geçersiz hafta.', { errors: [{ path: 'week', message: 'Geçersiz hafta.' }] })
    const key = `${wk.year}-W${String(wk.week).padStart(2, '0')}`
    // Karar işlemin içinde: eşzamanlı iki üretim aynı haftayı iki kez açamaz.
    return this.d.uow.writeAsync(ctx, async (tx): Promise<GenerateResult> => {
      const cur = await this.existing(key)
      if (cur && !input.refresh) return { created: false, refreshed: false, row: cur }
      const host = await this.db.get("SELECT id, code FROM project WHERE archived_at IS NULL AND status <> 'archived' ORDER BY created_at, id LIMIT 1") as { id: string; code: string } | undefined
    if (!host && !cur) throw new AppError(409, 'rule_violation', 'Rule violation', 'Haftalık özet için en az bir proje gerekir.')
      const data = await this.data(wk)
      const md = digestMarkdown(data)
      const title = digestTitle(data)
      const json = JSON.stringify(data)
      const now = this.d.clock.nowIso()
      if (cur) {
        const fields: Record<string, string | number | null> = { title, body: md, data_json: json }
        // Zamanlanmış iş hafta kapanınca özeti tamamlar: yeniden okunmamış sayılır.
        if (trigger === 'job' && cur.status === 'read') Object.assign(fields, { status: 'unread', read_at: null })
        await asAsync(this.planning.repo).update('reports', cur.id, fields, now)
        const row = (await asAsync(this.planning.repo).raw('reports', cur.id)) as ReportRow
        await tx.audit({ action: 'generateDigest', recordType: 'report', recordId: row.id, ...auditDiff({ week: key }, { week: key, completed: data.completed.total }), summary: `Haftalık özet yenilendi: ${key}` })
        if (trigger === 'job') await this.notify(row, title)
        return { created: false, refreshed: true, row }
      }
      const row: ReportRow = {
        id: this.d.ids.next('rp'),
        key: `HO-${key}`,
        project_id: host!.id,
        phase_id: null,
        title,
        visibility: 'internal',
        created_at: now,
        updated_at: now,
        version: 1,
        archived_at: null,
        created_by: ctx.principal.kind === 'system' ? `system:${ctx.principal.job}` : ctx.principal.kind === 'agent' ? ctx.principal.agentId : 'ceo',
        status: 'unread',
        author_id: 'sistem',
        body: md,
        attachments: '[]',
        read_at: null,
        kind: 'haftalik_ozet',
        period_key: key,
        data_json: json,
      }
      await asAsync(this.planning.repo).insert('reports', row)
      await tx.audit({ action: 'generateDigest', recordType: 'report', recordId: row.id, ...auditDiff(null, { week: key, completed: data.completed.total, decisions: data.decisions.length }), summary: `Haftalık özet oluşturuldu: ${key}` })
      await this.notify(row, title)
      return { created: true, refreshed: false, row }
    })
  }

  private async notify(row: ReportRow, title: string): Promise<void> {
    await this.d.notifications.notifyAsync({ event: 'weekly_digest', title: `${title} hazır`, meta: 'sistem · haftalık özet', record: { type: 'report', id: row.id, visibility: 'internal' }, toPath: `/raporlar/haftalik/${row.id}`, internalTitle: true })
  }

  /**
   * Zamanlanmış iş: bir önceki tam haftanın özetini üretir; hafta bitmeden elle üretilmiş (kısmi) özet varsa tamamlar. Proje yoksa atlar.
   */
  async runScheduled(): Promise<{ week: string; created: boolean; refreshed: boolean; skipped?: string }> {
    const wk = previousWeek(this.currentWeek())
    const key = `${wk.year}-W${String(wk.week).padStart(2, '0')}`
    const cur = await this.existing(key)
    let partial = false
    if (cur?.data_json) partial = (JSON.parse(cur.data_json) as DigestData).partial
    if (cur && !partial) return { week: key, created: false, refreshed: false }
    try {
      const r = (await this.generate({ principal: SYSTEM, requestId: null }, { week: key, refresh: true }, 'job')).value
      return { week: key, created: r.created, refreshed: r.refreshed }
    } catch (e) {
      if (e instanceof AppError && e.status === 409) return { week: key, created: false, refreshed: false, skipped: 'no_project' }
      throw e
    }
  }
}
