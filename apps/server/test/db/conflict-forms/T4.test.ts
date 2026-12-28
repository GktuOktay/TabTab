// Spec 0030 F1-T4: auth, agentwork ve setup sorgularının çevrimi davranışı değiştirmez.
import { asSystem } from '../../helpers.js'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { FakeAuthenticator } from '../../auth/fake-authenticator.js'
import { identityEnv, type Env, type OptionsBody } from '../../auth/env.js'
import { ALL_SCOPES, call, mcpEnv, type McpEnv } from '../../mcp/env.js'
import { tempDb } from '../testdb.js'
import { checkInsert, sourceSql, sourceTexts } from './kit.js'

const NOW = '2026-11-18T10:00:00.000Z'
const CEO_FILES = ['auth/identity.ts', 'auth/password-auth.ts', 'setup/service.ts']
const ceoSql = (file: string): string => sourceSql(file, 'ceo_user')[0]!
/** Kısıt metni ya da yer adı (tablo.sütun) sızıntısı. */
const LEAK = /constraint failed|SQLITE_|FOREIGN KEY|webauthn_credential\.|issue_claim\./

let env: Env | undefined
let m: McpEnv | undefined
afterEach(async () => {
  await env?.close()
  await m?.close()
  env = undefined
  m = undefined
})

/** Verilen sütunlar dışındaki zorunlu sütunları doldurup tek satır ekler (FK ve CHECK kapalı). */
function seedRow(db: Env['db'], table: string): void {
  db.pragma('foreign_keys = OFF')
  db.pragma('ignore_check_constraints = ON')
  const cols = (db.pragma(`table_info(${table})`) as Array<{ name: string; notnull: number; pk: number; dflt_value: unknown }>).filter((c) => c.pk > 0 || (c.notnull && c.dflt_value === null))
  db.prepare(`INSERT INTO ${table} (${cols.map((c) => c.name).join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => (c.name === 'id' && table === 'ceo_user' ? 'ceo' : 'x')))
  db.pragma('ignore_check_constraints = OFF')
  db.pragma('foreign_keys = ON')
}

describe('ceo_user: tek satır (üç kaynak)', () => {
  it.each(CEO_FILES)('%s: tekrar satır eklemez, NULL hata verir, hedef (id)', (file) => {
    const sql = ceoSql(file)
    expect(sql).toMatch(/ON CONFLICT \(id\) DO NOTHING$/)
    expect(checkInsert(sql, [NOW]).constant).toEqual(['ceo_user.id NOT NULL', 'ceo_user.display_name NOT NULL', 'ceo_user.failed_logins NOT NULL', expect.stringMatching(/^ceo_user CHECK .*ceo/)])
  })

  it('üç ifade art arda: ceo_user tek satır, ilk yazılan kalır', () => {
    const t = tempDb()
    try {
      CEO_FILES.forEach((f, i) => t.db.prepare(ceoSql(f)).run(`2026-11-1${i}T00:00:00.000Z`))
      expect(t.db.prepare('SELECT id, created_at FROM ceo_user').all()).toEqual([{ id: 'ceo', created_at: '2026-11-10T00:00:00.000Z' }])
    } finally {
      t.cleanup()
    }
  })

  it('iki eşzamanlı ilk kurulum: biri 200, biri 409; tek satır', async () => {
    env = identityEnv()
    const both = await Promise.all([env.setupAdmin(), env.setupAdmin({ username: 'veli', password: 'kestane-rengi-77-zeytin' })])
    expect(both.map((r) => r.res.statusCode).sort()).toEqual([200, 409])
    expect(env.db.prepare('SELECT COUNT(*) AS c FROM ceo_user').get()).toEqual({ c: 1 })
  })
})

describe('ilk kurulum denetimi 1/0 (databaseEmpty)', () => {
  const codeRequired = async (): Promise<unknown> => (await env!.req('GET', '/auth/status')).json().setupCodeRequired

  it('boş veritabanında kod istenmez', async () => {
    env = identityEnv()
    expect(await codeRequired()).toBe(false)
  })

  it.each(['ceo_user', 'agent_token', 'project'])('yalnız %s satırı varsa kod istenir', async (table) => {
    env = identityEnv()
    seedRow(env.db, table)
    expect(await codeRequired()).toBe(true)
  })
})

describe('passkey kaydı: kısıt hataları', () => {
  async function registerAgain(prepare: (e: Env) => void, second: FakeAuthenticator | 'same') {
    env = identityEnv()
    const { auth } = await env.enroll()
    prepare(env)
    const { code } = await asSystem(() => env.services.codes.issue('recovery'))
    const o = (await env.req('POST', '/auth/register/options', { body: { recoveryCode: code } })).json() as OptionsBody
    const who = second === 'same' ? auth : second
    return env.req('POST', '/auth/register/verify', { body: { nonce: o.nonce, attestation: who.attestation(o.options.challenge) } })
  }

  it('aynı credential (pk): 422 assertion_invalid; yanıtta ve günlükte kısıt metni yok; kod harcanmaz', async () => {
    const r = await registerAgain(() => {}, 'same')
    expect([r.statusCode, r.json().code]).toEqual([422, 'assertion_invalid'])
    expect(r.body).not.toMatch(LEAK)
    expect(JSON.stringify(env!.logs.lines)).not.toMatch(LEAK)
    expect(env!.db.prepare('SELECT COUNT(*) AS c FROM webauthn_credential').get()).toEqual({ c: 1 })
    expect(env!.db.prepare('SELECT COUNT(*) AS c FROM enroll_code WHERE used_at IS NOT NULL').get()).toEqual({ c: 1 })
  })

  it('başka kısıt (unique) yukarı çıkar: 500; yanıtta kısıt metni yok', async () => {
    const r = await registerAgain((e) => e.db.exec('CREATE UNIQUE INDEX t4_uq ON webauthn_credential (transports)'), new FakeAuthenticator())
    expect([r.statusCode, r.json().code]).toEqual([500, 'internal_error'])
    expect(r.body).not.toMatch(LEAK)
  })
})

describe('claim_issue: kısıt hataları', () => {
  async function claimSecond(prepare: (e: McpEnv) => void) {
    m = await mcpEnv()
    const p = await m.project('SR')
    const one = await m.issue(p.id, { title: 'bir', status: 'todo' })
    const two = await m.issue(p.id, { title: 'iki', status: 'todo' })
    const a = await m.client((await m.agent('dev-a', ALL_SCOPES)).token)
    expect((await call(a, 'claim_issue', { issue: one.key })).isError).toBe(false)
    // Etkin kilit sınırı (1) INSERT'ten önce kesmesin.
    m.env.db.prepare("UPDATE issue_claim SET released_at = claimed_at, release_reason = 'released'").run()
    prepare(m)
    return call(a, 'claim_issue', { issue: two.key })
  }

  it.each([
    ['unique', 'CREATE UNIQUE INDEX t4_uq ON issue_claim (agent_id)'],
    ['check', "CREATE TABLE t4 (x CHECK (x = 0)); CREATE TRIGGER t4 BEFORE INSERT ON issue_claim BEGIN INSERT INTO t4 VALUES (1); END"],
    ['notnull', 'CREATE TABLE t4 (x NOT NULL); CREATE TRIGGER t4 BEFORE INSERT ON issue_claim BEGIN INSERT INTO t4 VALUES (NULL); END'],
  ])('%s ihlali claim_conflict olur; metin sızmaz', async (_kind, ddl) => {
    const r = await claimSecond((e) => e.env.db.exec(ddl))
    expect(r.s).toMatchObject({ code: 'rule_violation', subcode: 'claim_conflict', status: 409 })
    expect(JSON.stringify([r.s, r.text])).not.toMatch(LEAK)
    expect(JSON.stringify(m!.env.logs.lines)).not.toMatch(LEAK)
  })

  it('kısıt olmayan veritabanı hatası claim_conflict olmaz', async () => {
    const r = await claimSecond((e) => e.env.db.exec('CREATE TRIGGER t4 BEFORE INSERT ON issue_claim BEGIN SELECT no_such_fn(); END'))
    expect(r.isError).toBe(true)
    expect(r.s.subcode).not.toBe('claim_conflict')
    expect(`${JSON.stringify(r.s)}${r.text}`).not.toMatch(/no_such_fn/)
  })

  it('yakalama yeri yalnız constraintError okur', () => {
    const code = readFileSync(new URL('../../../src/agentwork/service.ts', import.meta.url), 'utf8')
    expect(code).toContain('if (constraintError(e)) throw ruleViolation(')
  })
})

describe('son etkinlik: skaler MAX yerine CASE', () => {
  const sql = sourceTexts(readFileSync(new URL('../../../src/agentwork/service.ts', import.meta.url), 'utf8')).find((s) => /AS at FROM issue_claim/.test(s))!
  const OLD = "SELECT MAX(MAX(heartbeat_at), COALESCE(MAX(released_at), '')) AS at FROM issue_claim WHERE agent_id = ?"

  it.each<[string, Array<[string, string | null]>]>([
    ['satır yok (NULL)', []],
    ['bırakılmamış', [['2026-01-02', null]]],
    ['bırakma sonra', [['2026-01-02', '2026-01-03']]],
    ['bırakma önce', [['2026-01-03', '2026-01-02']]],
    ['eşit', [['2026-01-02', '2026-01-02']]],
    ['karışık', [['2026-01-05', null], ['2026-01-01', '2026-01-04']]],
  ])('%s: eski ifadeyle aynı', (_name, rows) => {
    const t = tempDb()
    try {
      t.db.pragma('foreign_keys = OFF')
      rows.forEach(([hb, rel], i) =>
        t.db.prepare("INSERT INTO issue_claim (id, issue_id, agent_id, claimed_at, heartbeat_at, expires_at, ttl_seconds, released_at, release_reason) VALUES (?, ?, 'a', ?, ?, ?, 60, ?, ?)").run(`c${i}`, `i${i}`, hb, hb, hb, rel, rel === null ? null : 'released'),
      )
      expect(t.db.prepare(sql).get('a')).toEqual(t.db.prepare(OLD).get('a'))
    } finally {
      t.cleanup()
    }
  })
})
