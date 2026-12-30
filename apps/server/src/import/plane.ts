import { createHash } from 'node:crypto'
import type { Principal } from '@tabtab/domain'
import type { CoreDeps } from '../core/deps.js'
import { Scope } from '../core/scope.js'
import { sanitizeMarkdown } from '../content/sanitize.js'
import type { ProjectService } from '../work/projects.js'
import type { IssueRow, ProjectRow, WindowRow } from '../work/rows.js'
import { auditDiff } from '../work/common.js'
import { nextCounterAsync, raiseCounterAsync } from '../core/rowops.js'
import { assertOutsideTx } from '../db/async.js'
import { htmlToMarkdown, htmlToText, norm } from './bookstack.js'

// Plane aktarımı (spec-0006 §3). Girdi bir dump (proje → durum/etiket/cycle/modül/iş → yorum/ilişki/ek üst verisi);
// `fetchPlaneDump` canlı Plane REST API v1'den aynı biçimi üretir. İdempotent: her kaynak nesne `import_map`'te tek kayıt
// (source = `plane:<tür>`); ikinci çalıştırma aynı içerikte sıfır yazma; TabTab'ta düzeltilen iş ezilmez (kaynak özeti + satır özeti).

export interface PlMember {
  id: string
  display_name?: string
  email?: string
  first_name?: string
  last_name?: string
}
export interface PlState {
  id: string
  name: string
  group: string
  color?: string
}
export interface PlLabel {
  id: string
  name: string
  color?: string
}
export interface PlComment {
  id: string
  comment_html?: string
  comment_stripped?: string
  created_at?: string
  /** Üye kimliği ya da ad. */
  actor?: string
}
export interface PlAttachment {
  id: string
  name?: string
  size?: number
  attributes?: { name?: string; size?: number }
  created_at?: string
}
export interface PlRelations {
  blocking?: Array<string | { id: string }>
  blocked_by?: Array<string | { id: string }>
  duplicate?: Array<string | { id: string }>
  relates_to?: Array<string | { id: string }>
}
export interface PlIssue {
  id: string
  sequence_id: number
  name: string
  description_html?: string
  description_stripped?: string
  priority?: string | null
  state?: string
  assignees?: string[]
  labels?: string[]
  parent?: string | null
  start_date?: string | null
  target_date?: string | null
  estimate_point?: string | number | null
  created_at?: string
  updated_at?: string
  created_by?: string
  cycle?: string | null
  modules?: string[]
  relations?: PlRelations
  comments?: PlComment[]
  attachments?: PlAttachment[]
}
export interface PlCycle {
  id: string
  name: string
  description?: string
  start_date?: string | null
  end_date?: string | null
  issue_ids?: string[]
}
export interface PlModule {
  id: string
  name: string
  description?: string
  start_date?: string | null
  target_date?: string | null
  status?: string
  lead?: string | null
  issue_ids?: string[]
}
export interface PlProject {
  id: string
  identifier: string
  name: string
  description?: string
  states?: PlState[]
  labels?: PlLabel[]
  cycles?: PlCycle[]
  modules?: PlModule[]
  issues?: PlIssue[]
}
export interface PlDump {
  workspace?: { slug?: string; name?: string }
  members?: PlMember[]
  projects: PlProject[]
}

export interface PlaneImportOptions {
  /** Plane tanımlayıcısı (ya da proje adı) → TabTab proje kodu. */
  projectMap?: Record<string, string>
  /** Plane üyesi (ad, e-posta ya da kimlik) → `ceo` ya da ajan kimliği. */
  memberMap?: Record<string, string>
  /** Eşlenmeyen atananlar için (varsayılan `ceo`). */
  defaultAssignee?: string
}

interface Counts4 {
  created: number
  updated: number
  unchanged: number
  conflict: number
}
export interface PlaneReport {
  projects: Array<{ identifier: string; project: string; projectCreated: boolean }>
  issues: Counts4
  labels: { created: number; reused: number }
  cycles: { created: number; unchanged: number }
  modules: { created: number; unchanged: number }
  relations: { added: number }
  comments: { added: number }
  notes: { assignees: number; attachments: number }
  /** İnsan okur özet satırları (kuru çalıştırma farkı). */
  changes: string[]
  warnings: string[]
}

const SOURCE = 'plane'
const IMPORT_PRINCIPAL: Principal = { kind: 'system', job: 'import-plane' }
const ACTOR = 'system:import-plane'
const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex')
const AGENT_ID = /^[a-z][a-z0-9-]{1,39}$/

type IssueStatus = IssueRow['status']
type Priority = IssueRow['priority']

/** Plane durum grubu (+ ad ipuçları) → TabTab'ın sabit yedi durumu. */
export function mapState(group: string, name: string): IssueStatus {
  const n = norm(name)
  switch (group.toLowerCase()) {
    case 'backlog':
      return 'backlog'
    case 'unstarted':
      return 'todo'
    case 'started':
      if (/REVIEW|INCELEME|KONTROL/.test(n)) return 'review'
      if (/BLOCK|ENGEL|BEKLE/.test(n)) return 'blocked'
      return 'doing'
    case 'completed':
      return 'done'
    case 'cancelled':
    case 'canceled':
      return 'canceled'
    default:
      return 'backlog'
  }
}

const PRIORITIES = new Set<Priority>(['urgent', 'high', 'medium', 'low', 'none'])
const day = (s: string | null | undefined): string | null => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null)
const idOf = (x: string | { id: string }): string => (typeof x === 'string' ? x : x.id)

const mapModuleStatus = (s: string | undefined): string => {
  switch ((s ?? '').toLowerCase().replace(/[\s_-]/g, '')) {
    case 'inprogress':
      return 'active'
    case 'paused':
    case 'cancelled':
    case 'canceled':
      return 'paused'
    case 'completed':
      return 'done'
    default:
      return 'planned'
  }
}

interface MapRow {
  record_type: string
  record_id: string
  content_hash: string
}

export class PlaneImportService {
  constructor(
    private readonly d: CoreDeps,
    private readonly projects: ProjectService,
  ) {}

  private get repo(): CoreDeps['repo'] {
    return this.d.repo
  }

  private async mapGet(kind: string, id: string): Promise<MapRow | null> {
    return (await this.d.db.get('SELECT record_type, record_id, content_hash FROM import_map WHERE source = ? AND source_id = ?', [`${SOURCE}:${kind}`, id]) as MapRow | undefined) ?? null
  }

  private async mapSet(kind: string, id: string, type: string, recordId: string, hash = ''): Promise<void> {
    await this.d.db.run('INSERT INTO import_map (source, source_id, record_type, record_id, content_hash) VALUES (?, ?, ?, ?, ?) ON CONFLICT (source, source_id) DO UPDATE SET record_type = excluded.record_type, record_id = excluded.record_id, content_hash = excluded.content_hash', [`${SOURCE}:${kind}`, id, type, recordId, hash])
  }

  /** Var olan projeye aktarım yazmadır: arşivliyse proje atlanır, hiçbir kayıt yazılmaz (spec-0018 REQ-6). */
  private existing(project: ProjectRow, label: string, warnings: string[]): { project: ProjectRow; created: boolean } | null {
    if (project.archived_at !== null) {
      warnings.push(`Proje atlandı (project_archived): ${label}`)
      return null
    }
    return { project, created: false }
  }

  private async resolveProject(p: PlProject, opts: PlaneImportOptions, warnings: string[]): Promise<{ project: ProjectRow; created: boolean } | null> {
    // Proje çözümü ile eşleme kaydı aynı yazma işlemindedir: okunan eşleme yazma anında geçerlidir.
    return (await this.d.uow.writeAsync({ principal: IMPORT_PRINCIPAL, requestId: null }, () => this.findProject(p, opts, warnings))).value
  }

  private async findProject(p: PlProject, opts: PlaneImportOptions, warnings: string[]): Promise<{ project: ProjectRow; created: boolean } | null> {
    const repo = this.repo
    const sys = Scope.of({ kind: 'system', job: 'import-plane' })
    const mapped = opts.projectMap ? Object.entries(opts.projectMap).find(([k]) => norm(k) === norm(p.identifier) || norm(k) === norm(p.name))?.[1] : undefined
    if (mapped) {
      const hit = await repo.projectByRef(sys, mapped)
      if (hit) return this.existing(hit, p.identifier, warnings)
    }
    const prev = await this.mapGet('project', p.id)
    if (prev) {
      const hit = await repo.projectByRef(sys, prev.record_id)
      if (hit) return this.existing(hit, p.identifier, warnings)
    }
    const all = await this.d.db.all('SELECT * FROM project') as ProjectRow[]
    const hit = all.find((x) => norm(x.code) === norm(p.identifier) || norm(x.title) === norm(p.name))
    if (hit) return this.existing(hit, p.identifier, warnings)
    const code = (mapped ?? p.identifier).toUpperCase()
    if (!/^[A-Z]{2,5}$/.test(code)) {
      warnings.push(`Proje atlandı (tanımlayıcı 2-5 harf A-Z değil, --project-map ile kod verin): ${p.identifier} / ${p.name}`)
      return null
    }
    if (all.some((x) => x.code === code)) {
      warnings.push(`Proje atlandı (kod çakışması): ${code}`)
      return null
    }
    const now = this.d.clock.nowIso().slice(0, 10)
    const end = `${Number(now.slice(0, 4)) + 1}${now.slice(4)}`
    const w = await this.projects.create({ principal: IMPORT_PRINCIPAL, requestId: null }, { code, title: p.name.slice(0, 200), startDate: now, targetDate: end, ...(p.description ? { description: htmlToText(p.description).slice(0, 20_000) } : {}) })
    const created = (await repo.projectByRef(sys, w.value.id))!
    await this.mapSet('project', p.id, 'project', created.id)
    return { project: created, created: true }
  }

  async import(dump: PlDump, opts: PlaneImportOptions = {}): Promise<PlaneReport> {
    const r: PlaneReport = {
      projects: [],
      issues: { created: 0, updated: 0, unchanged: 0, conflict: 0 },
      labels: { created: 0, reused: 0 },
      cycles: { created: 0, unchanged: 0 },
      modules: { created: 0, unchanged: 0 },
      relations: { added: 0 },
      comments: { added: 0 },
      notes: { assignees: 0, attachments: 0 },
      changes: [],
      warnings: [],
    }
    const members = new Map<string, PlMember>((dump.members ?? []).map((m) => [m.id, m]))
    for (const p of dump.projects) {
      const resolved = await this.resolveProject(p, opts, r.warnings)
      if (!resolved) continue
      const { project, created } = resolved
      r.projects.push({ identifier: p.identifier, project: project.code, projectCreated: created })
      if (created) r.changes.push(`yeni proje: ${project.code} (${p.name})`)
      await this.d.uow.writeAsync({ principal: IMPORT_PRINCIPAL, requestId: null }, async (tx) => {
        await this.mapSet('project', p.id, 'project', project.id)
        const before = this.writes(r)
        await this.importProject(project, p, members, opts, r)
        if (this.writes(r) !== before || created) {
          await tx.audit({ via: 'cli', action: 'importPlane', recordType: 'project', recordId: project.id, ...auditDiff(null, { via: 'import', source: 'plane', project: p.identifier, issues: r.issues, labels: r.labels, cycles: r.cycles, modules: r.modules, relations: r.relations.added, comments: r.comments.added }), summary: `${project.code}: Plane aktarımı`, payload: { via: 'import', source: 'plane' } })
        }
      })
    }
    return r
  }

  private writes(r: PlaneReport): number {
    return r.issues.created + r.issues.updated + r.labels.created + r.cycles.created + r.modules.created + r.relations.added + r.comments.added + r.notes.assignees + r.notes.attachments
  }

  private memberName(members: Map<string, PlMember>, ref: string | undefined): string {
    if (!ref) return 'bilinmiyor'
    const m = members.get(ref)
    if (!m) return ref
    return m.display_name ?? ([m.first_name, m.last_name].filter(Boolean).join(' ') || m.email) ?? ref
  }

  /** Plane üyesi → TabTab atananı (`ceo` / ajan kimliği). */
  private assigneeOf(members: Map<string, PlMember>, ref: string, opts: PlaneImportOptions, warnings: string[]): string {
    const def = opts.defaultAssignee ?? 'ceo'
    const m = members.get(ref)
    const keys = [ref, m?.display_name, m?.email, m ? this.memberName(members, ref) : undefined].filter((x): x is string => !!x)
    const hit = Object.entries(opts.memberMap ?? {}).find(([k]) => keys.some((x) => norm(x) === norm(k)))?.[1]
    const v = hit ?? def
    if (v !== 'ceo' && !AGENT_ID.test(v)) {
      warnings.push(`Atanan değeri geçersiz (${v}); ${def} kullanıldı`)
      return def
    }
    return v
  }

  private async importProject(project: ProjectRow, p: PlProject, members: Map<string, PlMember>, opts: PlaneImportOptions, r: PlaneReport): Promise<void> {
    const { ids } = this.d
    const repo = this.repo
    const db = this.d.db
    const now = this.d.clock.nowIso()

    // durumlar: kaynak durum kimliği → TabTab durumu
    const stateById = new Map<string, IssueStatus>()
    for (const s of p.states ?? []) stateById.set(s.id, mapState(s.group, s.name))

    // etiketler
    const labelId = new Map<string, string>()
    for (const l of p.labels ?? []) {
      const prev = await this.mapGet('label', l.id)
      if (prev) {
        labelId.set(l.id, prev.record_id)
        continue
      }
      const ex = await this.d.db.get('SELECT id FROM label WHERE project_id = ? AND name = ?', [project.id, l.name]) as { id: string } | undefined
      if (ex) {
        labelId.set(l.id, ex.id)
        await this.mapSet('label', l.id, 'label', ex.id)
        r.labels.reused++
        continue
      }
      const id = ids.next('lb')
      await repo.insertLabel({ id, project_id: project.id, name: l.name.slice(0, 80), color: /^#[0-9a-f]{6}$/i.test(l.color ?? '') ? l.color! : '#6b7280' })
      await this.mapSet('label', l.id, 'label', id)
      labelId.set(l.id, id)
      r.labels.created++
      r.changes.push(`yeni etiket: ${project.code}/${l.name}`)
    }

    // cycle ve modüller
    const cycleOf = new Map<string, string>() // plane issue id → tabtab cycle id
    const cycleId = new Map<string, string>()
    for (const c of p.cycles ?? []) {
      let id = (await this.mapGet('cycle', c.id))?.record_id
      if (id) r.cycles.unchanged++
      else {
        id = ids.next('cy')
        const start = day(c.start_date) ?? now.slice(0, 10)
        const end = day(c.end_date) ?? start
        const today = now.slice(0, 10)
        const row: WindowRow & { created_by: string } = { id, key: `${project.code}-C${await nextCounterAsync(db, project.id, 'cycle')}`, project_id: project.id, phase_id: null, title: c.name.slice(0, 200), status: end < today ? 'done' : start <= today ? 'active' : 'planned', visibility: 'internal', created_at: now, updated_at: now, version: 1, start, end: end < start ? start : end, description: htmlToText(c.description ?? '').slice(0, 20_000), created_by: ACTOR }
        await repo.insertWindow('cycle', row)
        await this.mapSet('cycle', c.id, 'cycle', id)
        r.cycles.created++
        r.changes.push(`yeni cycle: ${row.key} (${c.name})`)
      }
      cycleId.set(c.id, id)
      for (const iid of c.issue_ids ?? []) cycleOf.set(iid, id)
    }
    const moduleOf = new Map<string, string[]>()
    for (const m of p.modules ?? []) {
      let id = (await this.mapGet('module', m.id))?.record_id
      if (id) r.modules.unchanged++
      else {
        id = ids.next('md')
        const start = day(m.start_date) ?? now.slice(0, 10)
        const end = day(m.target_date) ?? start
        const lead = m.lead ? this.assigneeOf(members, m.lead, opts, r.warnings) : null
        const row: WindowRow & { created_by: string } = { id, key: `${project.code}-M${await nextCounterAsync(db, project.id, 'module')}`, project_id: project.id, phase_id: null, title: m.name.slice(0, 200), status: mapModuleStatus(m.status), visibility: 'internal', created_at: now, updated_at: now, version: 1, start, end: end < start ? start : end, description: htmlToText(m.description ?? '').slice(0, 20_000), lead, created_by: ACTOR }
        await repo.insertWindow('module', row)
        await this.mapSet('module', m.id, 'module', id)
        r.modules.created++
        r.changes.push(`yeni modül: ${row.key} (${m.name})`)
      }
      for (const iid of m.issue_ids ?? []) moduleOf.set(iid, [...(moduleOf.get(iid) ?? []), id])
    }

    // işler (sıra no ile)
    const issues = [...(p.issues ?? [])].sort((a, b) => a.sequence_id - b.sequence_id)
    const issueId = new Map<string, string>() // plane id → tabtab id
    for (const it of issues) {
      const id = await this.importIssue(project, it, stateById, labelId, cycleOf.get(it.id) ?? (it.cycle ? cycleId.get(it.cycle) : undefined) ?? null, [...new Set([...(await Promise.all((it.modules ?? []).map(async (m) => (await this.mapGet('module', m))?.record_id))).filter((x): x is string => !!x), ...(moduleOf.get(it.id) ?? [])])], members, opts, r)
      if (id) issueId.set(it.id, id)
    }
    // sayaç büyük numaranın üstüne
    const maxSeq = issues.reduce((m, i) => Math.max(m, i.sequence_id), 0)
    await raiseCounterAsync(db, project.id, 'issue', maxSeq + 1)

    // üst iş + ilişki + yorum + not (hepsi kimlikler çözüldükten sonra)
    for (const it of issues) {
      const id = issueId.get(it.id)
      if (!id) continue
      if (it.parent && issueId.has(it.parent)) {
        const cur = await this.d.db.get('SELECT parent_id FROM issue WHERE id = ?', [id]) as { parent_id: string | null }
        if (cur.parent_id === null && !await this.mapGet('parent', it.id)) {
          await this.d.db.run('UPDATE issue SET parent_id = ? WHERE id = ?', [issueId.get(it.parent), id])
          await this.mapSet('parent', it.id, 'issue', id)
        }
      } else if (it.parent) r.warnings.push(`${project.code}-${it.sequence_id}: üst iş aktarımda yok (${it.parent})`)
      await this.importRelations(it, id, issueId, r)
      await this.importComments(it, id, members, r)
      await this.importNotes(it, id, project, members, opts, r)
    }
  }

  /* ----- iş ----- */

  private async importIssue(project: ProjectRow, it: PlIssue, stateById: Map<string, IssueStatus>, labelId: Map<string, string>, cycleId: string | null, moduleIds: string[], members: Map<string, PlMember>, opts: PlaneImportOptions, r: PlaneReport): Promise<string | null> {
    const { ids } = this.d
    const repo = this.repo
    const key = `${project.code}-${it.sequence_id}`
    const status: IssueStatus = (it.state ? stateById.get(it.state) : undefined) ?? 'backlog'
    const priority: Priority = PRIORITIES.has((it.priority ?? 'none') as Priority) ? ((it.priority ?? 'none') as Priority) : 'none'
    const body = sanitizeMarkdown(it.description_html !== undefined && it.description_html !== '' ? htmlToMarkdown(it.description_html) : (it.description_stripped ?? '')).text.slice(0, 50_000)
    const assignees = (it.assignees ?? []).map((a) => this.assigneeOf(members, a, opts, r.warnings))
    const assignee = assignees[0] ?? null
    const est = Number(it.estimate_point)
    const mapped = { title: it.name.slice(0, 200), body, status, priority, assignee, start_date: day(it.start_date), due: day(it.target_date), estimate: Number.isFinite(est) && est >= 0 ? est : 0 }
    const srcHash = sha256(JSON.stringify({ ...mapped, parent: it.parent ?? null, cycle: cycleId, updated: it.updated_at ?? '' }))
    // SQLite yarım vekil çiftini U+FFFD olarak saklar; özet aynı metni görmeli.
    const rowHash = (row: Pick<IssueRow, 'title' | 'body' | 'status' | 'priority' | 'assignee' | 'start_date' | 'due' | 'estimate'>): string => sha256(JSON.stringify({ title: row.title.replace(/\p{Cs}/gu, '\ufffd'), body: row.body.replace(/\p{Cs}/gu, '\ufffd'), status: row.status, priority: row.priority, assignee: row.assignee, start_date: row.start_date, due: row.due, estimate: row.estimate }))

    const prev = await this.mapGet('issue', it.id)
    if (prev) {
      const [prevSrc, prevRow] = prev.content_hash.split(':')
      const cur = await repo.rawIssue(prev.record_id)
      if (!cur) return null
      await this.attach(cur.id, project, labelId, it, moduleIds)
      if (prevSrc === srcHash) {
        r.issues.unchanged++
        return cur.id
      }
      if (prevRow !== rowHash(cur)) {
        r.issues.conflict++
        r.warnings.push(`${key}: TabTab'ta düzeltilmiş, Plane değişikliği uygulanmadı`)
        await this.mapSet('issue', it.id, 'issue', cur.id, `${srcHash}:${prevRow}`)
        return cur.id
      }
      const state = (await repo.stateBySlug(project.id, status))!
      const now = this.d.clock.nowIso()
      await this.d.db.run('UPDATE issue SET title = ?, body = ?, status = ?, state_id = ?, priority = ?, assignee = ?, start_date = ?, due = ?, estimate = ?, cycle_id = ?, version = version + 1, updated_at = ? WHERE id = ?', [mapped.title, mapped.body, status, state.id, priority, assignee, mapped.start_date, mapped.due, mapped.estimate, cycleId, it.updated_at ?? now, cur.id])
      await repo.insertActivity({ id: ids.next('ac'), issue_id: cur.id, at: now, actor: ACTOR, kind: 'updated', field: 'plane', from: null, to: null, text: null, visibility: 'internal' })
      await this.mapSet('issue', it.id, 'issue', cur.id, `${srcHash}:${rowHash({ ...cur, ...mapped })}`)
      r.issues.updated++
      r.changes.push(`güncellendi: ${key} ${mapped.title}`)
      return cur.id
    }

    if (await this.d.db.get('SELECT 1 FROM issue WHERE project_id = ? AND key = ?', [project.id, key])) {
      r.warnings.push(`${key}: aynı anahtarlı iş zaten var (Plane'den gelmedi), atlandı`)
      return null
    }
    const state = (await repo.stateBySlug(project.id, status))!
    const created = it.created_at ?? this.d.clock.nowIso()
    const row: IssueRow = { id: ids.next('is'), key, project_id: project.id, phase_id: null, title: mapped.title, status, visibility: 'internal', created_at: created, updated_at: it.updated_at ?? created, version: 1, archived_at: null, created_by: `plane:${this.memberName(members, it.created_by)}`.slice(0, 120), sequence: it.sequence_id, body, state_id: state.id, priority, assignee, cycle_id: cycleId, parent_id: null, spec_ref: null, start_date: mapped.start_date, due: mapped.due, estimate: mapped.estimate, paused: 0, blocked_by_spec_id: null, blocked_prev_status: null, sort_key: `${String(it.sequence_id).padStart(8, '0')}5`, task_json: null }
    await repo.insertIssue(row)
    await repo.insertActivity({ id: ids.next('ac'), issue_id: row.id, at: created, actor: row.created_by, kind: 'created', field: null, from: null, to: null, text: null, visibility: 'internal' })
    await this.mapSet('issue', it.id, 'issue', row.id, `${srcHash}:${rowHash(row)}`)
    await this.attach(row.id, project, labelId, it, moduleIds)
    r.issues.created++
    r.changes.push(`yeni iş: ${key} ${mapped.title}`)
    return row.id
  }

  /** Etiket ve modül üyeliği yalnız eklenir (TabTab'ta eklenen/çıkarılan ezilmez). */
  private async attach(issueId: string, project: ProjectRow, labelId: Map<string, string>, it: PlIssue, moduleIds: string[]): Promise<void> {
    void project
    for (const l of it.labels ?? []) {
      const id = labelId.get(l)
      if (id && !await this.mapGet('issue-label', `${it.id}:${l}`)) {
        await this.d.db.run('INSERT INTO issue_label (issue_id, label_id) VALUES (?, ?) ON CONFLICT (issue_id, label_id) DO NOTHING', [issueId, id])
        await this.mapSet('issue-label', `${it.id}:${l}`, 'issue_label', issueId)
      }
    }
    for (const m of moduleIds) {
      if (!await this.mapGet('issue-module', `${it.id}:${m}`)) {
        await this.d.db.run('INSERT INTO issue_module (issue_id, module_id) VALUES (?, ?) ON CONFLICT (issue_id, module_id) DO NOTHING', [issueId, m])
        await this.mapSet('issue-module', `${it.id}:${m}`, 'issue_module', issueId)
      }
    }
  }

  private async importRelations(it: PlIssue, id: string, issueId: Map<string, string>, r: PlaneReport): Promise<void> {
    const rel = it.relations
    if (!rel) return
    const pairs: Array<[string, 'blocks' | 'blocked_by' | 'relates' | 'duplicate', string[]]> = [
      ['blocking', 'blocks', (rel.blocking ?? []).map(idOf)],
      ['blocked_by', 'blocked_by', (rel.blocked_by ?? []).map(idOf)],
      ['relates_to', 'relates', (rel.relates_to ?? []).map(idOf)],
      ['duplicate', 'duplicate', (rel.duplicate ?? []).map(idOf)],
    ]
    const inverse = { blocks: 'blocked_by', blocked_by: 'blocks', relates: 'relates', duplicate: 'duplicate' } as const
    for (const [, type, targets] of pairs) {
      for (const t of targets) {
        const to = issueId.get(t)
        if (!to || to === id) continue
        const exists = await this.d.db.get('SELECT 1 FROM issue_relation WHERE from_id = ? AND to_id = ? AND type = ?', [id, to, type])
        const wasImported = await this.mapGet('relation', `${id}:${to}:${type}`)
        if (exists || wasImported) continue
        // spec-0043 REQ-9: döngü kapatan bağımlılık yazılmaz; aktarım sürer.
        if (type === 'blocks' || type === 'blocked_by') {
          const [dependent, on] = type === 'blocked_by' ? [id, to] : [to, id]
          if (await this.d.repo.dependsOn(on, dependent)) {
            const message = `${(await this.d.repo.rawIssue(dependent))!.key} <- ${(await this.d.repo.rawIssue(on))!.key}: döngü oluşturacağı için bağımlılık atlandı`
            if (!r.warnings.includes(message)) r.warnings.push(message)
            continue
          }
        }
        await this.d.db.run('INSERT INTO issue_relation (id, from_id, to_id, type) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING', [this.d.ids.next('rl'), id, to, type])
        await this.d.db.run('INSERT INTO issue_relation (id, from_id, to_id, type) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING', [this.d.ids.next('rl'), to, id, inverse[type]])
        await this.mapSet('relation', `${id}:${to}:${type}`, 'issue_relation', id)
        await this.mapSet('relation', `${to}:${id}:${inverse[type]}`, 'issue_relation', to)
        r.relations.added++
      }
    }
  }

  private async importComments(it: PlIssue, id: string, members: Map<string, PlMember>, r: PlaneReport): Promise<void> {
    for (const c of it.comments ?? []) {
      const text = (c.comment_html !== undefined ? htmlToMarkdown(c.comment_html) : (c.comment_stripped ?? '')).trim()
      if (text === '' || await this.mapGet('comment', c.id)) continue
      const cid = this.d.ids.next('cm')
      const at = c.created_at ?? this.d.clock.nowIso()
      const author = `plane:${this.memberName(members, c.actor)}`.slice(0, 120)
      await this.repo.insertComment({ id: cid, record_type: 'issue', record_id: id, author, text: sanitizeMarkdown(text).text.slice(0, 5000), at, visibility: 'internal' })
      await this.repo.insertActivity({ id: this.d.ids.next('ac'), issue_id: id, at, actor: author, kind: 'comment', field: null, from: null, to: null, text: text.slice(0, 200), visibility: 'internal' })
      await this.mapSet('comment', c.id, 'comment', cid)
      r.comments.added++
    }
  }

  /** Çoklu atanan ve ek üst verisi bir "içe aktarma notu" yorumunda saklanır (aynı metin bir kez). */
  private async importNotes(it: PlIssue, id: string, project: ProjectRow, members: Map<string, PlMember>, opts: PlaneImportOptions, r: PlaneReport): Promise<void> {
    void project
    const extra = (it.assignees ?? []).slice(1).map((a) => this.memberName(members, a))
    const add = async (kind: 'assignees' | 'attachments', text: string): Promise<void> => {
      const h = sha256(text)
      const prev = await this.mapGet(`note-${kind}`, it.id)
      if (prev?.content_hash === h) return
      const cid = this.d.ids.next('cm')
      await this.repo.insertComment({ id: cid, record_type: 'issue', record_id: id, author: ACTOR, text, at: this.d.clock.nowIso(), visibility: 'internal' })
      await this.mapSet(`note-${kind}`, it.id, 'comment', cid, h)
      r.notes[kind]++
    }
    if (extra.length > 0) await add('assignees', `Plane ek atananlar: ${extra.join(', ')}`)
    const files = (it.attachments ?? []).map((a) => `${a.attributes?.name ?? a.name ?? a.id}${(a.attributes?.size ?? a.size) ? ` (${a.attributes?.size ?? a.size} bayt)` : ''}`)
    if (files.length > 0) await add('attachments', `Plane ekleri (yalnız üst veri, dosya içeriği aktarılmadı): ${files.join(', ')}`)
    void opts
  }
}

/* ---------- canlı Plane REST API v1'den dump ---------- */

export interface PlaneFetchOptions {
  baseUrl: string
  token: string
  workspace: string
  fetchFn?: typeof fetch
  onWarn?: (m: string) => void
}

export async function fetchPlaneDump(o: PlaneFetchOptions): Promise<PlDump> {
  const raw = o.fetchFn ?? fetch
  /* Ağ okumaları açık işlemin dışındadır. */
  /** Plane istek sınırı (429): Retry-After kadar (yoksa 15 sn) bekleyip yeniden dener. */
  const f: typeof fetch = async (input, init) => {
    assertOutsideTx('plane-fetch')
    for (let attempt = 0; ; attempt++) {
      const res = await raw(input, init)
      if (res.status !== 429 || attempt >= 10) return res
      const wait = Number(res.headers.get('retry-after')) || 15
      await new Promise((r) => setTimeout(r, wait * 1000))
    }
  }
  const base = o.baseUrl.replace(/\/+$/, '')
  const ws = `workspaces/${encodeURIComponent(o.workspace)}`
  const get = async (path: string): Promise<unknown> => {
    const res = await f(`${base}/api/v1/${path}`, { headers: { 'x-api-key': o.token, accept: 'application/json' } })
    if (!res.ok) throw new Error(`Plane ${path}: HTTP ${res.status}`)
    return res.json()
  }
  /** Dizi ya da `{results, next_cursor, next_page_results}` döner; imleçle sayfalar. */
  const list = async <T>(path: string): Promise<T[]> => {
    const out: T[] = []
    let cursor: string | undefined
    for (let guard = 0; guard < 1000; guard++) {
      const sep = path.includes('?') ? '&' : '?'
      const res = (await get(`${path}${sep}per_page=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)) as T[] | { results?: T[]; next_cursor?: string; next_page_results?: boolean }
      if (Array.isArray(res)) return res
      out.push(...(res.results ?? []))
      if (!res.next_page_results || !res.next_cursor) break
      cursor = res.next_cursor
    }
    return out
  }
  const soft = async <T>(path: string, what: string): Promise<T[]> => {
    try {
      return await list<T>(path)
    } catch (e) {
      o.onWarn?.(`${what} alınamadı: ${(e as Error).message}`)
      return []
    }
  }

  const rawMembers = await soft<PlMember & { member?: PlMember }>(`${ws}/members/`, 'üyeler')
  const members: PlMember[] = rawMembers.map((m) => (m.member ? m.member : m))
  const projects: PlProject[] = []
  for (const p of await list<{ id: string; identifier: string; name: string; description?: string }>(`${ws}/projects/`)) {
    const pp = `${ws}/projects/${p.id}`
    const states = await soft<PlState>(`${pp}/states/`, `${p.identifier} durumları`)
    const labels = await soft<PlLabel>(`${pp}/labels/`, `${p.identifier} etiketleri`)
    const cycles: PlCycle[] = []
    for (const c of await soft<PlCycle>(`${pp}/cycles/`, `${p.identifier} cycle'ları`)) {
      const ci = await soft<{ id?: string; issue?: string }>(`${pp}/cycles/${c.id}/cycle-issues/`, `cycle ${c.id} işleri`)
      cycles.push({ ...c, issue_ids: ci.map((x) => x.issue ?? x.id).filter((x): x is string => !!x) })
    }
    const modules: PlModule[] = []
    for (const m of await soft<PlModule>(`${pp}/modules/`, `${p.identifier} modülleri`)) {
      const mi = await soft<{ id?: string; issue?: string }>(`${pp}/modules/${m.id}/module-issues/`, `modül ${m.id} işleri`)
      modules.push({ ...m, issue_ids: mi.map((x) => x.issue ?? x.id).filter((x): x is string => !!x) })
    }
    const issues: PlIssue[] = []
    for (const i of await list<PlIssue>(`${pp}/issues/`)) {
      const ip = `${pp}/issues/${i.id}`
      const comments = await soft<PlComment>(`${ip}/comments/`, `${p.identifier}-${i.sequence_id} yorumları`)
      let relations: PlRelations | undefined
      try {
        relations = (await get(`${ip}/relations/`)) as PlRelations
      } catch (e) {
        o.onWarn?.(`${p.identifier}-${i.sequence_id} ilişkileri alınamadı: ${(e as Error).message}`)
      }
      const attachments = await soft<PlAttachment>(`${ip}/issue-attachments/`, `${p.identifier}-${i.sequence_id} ekleri`)
      issues.push({ ...i, comments, ...(relations ? { relations } : {}), attachments })
    }
    projects.push({ id: p.id, identifier: p.identifier, name: p.name, ...(p.description ? { description: p.description } : {}), states, labels, cycles, modules, issues })
  }
  return { workspace: { slug: o.workspace }, members, projects }
}
