import { isUlid } from '@tabtab/api-contract'
import type { Visibility } from '@tabtab/domain'
import type { Db } from '../db/connection.js'
import { asyncOf, type AsyncDb } from '../db/async.js'
import { insertOrder } from '../db/dialect.js'
import { bumpRowAsync } from '../core/rowops.js'
import { addExtras, orderOf, type ListExtras } from '../core/listfilter.js'
import { neighborIdsAsync, runPageAsync, type NeighborIds, type Page } from '../core/paging.js'
import type { Scope } from '../core/scope.js'

// Soru ve karar SQL'i (T-18). Okumalar `Scope` ile (§20.7 varsayılan-red); yazma yöntemleri yetki + kapsam kontrolünden
// sonra, bulunan kaydın kimliğiyle çağrılır.

type Val = string | number | null
const QCOLS = { project: 'q.project_id', visibility: 'q.visibility' }
const DCOLS = { project: 'd.project_id', visibility: 'd.visibility' }

export interface QuestionRow {
  id: string
  key: string
  project_id: string
  phase_id: string | null
  title: string
  status: 'open' | 'answered' | 'withdrawn' | 'converted'
  visibility: Visibility
  created_at: string
  updated_at: string
  version: number
  archived_at: string | null
  created_by: string
  body: string
  asked_by: string
  recommendation: string | null
  source: string | null
  message_id: string | null
  withdrawn_reason: string | null
  /** 1 = CEO netleştirme istedi (durum `open` kalır; API `clarification_requested` türetir, spec-0005). */
  clarification: 0 | 1
  /** WP-12: soru türü, sınırlar (JSON), önerilen değer (JSON, şık kimlikleriyle), soru turu anahtarı. */
  kind?: string
  spec_json?: string | null
  recommended_json?: string | null
  round_id?: string | null
  /** Sorunun ait olduğu iş kaydı. `origin_session_key` yalnız eski satırlarda doludur; yeni sorularda boş kalır (spec-0029 REQ-9). */
  parent_kind?: string | null
  parent_id?: string | null
  origin_session_key?: string | null
}

/** API durumu: `open` + netleştirme bekliyor = `clarification_requested`. */
export const effectiveStatus = (r: Pick<QuestionRow, 'status' | 'clarification'>): QuestionRow['status'] | 'clarification_requested' => (r.status === 'open' && r.clarification === 1 ? 'clarification_requested' : r.status)

export interface OptionRow {
  id: string
  label: string
  pros: string | null
  cons: string | null
  position: number
  diagram_id: string | null
  diagram_nodes: string | null
}

export interface AnswerRow {
  question_id: string
  seq: number
  option_id: string | null
  custom: string | null
  comment: string | null
  by: 'ceo'
  at: string
}

export interface AnswerFeedRow {
  seq: number
  question_id: string
  key: string
  option_id: string | null
  custom: string | null
  comment: string | null
  at: string
  kind: 'answer' | 'clarification'
  value_json: string | null
}

export interface DecisionRow {
  id: string
  key: string
  project_id: string
  phase_id: string | null
  title: string
  status: 'proposed' | 'accepted' | 'superseded'
  visibility: Visibility
  created_at: string
  updated_at: string
  version: number
  archived_at: string | null
  created_by: string
  context: string
  chosen_option_id: string | null
  superseded_by: string | null
  question_id: string | null
  decided_source?: string | null
  decided_at?: string | null
  original_title?: string | null
}

const QSORT = { updated: 'q.updated_at', created: 'q.created_at', name: 'lower(q.title)', key: 'substr(CAST(1000 + length(q.key) AS TEXT), 2) || q.key' } as const
const DSORT = { updated: 'd.updated_at', created: 'd.created_at', name: 'lower(d.title)', key: 'substr(CAST(1000 + length(d.key) AS TEXT), 2) || d.key' } as const
export { QSORT, DSORT }

export class QuestionRepo {
  constructor(private readonly conn: Db) {}

  private get db(): AsyncDb {
    return asyncOf(this.conn)
  }

  /* ---------- soru ---------- */

  async questionByRef(scope: Scope, ref: string): Promise<QuestionRow | null> {
    const w = scope.where(QCOLS)
    const col = isUlid(ref) ? 'q.id' : 'q.key'
    return (await this.db.get(`SELECT q.* FROM question q WHERE ${col} = ? AND ${w.sql}`, [ref, ...w.params]) as QuestionRow | undefined) ?? null
  }

  async rawQuestion(id: string): Promise<QuestionRow | null> {
    return (await this.db.get('SELECT * FROM question WHERE id = ?', [id]) as QuestionRow | undefined) ?? null
  }

  private questionWhere(scope: Scope, f: ListExtras & { projects?: string[] | undefined; status?: string[] | undefined; phase?: string[] | undefined; asker?: string[] | undefined; round?: string | undefined }): { sql: string; params: string[] } {
    const w = scope.where(QCOLS)
    const sql = [w.sql]
    const params: unknown[] = [...w.params]
    if (f.projects) {
      sql.push(f.projects.length ? `q.project_id IN (${f.projects.map(() => '?').join(',')})` : '0 = 1')
      params.push(...f.projects)
    }
    if (f.status?.length) {
      // `open` yalnız cevabı CEO'dan beklenenler; `clarification_requested` top ajandayken (status open + clarification 1).
      const parts: string[] = []
      const plain = f.status.filter((x) => x !== 'open' && x !== 'clarification_requested')
      if (plain.length) {
        parts.push(`q.status IN (${plain.map(() => '?').join(',')})`)
        params.push(...plain)
      }
      if (f.status.includes('open')) parts.push("(q.status = 'open' AND q.clarification = 0)")
      if (f.status.includes('clarification_requested')) parts.push("(q.status = 'open' AND q.clarification = 1)")
      sql.push(`(${parts.join(' OR ')})`)
    }
    if (f.phase?.length) {
      const named = f.phase.filter((x) => x !== 'none')
      const parts: string[] = []
      if (named.length) {
        parts.push(`q.phase_id IN (${named.map(() => '?').join(',')})`)
        params.push(...named)
      }
      if (f.phase.includes('none')) parts.push('q.phase_id IS NULL')
      sql.push(`(${parts.join(' OR ')})`)
    }
    if (f.round) {
      sql.push('q.round_id = ?')
      params.push(f.round)
    }
    if (f.asker?.length) {
      sql.push(`q.asked_by IN (${f.asker.map(() => '?').join(',')})`)
      params.push(...f.asker)
    }
    addExtras(sql, params, f, { search: ['q.key', 'q.title', 'q.body'], date: 'q.created_at' })
    return { sql: sql.join(' AND '), params: params as string[] }
  }

  async listQuestions(scope: Scope, f: ListExtras & { projects?: string[] | undefined; status?: string[] | undefined; phase?: string[] | undefined; asker?: string[] | undefined; round?: string | undefined; cursor?: string | undefined; limit?: number | undefined }): Promise<Page<QuestionRow>> {
    return await runPageAsync<QuestionRow>({ db: this.db, select: 'SELECT q.* FROM question q', idExpr: 'q.id', where: this.questionWhere(scope, f), keys: orderOf(f.sort, QSORT, [{ expr: 'q.updated_at', dir: 'desc' }]), cursor: f.cursor, limit: f.limit, map: (r) => r as unknown as QuestionRow[] })
  }

  /** WP-18: listedeki önceki/sonraki (aynı süzgeç ve sıralama). */
  async questionNeighbors(scope: Scope, f: ListExtras & { projects?: string[] | undefined; status?: string[] | undefined; phase?: string[] | undefined; asker?: string[] | undefined; round?: string | undefined }, id: string): Promise<NeighborIds> {
    return await neighborIdsAsync({ db: this.db, from: 'FROM question q', idExpr: 'q.id', where: this.questionWhere(scope, f), keys: orderOf(f.sort, QSORT, [{ expr: 'q.updated_at', dir: 'desc' }]) }, id)
  }

  /** Komşu başlığı için kimlik, anahtar, başlık (kapsam zaten uygulanmış kimlikler için). */
  async briefs(table: 'question' | 'decision', ids: readonly string[]): Promise<Array<{ id: string; key: string; title: string }>> {
    if (!ids.length) return []
    return await this.db.all(`SELECT id, key, title FROM ${table} WHERE id IN (${ids.map(() => '?').join(',')})`, ids) as Array<{ id: string; key: string; title: string }>
  }

  async insertQuestion(r: QuestionRow): Promise<void> {
    await this.db.run(`INSERT INTO question (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, body, asked_by, recommendation, source, message_id, withdrawn_reason, clarification, kind, spec_json, recommended_json, round_id, parent_kind, parent_id, origin_session_key)
         VALUES (@id, @key, @project_id, @phase_id, @title, @status, @visibility, @created_at, @updated_at, @version, @archived_at, @created_by, @body, @asked_by, @recommendation, @source, @message_id, @withdrawn_reason, @clarification, @kind, @spec_json, @recommended_json, @round_id, @parent_kind, @parent_id, @origin_session_key)`, { kind: 'single', spec_json: null, recommended_json: null, round_id: null, parent_kind: null, parent_id: null, origin_session_key: null, ...r })
  }

  async insertOption(id: string, questionId: string, o: { label: string; pros?: string | undefined; cons?: string | undefined; diagram?: { diagramId: string; nodeIds: string[] } | undefined }, position: number): Promise<void> {
    await this.db.run('INSERT INTO question_option (id, question_id, label, pros, cons, position, diagram_id, diagram_nodes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [id, questionId, o.label, o.pros ?? '', o.cons ?? '', position, o.diagram?.diagramId ?? null, o.diagram ? JSON.stringify(o.diagram.nodeIds) : null])
  }

  async optionsOf(questionId: string): Promise<OptionRow[]> {
    return await this.db.all('SELECT id, label, pros, cons, position, diagram_id, diagram_nodes FROM question_option WHERE question_id = ? ORDER BY position, id', [questionId]) as OptionRow[]
  }

  /** Cevap yokken (netleştirme sürerken) şıkları ajanın revizyonuyla değiştirir. */
  async replaceOptions(questionId: string, next: Array<{ id: string; label: string; pros?: string | undefined; cons?: string | undefined; diagram?: { diagramId: string; nodeIds: string[] } | undefined }>): Promise<void> {
    await this.db.run('DELETE FROM question_option WHERE question_id = ?', [questionId])
    for (const [i, o] of next.entries()) await this.insertOption(o.id, questionId, o, i)
  }

  async insertClarification(c: { seq: number; questionId: string; commentId: string; at: string }): Promise<void> {
    await this.db.run('INSERT INTO question_clarification (seq, question_id, comment_id, at) VALUES (?, ?, ?, ?)', [c.seq, c.questionId, c.commentId, c.at])
  }

  async answerOf(questionId: string): Promise<AnswerRow | null> {
    return (await this.db.get('SELECT * FROM question_answer WHERE question_id = ?', [questionId]) as AnswerRow | undefined) ?? null
  }

  async insertAnswer(a: { questionId: string; seq: number; optionId: string | null; custom: string | null; comment: string | null; at: string }): Promise<void> {
    await this.db.run("INSERT INTO question_answer (question_id, seq, option_id, custom, comment, by, at) VALUES (?, ?, ?, ?, ?, 'ceo', ?)", [a.questionId, a.seq, a.optionId, a.custom, a.comment, a.at])
  }

  /** `expected` yalnız aynı yazma işleminde eklenen satırda atlanır. */
  async update(table: 'question' | 'decision', id: string, fields: Record<string, Val>, nowIso: string, expected: number | null = null): Promise<void> {
    await bumpRowAsync(this.db, table, id, fields, nowIso, expected)
  }

  /** Sorudan doğan karar (varsa). */
  async decisionIdOf(questionId: string): Promise<string | null> {
    return (await this.db.get(`SELECT id FROM decision d WHERE question_id = ? ORDER BY ${insertOrder('d')} LIMIT 1`, [questionId]) as { id: string } | undefined)?.id ?? null
  }

  async openQuestionCount(scope: Scope): Promise<number> {
    const w = scope.where(QCOLS)
    return (await this.db.get(`SELECT COUNT(*) AS c FROM question q WHERE q.status = 'open' AND q.clarification = 0 AND q.archived_at IS NULL AND ${w.sql}`, w.params) as { c: number }).c
  }

  /* ---------- cevap imleci (§20.9 C-3) ---------- */

  /** Cevaplar ve netleştirme istekleri tek akışta, `seq` sırasıyla (aynı küresel sayaç). */
  async answersSince(scope: Scope, since: number, limit: number): Promise<AnswerFeedRow[]> {
    const w = scope.where(QCOLS)
    return await this.db.all(`SELECT * FROM (
           SELECT a.seq AS seq, a.question_id AS question_id, q.key AS key, a.option_id AS option_id, a.custom AS custom, a.comment AS comment, a.at AS at, 'answer' AS kind, v.value_json AS value_json
             FROM question_answer a JOIN question q ON q.id = a.question_id LEFT JOIN question_typed_answer v ON v.question_id = a.question_id WHERE a.seq > ? AND ${w.sql}
           UNION ALL
           SELECT c.seq, c.question_id, q.key, NULL, NULL, m.text, c.at, 'clarification', NULL
             FROM question_clarification c JOIN question q ON q.id = c.question_id JOIN comment m ON m.id = c.comment_id WHERE c.seq > ? AND ${w.sql}
         ) ORDER BY seq LIMIT ?`, [since, ...w.params, since, ...w.params, limit]) as AnswerFeedRow[]
  }

  /* ---------- WP-12: tür, tur, tipli cevap, taslak, değişiklik özeti ---------- */

  async ensureRound(projectId: string, roundId: string, title: string, by: string, now: string): Promise<void> {
    await this.db.run('INSERT INTO question_round (project_id, round_id, title, created_by, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (project_id, round_id) DO NOTHING', [projectId, roundId, title, by, now])
  }

  async roundTitle(projectId: string, roundId: string): Promise<string | null> {
    return (await this.db.get('SELECT title FROM question_round WHERE project_id = ? AND round_id = ?', [projectId, roundId]) as { title: string } | undefined)?.title ?? null
  }

  async answerValueOf(questionId: string): Promise<string | null> {
    return (await this.db.get('SELECT value_json FROM question_typed_answer WHERE question_id = ?', [questionId]) as { value_json: string } | undefined)?.value_json ?? null
  }

  async insertAnswerValue(questionId: string, valueJson: string): Promise<void> {
    await this.db.run('INSERT INTO question_typed_answer (question_id, value_json) VALUES (?, ?)', [questionId, valueJson])
  }

  async draftOf(questionId: string): Promise<{ value_json: string | null; comment: string; at: string } | null> {
    return (await this.db.get('SELECT value_json, comment, at FROM question_draft WHERE question_id = ?', [questionId]) as { value_json: string | null; comment: string; at: string } | undefined) ?? null
  }

  async upsertDraft(questionId: string, valueJson: string | null, comment: string, at: string): Promise<void> {
    await this.db.run('INSERT INTO question_draft (question_id, value_json, comment, at) VALUES (?, ?, ?, ?) ON CONFLICT (question_id) DO UPDATE SET value_json = excluded.value_json, comment = excluded.comment, at = excluded.at', [questionId, valueJson, comment, at])
  }

  async deleteDraft(questionId: string): Promise<void> {
    await this.db.run('DELETE FROM question_draft WHERE question_id = ?', [questionId])
  }

  async insertChange(c: { id: string; questionId: string; by: string; summary: string; changesJson: string; at: string }): Promise<void> {
    await this.db.run('INSERT INTO question_change (id, question_id, by, summary, changes_json, at) VALUES (?, ?, ?, ?, ?, ?)', [c.id, c.questionId, c.by, c.summary, c.changesJson, c.at])
  }

  async changesOf(questionId: string): Promise<Array<{ id: string; by: string; summary: string; changes_json: string; at: string }>> {
    return await this.db.all('SELECT id, by, summary, changes_json, at FROM question_change WHERE question_id = ? ORDER BY at, id', [questionId]) as Array<{ id: string; by: string; summary: string; changes_json: string; at: string }>
  }

  /** Diyagram bu projeye ait mi (şık bağı doğrulaması). */
  async diagramInProject(diagramId: string, projectId: string): Promise<boolean> {
    return Boolean(await this.db.get('SELECT 1 FROM diagram WHERE id = ? AND project_id = ?', [diagramId, projectId]))
  }

  async agentCursor(agentId: string): Promise<number> {
    return (await this.db.get("SELECT last_seq FROM agent_cursor WHERE agent_id = ? AND kind = 'answers'", [agentId]) as { last_seq: number } | undefined)?.last_seq ?? 0
  }

  async maxAnswerSeq(): Promise<number> {
    return (await this.db.get('SELECT CASE WHEN a > c THEN a ELSE c END AS m FROM (SELECT COALESCE((SELECT MAX(seq) FROM question_answer), 0) AS a, COALESCE((SELECT MAX(seq) FROM question_clarification), 0) AS c) AS t') as { m: number }).m
  }

  /** İmleç yalnız ileri gider (büyük olan kalır); dönüş yeni değer. */
  async ackCursor(agentId: string, upTo: number): Promise<number> {
    await this.db.run("INSERT INTO agent_cursor (agent_id, kind, last_seq) VALUES (?, 'answers', ?) ON CONFLICT (agent_id, kind) DO UPDATE SET last_seq = CASE WHEN excluded.last_seq > agent_cursor.last_seq THEN excluded.last_seq ELSE agent_cursor.last_seq END", [agentId, upTo])
    return await this.agentCursor(agentId)
  }

  /* ---------- karar ---------- */

  async decisionByRef(scope: Scope, ref: string): Promise<DecisionRow | null> {
    const w = scope.where(DCOLS)
    const col = isUlid(ref) ? 'd.id' : 'd.key'
    return (await this.db.get(`SELECT d.* FROM decision d WHERE ${col} = ? AND ${w.sql}`, [ref, ...w.params]) as DecisionRow | undefined) ?? null
  }

  async rawDecision(id: string): Promise<DecisionRow | null> {
    return (await this.db.get('SELECT * FROM decision WHERE id = ?', [id]) as DecisionRow | undefined) ?? null
  }

  private decisionWhere(scope: Scope, f: ListExtras & { projects?: string[] | undefined; status?: string[] | undefined }): { sql: string; params: string[] } {
    const w = scope.where(DCOLS)
    const sql = [w.sql]
    const params: unknown[] = [...w.params]
    if (f.projects) {
      sql.push(f.projects.length ? `d.project_id IN (${f.projects.map(() => '?').join(',')})` : '0 = 1')
      params.push(...f.projects)
    }
    if (f.status?.length) {
      sql.push(`d.status IN (${f.status.map(() => '?').join(',')})`)
      params.push(...f.status)
    }
    addExtras(sql, params, f, { search: ['d.key', 'd.title', 'd.context'], date: 'd.created_at' })
    return { sql: sql.join(' AND '), params: params as string[] }
  }

  async listDecisions(scope: Scope, f: ListExtras & { projects?: string[] | undefined; status?: string[] | undefined; cursor?: string | undefined; limit?: number | undefined }): Promise<Page<DecisionRow>> {
    return await runPageAsync<DecisionRow>({ db: this.db, select: 'SELECT d.* FROM decision d', idExpr: 'd.id', where: this.decisionWhere(scope, f), keys: orderOf(f.sort, DSORT, [{ expr: 'd.updated_at', dir: 'desc' }]), cursor: f.cursor, limit: f.limit, map: (r) => r as unknown as DecisionRow[] })
  }

  async decisionNeighbors(scope: Scope, f: ListExtras & { projects?: string[] | undefined; status?: string[] | undefined }, id: string): Promise<NeighborIds> {
    return await neighborIdsAsync({ db: this.db, from: 'FROM decision d', idExpr: 'd.id', where: this.decisionWhere(scope, f), keys: orderOf(f.sort, DSORT, [{ expr: 'd.updated_at', dir: 'desc' }]) }, id)
  }

  async insertDecision(r: DecisionRow): Promise<void> {
    await this.db.run(`INSERT INTO decision (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, context, chosen_option_id, superseded_by, question_id)
         VALUES (@id, @key, @project_id, @phase_id, @title, @status, @visibility, @created_at, @updated_at, @version, @archived_at, @created_by, @context, @chosen_option_id, @superseded_by, @question_id)`, { ...r })
  }

  async insertDecisionOption(id: string, decisionId: string, o: { label: string; pros: string | null; cons: string | null }, position: number): Promise<void> {
    await this.db.run('INSERT INTO decision_option (id, decision_id, label, pros, cons, position) VALUES (?, ?, ?, ?, ?, ?)', [id, decisionId, o.label, o.pros, o.cons, position])
  }

  async decisionOptions(decisionId: string): Promise<OptionRow[]> {
    return await this.db.all('SELECT id, label, pros, cons, position FROM decision_option WHERE decision_id = ? ORDER BY position, id', [decisionId]) as OptionRow[]
  }
}
