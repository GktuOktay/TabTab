import { openDependencySql } from '../work/repo.js'
import { awaitsTabtabSql } from '../specs/repo.js'
import { agentWorkStatus, canStart, checkDependencyLock, claimRefusal, clampTtl, leaseExpiresAt, orderAvailable, tokenState, CLAIM_MAX_ACTIVE_DEFAULT, CLAIM_TTL_DEFAULT_S, type Principal } from '@tabtab/domain'
import type { AgentDeskItem, AgentWorkSettings, IssueClaim } from '@tabtab/api-contract'
import type { z } from 'zod'
import { notFound, ruleViolation, unwrap } from '../core/errors.js'
import type { CoreDeps } from '../core/deps.js'
import { assertProjectWritableAsync, notArchivedSql, projectArchivedError, Scope } from '../core/scope.js'
import type { AsyncTx, Written, WriteCtx } from '../core/tx.js'
import { constraintError } from '../db/dialect.js'
import { AppError } from '../http/problem.js'
import type { WorkRepo } from '../work/repo.js'
import type { IssueRow } from '../work/rows.js'
import { loadWorldAsync, nodeOf } from '../work/world.js'

// Ajan iş alımı ve kilit (WP-4; F-102, F-103, F-64). Kilit bir kiradır: `claim_issue` verir, `renew_claim` uzatır,
// `release_claim` bırakır; süresi dolan kira `expireDue` işiyle (ve her alımda tembel olarak) düşer. Tüm yazmalar
// `Uow` içinde (BEGIN IMMEDIATE + denetim); `record.changed {type:'issue_claim'}` olayı SSE ile masayı canlı tutar.

type Claim = z.infer<typeof IssueClaim>
type DeskItem = z.infer<typeof AgentDeskItem>
type Settings = z.infer<typeof AgentWorkSettings>

interface ClaimRow {
  id: string
  issue_id: string
  agent_id: string
  claimed_at: string
  heartbeat_at: string
  expires_at: string
  ttl_seconds: number
  released_at: string | null
  release_reason: string | null
  issue_key: string
  project_id: string
  title: string
}

const CLAIM_SELECT = `SELECT c.id, c.issue_id, c.agent_id, c.claimed_at, c.heartbeat_at, c.expires_at, c.ttl_seconds, c.released_at, c.release_reason,
  i.key AS issue_key, i.project_id, i.title FROM issue_claim c JOIN issue i ON i.id = c.issue_id`

const toClaim = (r: ClaimRow): Claim => ({
  id: r.id,
  issueId: r.issue_id,
  issueKey: r.issue_key,
  projectId: r.project_id,
  agentId: r.agent_id,
  claimedAt: r.claimed_at,
  heartbeatAt: r.heartbeat_at,
  expiresAt: r.expires_at,
  ttlSeconds: r.ttl_seconds,
  untrusted: { title: r.title },
})

const ISSUE_COLS = { project: 'i.project_id', visibility: 'i.visibility' }
const SYSTEM: Principal = { kind: 'system', job: 'claim-expiry' }
const agentOf = (p: Principal): string => {
  if (p.kind !== 'agent') throw new AppError(403, 'agent_not_allowed', 'Forbidden', 'Only agents hold claims.')
  return p.agentId
}

export interface AvailableWork {
  id: string
  key: string
  projectId: string
  status: string
  priority: string
  resume: boolean
  title: string
}

export class AgentWorkService {
  constructor(private readonly d: CoreDeps) {}

  private get repo(): WorkRepo {
    return this.d.repo
  }

  /* ---------- ayarlar ---------- */

  async settings(): Promise<Settings> {
    const rows = (await this.d.db.all('SELECT key, value FROM agent_work_setting')) as Array<{ key: string; value: number }>
    const m = new Map(rows.map((r) => [r.key, r.value]))
    return { maxActiveClaims: m.get('max_active_claims') ?? CLAIM_MAX_ACTIVE_DEFAULT, defaultTtlSeconds: m.get('default_ttl_seconds') ?? CLAIM_TTL_DEFAULT_S }
  }

  async updateSettings(ctx: WriteCtx, patch: Partial<Settings>): Promise<Written<Settings>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const before = await this.settings()
      const up = 'INSERT INTO agent_work_setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      if (patch.maxActiveClaims !== undefined) await this.d.db.run(up, ['max_active_claims', patch.maxActiveClaims])
      if (patch.defaultTtlSeconds !== undefined) await this.d.db.run(up, ['default_ttl_seconds', patch.defaultTtlSeconds])
      const after = await this.settings()
      await tx.audit({ action: 'setAgentWorkSettings', recordType: 'agent_work_setting', recordId: 'settings', before: JSON.stringify(before), after: JSON.stringify(after), summary: 'İş alımı ayarları güncellendi' })
      return after
    })
  }

  /* ---------- okuma ---------- */

  private async rowById(id: string): Promise<ClaimRow | null> {
    return ((await this.d.db.get(`${CLAIM_SELECT} WHERE c.id = ?`, [id])) as ClaimRow | undefined) ?? null
  }

  async activeClaims(): Promise<Claim[]> {
    const rows = (await this.d.db.all(`${CLAIM_SELECT} WHERE c.released_at IS NULL AND ${notArchivedSql('i.project_id')} ORDER BY c.claimed_at, c.id`)) as ClaimRow[]
    return rows.map(toClaim)
  }

  /** Ajan masası (F-64, F-102): durum, alınan iş, CEO'yu bekleyenler, son etkinlik, token durumu. */
  async desk(): Promise<DeskItem[]> {
    return this.d.db.readTx(() => this.deskRows())
  }

  private async deskRows(): Promise<DeskItem[]> {
    const now = this.d.clock.nowIso()
    const db = this.d.db
    const agents = (await db.all('SELECT id, display_name, paused_at FROM agent ORDER BY created_at, id')) as Array<{ id: string; display_name: string; paused_at: string | null }>
    const claims = await this.activeClaims()
    const out: DeskItem[] = []
    for (const a of agents) {
      const mine = claims.filter((c) => c.agentId === a.id)
      const tokens = (await db.all('SELECT expires_at, revoked_at, paused_at, last_used_at FROM agent_token WHERE agent_id = ?', [a.id])) as Array<{ expires_at: string; revoked_at: string | null; paused_at: string | null; last_used_at: string | null }>
      const waiting: DeskItem['waiting'] = [
        ...((await db.all(`SELECT id, key, project_id, title FROM question WHERE status = 'open' AND asked_by = ? AND archived_at IS NULL AND ${notArchivedSql('project_id')} ORDER BY created_at`, [a.id])) as Array<{ id: string; key: string; project_id: string; title: string }>).map((r) => ({ kind: 'question' as const, id: r.id, key: r.key, projectId: r.project_id, untrusted: { title: r.title } })),
        ...((await db.all(`SELECT id, key, project_id, title FROM approval WHERE status = 'pending' AND requested_by = ? AND ${notArchivedSql('project_id')} ORDER BY created_at`, [a.id])) as Array<{ id: string; key: string; project_id: string; title: string }>).map((r) => ({ kind: 'approval' as const, id: r.id, key: r.key, projectId: r.project_id, untrusted: { title: r.title } })),
        ...((await db.all(`SELECT id, key, project_id, title FROM spec WHERE status = 'awaiting_signature' AND created_by = ? AND archived_at IS NULL AND ${awaitsTabtabSql('spec.project_id')} AND ${notArchivedSql('project_id')} ORDER BY created_at`, [a.id])) as Array<{ id: string; key: string; project_id: string; title: string }>).map((r) => ({ kind: 'signature' as const, id: r.id, key: r.key, projectId: r.project_id, untrusted: { title: r.title } })),
      ]
      const lastUsed = tokens.map((t) => t.last_used_at).filter((x): x is string => x !== null).sort().pop() ?? null
      const lastClaim = ((await db.get('SELECT CASE WHEN MAX(heartbeat_at) < COALESCE(MAX(released_at), \'\') THEN COALESCE(MAX(released_at), \'\') ELSE MAX(heartbeat_at) END AS at FROM issue_claim WHERE agent_id = ?', [a.id])) as { at: string | null }).at || null
      const lastAudit = ((await db.get("SELECT at FROM audit_event WHERE actor_kind = 'agent' AND actor_id = ? AND result = 'ok' ORDER BY seq DESC LIMIT 1", [a.id])) as { at: string } | undefined)?.at ?? null
      const lastActivityAt = [lastUsed, lastClaim, lastAudit].filter((x): x is string => x !== null).sort().pop() ?? null
      const oldest = mine.slice().sort((x, y) => x.heartbeatAt.localeCompare(y.heartbeatAt))[0]
      const status = agentWorkStatus({ paused: a.paused_at !== null, claim: oldest ? { heartbeatAt: oldest.heartbeatAt, ttlSeconds: oldest.ttlSeconds } : null, waitingOnCeo: waiting.length, nowIso: now })
      const ts = tokenState(tokens.map((t) => ({ expiresAt: t.expires_at, revokedAt: t.revoked_at, pausedAt: t.paused_at })), now)
      out.push({ agentId: a.id, displayName: a.display_name, status, pausedAt: a.paused_at, claims: mine, waiting, lastActivityAt, token: { state: ts.state, expiresAt: ts.expiresAt, lastUsedAt: lastUsed } })
    }
    return out
  }

  /** `list_available_work`: ajanın kapsamındaki, kilitsiz, engelsiz, alınabilir işler; öncelik sırasıyla. */
  async listAvailable(p: Principal, o: { project?: string | undefined; limit?: number | undefined } = {}): Promise<AvailableWork[]> {
    const agentId = agentOf(p)
    const scope = Scope.of(p)
    const w = scope.where(ISSUE_COLS)
    const proj = o.project ? await this.repo.projectIdsByRefs(scope, [o.project]) : null
    if (proj && proj.length === 0) return []
    const now = this.d.clock.nowIso()
    const rows = (await this.d.db.all(
        `SELECT i.* FROM issue i WHERE ${w.sql} ${proj ? `AND i.project_id IN (${proj.map(() => '?').join(',')})` : ''}
         AND i.archived_at IS NULL AND i.paused = 0
         AND (i.status = 'doing' OR NOT ${openDependencySql('i')})
         AND ((i.status = 'todo' AND (i.assignee IS NULL OR i.assignee = ?)) OR (i.status = 'doing' AND i.assignee = ?))
         AND NOT EXISTS (SELECT 1 FROM issue_claim c WHERE c.issue_id = i.id AND c.released_at IS NULL AND c.expires_at > ?)
         ORDER BY CASE i.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END, i.created_at, i.key LIMIT 500`,
        [...w.params, ...(proj ?? []), agentId, agentId, now],
      )) as IssueRow[]
    const out: AvailableWork[] = []
    const cap = o.limit ?? 50
    for (const r of orderAvailable(rows.map((x) => ({ ...x, createdAt: x.created_at })))) {
      if (!(await canStartRow(this.repo, r))) continue
      out.push({ id: r.id, key: r.key, projectId: r.project_id, status: r.status, priority: r.priority, resume: r.status === 'doing', title: r.title })
      if (out.length >= cap) break
    }
    return out
  }

  /* ---------- kilit ---------- */

  /** Süresi dolmuş etkin kiraları düşürür (aynı işlemde). `where`: ek süzgeç. */
  private async expireIn(tx: AsyncTx, where: { issueId?: string; agentId?: string } = {}): Promise<number> {
    const now = this.d.clock.nowIso()
    const conds = ['c.released_at IS NULL', 'c.expires_at <= ?']
    const params: string[] = [now]
    if (where.issueId) {
      conds.push('c.issue_id = ?')
      params.push(where.issueId)
    }
    if (where.agentId) {
      conds.push('c.agent_id = ?')
      params.push(where.agentId)
    }
    const due = (await this.d.db.all(`${CLAIM_SELECT} WHERE ${conds.join(' AND ')}`, params)) as ClaimRow[]
    for (const r of due) {
      await this.d.db.run("UPDATE issue_claim SET released_at = ?, release_reason = 'expired' WHERE id = ? AND released_at IS NULL", [now, r.id])
      await tx.audit({ action: 'expireClaim', recordType: 'issue_claim', recordId: r.id, summary: `Kilit süresi doldu: ${r.issue_key} (${r.agent_id})`, payload: { issueId: r.issue_id, agentId: r.agent_id, expiredAt: r.expires_at } })
    }
    return due.length
  }

  /** İş: süresi dolan kilitleri düşürür. Dönen: düşürülen sayısı. */
  async expireDue(): Promise<number> {
    const now = this.d.clock.nowIso()
    const n = ((await this.d.db.get('SELECT COUNT(*) AS c FROM issue_claim WHERE released_at IS NULL AND expires_at <= ?', [now])) as { c: number }).c
    if (n === 0) return 0
    return (await this.d.uow.writeAsync({ principal: SYSTEM, requestId: null }, (tx) => this.expireIn(tx))).value
  }

  async claim(ctx: WriteCtx, ref: string, ttlSeconds?: number): Promise<Written<{ claim: Claim; renewed: boolean }>> {
    const agentId = agentOf(ctx.principal)
    return this.d.uow.writeAsync(ctx, async (tx) => {
      // K-2: arşivli projede kapsamdaki ajan 409 `project_archived` alır; kapsam dışı ya da yok 404.
      const scope = Scope.of(ctx.principal).forWriteGuard()
      const issue = await this.repo.issueByRef(scope, ref)
      if (!issue) throw notFound()
      await assertProjectWritableAsync(this.d.db, issue.project_id)
      const settings = await this.settings()
      const ttl = clampTtl(ttlSeconds, settings.defaultTtlSeconds)
      // Tembel temizlik: aynı işteki ve ajanın kendi süresi dolmuş kiraları sayıdan düşer.
      await this.expireIn(tx, { issueId: issue.id })
      await this.expireIn(tx, { agentId })
      const now = this.d.clock.nowIso()
      const cur = (await this.d.db.get(`${CLAIM_SELECT} WHERE c.issue_id = ? AND c.released_at IS NULL`, [issue.id])) as ClaimRow | undefined
      if (cur && cur.agent_id !== agentId) throw ruleViolation('claim_conflict', 'The issue is already claimed by another agent.')
      const refusal = cur ? null : claimRefusal({ status: issue.status, assignee: issue.assignee, paused: issue.paused === 1, archived: issue.archived_at !== null }, agentId)
      if (refusal) throw ruleViolation('claim_unavailable', `The issue cannot be claimed (${refusal}).`)
      // spec-0043: kira uzatmadan önce de; sahiplenme `doing` hedefli bir başlangıçtır.
      unwrap(checkDependencyLock(ctx.principal, issue.status, 'doing', await this.repo.openDependenciesOf(scope, issue.id)))
      if (cur) {
        // Aynı ajan yeniden alırsa kira uzar (idempotent).
        await this.d.db.run('UPDATE issue_claim SET heartbeat_at = ?, expires_at = ?, ttl_seconds = ? WHERE id = ?', [now, leaseExpiresAt(now, ttl), ttl, cur.id])
        await tx.audit({ action: 'renewClaim', recordType: 'issue_claim', recordId: cur.id, summary: `Kilit uzatıldı: ${issue.key} (${agentId})`, payload: { ttlSeconds: ttl } })
        return { claim: toClaim((await this.rowById(cur.id))!), renewed: true }
      }
      // K-2: imzasız spec'e bağlı iş başlatılamaz (spec_unsigned); kilit de başlangıç sayılır.
      const world = await loadWorldAsync(this.repo, nodeOf(issue))
      unwrap(canStart(world.issue as never, 'doing', world))
      const active = ((await this.d.db.get('SELECT COUNT(*) AS c FROM issue_claim WHERE agent_id = ? AND released_at IS NULL', [agentId])) as { c: number }).c
      if (active >= settings.maxActiveClaims) throw ruleViolation('claim_limit', `The agent already holds ${active} active claim(s) (limit ${settings.maxActiveClaims}).`)
      const id = this.d.ids.next('ic')
      try {
        await this.d.db.run('INSERT INTO issue_claim (id, issue_id, agent_id, claimed_at, heartbeat_at, expires_at, ttl_seconds) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, issue.id, agentId, now, now, leaseExpiresAt(now, ttl), ttl])
      } catch (e) {
        if (constraintError(e)) throw ruleViolation('claim_conflict', 'The issue is already claimed by another agent.')
        throw e
      }
      await tx.audit({ action: 'claimIssue', recordType: 'issue_claim', recordId: id, summary: `Kilit alındı: ${issue.key} (${agentId})`, payload: { issueId: issue.id, issueKey: issue.key, ttlSeconds: ttl } })
      return { claim: toClaim((await this.rowById(id))!), renewed: false }
    })
  }

  /** Kalp atışı: kirayı uzatır. Süresi dolmuşsa kilit düşer (`409 lease_expired`); başkasının/yoksa `404`. */
  async renew(ctx: WriteCtx, claimId: string): Promise<Written<{ claim: Claim }>> {
    const agentId = agentOf(ctx.principal)
    const w = await this.d.uow.writeAsync(ctx, async (tx) => {
      const r = await this.rowById(claimId)
      if (!r || r.agent_id !== agentId) throw notFound()
      // Arşivleme kirayı bırakır; ajan "yeniden al" yerine gerçek nedeni görür (kapsam dışıysa 404). Arşivden çıkınca bırakılmış kira yine lease_expired verir.
      const proj = (await this.d.db.get('SELECT p.id, p.code, p.visibility, p.archived_at FROM issue i JOIN project p ON p.id = i.project_id WHERE i.id = ?', [r.issue_id])) as { id: string; code: string; visibility: string; archived_at: string | null } | undefined
      if (proj && proj.archived_at !== null) {
        if (!Scope.of(ctx.principal).forWriteGuard().canSeeProject(proj)) throw notFound()
        throw projectArchivedError()
      }
      if (r.released_at !== null) return { expired: true as const }
      const now = this.d.clock.nowIso()
      if (r.expires_at <= now) {
        await this.expireIn(tx, { issueId: r.issue_id })
        return { expired: true as const }
      }
      await this.d.db.run('UPDATE issue_claim SET heartbeat_at = ?, expires_at = ? WHERE id = ?', [now, leaseExpiresAt(now, r.ttl_seconds), claimId])
      await tx.audit({ action: 'renewClaim', recordType: 'issue_claim', recordId: claimId, summary: `Kilit uzatıldı: ${r.issue_key} (${agentId})`, payload: { ttlSeconds: r.ttl_seconds } })
      return { expired: false as const, claim: toClaim((await this.rowById(claimId))!) }
    })
    if (w.value.expired) throw ruleViolation('lease_expired', 'The lease expired or was released; claim the issue again.')
    return { value: { claim: w.value.claim }, auditId: w.auditId }
  }

  /** Ajan kilidi bırakır (iş bitti/vazgeçti). Zaten bırakılmışsa idempotent. */
  async release(ctx: WriteCtx, claimId: string, note?: string): Promise<Written<{ released: boolean; alreadyReleased: boolean }>> {
    const agentId = agentOf(ctx.principal)
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const r = await this.rowById(claimId)
      if (!r || r.agent_id !== agentId) throw notFound()
      if (r.released_at !== null) return { released: true, alreadyReleased: true }
      await this.d.db.run("UPDATE issue_claim SET released_at = ?, release_reason = 'released', release_note = ? WHERE id = ?", [this.d.clock.nowIso(), note ?? null, claimId])
      await tx.audit({ action: 'releaseClaim', recordType: 'issue_claim', recordId: claimId, summary: `Kilit bırakıldı: ${r.issue_key} (${agentId})` })
      return { released: true, alreadyReleased: false }
    })
  }

  /** CEO kilidi zorla bırakır (takılan ajan). */
  async forceRelease(ctx: WriteCtx, claimId: string, reason: string): Promise<Written<null>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const r = await this.rowById(claimId)
      if (!r) throw notFound()
      if (r.released_at !== null) throw new AppError(409, 'rule_violation', 'Rule violation', 'The claim is already released.', { subcode: 'claim_unavailable' })
      await this.d.db.run("UPDATE issue_claim SET released_at = ?, release_reason = 'forced', release_note = ? WHERE id = ?", [this.d.clock.nowIso(), reason, claimId])
      await tx.audit({ action: 'forceReleaseClaim', recordType: 'issue_claim', recordId: claimId, summary: `Kilit zorla bırakıldı: ${r.issue_key} (${r.agent_id})`, payload: { agentId: r.agent_id, issueId: r.issue_id, reason } })
      return null
    })
  }
}

/** Alınabilirlik için K-2: iş başlangıç durumuna geçebilir mi (imzasız bağlı spec yok mu). */
async function canStartRow(repo: WorkRepo, r: IssueRow): Promise<boolean> {
  const w = await loadWorldAsync(repo, nodeOf(r))
  return canStart(w.issue as never, 'doing', w).ok
}
