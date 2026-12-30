import { Scope as ScopeSchema, AGENT_ID_PATTERN } from '@tabtab/api-contract'
import { AGENCY_GATE_AGENT_ID, AGENCY_GATE_SCOPES, diffJson, tokenChallenge, type Clock as DomainClock, type IdGen, type Principal, type ProjectAccess, type QuestionRules, type Scope } from '@tabtab/domain'
import type { Logger } from 'pino'
import type { AuditService } from '../audit/service.js'
import type { IdentityService, RequestCtx } from '../auth/identity.js'
import { sha256Hex } from '../auth/crypto.js'
import { proveStep } from '../core/assertion.js'
import type { SignRegistry } from '../auth/sign.js'
import { type AsyncDb } from '../db/async.js'
import { AppError } from '../http/problem.js'
import type { NotificationService } from '../notifications/service.js'
import type { QuotaService, UsageDay } from './quota.js'
import { displayPrefix, generateToken, TOKEN_RE } from './token.js'

// Ajan ve token servisi (spec-0001 §6.1, §8.2, §10.4, §20.9; T-10). Düz token yalnız oluşturma yanıtında döner; DB'de
// sha256 ve gösterim öneki tutulur. Bearer doğrulaması her istekte DB'ye bakar (iptal, süre, duraklatma anında etkili).

const RESERVED_IDS = new Set(['ceo', 'system', 'agent', 'admin'])
/** Aynı token'ın CEO-eylem reddi: 10 dk kayan pencerede 5. red token'ı duraklatır (§8.3, C-22). */
export const PAUSE_AFTER_DENIALS = 5
export const PAUSE_WINDOW_MS = 10 * 60_000
const LAST_USED_EVERY_MS = 60_000
export const TOKEN_MAX_TTL_DAYS = 365

export const ALL_SCOPES: readonly Scope[] = ScopeSchema.options

export const AGENCY_GATE_MAX_TTL_DAYS = 90
/**
 * spec-0011 (ADR-0010): `write:projects` doğrudan proje açma yetkisidir. Yalnız tüm projeleri kapsayan ve en çok 90 gün yaşayan
 * token'a verilir; kural `normalizeGrant` içindedir, böylece her verme yolu (createToken, challenge bind, claude-connect) ondan geçer.
 */
export const PROJECT_CREATE_SCOPE: Scope = 'write:projects'
export const PROJECT_CREATE_MAX_TTL_DAYS = 90
/** İstemciye adı verilen 401 nedenleri (REQ-10); yalnız agency-gate token'ları için, diğer redler tekdüze 401. */
export type PublicBearerReason = 'expired' | 'rotated'
const ROTATED_REASONS = new Set(['rotated', 'superseded'])

/** agency-gate izin listesi ve süre sınırı (S-05). Satır yazılmadan önce çağrılır. */
export function assertAgencyGateGrant(scopes: readonly string[], ttlDays: number): void {
  if (!scopes.includes('read') || scopes.some((s) => !(AGENCY_GATE_SCOPES as readonly string[]).includes(s))) throw validationFailed('scopes', 'agency-gate scopes must include read and stay within the allow-list')
  if (!Number.isInteger(ttlDays) || ttlDays < 1 || ttlDays > AGENCY_GATE_MAX_TTL_DAYS) throw validationFailed('ttlDays', `ttlDays must be 1..${AGENCY_GATE_MAX_TTL_DAYS} for agency-gate`)
}

const isGateScope = (s: string): boolean => s.startsWith('gate:')

/** spec-0040 REQ-1/2: kimliğe bağlı verme kuralı; `createToken` ve token meydan okuması aynı işlevden geçer. */
export function assertAgentGrant(agentId: string, grant: TokenGrant): void {
  if (agentId === AGENCY_GATE_AGENT_ID) {
    assertAgencyGateGrant(grant.scopes, grant.ttlDays)
    if (grant.projects !== '*') throw validationFailed('projects', 'agency-gate tokens cover all projects')
  } else if (grant.scopes.some(isGateScope)) throw validationFailed('scopes', 'gate scopes are granted to the agency-gate identity')
}

/** spec-0040 REQ-10: başka kimlikteki kapı kapsamı token açılışından bu kadar gün geçerlidir. */
export const LEGACY_GATE_MAX_AGE_DAYS = 90

/** Token'ın şu an geçerli kapsamları; doğrulama, token listesi ve yeniden etkinleştirme bunu kullanır. */
function effectiveScopes(agentId: string, scopes: Scope[], createdAt: string, now: string): Scope[] {
  const age = Date.parse(now) - Date.parse(createdAt) // okunamayan tarih NaN: iki karşılaştırma da false
  if (agentId === AGENCY_GATE_AGENT_ID || (age >= 0 && age < LEGACY_GATE_MAX_AGE_DAYS * 86_400_000)) return scopes
  return scopes.filter((s) => !isGateScope(s))
}

export interface TokenGrant {
  scopes: Scope[]
  projects: ProjectAccess
  ttlDays: number
}

export interface TokenView {
  id: string
  prefix: string
  scopes: Scope[]
  projects: ProjectAccess
  expiresAt: string
  lastUsedAt: string | null
  revokedAt: string | null
  pausedAt: string | null
}

export interface AgentView {
  id: string
  displayName: string
  pausedAt: string | null
  tokens: TokenView[]
  dailyRequestLimit: number | null
  dailyWriteLimit: number | null
  usage: UsageDay[]
  questionRules: QuestionRules
}

interface AgentRow {
  id: string
  display_name: string
  paused_at: string | null
  daily_request_limit: number | null
  daily_write_limit: number | null
  question_rules: QuestionRules
}

const SELECT_AGENT = 'SELECT id, display_name, paused_at, daily_request_limit, daily_write_limit, question_rules FROM agent'

export interface AgentPatch {
  displayName?: string | undefined
  dailyRequestLimit?: number | null | undefined
  dailyWriteLimit?: number | null | undefined
  questionRules?: QuestionRules | undefined
}

interface TokenRow {
  id: string
  agent_id: string
  prefix: string
  scopes: string
  projects: string
  created_at: string
  expires_at: string
  last_used_at: string | null
  revoked_at: string | null
  paused_at: string | null
}

const validationFailed = (path: string, message: string): AppError => new AppError(422, 'validation_failed', 'Validation failed', 'Request validation failed.', { errors: [{ path, message }] })
const notFound = (): AppError => new AppError(404, 'not_found', 'Not found', 'The resource does not exist.')

/** Kapsam ve proje listesini kanonik biçime getirir (sıralı, tekil); challenge ve DB aynı biçimi kullanır. */
export function normalizeGrant(input: { scopes: readonly string[]; projects: readonly string[] | '*'; ttlDays: number }): TokenGrant {
  const scopes = [...new Set(input.scopes)].sort() as Scope[]
  if (scopes.length === 0 || scopes.some((s) => !(ALL_SCOPES as readonly string[]).includes(s))) throw validationFailed('scopes', 'invalid scope')
  let projects: ProjectAccess
  if (input.projects === '*' || (input.projects.length === 1 && input.projects[0] === '*')) projects = '*'
  else {
    const list = [...new Set(input.projects)].sort()
    if (list.length === 0 || list.some((p) => p === '*' || !/^[A-Za-z0-9_-]{1,64}$/.test(p))) throw validationFailed('projects', 'invalid project list')
    projects = list
  }
  if (!Number.isInteger(input.ttlDays) || input.ttlDays < 1 || input.ttlDays > TOKEN_MAX_TTL_DAYS) throw validationFailed('ttlDays', `ttlDays must be 1..${TOKEN_MAX_TTL_DAYS}`)
  if (scopes.includes(PROJECT_CREATE_SCOPE)) {
    if (projects !== '*') throw validationFailed('scopes', 'write:projects requires projects "*"')
    if (input.ttlDays > PROJECT_CREATE_MAX_TTL_DAYS) throw validationFailed('ttlDays', `ttlDays must be 1..${PROJECT_CREATE_MAX_TTL_DAYS} with write:projects`)
  }
  return { scopes, projects, ttlDays: input.ttlDays }
}

const encodeProjects = (p: ProjectAccess): string => JSON.stringify(p === '*' ? ['*'] : p)
function decodeProjects(json: string): ProjectAccess | null {
  try {
    const v: unknown = JSON.parse(json)
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) return null
    return v.length === 1 && v[0] === '*' ? '*' : (v as string[])
  } catch {
    return null
  }
}
function decodeScopes(json: string): Scope[] | null {
  try {
    const v: unknown = JSON.parse(json)
    if (!Array.isArray(v) || !v.every((x) => typeof x === 'string' && (ALL_SCOPES as readonly string[]).includes(x))) return null
    return v as Scope[]
  } catch {
    return null
  }
}

export interface AgentDeps {
  db: AsyncDb
  clock: DomainClock
  ids: IdGen
  logger: Logger
  audit: AuditService
  notifications: NotificationService
  identity: IdentityService
  sign: SignRegistry
  quota: QuotaService
}

export type BearerResult = { ok: true; principal: Extract<Principal, { kind: 'agent' }> } | { ok: false; reason: string; publicReason?: PublicBearerReason }

export class AgentService {
  private readonly denials = new Map<string, number[]>()

  constructor(private readonly d: AgentDeps) {
    d.sign.register('token', async (req) => {
      if (!(await this.exists(req.subjectId))) throw notFound()
      if (!req.bind) throw validationFailed('bind', 'scopes, projects and ttlDays are required for token challenges')
      const grant = normalizeGrant(req.bind as { scopes: string[]; projects: string[] | '*'; ttlDays: number })
      assertAgentGrant(req.subjectId, grant)
      return {
        subjectId: req.subjectId,
        bind: { ...grant },
        challenge: (nonce, bind) => tokenChallenge({ agentId: req.subjectId, ...(bind as unknown as TokenGrant), nonce }),
      }
    })
  }

  /* ---------- ajan ---------- */

  async exists(id: string): Promise<boolean> {
    return (await this.d.db.get('SELECT 1 FROM agent WHERE id = ?', [id])) !== undefined
  }

  private tokenView(r: TokenRow): TokenView {
    return {
      id: r.id,
      prefix: r.prefix,
      scopes: effectiveScopes(r.agent_id, decodeScopes(r.scopes) ?? [], r.created_at, this.d.clock.nowIso()),
      projects: decodeProjects(r.projects) ?? [],
      expiresAt: r.expires_at,
      lastUsedAt: r.last_used_at,
      revokedAt: r.revoked_at,
      pausedAt: r.paused_at,
    }
  }

  private async tokensOf(agentId: string): Promise<TokenView[]> {
    const rows = (await this.d.db.all('SELECT id, agent_id, prefix, scopes, projects, created_at, expires_at, last_used_at, revoked_at, paused_at FROM agent_token WHERE agent_id = ? ORDER BY created_at DESC, id DESC', [agentId])) as TokenRow[]
    return rows.map((r) => this.tokenView(r))
  }

  private async view(r: AgentRow): Promise<AgentView> {
    return { id: r.id, displayName: r.display_name, pausedAt: r.paused_at, tokens: await this.tokensOf(r.id), dailyRequestLimit: r.daily_request_limit, dailyWriteLimit: r.daily_write_limit, usage: await this.d.quota.usage(r.id), questionRules: r.question_rules }
  }

  async list(): Promise<AgentView[]> {
    return this.d.db.readTx(async () => {
      const rows = (await this.d.db.all(`${SELECT_AGENT} ORDER BY created_at, id`)) as AgentRow[]
      const out: AgentView[] = []
      for (const r of rows) out.push(await this.view(r))
      return out
    })
  }

  async get(id: string): Promise<AgentView> {
    return this.d.db.readTx(async () => {
      const r = (await this.d.db.get(`${SELECT_AGENT} WHERE id = ?`, [id])) as AgentRow | undefined
      if (!r) throw notFound()
      return this.view(r)
    })
  }

  async create(input: { id: string; displayName: string }, principal: Principal, ctx: RequestCtx): Promise<AgentView> {
    if (!AGENT_ID_PATTERN.test(input.id) || RESERVED_IDS.has(input.id)) throw validationFailed('id', 'reserved or malformed agent id')
    await this.d.db.tx(async () => {
      if (await this.exists(input.id)) throw new AppError(409, 'rule_violation', 'Agent exists', 'An agent with this id already exists.')
      await this.d.db.run('INSERT INTO agent (id, display_name, created_at) VALUES (?, ?, ?)', [input.id, input.displayName, this.d.clock.nowIso()])
      await this.d.audit.appendAsync({ principal, action: 'agentCreated', recordType: 'agent', recordId: input.id, summary: `Ajan oluşturuldu: ${input.id}`, requestId: ctx.requestId })
    })
    return this.get(input.id)
  }

  /** Ad, günlük sınırlar (spec-0041 REQ-12) ve soru kuralı kipi (spec-0042 REQ-5); verilmeyen alan değişmez, `null` sınırı kaldırır. */
  async update(id: string, patch: AgentPatch, principal: Principal, ctx: RequestCtx): Promise<AgentView> {
    const { displayName, dailyRequestLimit, dailyWriteLimit, questionRules } = patch
    const limits = dailyRequestLimit !== undefined || dailyWriteLimit !== undefined
    // Bekleyen istek farkı eski sınırla yazılır; yeni sınır ondan sonra işlenir.
    if (limits) await this.d.quota.settle(id)
    await this.d.db.tx(
      async () => {
        const r = (await this.d.db.get(`${SELECT_AGENT} WHERE id = ?`, [id])) as AgentRow | undefined
        if (!r) throw notFound()
        if (displayName !== undefined) {
          await this.d.db.run('UPDATE agent SET display_name = ? WHERE id = ?', [displayName, id])
          await this.d.audit.appendAsync({ principal, action: 'agentRenamed', recordType: 'agent', recordId: id, summary: `Ajan yeniden adlandırıldı: ${id}`, requestId: ctx.requestId })
        }
        if (questionRules !== undefined && questionRules !== r.question_rules) {
          await this.d.db.run('UPDATE agent SET question_rules = ? WHERE id = ?', [questionRules, id])
          await this.d.audit.appendAsync({ principal, action: 'agentQuestionRulesChanged', recordType: 'agent', recordId: id, summary: `Ajan soru kuralı kipi değişti: ${id}`, requestId: ctx.requestId, ...diffJson({ questionRules: r.question_rules }, { questionRules }) })
        }
        if (!limits) return
        const from = { dailyRequestLimit: r.daily_request_limit, dailyWriteLimit: r.daily_write_limit }
        const to = { dailyRequestLimit: dailyRequestLimit === undefined ? from.dailyRequestLimit : dailyRequestLimit, dailyWriteLimit: dailyWriteLimit === undefined ? from.dailyWriteLimit : dailyWriteLimit }
        await this.d.db.run('UPDATE agent SET daily_request_limit = ?, daily_write_limit = ? WHERE id = ?', [to.dailyRequestLimit, to.dailyWriteLimit, id])
        await this.d.audit.appendAsync({ principal, action: 'agentLimitsChanged', recordType: 'agent', recordId: id, summary: `Ajan günlük sınırları değişti: ${id}`, requestId: ctx.requestId, payload: { from, to } })
      },
      limits ? { cls: 'guvenlik' } : {},
    )
    return this.get(id)
  }

  /** Yalnız hiç token üretilmemiş ajan silinir; geçmişi olanlar denetim bütünlüğü için kalır (duraklat/iptal kullanılır). */
  async remove(id: string, principal: Principal, ctx: RequestCtx): Promise<void> {
    await this.d.db.tx(async () => {
      if (!(await this.exists(id))) throw notFound()
      const n = ((await this.d.db.get('SELECT COUNT(*) AS c FROM agent_token WHERE agent_id = ?', [id])) as { c: number }).c
      if (n > 0) throw new AppError(409, 'rule_violation', 'Agent has tokens', 'An agent with token history cannot be deleted; pause it instead.')
      // Bellekte sayacı olamaz: istek yalnız token'la sayılır, token satırı silinmez.
      await this.d.db.run('DELETE FROM agent_usage_day WHERE agent_id = ?', [id])
      await this.d.db.run('DELETE FROM agent WHERE id = ?', [id])
      await this.d.audit.appendAsync({ principal, action: 'agentDeleted', recordType: 'agent', recordId: id, summary: `Ajan silindi: ${id}`, requestId: ctx.requestId })
    })
  }

  async setPaused(id: string, paused: boolean, principal: Principal, ctx: RequestCtx): Promise<AgentView> {
    await this.d.db.tx(
      async () => {
        if (!(await this.exists(id))) throw notFound()
        await this.d.db.run('UPDATE agent SET paused_at = ? WHERE id = ?', [paused ? this.d.clock.nowIso() : null, id])
        await this.d.audit.appendAsync({ principal, action: paused ? 'agentPaused' : 'agentResumed', recordType: 'agent', recordId: id, summary: paused ? `Ajan duraklatıldı: ${id}` : `Ajan devam ettirildi: ${id}`, requestId: ctx.requestId })
      },
      { cls: 'guvenlik' },
    )
    return this.get(id)
  }

  /* ---------- token ---------- */

  /**
   * Token oluşturma (C+W, §10.4; ADR-0008: oturum yeter, assertion isteğe bağlı): assertion varsa `tabtab-token-v1` challenge'ına (agentId, kapsam+proje+süre özeti, nonce) bağlıdır;
   * istek değerleri challenge'ı değiştirirse doğrulama düşer. Düz token yalnız dönüş değeridir; hiçbir yere yazılmaz.
   */
  async createToken(
    agentId: string,
    input: { scopes: string[]; projects: string[] | '*'; ttlDays: number; nonce?: string | undefined; assertion?: unknown },
    principal: Principal & { kind: 'ceo' },
    ctx: RequestCtx,
  ): Promise<{ tokenId: string; token: string }> {
    if (!principal.sessionId) throw new AppError(401, 'unauthenticated', 'Unauthenticated', 'A signed-in session is required.')
    if (!(await this.exists(agentId))) throw notFound()
    const grant = normalizeGrant(input)
    assertAgentGrant(agentId, grant)
    const sessionId = principal.sessionId
    const proof = await proveStep({
      require: false,
      assertion: input.assertion,
      nonce: input.nonce,
      verify: (assertion, nonce) => this.d.identity.verifyBound({ sessionId, nonce, subjectType: 'token', subjectId: agentId, recompute: (n) => tokenChallenge({ agentId, ...grant, nonce: n }), assertion }),
    })
    const tokenId = this.d.ids.next('tk')
    const token = generateToken(tokenId)
    const now = this.d.clock.nowIso()
    const expiresAt = new Date(Date.parse(now) + grant.ttlDays * 86_400_000).toISOString()
    await this.d.db.tx(
      async () => {
        if (!(await this.exists(agentId))) throw notFound()
        // Yazma koşulu: passkey etkin.
        if (proof.method === 'passkey' && !(await this.d.identity.isKnownCredential(proof.credentialId))) throw new AppError(422, 'assertion_invalid', 'Assertion invalid', 'The passkey assertion could not be verified.')
        await this.d.db.run('INSERT INTO agent_token (id, agent_id, token_hash, prefix, scopes, projects, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [tokenId, agentId, sha256Hex(token), displayPrefix(token), JSON.stringify(grant.scopes), encodeProjects(grant.projects), now, expiresAt])
        // Denetime token DEĞERİ girmez: yalnız kimlik, önek, kapsam, proje, süre (redact listesi + bu yapı).
        await this.d.audit.appendAsync(
          {
            principal,
            action: 'agentTokenCreated',
            recordType: 'agent_token',
            recordId: tokenId,
            summary: `Token oluşturuldu: ${agentId}`,
            requestId: ctx.requestId,
            payload: { agentId, scopes: grant.scopes, projects: grant.projects, ttlDays: grant.ttlDays },
          },
          { anchor: true },
        )
      },
      // Nonce yandıysa süre sınıfı uzar; yetki denetimi sürer.
      { critical: true, ...(proof.method === 'passkey' ? { cls: 'guvenlik' as const } : {}) },
    )
    return { tokenId, token }
  }

  private async tokenOf(agentId: string, tokenId: string): Promise<TokenRow> {
    const r = (await this.d.db.get('SELECT id, agent_id, prefix, scopes, projects, created_at, expires_at, last_used_at, revoked_at, paused_at FROM agent_token WHERE id = ? AND agent_id = ?', [tokenId, agentId])) as TokenRow | undefined
    if (!r) throw notFound()
    return r
  }

  async revokeToken(agentId: string, tokenId: string, reason: string, principal: Principal, ctx: RequestCtx): Promise<void> {
    await this.d.db.tx(
      async () => {
        const t = await this.tokenOf(agentId, tokenId)
        if (t.revoked_at !== null) return
        await this.d.db.run('UPDATE agent_token SET revoked_at = ?, revoked_reason = ? WHERE id = ?', [this.d.clock.nowIso(), reason, tokenId])
        await this.d.audit.appendAsync({ principal, action: 'agentTokenRevoked', recordType: 'agent_token', recordId: tokenId, summary: `Token iptal edildi: ${agentId}`, requestId: ctx.requestId, payload: { agentId, reason } }, { anchor: true })
      },
      { cls: 'guvenlik' },
    )
    this.denials.delete(tokenId)
  }

  /**
   * Ajanın `keep` dışındaki tüm etkin token'larını tek işlemde iptal eder (agency-gate döndürme, REQ-6/7); her biri için
   * `agentTokenRevoked`. `only` verilirse yalnız o kimlikler. İptal edilen kimlikleri döndürür.
   */
  async revokeActive(agentId: string, o: { keep?: string | null; only?: readonly string[] }, reason: string, principal: Principal, ctx: RequestCtx): Promise<string[]> {
    const done = await this.d.db.tx(
      async () => {
        const revoked: string[] = []
        const now = this.d.clock.nowIso()
        const rows = (await this.d.db.all('SELECT id FROM agent_token WHERE agent_id = ? AND revoked_at IS NULL ORDER BY created_at, id', [agentId])) as Array<{ id: string }>
        for (const { id } of rows) {
          if (id === o.keep || (o.only && !o.only.includes(id))) continue
          await this.d.db.run('UPDATE agent_token SET revoked_at = ?, revoked_reason = ? WHERE id = ?', [now, reason, id])
          await this.d.audit.appendAsync({ principal, action: 'agentTokenRevoked', recordType: 'agent_token', recordId: id, summary: `Token iptal edildi: ${agentId}`, requestId: ctx.requestId, payload: { agentId, reason } }, { anchor: true })
          revoked.push(id)
        }
        return revoked
      },
      { cls: 'guvenlik' },
    )
    for (const id of done) this.denials.delete(id)
    return done
  }

  /** CEO elle duraklatır (C-22): gerekçe denetime düşer, token anında 401 alır. İptal edilmiş token duraklatılamaz. */
  async pauseToken(agentId: string, tokenId: string, reason: string, principal: Principal, ctx: RequestCtx): Promise<void> {
    await this.d.db.tx(
      async () => {
        const t = await this.tokenOf(agentId, tokenId)
        if (t.revoked_at !== null) throw new AppError(409, 'rule_violation', 'Token revoked', 'A revoked token cannot be paused.')
        if (t.paused_at !== null) return
        await this.d.db.run('UPDATE agent_token SET paused_at = ?, paused_reason = ? WHERE id = ?', [this.d.clock.nowIso(), reason, tokenId])
        await this.d.audit.appendAsync({ principal, action: 'agentTokenPaused', recordType: 'agent_token', recordId: tokenId, summary: `Token duraklatıldı: ${agentId}`, requestId: ctx.requestId, payload: { agentId, reason } })
      },
      { cls: 'guvenlik' },
    )
    this.denials.delete(tokenId)
  }

  async resumeToken(agentId: string, tokenId: string, principal: Principal, ctx: RequestCtx): Promise<void> {
    await this.d.db.tx(async () => {
      const t = await this.tokenOf(agentId, tokenId)
      if (t.revoked_at !== null) throw new AppError(409, 'rule_violation', 'Token revoked', 'A revoked token cannot be resumed.')
      // spec-0040 REQ-8
      if (t.paused_at !== null && agentId !== AGENCY_GATE_AGENT_ID && effectiveScopes(agentId, decodeScopes(t.scopes) ?? [], t.created_at, this.d.clock.nowIso()).some(isGateScope))
        throw new AppError(409, 'rule_violation', 'Gate token', 'A paused token with gate scopes of another identity cannot be resumed; revoke it or create a new one.')
      await this.d.db.run('UPDATE agent_token SET paused_at = NULL, paused_reason = NULL WHERE id = ?', [tokenId])
      await this.d.audit.appendAsync({ principal, action: 'agentTokenResumed', recordType: 'agent_token', recordId: tokenId, summary: `Token devam ettirildi: ${agentId}`, requestId: ctx.requestId, payload: { agentId } })
    })
    this.denials.delete(tokenId)
  }

  /* ---------- Bearer doğrulama ---------- */

  /** Her istekte çağrılır (durumsuz). Reddin nedeni yalnız loga gider; istemciye hep aynı `401`. */
  async authenticateBearer(raw: string, via: 'rest' | 'mcp'): Promise<BearerResult> {
    const m = TOKEN_RE.exec(raw)
    if (!m) return { ok: false, reason: 'malformed' }
    const r = (await this.d.db.get(
      `SELECT t.id, t.agent_id, t.scopes, t.projects, t.created_at, t.expires_at, t.last_used_at, t.revoked_at, t.revoked_reason, t.paused_at, a.paused_at AS agent_paused
       FROM agent_token t JOIN agent a ON a.id = t.agent_id WHERE t.token_hash = ?`,
      [sha256Hex(raw)],
    )) as (TokenRow & { agent_paused: string | null; revoked_reason: string | null }) | undefined
    if (!r) return { ok: false, reason: 'unknown' }
    const now = this.d.clock.nowIso()
    // Neden yalnız gerçek, süresi dolmuş/döndürülmüş agency-gate token'ı için istemciye söylenir (durum kehaneti, §8.10).
    const gate = r.agent_id === AGENCY_GATE_AGENT_ID
    if (r.revoked_at !== null) return gate && ROTATED_REASONS.has(r.revoked_reason ?? '') ? { ok: false, reason: 'revoked', publicReason: 'rotated' } : { ok: false, reason: 'revoked' }
    if (r.expires_at <= now) return gate ? { ok: false, reason: 'expired', publicReason: 'expired' } : { ok: false, reason: 'expired' }
    if (r.paused_at !== null) return { ok: false, reason: 'token_paused' }
    if (r.agent_paused !== null) return { ok: false, reason: 'agent_paused' }
    const granted = decodeScopes(r.scopes)
    const projects = decodeProjects(r.projects)
    if (!granted || !projects) return { ok: false, reason: 'corrupt_grant' }
    const scopes = effectiveScopes(r.agent_id, granted, r.created_at, now)
    if (r.last_used_at === null || Date.parse(now) - Date.parse(r.last_used_at) >= LAST_USED_EVERY_MS) {
      try {
        await this.d.db.tx(() => this.d.db.run('UPDATE agent_token SET last_used_at = ? WHERE id = ?', [now, r.id]), { aux: true, cls: 'istek' })
      } catch (err) {
        // Kullanım damgası yazılamazsa istek düşmez.
        this.d.logger.warn({ err, tokenId: r.id }, 'last_used_at write failed')
      }
    }
    return { ok: true, principal: { kind: 'agent', agentId: r.agent_id, tokenId: r.id, scopes, projects, via } }
  }

  /* ---------- CEO-eylem reddi sayacı (C-22) ---------- */

  /**
   * Ajan token'ının CEO-eylem reddini (`403 agent_not_allowed`) sayar; 10 dk kayan pencerede 5. red token'ı duraklatır:
   * `paused_at` dolar, CEO'ya `urgent` bildirim, denetim `agentTokenPaused`. Devam: `:resume` (C). Sayaç bellektedir
   * (süreç yeniden başlarsa sıfırlanır; sınır saldırıyı yavaşlatır, tek doğruluk kaynağı değildir).
   */
  async noteCeoActionDenied(p: Extract<Principal, { kind: 'agent' }>): Promise<boolean> {
    const now = Date.parse(this.d.clock.nowIso())
    const hits = (this.denials.get(p.tokenId) ?? []).filter((t) => now - t < PAUSE_WINDOW_MS)
    hits.push(now)
    this.denials.set(p.tokenId, hits)
    if (hits.length < PAUSE_AFTER_DENIALS) return false
    this.denials.delete(p.tokenId)
    let paused = false
    try {
      await this.d.db.tx(
        async () => {
          const r = await this.d.db.run("UPDATE agent_token SET paused_at = ?, paused_reason = 'agent_not_allowed_limit' WHERE id = ? AND paused_at IS NULL AND revoked_at IS NULL", [this.d.clock.nowIso(), p.tokenId])
          if (r.changes === 0) return
          paused = true
          await this.d.audit.appendAsync({
            principal: { kind: 'system', job: 'token-guard' },
            action: 'agentTokenPaused',
            recordType: 'agent_token',
            recordId: p.tokenId,
            summary: `Token duraklatıldı: ${p.agentId} (10 dk içinde ${PAUSE_AFTER_DENIALS} CEO-eylem reddi)`,
            payload: { agentId: p.agentId, denials: PAUSE_AFTER_DENIALS },
          })
          await this.d.notifications.notifyAsync({ event: 'token_paused', title: `Token duraklatıldı: ${p.agentId}`, meta: 'Tekrarlanan yetkisiz CEO eylemi denemesi', toPath: '/ayarlar/ajanlar' })
        },
        { aux: true },
      )
    } catch (e) {
      // Duraklatma yazılamadı: sayaç geri konur, sıradaki red yeniden dener.
      this.denials.set(p.tokenId, [...hits, ...(this.denials.get(p.tokenId) ?? [])])
      throw e
    }
    if (paused) this.d.logger.warn({ agentId: p.agentId, tokenId: p.tokenId }, 'agent token paused after repeated CEO-action denials')
    return paused
  }
}
