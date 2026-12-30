import type Database from 'better-sqlite3'
import { effectiveMode, POLICY_KINDS, strictness, type PolicyKind, type PolicyMode, type Clock as DomainClock } from '@tabtab/domain'
import { effectivePolicyModeAsync } from '../approvals/policy.js'
import { strictIsoMs } from '../audit/verify.js'
import { DISABLED_HASH } from '../auth/password.js'
import { SessionService } from '../auth/sessions.js'
import type { AsyncDb } from '../db/async.js'

// Geri yükleme kapatılmış erişimi geri açmaz (spec 0024). Kapatan bilgi eski veritabanının okunabilen her tablosundan alınır;
// açık bırakan ya da yerine geçen bilgi yalnız DOĞRULANMIŞ olandan (`loss.ts`). Değerler (özet, sır) yalnız bellekte ve satırdadır.

const UNPROVEN = 'restore_unproven'

interface OldToken {
  id: string
  token_hash: string
  revoked_at: string | null
  revoked_reason: string | null
  paused_at: string | null
  paused_reason: string | null
}
interface UserRow {
  username: string | null
  password_hash: string | null
  password_changed_at: string | null
}
interface GitRow {
  id: string
  project_id: string
  mode: string
  webhook_secret: string | null
}

interface LimitRow {
  id: string
  requests: unknown
  writes: unknown
}
interface UsageRow {
  agent_id: string
  day: string
  requests: unknown
  writes: unknown
}

/** Bozuk veritabanından gelen, sütun kuralına uymayan değer yok sayılır: aday dosyadaki CHECK geri yüklemeyi durdurmasın. */
const intIn = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max

/** null = o tür okunamadı: kanıt yok. */
export interface OldAccess {
  tokens: Map<string, OldToken> | null
  /** ajan kimliği → duraklatma zamanı */
  agents: Map<string, string | null> | null
  /** passkey kimliği → silinme zamanı */
  passkeys: Map<string, string | null> | null
  user: UserRow | null
  /** Kurtarma anahtarının özeti; null = anahtar yok ya da okunamadı. */
  keyHash: string | null
  git: Map<string, GitRow> | null
  /** `kapsam tür` → kip */
  policies: Map<string, PolicyMode> | null
  /** Spec imza kaynağı `git` olan projeler (spec-0046 REQ-11). */
  gitSignedProjects: Set<string> | null
  /** ajan kimliği → günlük sınırlar (spec-0041 REQ-14) */
  limits: Map<string, LimitRow> | null
  usage: UsageRow[] | null
}

/**
 * Kilidi tutan bağlantıdan okur (ikinci bağlantı ve `fs` açılışı yok: POSIX kilidi). Her tür ayrı sorgudur ve kendi başına düşer:
 * bozuk tablo, eski ya da yeni şema yalnız o türü kanıtsız bırakır.
 */
export function readOldAccess(conn: Database.Database | null): OldAccess {
  const read = <T>(sql: string): T[] | null => {
    try {
      return conn ? (conn.prepare(sql).all() as T[]) : null
    } catch {
      return null
    }
  }
  const byId = <R extends { id: string }, V>(rows: R[] | null, value: (r: R) => V): Map<string, V> | null => (rows ? new Map(rows.map((r) => [r.id, value(r)])) : null)
  const policies = read<{ scope: string; kind: string; mode: PolicyMode }>('SELECT scope, kind, mode FROM approval_policy')
  const gitSigned = read<{ id: string }>("SELECT id FROM project WHERE spec_signature_source = 'git'")
  return {
    // Ayrı sorgular: eski şemada yoklar; `agents` sorgusuna eklenirse duraklatma bilgisi de kaybolur.
    limits: byId(read<LimitRow>('SELECT id, daily_request_limit AS requests, daily_write_limit AS writes FROM agent'), (r) => r),
    usage: read<UsageRow>('SELECT agent_id, day, requests, writes FROM agent_usage_day'),
    gitSignedProjects: gitSigned ? new Set(gitSigned.map((p) => p.id)) : null,
    tokens: byId(read<OldToken>('SELECT id, token_hash, revoked_at, revoked_reason, paused_at, paused_reason FROM agent_token'), (r) => r),
    agents: byId(read<{ id: string; paused_at: string | null }>('SELECT id, paused_at FROM agent'), (r) => r.paused_at),
    passkeys: byId(read<{ id: string; revoked_at: string | null }>('SELECT id, revoked_at FROM webauthn_credential'), (r) => r.revoked_at),
    user: read<UserRow>("SELECT username, password_hash, password_changed_at FROM ceo_user WHERE id = 'ceo'")?.[0] ?? null,
    // Ayrı sorgu: sütun 1.2.1 ve öncesinde yok; `user` sorgusuna eklenirse kapatılmış parola bilgisi de kaybolur.
    keyHash: read<{ h: string | null }>("SELECT recovery_key_hash AS h FROM ceo_user WHERE id = 'ceo'")?.[0]?.h ?? null,
    git: byId(read<GitRow>('SELECT id, project_id, mode, webhook_secret FROM git_connection'), (r) => r),
    policies: policies ? new Map(policies.map((p) => [`${p.scope} ${p.kind}`, p.mode])) : null,
  }
}

/** Yalnız sayılar ve durumlar. Alan adları denetimin gizleme listesine (`token`, `password`, `secret` …) takılmaz. */
export interface AccessSummary {
  verified: boolean
  sessionsClosed: number
  /** Yedekte açık olan token'ların sonucu: açık + iptal + duraklatıldı = yedekte açık olanlar. */
  tokensOpen: number
  tokensRevoked: number
  tokensPaused: number
  /** Duraklatılanların `restore_unproven` olanları. */
  tokensUnproven: number
  passkeysUnverified: number
  /** Yedekte süper admin yoksa `none`. */
  passwordState: 'none' | 'closed' | 'same' | 'current' | 'backup' | 'unproven'
  passwordSource: 'current' | 'backup'
  /** Kurtarma anahtarı: iki tarafta da yoktu, korundu ya da geçersiz kaldı (spec 0025 REQ-13). */
  recoveryState: 'none' | 'kept' | 'invalidated'
  webhooksCleared: number
  rulesKept: number
  rulesUnverified: boolean
  /** Spec imza kaynağı `git`ten `tabtab`a dönen proje sayısı (spec-0046 REQ-11). */
  specSourcesReset: number
  /** Şu anki günlük sınırlar okunamadı; yedekteki sınırlar uygulandı (spec-0041 REQ-14). */
  limitsUnverified: boolean
}

/** Aday veritabanında uygular; çağıran işlem açmıştır (`restore` denetim kaydıyla aynı işlem). */
export async function applyAccess(adb: AsyncDb, old: OldAccess, o: { verified: boolean; clock: DomainClock }): Promise<AccessSummary> {
  const now = o.clock.nowIso()
  const at = (v: unknown): string => (typeof v === 'string' && strictIsoMs(v) !== null ? v : now)
  const all = async <T>(sql: string, ...args: unknown[]): Promise<T[]> => (await adb.all(sql, args)) as T[]
  const run = async (sql: string, ...args: unknown[]): Promise<number> => (await adb.run(sql, args)).changes

  const sessionsClosed = await new SessionService(adb, o.clock).revokeAll()
  for (const t of ['password_reset_code', 'enroll_code', 'webauthn_challenge']) await run(`UPDATE ${t} SET used_at = ? WHERE used_at IS NULL`, now)

  // Token ve ajanlar. Sayım kümesi değişiklikten ÖNCE alınır.
  const wasOpen = await all<{ id: string }>('SELECT t.id FROM agent_token t JOIN agent a ON a.id = t.agent_id WHERE t.revoked_at IS NULL AND t.paused_at IS NULL AND a.paused_at IS NULL AND t.expires_at > ?', now)
  for (const [id, pausedAt] of old.agents ?? []) if (pausedAt !== null) await run('UPDATE agent SET paused_at = ? WHERE id = ? AND paused_at IS NULL', at(pausedAt), id)
  for (const t of await all<{ id: string; token_hash: string; paused_at: string | null }>('SELECT id, token_hash, paused_at FROM agent_token WHERE revoked_at IS NULL')) {
    const was = old.tokens?.get(t.id)
    if (was && was.revoked_at !== null) await run('UPDATE agent_token SET revoked_at = ?, revoked_reason = ? WHERE id = ?', at(was.revoked_at), was.revoked_reason, t.id)
    else if (t.paused_at !== null) continue
    else if (was && was.paused_at !== null) await run('UPDATE agent_token SET paused_at = ?, paused_reason = ? WHERE id = ?', at(was.paused_at), was.paused_reason, t.id)
    else if (!(o.verified && was?.token_hash === t.token_hash && old.agents !== null)) await run('UPDATE agent_token SET paused_at = ?, paused_reason = ? WHERE id = ?', now, UNPROVEN, t.id)
  }
  const tokens = { tokensOpen: 0, tokensRevoked: 0, tokensPaused: 0, tokensUnproven: 0 }
  for (const { id } of wasOpen) {
    const r = (await adb.get('SELECT t.revoked_at, t.paused_at, t.paused_reason, a.paused_at AS agent_paused FROM agent_token t JOIN agent a ON a.id = t.agent_id WHERE t.id = ?', [id])) as { revoked_at: string | null; paused_at: string | null; paused_reason: string | null; agent_paused: string | null }
    if (r.revoked_at !== null) tokens.tokensRevoked++
    else if (r.paused_at === null && r.agent_paused === null) tokens.tokensOpen++
    else {
      tokens.tokensPaused++
      if (r.paused_reason === UNPROVEN) tokens.tokensUnproven++
    }
  }

  let passkeysUnverified = 0
  for (const { id } of await all<{ id: string }>('SELECT id FROM webauthn_credential WHERE revoked_at IS NULL')) {
    const revokedAt = old.passkeys?.get(id)
    if (revokedAt != null) await run('UPDATE webauthn_credential SET revoked_at = ? WHERE id = ?', at(revokedAt), id)
    else if (!(o.verified && revokedAt === null)) passkeysUnverified++
  }

  // Parola. Özet ve zaman birlikte taşınır.
  let passwordState: AccessSummary['passwordState'] = 'none'
  let passwordSource: AccessSummary['passwordSource'] = 'backup'
  const mine = (await all<UserRow>("SELECT username, password_hash, password_changed_at FROM ceo_user WHERE id = 'ceo'"))[0]
  if (mine?.password_hash != null) {
    const was = old.user
    const take = async (hash: string, changedAt: string | null): Promise<void> => {
      await run("UPDATE ceo_user SET password_hash = ?, password_changed_at = ? WHERE id = 'ceo'", hash, at(changedAt))
      passwordSource = 'current'
    }
    const ms = (v: string | null): number => (v === null ? null : strictIsoMs(v)) ?? -Infinity
    let effective = mine.password_hash
    if (was?.password_hash === DISABLED_HASH) {
      await take(DISABLED_HASH, was.password_changed_at)
      effective = DISABLED_HASH
    } else if (o.verified && was?.password_hash && was.username === mine.username) {
      if (was.password_hash === mine.password_hash) passwordState = 'same'
      else if (ms(was.password_changed_at) > ms(mine.password_changed_at)) {
        await take(was.password_hash, was.password_changed_at)
        effective = was.password_hash
        passwordState = 'current'
      } else passwordState = 'backup'
    } else passwordState = 'unproven'
    if (effective === DISABLED_HASH) passwordState = 'closed'
  }
  await run("UPDATE ceo_user SET failed_logins = 0, locked_until = NULL, last_failed_at = NULL WHERE id = 'ceo'")

  // Kurtarma anahtarı yalnız doğrulanmış şu anki veritabanı aynı anahtarı tutuyorsa sürer.
  const backupKey = (await all<{ h: string | null }>("SELECT recovery_key_hash AS h FROM ceo_user WHERE id = 'ceo'"))[0]?.h ?? null
  const keyKept = o.verified && backupKey !== null && old.keyHash === backupKey
  if (!keyKept) await run("UPDATE ceo_user SET recovery_key_hash = NULL, recovery_key_created_at = NULL WHERE id = 'ceo'")
  const recoveryState: AccessSummary['recoveryState'] = keyKept ? 'kept' : backupKey !== null || old.keyHash !== null ? 'invalidated' : 'none'

  let webhooksCleared = 0
  for (const c of await all<{ id: string; project_id: string }>('SELECT id, project_id FROM git_connection WHERE webhook_secret IS NOT NULL')) {
    const was = old.git?.get(c.id)
    const keep = o.verified && was?.project_id === c.project_id && was.mode === 'webhook' ? was.webhook_secret : null
    if (!keep) webhooksCleared++
    await run('UPDATE git_connection SET webhook_secret = ? WHERE id = ?', keep || null, c.id)
  }

  // Onay kuralları: önce genel, sonra projeler (projenin etkin kipi güncellenmiş genele göre hesaplanır).
  let rulesKept = 0
  if (old.policies) {
    const oldMode = (scope: string, kind: PolicyKind): PolicyMode | undefined => old.policies!.get(`${scope} ${kind}`)
    for (const scope of ['*', ...(await all<{ id: string }>('SELECT id FROM project')).map((p) => p.id)]) {
      const project = scope === '*' ? null : scope
      for (const kind of POLICY_KINDS) {
        const was = effectiveMode(kind, { global: oldMode('*', kind), ...(project ? { project: oldMode(project, kind) } : {}) }).mode
        if (!(strictness(was) > strictness((await effectivePolicyModeAsync(adb, project, kind)).mode))) continue
        await run('INSERT INTO approval_policy (scope, kind, mode, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (scope, kind) DO UPDATE SET mode = excluded.mode, updated_at = excluded.updated_at', scope, kind, was, now)
        rulesKept++
      }
    }
  }

  // Proje yalnız yedekte ve doğrulanmış şu anki veritabanında `git` ise `git` kalır. Onay kartı açılmaz.
  let specSourcesReset = 0
  for (const { id } of await all<{ id: string }>("SELECT id FROM project WHERE spec_signature_source = 'git'")) {
    if (o.verified && old.gitSignedProjects?.has(id)) continue
    specSourcesReset += await run("UPDATE project SET spec_signature_source = 'tabtab' WHERE id = ?", id)
  }

  // Günlük sınırlarda sıkı olan (boş en gevşek), bugünün sayaçlarında büyük olan kalır. Yalnız geri yüklenen veritabanındaki ajanlar.
  const agents = new Set((await all<{ id: string }>('SELECT id FROM agent')).map((a) => a.id))
  for (const id of agents) {
    const was = old.limits?.get(id)
    if (intIn(was?.requests, 1, 1_000_000)) await run('UPDATE agent SET daily_request_limit = ? WHERE id = ? AND (daily_request_limit IS NULL OR daily_request_limit > ?)', was.requests, id, was.requests)
    if (intIn(was?.writes, 1, 1_000_000)) await run('UPDATE agent SET daily_write_limit = ? WHERE id = ? AND (daily_write_limit IS NULL OR daily_write_limit > ?)', was.writes, id, was.writes)
  }
  const today = now.slice(0, 10)
  for (const u of old.usage ?? []) {
    if (u.day !== today || !agents.has(u.agent_id) || !intIn(u.requests, 0, Number.MAX_SAFE_INTEGER) || !intIn(u.writes, 0, Number.MAX_SAFE_INTEGER)) continue
    await run(
      'INSERT INTO agent_usage_day (agent_id, day, requests, writes) VALUES (?, ?, ?, ?) ON CONFLICT (agent_id, day) DO UPDATE SET requests = CASE WHEN excluded.requests > agent_usage_day.requests THEN excluded.requests ELSE agent_usage_day.requests END, writes = CASE WHEN excluded.writes > agent_usage_day.writes THEN excluded.writes ELSE agent_usage_day.writes END',
      u.agent_id,
      u.day,
      u.requests,
      u.writes,
    )
  }

  return { limitsUnverified: old.limits === null, specSourcesReset, verified: o.verified, sessionsClosed, ...tokens, passkeysUnverified, passwordState, passwordSource, recoveryState, webhooksCleared, rulesKept, rulesUnverified: !(o.verified && old.policies !== null) }
}
