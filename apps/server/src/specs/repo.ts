import { isUlid } from '@tabtab/api-contract'
import type { SignatureSource, Visibility } from '@tabtab/domain'
import { type AsyncDb } from '../db/async.js'
import { bumpRowAsync, placeholders } from '../core/rowops.js'
import { addExtras, orderOf, type ListExtras } from '../core/listfilter.js'
import { runPageAsync, type Page } from '../core/paging.js'
import type { Scope } from '../core/scope.js'
import { insertOrder } from '../db/dialect.js'

// Spec, sürüm, kapı, bulgu, imza ve onay SQL'i (T-19, T-20). Okumalar `Scope` ile (§20.7); yazma yöntemleri yetki ve kapsam
// kontrolünden sonra, bulunan kaydın kimliğiyle çağrılır.

type Val = string | number | null
const SCOLS = { project: 's.project_id', visibility: 's.visibility' }
const ACOLS = { project: 'a.project_id', visibility: 'a.visibility' }
const SPEC_SELECT = 'SELECT s.*, (SELECT p.spec_signature_source FROM project p WHERE p.id = s.project_id) AS signature_source FROM spec s'

/** spec-0046 REQ-7: imzası git'te atılan projenin spec'i TabTab imzası beklemez. */
export const awaitsTabtabSql = (projectCol: string): string => `NOT EXISTS (SELECT 1 FROM project gp WHERE gp.id = ${projectCol} AND gp.spec_signature_source = 'git')`

export type GateKey = 'spec-critic' | 'appsec' | 'architecture-board'
export type SpecStatusDb = 'draft' | 'review' | 'awaiting_signature' | 'signed' | 'changes_requested' | 'rejected'

export interface SpecRow {
  id: string
  key: string
  project_id: string
  phase_id: string | null
  title: string
  status: SpecStatusDb
  visibility: Visibility
  created_at: string
  updated_at: string
  version: number
  archived_at: string | null
  created_by: string
  lane: 0 | 1 | 2 | 3
  current_version: number
  version_label: string
  decision_id: string | null
  author: string
  /** ADR-0009: dış sistemde imzalı görünüm (bilgi amaçlı; imza değildir). */
  external_status?: 'signed' | 'signable' | null
  external_source?: string | null
  external_at?: string | null
  /** Projeden okunur (`SPEC_SELECT`); `spec` sütunu değildir. */
  signature_source?: SignatureSource
}

export interface VersionRow {
  spec_id: string
  n: number
  label: string
  body: string
  body_hash: string
  summary: string
  author: string
  author_token_id: string | null
  created_at: string
}

export interface GateRow {
  gate: GateKey
  required: number
  source: 'lane' | 'added'
}

export interface GateResultRow {
  id: string
  spec_id: string
  version_n: number
  gate: GateKey
  status: 'passed' | 'failed'
  by: string
  token_id: string | null
  at: string
  note: string | null
  report_sha256: string | null
}

export interface FindingRow {
  id: string
  spec_id: string
  version_n: number
  gate: GateKey
  severity: 'blocker' | 'major' | 'minor'
  text: string
  open: number
  closed_at: string | null
  closed_by: string | null
}

export interface SignatureRow {
  id: string
  spec_id: string
  version_n: number
  body_hash: string
  credential_id: string
  authenticator_data: Buffer
  client_data_json: Buffer
  sig: Buffer
  nonce: string
  rp_id: string
  origin: string
  at: string
  /** `demo`: demo-seed satırı (gerçek WebAuthn doğrulaması yok); arayüz "örnek imza" gösterir. */
  method: 'passkey' | 'demo'
  /** `session`: oturumlu imza (ADR-0008); API yöntemi `session` olarak türetilir. */
  proof_kind: 'webauthn' | 'session'
  revoked_at: string | null
  revoked_reason: string | null
  credential_revoked_at: string | null
  /** 1: başka örnekten paketle geldi (spec-0008); `imported_from` özgün kimlikleri taşır. */
  imported: number
  imported_from: string | null
}

/** İçe aktarılan imzada kanıt, özgün spec kimliğiyle (paketteki) doğrulanır; yerelde kimlik yeniden üretilmiş olabilir. */
export function proofSpecId(s: Pick<SignatureRow, 'spec_id' | 'imported' | 'imported_from'>): string {
  if (s.imported === 1 && s.imported_from) {
    try {
      const v = (JSON.parse(s.imported_from) as { specId?: unknown }).specId
      if (typeof v === 'string' && v.length > 0) return v
    } catch {
      /* bozuk: yerel kimlik */
    }
  }
  return s.spec_id
}

export interface ApprovalRow {
  id: string
  key: string
  project_id: string
  phase_id: string | null
  title: string
  status: 'pending' | 'approved' | 'rejected'
  visibility: Visibility
  created_at: string
  updated_at: string
  version: number
  archived_at: string | null
  created_by: string
  type: 'imza' | 'push' | 'deploy' | 'silme'
  action: string
  impact: string
  reversible: number
  evidence: string
  requested_by: string
  spec_id: string | null
  version_n: number | null
  decided_by: string | null
  decided_at: string | null
  decision_note: string | null
  assertion_json: string | null
  /** WP-14: açılırken geçerli onay politikası kipi (satır hep taşır; varsayılan `session`, ADR-0008). */
  auth_mode?: 'webauthn' | 'session' | 'auto'
}

export interface IssueNodeRow {
  id: string
  key: string
  project_id: string
  status: string
  parent_id: string | null
  spec_ref: string | null
  archived_at: string | null
  visibility: Visibility
  blocked_by_spec_id: string | null
  blocked_prev_status: string | null
}

export const SEVERITY_TO_DB = { high: 'blocker', medium: 'major', low: 'minor' } as const
export const SEVERITY_FROM_DB = { blocker: 'high', major: 'medium', minor: 'low' } as const

const SSORT = { updated: 's.updated_at', created: 's.created_at', name: 'lower(s.title)', key: 'substr(CAST(1000 + length(s.key) AS TEXT), 2) || s.key' } as const
const ASORT = { updated: 'a.updated_at', created: 'a.created_at', name: 'lower(a.title)', key: 'substr(CAST(1000 + length(a.key) AS TEXT), 2) || a.key' } as const
export { SSORT, ASORT }

export class SpecRepo {
  constructor(private readonly db: AsyncDb) {}

  /** ADR-0009: bu spec başka türe taşındıysa (`record_redirect`) yeni kaydın kimliği/anahtarı. */
  async movedTo(specId: string): Promise<{ type: 'report'; id: string; key: string } | null> {
    const r = await this.db.get("SELECT to_id, to_key FROM record_redirect WHERE from_type = 'spec' AND from_id = ? AND to_type = 'report'", [specId]) as { to_id: string; to_key: string } | undefined
    return r ? { type: 'report', id: r.to_id, key: r.to_key } : null
  }

  /* ---------- spec ---------- */

  async specByRef(scope: Scope, ref: string): Promise<SpecRow | null> {
    const w = scope.where(SCOLS)
    const col = isUlid(ref) ? 's.id' : 's.key'
    return (await this.db.get(`${SPEC_SELECT} WHERE ${col} = ? AND ${w.sql}`, [ref, ...w.params]) as SpecRow | undefined) ?? null
  }

  async rawSpec(id: string): Promise<SpecRow | null> {
    return (await this.db.get(`${SPEC_SELECT} WHERE s.id = ?`, [id]) as SpecRow | undefined) ?? null
  }

  async listSpecs(scope: Scope, f: ListExtras & { projects?: string[] | undefined; status?: string[] | undefined; lane?: number[] | undefined; openFindings?: boolean | undefined; signatureSource?: SignatureSource | undefined; cursor?: string | undefined; limit?: number | undefined }): Promise<Page<SpecRow>> {
    const w = scope.where(SCOLS)
    // ADR-0009: rapora taşınmış (yönlendirilen) spec listede görünmez; eski adres yine açılır.
    const sql = [w.sql, "NOT EXISTS (SELECT 1 FROM record_redirect rr WHERE rr.from_type = 'spec' AND rr.from_id = s.id)"]
    const params: unknown[] = [...w.params]
    if (f.projects) {
      sql.push(f.projects.length ? `s.project_id IN (${placeholders(f.projects.length)})` : '0 = 1')
      params.push(...f.projects)
    }
    if (f.status?.length) {
      sql.push(`s.status IN (${placeholders(f.status.length)})`)
      params.push(...f.status)
    }
    if (f.lane?.length) {
      sql.push(`s.lane IN (${placeholders(f.lane.length)})`)
      params.push(...f.lane)
    }
    if (f.signatureSource) {
      sql.push('(SELECT p.spec_signature_source FROM project p WHERE p.id = s.project_id) = ?')
      params.push(f.signatureSource)
    }
    if (f.openFindings) sql.push('EXISTS (SELECT 1 FROM spec_finding sf WHERE sf.spec_id = s.id AND sf.open = 1)')
    addExtras(sql, params, f, { search: ['s.key', 's.title'], date: 's.updated_at' })
    const keys = orderOf(f.sort, SSORT, [{ expr: 's.updated_at', dir: 'desc' }])
    return await runPageAsync<SpecRow>({ db: this.db, select: 'SELECT s.*, sp.spec_signature_source AS signature_source FROM spec s JOIN project sp ON sp.id = s.project_id', idExpr: 's.id', where: { sql: sql.join(' AND '), params: params as string[] }, keys, cursor: f.cursor, limit: f.limit, map: (r) => r as unknown as SpecRow[] })
  }

  async insertSpec(r: SpecRow): Promise<void> {
    await this.db.run(`INSERT INTO spec (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, lane, current_version, version_label, decision_id, author)
         VALUES (@id, @key, @project_id, @phase_id, @title, @status, @visibility, @created_at, @updated_at, @version, @archived_at, @created_by, @lane, @current_version, @version_label, @decision_id, @author)`, { ...r })
  }

  /** `expected`: okunan satır sürümü; tutmazsa 409 (spec-0031 Y2). */
  async update(id: string, fields: Record<string, Val>, nowIso: string, expected: number | null): Promise<void> {
    await bumpRowAsync(this.db, 'spec', id, fields, nowIso, expected)
  }

  async insertVersion(v: VersionRow): Promise<void> {
    await this.db.run('INSERT INTO spec_version (spec_id, n, label, body, body_hash, summary, author, author_token_id, created_at) VALUES (@spec_id, @n, @label, @body, @body_hash, @summary, @author, @author_token_id, @created_at)', { ...v })
  }

  async versionOf(specId: string, n: number): Promise<VersionRow | null> {
    return (await this.db.get('SELECT * FROM spec_version WHERE spec_id = ? AND n = ?', [specId, n]) as VersionRow | undefined) ?? null
  }

  async versionsOf(specId: string): Promise<VersionRow[]> {
    return await this.db.all('SELECT * FROM spec_version WHERE spec_id = ? ORDER BY n', [specId]) as VersionRow[]
  }

  /* ---------- kapı, bulgu ---------- */

  async gatesOf(specId: string): Promise<GateRow[]> {
    return await this.db.all('SELECT gate, required, source FROM spec_gate WHERE spec_id = ?', [specId]) as GateRow[]
  }

  async upsertGate(specId: string, gate: GateKey, required: boolean, source: 'lane' | 'added'): Promise<void> {
    await this.db.run('INSERT INTO spec_gate (spec_id, gate, required, source) VALUES (?, ?, ?, ?) ON CONFLICT (spec_id, gate) DO UPDATE SET required = excluded.required, source = excluded.source', [specId, gate, required ? 1 : 0, source])
  }

  async insertGateResult(r: GateResultRow): Promise<void> {
    await this.db.run('INSERT INTO gate_result (id, spec_id, version_n, gate, status, by, token_id, at, note, report_sha256) VALUES (@id, @spec_id, @version_n, @gate, @status, @by, @token_id, @at, @note, @report_sha256)', { ...r })
  }

  /** Sürüm ve kapı için son sonuç (geçerli sonuç = son satır, §6.2). */
  async latestGateResults(specId: string, versionN: number): Promise<Map<GateKey, GateResultRow>> {
    const out = new Map<GateKey, GateResultRow>()
    for (const r of await this.db.all(`SELECT * FROM gate_result WHERE spec_id = ? AND version_n = ? ORDER BY at, ${insertOrder('gate_result')}`, [specId, versionN]) as GateResultRow[]) out.set(r.gate, r)
    return out
  }

  async findingsOf(specId: string): Promise<FindingRow[]> {
    return await this.db.all(`SELECT * FROM spec_finding WHERE spec_id = ? ORDER BY ${insertOrder('spec_finding')}`, [specId]) as FindingRow[]
  }

  async insertFinding(f: Omit<FindingRow, 'closed_at' | 'closed_by'>): Promise<void> {
    await this.db.run('INSERT INTO spec_finding (id, spec_id, version_n, gate, severity, text, open) VALUES (@id, @spec_id, @version_n, @gate, @severity, @text, @open)', { ...f })
  }

  /** Aynı kapının tüm açık bulgularını (her sürüm) kapatır (§20.1). */
  async closeGateFindings(specId: string, gate: GateKey, by: string, at: string): Promise<number> {
    return (await this.db.run('UPDATE spec_finding SET open = 0, closed_at = ?, closed_by = ? WHERE spec_id = ? AND gate = ? AND open = 1', [at, by, specId, gate])).changes
  }

  async closeFinding(id: string, by: string, at: string): Promise<void> {
    await this.db.run('UPDATE spec_finding SET open = 0, closed_at = ?, closed_by = ? WHERE id = ?', [at, by, id])
  }

  /* ---------- imza ---------- */

  async signaturesOf(specId: string): Promise<SignatureRow[]> {
    return await this.db.all(`SELECT sg.*, c.revoked_at AS credential_revoked_at FROM signature sg LEFT JOIN webauthn_credential c ON c.id = sg.credential_id WHERE sg.spec_id = ? ORDER BY sg.at, ${insertOrder('sg')}`, [specId]) as SignatureRow[]
  }

  /** Süper admin (parola kullanıcısı) var mı: oturum imzasının "imzalayan geçerli" koşulu. */
  async adminExists(): Promise<boolean> {
    return await this.db.get("SELECT 1 FROM ceo_user WHERE id = 'ceo' AND password_hash IS NOT NULL") !== undefined
  }

  /** Oturum imzaları için sentinel credential satırı (iptalli: etkin passkey sayımına girmez; FK'yi sağlar). */
  async ensureSessionCredential(at: string): Promise<void> {
    await this.db.run("INSERT INTO webauthn_credential (id, public_key, sign_count, label, created_at, revoked_at) VALUES ('session', ?, 0, 'Oturum imzası', ?, ?) ON CONFLICT (id) DO NOTHING", [Buffer.alloc(0), at, at])
  }

  async insertSignature(s: Omit<SignatureRow, 'revoked_at' | 'revoked_reason' | 'credential_revoked_at' | 'imported' | 'imported_from'>): Promise<void> {
    await this.db.run(`INSERT INTO signature (id, spec_id, version_n, body_hash, credential_id, authenticator_data, client_data_json, sig, nonce, rp_id, origin, at, method, proof_kind)
         VALUES (@id, @spec_id, @version_n, @body_hash, @credential_id, @authenticator_data, @client_data_json, @sig, @nonce, @rp_id, @origin, @at, @method, @proof_kind)`, { ...s })
  }

  async revokeSignatures(specId: string, reason: string, at: string): Promise<number> {
    return (await this.db.run('UPDATE signature SET revoked_at = ?, revoked_reason = ? WHERE spec_id = ? AND revoked_at IS NULL', [at, reason, specId])).changes
  }

  async credential(id: string): Promise<{ public_key: Buffer; transports: string | null } | null> {
    return (await this.db.get('SELECT public_key, transports FROM webauthn_credential WHERE id = ?', [id]) as { public_key: Buffer; transports: string | null } | undefined) ?? null
  }

  /* ---------- engel dünyası (K-5, K-6; §20.2) ---------- */

  /** Spec'in projesindeki işler + `implements` bağıyla bu spec'e bağlı işler (başka projede olabilir). */
  async issueNodes(projectId: string, specId: string): Promise<IssueNodeRow[]> {
    return await this.db.all(`SELECT id, key, project_id, status, parent_id, spec_ref, archived_at, visibility, blocked_by_spec_id, blocked_prev_status FROM issue
         WHERE project_id = ? OR id IN (SELECT to_id FROM record_link WHERE kind = 'implements' AND from_type = 'spec' AND from_id = ? AND to_type = 'issue')`, [projectId, specId]) as IssueNodeRow[]
  }

  /** `implements` bağları: iş → bağlı spec kimlikleri. */
  async implementsMap(issueIds: readonly string[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>()
    if (!issueIds.length) return out
    for (const r of await this.db.all(`SELECT to_id, from_id FROM record_link WHERE kind = 'implements' AND to_type = 'issue' AND from_type = 'spec' AND to_id IN (${placeholders(issueIds.length)})`, issueIds) as Array<{ to_id: string; from_id: string }>) {
      const a = out.get(r.to_id) ?? []
      a.push(r.from_id)
      out.set(r.to_id, a)
    }
    return out
  }

  /** İşin durumunu, durum kimliğiyle ve engel kaydıyla yazar (TR-8: `status` ile `state_id` uyumlu). */
  async setIssueBlock(issueId: string, f: { status?: string; stateId?: string; blockedBy: string | null; prev: string | null }, nowIso: string): Promise<void> {
    const sets = ['blocked_by_spec_id = @blockedBy', 'blocked_prev_status = @prev', 'version = version + 1', 'updated_at = @now']
    if (f.status !== undefined) sets.push('status = @status', 'state_id = @stateId')
    await this.db.run(`UPDATE issue SET ${sets.join(', ')} WHERE id = @id`, { id: issueId, blockedBy: f.blockedBy, prev: f.prev, now: nowIso, status: f.status ?? null, stateId: f.stateId ?? null })
  }

  /* ---------- onay ---------- */

  async approvalByRef(scope: Scope, ref: string, requestedBy?: string): Promise<ApprovalRow | null> {
    const w = scope.where(ACOLS)
    const col = isUlid(ref) ? 'a.id' : 'a.key'
    const own = requestedBy ? ' AND a.requested_by = ?' : ''
    return (await this.db.get(`SELECT a.* FROM approval a WHERE ${col} = ? AND ${w.sql}${own}`, [ref, ...w.params, ...(requestedBy ? [requestedBy] : [])]) as ApprovalRow | undefined) ?? null
  }

  async rawApproval(id: string): Promise<ApprovalRow | null> {
    return (await this.db.get('SELECT * FROM approval WHERE id = ?', [id]) as ApprovalRow | undefined) ?? null
  }

  async listApprovals(scope: Scope, f: ListExtras & { projects?: string[] | undefined; status?: string[] | undefined; type?: string[] | undefined; requestedBy?: string | undefined; cursor?: string | undefined; limit?: number | undefined }): Promise<Page<ApprovalRow>> {
    const w = scope.where(ACOLS)
    const sql = [w.sql]
    const params: unknown[] = [...w.params]
    if (f.projects) {
      sql.push(f.projects.length ? `a.project_id IN (${placeholders(f.projects.length)})` : '0 = 1')
      params.push(...f.projects)
    }
    if (f.status?.length) {
      sql.push(`a.status IN (${placeholders(f.status.length)})`)
      params.push(...f.status)
    }
    if (f.type?.length) {
      sql.push(`a.type IN (${placeholders(f.type.length)})`)
      params.push(...f.type)
    }
    if (f.requestedBy) {
      sql.push('a.requested_by = ?')
      params.push(f.requestedBy)
    }
    addExtras(sql, params, f, { search: ['a.key', 'a.title', 'a.action', 'a.requested_by'], date: 'a.created_at' })
    return await runPageAsync<ApprovalRow>({ db: this.db, select: 'SELECT a.* FROM approval a', idExpr: 'a.id', where: { sql: sql.join(' AND '), params: params as string[] }, keys: orderOf(f.sort, ASORT, [{ expr: 'a.updated_at', dir: 'desc' }]), cursor: f.cursor, limit: f.limit, map: (r) => r as unknown as ApprovalRow[] })
  }

  async insertApproval(r: ApprovalRow): Promise<void> {
    await this.db.run(`INSERT INTO approval (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, type, action, impact, reversible, evidence, requested_by, spec_id, version_n, decided_by, decided_at, decision_note, assertion_json, auth_mode)
         VALUES (@id, @key, @project_id, @phase_id, @title, @status, @visibility, @created_at, @updated_at, @version, @archived_at, @created_by, @type, @action, @impact, @reversible, @evidence, @requested_by, @spec_id, @version_n, @decided_by, @decided_at, @decision_note, @assertion_json, @auth_mode)`, { ...r, auth_mode: r.auth_mode ?? 'session' })
  }

  async updateApproval(id: string, fields: Record<string, Val>, nowIso: string, expected: number | null): Promise<void> {
    await bumpRowAsync(this.db, 'approval', id, fields, nowIso, expected)
  }

  async pendingSignApproval(specId: string): Promise<ApprovalRow | null> {
    return (await this.db.get("SELECT * FROM approval WHERE spec_id = ? AND type = 'imza' AND status = 'pending'", [specId]) as ApprovalRow | undefined) ?? null
  }

  async pendingApprovalsOf(specId: string): Promise<ApprovalRow[]> {
    return await this.db.all("SELECT * FROM approval WHERE spec_id = ? AND type = 'imza' AND status = 'pending'", [specId]) as ApprovalRow[]
  }

  async pendingEnvelopeCount(requestedBy: string): Promise<number> {
    return (await this.db.get("SELECT COUNT(*) AS c FROM approval WHERE status = 'pending' AND type <> 'imza' AND requested_by = ?", [requestedBy]) as { c: number }).c
  }

  async pendingApprovalCount(scope: Scope): Promise<number> {
    const w = scope.where(ACOLS)
    return (await this.db.get(`SELECT COUNT(*) AS c FROM approval a WHERE a.status = 'pending' AND a.archived_at IS NULL AND ${w.sql}`, w.params) as { c: number }).c
  }

  /* ---------- beklenenler (K-5) ---------- */

  async openExpectationsOfIssues(issueIds: readonly string[]): Promise<Array<{ id: string; key: string; version: number }>> {
    if (!issueIds.length) return []
    return await this.db.all(`SELECT id, key, version FROM expectation WHERE status = 'open' AND issue_id IN (${placeholders(issueIds.length)})`, issueIds) as Array<{ id: string; key: string; version: number }>
  }

  async closeExpectation(id: string, note: string, nowIso: string, expected: number | null): Promise<void> {
    await bumpRowAsync(this.db, 'expectation', id, { status: 'done', note, done_at: nowIso }, nowIso, expected)
  }
}
