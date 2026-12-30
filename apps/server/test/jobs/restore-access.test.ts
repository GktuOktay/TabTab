import { createHmac, randomBytes } from 'node:crypto'
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import type { FastifyInstance, InjectOptions } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { generateToken } from '../../src/agents/token.js'
import { buildApp } from '../../src/app.js'
import { MemoryAnchorSpool } from '../../src/audit/anchor-spool.js'
import { AuditService } from '../../src/audit/service.js'
import { sha256Hex } from '../../src/auth/crypto.js'
import { DISABLED_HASH, hashPassword } from '../../src/auth/password.js'
import { codeHash, generateCode } from '../../src/auth/words.js'
import { restoreBackup, type RestoreDeps, type RestoreStep } from '../../src/backup/restore.js'
import { BackupService } from '../../src/backup/service.js'
import { domainClock } from '../../src/clock.js'
import { dbReadyCheck } from '../../src/db/ready.js'
import { openDatabase, type Db } from '../../src/db/connection.js'
import type { AsyncDb } from '../../src/db/async.js'
import { migrate } from '../../src/db/migrate.js'
import { ulidIdGen } from '../../src/ids.js'
import { runInline } from '../../src/jobs/worker.js'
import { NotificationService } from '../../src/notifications/service.js'
import { createServices } from '../../src/services.js'
import { ADMIN, identityEnv, type Env, type Session } from '../auth/env.js'
import { FakeAuthenticator } from '../auth/fake-authenticator.js'
import { asSystem, memoryLogger } from '../helpers.js'
import { FakeAge } from './fake-age.js'
import { inTx } from '../audit/helpers.js'
import { testAdb } from '../db/testdb.js'

// Spec 0024: geri yükleme, kapatılmış erişimi geri açmaz. Gerçek SQLite + HTTP `inject`; yalnız uydurma veri.
// Akış: veri hazırla → yedek al → canlıda kapat/değiştir → geri yükle → geri yüklenen veritabanında HTTP ile dene.

const P = '/api/v1'
const PW = { old: ADMIN.password, next: 'yepyeni-parola-55-incir', attacker: 'saldirgan-parola-88-ceviz', third: 'bir-baska-parola-66-nar' }
const PAST = '2026-11-01T00:00:00.000Z'
const LATER = '2026-12-01T00:00:00.000Z'
const hashes = new Map<string, Promise<string>>()
// eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
const hashOf = (p: string): Promise<string> => hashes.get(p) ?? hashes.set(p, hashPassword(p)).get(p)!

const cleanups: Array<() => unknown> = []
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!()
})

const sql = <T>(path: string, f: (db: Db) => T): T => {
  const db = openDatabase(path)
  try {
    return f(db)
  } finally {
    db.close()
  }
}
const run = (path: string, q: string, ...args: unknown[]): void => sql(path, (db) => void db.prepare(q).run(...args))
const rows = (path: string, q: string, ...args: unknown[]): Array<Record<string, unknown>> => sql(path, (db) => db.prepare(q).all(...args) as Array<Record<string, unknown>>)
const row = (path: string, q: string, ...args: unknown[]): Record<string, unknown> | undefined => rows(path, q, ...args)[0]
/** Tek bir denetim satırı (servis işlem ister). */
const record = (adb: AsyncDb, audit: AuditService, recordId: string): Promise<void> =>
  inTx(adb, async () => void await audit.appendAsync({ principal: { kind: 'ceo' }, action: 'createIssue', recordType: 'issue', recordId, summary: recordId }))

/** Geri yüklenen veritabanı üzerinde yeni sunucu. */
function serve(env: Env, path = env.path) {
  const db = openDatabase(path)
  const adb = testAdb(db)
  const clock = env.clock
  const dclock = domainClock(clock)
  const ids = ulidIdGen(() => clock.now().getTime())
  const mem = memoryLogger()
  const audit = new AuditService({ db: adb, clock: dclock, ids, spool: new MemoryAnchorSpool() })
  const notifications = new NotificationService(adb, dclock, ids)
  const services = createServices({ db, adb, config: env.config, clock: dclock, ids, logger: mem.logger, audit, notifications })
  const app: FastifyInstance = buildApp({ config: env.config, logger: mem.logger, clock, services, readyChecks: [dbReadyCheck(db, clock)] })
  cleanups.push(async () => {
    await app.close()
    if (db.open) db.close()
  })
  const req = (method: InjectOptions['method'], url: string, o: { session?: Session | undefined; body?: unknown; bearer?: string; headers?: Record<string, string>; payload?: string } = {}) => {
    const headers: Record<string, string> = { ...(o.headers ?? {}) }
    if (method !== 'GET' && !o.bearer) headers.origin = env.config.origin
    if (o.bearer) headers.authorization = `Bearer ${o.bearer}`
    if (o.session) {
      headers.cookie = `${env.config.sessionCookie.name}=${o.session.cookie}`
      if (method !== 'GET') headers['x-csrf-token'] = o.session.csrf
    }
    const payload = o.payload ?? (o.body as object | undefined)
    return app.inject({ method, url: `${P}${url}`, headers, ...(payload !== undefined ? { payload } : {}) })
  }
  const me = async (token: string): Promise<number> => (await req('GET', '/me', { bearer: token })).statusCode
  const login = async (password: string) => {
    env.clock.set(new Date(env.clock.now().getTime() + 61_000).toISOString()) // hız sınırı kovası
    const res = await req('POST', '/auth/login', { body: { username: ADMIN.username, password } })
    const session = res.statusCode === 200 ? { cookie: res.cookies.find((c) => c.name === env.config.sessionCookie.name)!.value, csrf: (res.json() as { csrfToken: string }).csrfToken } : undefined
    return { status: res.statusCode, session }
  }
  const passkeyLogin = async (auth: FakeAuthenticator): Promise<number> => {
    const o = await req('POST', '/auth/login/options', { body: {} })
    const { nonce, options } = o.json() as { nonce: string; options: { challenge: string } }
    return (await req('POST', '/auth/login/verify', { body: { nonce, assertion: auth.assertion(options.challenge) } })).statusCode
  }
  const useResetCode = async (code: string, newPassword: string): Promise<number> => (await req('POST', '/auth/password/reset', { body: { code, newPassword } })).statusCode
  return { app, db, req, me, login, passkeyLogin, useResetCode, services, mem }
}

/** Süper adminli kurulum + yedek/geri yükleme. `env.db` yedeğe girecek veriyi hazırlar. */
async function world() {
  const env = identityEnv()
  cleanups.push(env.close)
  await env.seedAdmin()
  env.db.prepare("UPDATE ceo_user SET password_changed_at = ? WHERE id = 'ceo'").run(PAST)
  const age = new FakeAge()
  const backupDir = join(env.dir, 'backups')
  const anchors = join(env.dir, 'anchors')
  const identity = join(env.dir, 'identity.txt')
  mkdirSync(anchors)
  writeFileSync(identity, 'AGE-SECRET-KEY-FAKE')
  const logger = memoryLogger()
  const ids = ulidIdGen(() => env.clock.now().getTime())
  let file = ''

  /** Ajan + token doğrudan DB'ye (passkey imzası akışı bu testin konusu değil). */
  const agent = (id: string): void => void env.db.prepare('INSERT OR IGNORE INTO agent (id, display_name, created_at) VALUES (?, ?, ?)').run(id, id, PAST)
  const token = (agentId = 'a1'): { id: string; raw: string } => {
    agent(agentId)
    const id = ids.next('tk')
    const raw = generateToken(id)
    env.db.prepare("INSERT INTO agent_token (id, agent_id, token_hash, prefix, scopes, projects, created_at, expires_at) VALUES (?, ?, ?, 'ttk_x', '[\"read\"]', '[\"*\"]', ?, '2027-11-18T00:00:00.000Z')").run(id, agentId, sha256Hex(raw), PAST)
    return { id, raw }
  }

  /** Yedeği alır ve o anki son denetim satırını çapa günlüğüne yazar. */
  const backup = async (): Promise<string> => {
    await record(env.adb, env.audit, 'x')
    file = (await new BackupService({ dbPath: env.path, backupDir, clock: env.clock, encryptor: age, exec: runInline }).run()).file
    anchor()
    return file
  }
  const anchor = (seq?: number, hash?: string): void => {
    const r = row(env.path, 'SELECT seq, hash, at, id FROM audit_event ORDER BY seq DESC LIMIT 1') as { seq: number; hash: string; at: string; id: string }
    writeFileSync(join(anchors, '2026-11-18.log'), `${seq ?? r.seq} ${hash ?? r.hash} ${r.at} daily ${r.id} ${r.at}\n`)
  }

  const deps = (over: Partial<RestoreDeps> = {}): RestoreDeps => ({
    file,
    dbPath: env.path,
    backupDir,
    anchorsDir: anchors,
    identityFile: identity,
    decryptor: age,
    encryptor: age,
    clock: { ...domainClock(env.clock), nowDate: () => env.clock.now() },
    ids,
    logger: logger.logger,
    ...over,
  })
  /** Sunucu durdurulur (bağlantı kapanır), geri yüklenir. */
  const restore = async (over: Partial<RestoreDeps> = {}) => {
    if (env.db.open) env.db.close()
    const r = await restoreBackup(deps({ acceptLoss: true, acceptUnexplained: true, ...over }))
    expect(r.status).toBe('restored')
    return r
  }
  const setPassword = async (password: string, changedAt: string): Promise<void> => run(env.path, "UPDATE ceo_user SET password_hash = ?, password_changed_at = ? WHERE id = 'ceo'", await hashOf(password), changedAt)
  return { env, anchors, backup, anchor, deps, restore, token, agent, setPassword, logger }
}
type World = Awaited<ReturnType<typeof world>>

/** İndekslenmeyen bir tabloda CHECK ihlali: `integrity_check` düşer, öbür tablolar okunur. */
const corrupt = (path: string): void =>
  sql(path, (db) => {
    db.pragma('ignore_check_constraints = ON')
    db.prepare("INSERT INTO runner_baseline (id, day, label, source, created_at) VALUES ('bozuk', 'x', 'x', 'bozuk', 'x')").run()
    db.pragma('ignore_check_constraints = OFF')
    expect(db.pragma('integrity_check', { simple: true })).not.toBe('ok')
  })
/** Ana dosya SQLite değil: açılmaz. */
const garble = (path: string): void => {
  for (const s of ['-wal', '-shm']) rmSync(path + s, { force: true })
  const fd = openSync(path, 'r+')
  writeSync(fd, Buffer.alloc(8192, 0x5a), 0, 8192, 0)
  closeSync(fd)
}
const remove = (path: string): void => {
  for (const s of ['', '-wal', '-shm']) rmSync(path + s, { force: true })
}
const breakChain = (path: string): void =>
  sql(path, (db) => {
    db.exec('DROP TRIGGER audit_no_update')
    db.prepare("UPDATE audit_event SET summary = 'degistirildi' WHERE seq = 1").run()
  })

describe('spec 0024: oturumlar ve kodlar (AC-1)', () => {
  it('yedekte açık oturum, sıfırlama/kayıt/kurtarma kodu ve passkey sorusu kayıpsız geri yüklemede de reddedilir; yeni kod çalışır', async () => {
    const w = await world()
    const sessions = [(await w.env.passwordLogin()).session!, (await w.env.passwordLogin()).session!, (await w.env.passwordLogin()).session!]
    const reset = 'balden-kimor-zenal-hasur-pelar-dikon-fumer-gasis'
    w.env.db.prepare('INSERT INTO password_reset_code (code_hash, created_at, expires_at) VALUES (?, ?, ?)').run(sha256Hex(`pwreset:${reset}`), PAST, '2027-01-01T00:00:00.000Z')
    const enroll = (await asSystem(() => w.env.services.codes.issue('enroll'))).code
    const recovery = (await asSystem(() => w.env.services.codes.issue('recovery'))).code
    const auth = new FakeAuthenticator({ origin: w.env.config.origin, rpId: w.env.config.rpId })
    const o = await w.env.req('POST', '/auth/login/options', { body: {} })
    const challenge = o.json() as { nonce: string; options: { challenge: string } }
    await w.backup()
    const r = await w.restore()
    expect(r).toMatchObject({ lost: 0, access: { verified: true, sessionsClosed: 3 } })
    const s = serve(w.env)
    for (const session of sessions) expect((await s.req('GET', '/me', { session })).statusCode).toBe(401)
    expect(await s.useResetCode(reset, PW.next)).toBe(401)
    for (const body of [{ enrollCode: enroll }, { recoveryCode: recovery }]) expect((await s.req('POST', '/auth/register/options', { body })).statusCode).toBe(401)
    expect((await s.req('POST', '/auth/login/verify', { body: { nonce: challenge.nonce, assertion: auth.assertion(challenge.options.challenge) } })).statusCode).toBe(401)
    for (const t of ['password_reset_code', 'enroll_code', 'webauthn_challenge']) expect(row(w.env.path, `SELECT COUNT(*) c FROM ${t} WHERE used_at IS NULL AND ${t === 'webauthn_challenge' ? "created_at < '2026-11-18T10:00:30'" : '1'}`)).toEqual({ c: 0 })
    expect((await s.req('POST', '/auth/register/options', { body: { recoveryCode: (await asSystem(() => s.services.codes.issue('recovery'))).code } })).statusCode).toBe(200)
    expect(await s.useResetCode((await asSystem(() => s.services.password.issueResetCode())).code, PW.next)).toBe(200)
  })
})

describe('spec 0024: açık passkey sorusu (AC-1)', () => {
  it('yedekten önce açılan soru, kayıtlı passkey ile de reddedilir; yeni soru çalışır', async () => {
    const w = await world()
    const { auth } = await w.env.enroll()
    const { nonce, options } = (await w.env.req('POST', '/auth/login/options', { body: {} })).json() as { nonce: string; options: { challenge: string } }
    await w.backup()
    await w.restore() // saat ilerlemez: sorunun süresi dolmamıştır
    const s = serve(w.env)
    expect((await s.req('POST', '/auth/login/verify', { body: { nonce, assertion: auth.assertion(options.challenge) } })).statusCode).toBe(401)
    expect(await s.passkeyLogin(auth)).toBe(200)
  })
})

describe('spec 0024: token ve ajanlar', () => {
  it('AC-2: doğrulanmış eski veritabanında iptal ve duraklatmalar zaman ve nedeniyle taşınır, kapatılmayan açık kalır', async () => {
    const w = await world()
    const [a, h, d1, d2, i1, i2] = [w.token(), w.token(), w.token(), w.token('a2'), w.token(), w.token()]
    const keep = w.token('a3') // yedekte duraklatılmış: kendi zaman ve nedenini korur
    w.env.db.prepare('UPDATE agent_token SET revoked_at = ?, revoked_reason = ? WHERE id = ?').run(PAST, 'once', i1.id)
    w.env.db.prepare('UPDATE agent_token SET paused_at = ?, paused_reason = ? WHERE id = ?').run(PAST, 'yedekte', keep.id)
    await w.backup()
    const db = openDatabase(w.env.path)
    for (const [t, at, why] of [[a, '2026-11-18T11:00:00.000Z', 'sizdi'], [h, '2026-11-18T11:01:00.000Z', 'rotated']] as const) db.prepare('UPDATE agent_token SET revoked_at = ?, revoked_reason = ? WHERE id = ?').run(at, why, t.id)
    db.prepare('UPDATE agent_token SET token_hash = ? WHERE id = ?').run('f'.repeat(64), h.id) // özeti farklı olsa da iptal
    db.prepare('UPDATE agent_token SET paused_at = ?, paused_reason = ? WHERE id = ?').run('2026-11-18T11:02:00.000Z', 'bekle', d1.id)
    db.prepare('UPDATE agent_token SET paused_at = ?, paused_reason = ? WHERE id = ?').run('2026-11-18T11:03:00.000Z', 'x', keep.id)
    db.prepare('UPDATE agent SET paused_at = ? WHERE id = ?').run('2026-11-18T11:04:00.000Z', 'a2')
    db.close()
    const r = await w.restore()
    expect(r.access).toMatchObject({ verified: true, tokensOpen: 1, tokensRevoked: 2, tokensPaused: 2, tokensUnproven: 0 })
    const s = serve(w.env)
    for (const t of [a, h, d1, d2, i1, keep]) expect(await s.me(t.raw)).toBe(401)
    expect(await s.me(i2.raw)).toBe(200)
    const tk = (id: string) => row(w.env.path, 'SELECT revoked_at, revoked_reason, paused_at, paused_reason FROM agent_token WHERE id = ?', id)
    expect(tk(a.id)).toMatchObject({ revoked_at: '2026-11-18T11:00:00.000Z', revoked_reason: 'sizdi' })
    expect(tk(h.id)).toMatchObject({ revoked_at: '2026-11-18T11:01:00.000Z', revoked_reason: 'rotated' })
    expect(tk(d1.id)).toMatchObject({ revoked_at: null, paused_at: '2026-11-18T11:02:00.000Z', paused_reason: 'bekle' })
    expect(tk(d2.id)).toMatchObject({ revoked_at: null, paused_at: null })
    expect(row(w.env.path, "SELECT paused_at FROM agent WHERE id = 'a2'")).toEqual({ paused_at: '2026-11-18T11:04:00.000Z' })
    expect(tk(i1.id)).toMatchObject({ revoked_at: PAST, revoked_reason: 'once' })
    expect(tk(keep.id)).toMatchObject({ paused_at: PAST, paused_reason: 'yedekte' })
  })

  const unproven: Array<[string, (w: World, t: { id: string }) => Partial<RestoreDeps> | void]> = [
    ['eski veritabanı yok', (w) => remove(w.env.path)],
    ['eski veritabanı açılmıyor', (w) => garble(w.env.path)],
    ['eski veritabanı bozuk', (w) => corrupt(w.env.path)],
    ['zincir uyuşmuyor', (w) => breakChain(w.env.path)],
    ['çapa uyuşmuyor', (w) => w.anchor(2, 'f'.repeat(64))],
    ['çapa klasörü ayarsız', () => ({ anchorsDir: undefined })],
    ['çapa klasörü yok', (w) => ({ anchorsDir: join(w.env.dir, 'yok') })],
    ['çapa klasörü boş', (w) => rmSync(join(w.anchors, '2026-11-18.log'))],
    [
      'yedekle ortak denetim kaydı yok',
      async (w) => {
        // Aynı token satırlarını taşıyan ama başka bir zincire sahip veritabanı.
        const db = openDatabase(w.env.path)
        const adb = testAdb(db)
        try {
          db.exec('DROP TRIGGER audit_no_delete')
          db.exec('DELETE FROM audit_anchor; DELETE FROM audit_event')
          await record(adb, new AuditService({ db: adb, clock: domainClock(w.env.clock), ids: ulidIdGen(() => w.env.clock.now().getTime()) }), 'y')
        } finally {
          db.close()
        }
        w.anchor()
      },
    ],
    ['denetim tablosu yok', (w) => run(w.env.path, 'DROP TABLE audit_event')],
    ['token satırı yok', (w, t) => run(w.env.path, 'DELETE FROM agent_token WHERE id = ?', t.id)],
    ['özet farklı', (w, t) => run(w.env.path, 'UPDATE agent_token SET token_hash = ? WHERE id = ?', 'e'.repeat(64), t.id)],
    ['token sorgusu hata veriyor', (w) => run(w.env.path, 'ALTER TABLE agent_token RENAME COLUMN paused_reason TO baska')],
    ['ajan sorgusu hata veriyor', (w) => run(w.env.path, 'ALTER TABLE agent RENAME COLUMN paused_at TO baska')],
  ]
  it.each(unproven)('AC-3: %s → açık token restore_unproven ile duraklar, "Devam" ile açılır', async (_name, spoil) => {
    const w = await world()
    const t = w.token()
    await w.backup()
    w.env.db.close() // sunucu kapalı: bozma, kapanışın WAL aktarımıyla ezilmesin
    const over = spoil(w, t) ?? {}
    const r = await w.restore(over)
    expect(r.access).toMatchObject({ tokensOpen: 0, tokensPaused: 1, tokensUnproven: 1 })
    expect(row(w.env.path, 'SELECT paused_reason FROM agent_token WHERE id = ?', t.id)).toEqual({ paused_reason: 'restore_unproven' })
    const s = serve(w.env)
    expect(await s.me(t.raw)).toBe(401)
    const { session } = await s.login(PW.old)
    expect((await s.req('POST', `/agents/a1/tokens/${t.id}:resume`, { session })).statusCode).toBe(204)
    expect(await s.me(t.raw)).toBe(200)
  })

  it.each([
    ['doğrulanmamış', (w: World) => ({ anchorsDir: join(w.env.dir, 'yok') })],
    ['bozuk', (w: World) => void corrupt(w.env.path)],
  ])('AC-3: %s ama token tablosu okunan eski veritabanındaki iptal, iptal olarak taşınır', async (_n, spoil) => {
    const w = await world()
    const t = w.token()
    await w.backup()
    run(w.env.path, 'UPDATE agent_token SET revoked_at = ? WHERE id = ?', LATER, t.id)
    const r = await w.restore(spoil(w) ?? {})
    expect(r.access).toMatchObject({ verified: false, tokensRevoked: 1, tokensPaused: 0 })
    expect(await serve(w.env).me(t.raw)).toBe(401)
  })
})

describe('spec 0024: passkey (AC-4)', () => {
  async function twoKeys() {
    const w = await world()
    const gone = await w.env.enroll()
    const stays = new FakeAuthenticator({ origin: w.env.config.origin, rpId: w.env.config.rpId })
    const o = await w.env.req('POST', '/auth/register/options', { session: gone.session, body: { password: ADMIN.password } })
    const { nonce, options } = o.json() as { nonce: string; options: { challenge: string } }
    expect((await w.env.req('POST', '/auth/register/verify', { session: gone.session, body: { nonce, attestation: stays.attestation(options.challenge) } })).statusCode).toBe(200)
    await w.backup()
    return { w, gone: gone.auth, stays }
  }
  const revoke = (w: World, a: FakeAuthenticator): void => run(w.env.path, 'UPDATE webauthn_credential SET revoked_at = ? WHERE id = ?', LATER, a.id)

  const oldDbs: Array<[name: string, spoil: (w: World) => Partial<RestoreDeps> | void, unverified: number]> = [
    ['doğrulanmış', () => {}, 0],
    ['sağlam ama doğrulanmamış', (w) => ({ anchorsDir: join(w.env.dir, 'yok') }), 1],
    ['bozuk ama okunan', (w) => corrupt(w.env.path), 1],
  ]
  it.each(oldDbs)('%s eski veritabanında silinen passkey reddedilir, silinmeyen girer', async (_n, spoil, unverified) => {
    const { w, gone, stays } = await twoKeys()
    revoke(w, gone)
    const r = await w.restore(spoil(w) ?? {})
    expect(r.access!.passkeysUnverified).toBe(unverified)
    const s = serve(w.env)
    expect(await s.passkeyLogin(gone)).toBe(401)
    expect(await s.passkeyLogin(stays)).toBe(200)
  })

  it('kanıtlanamayan passkey açık kalır ve sayılır', async () => {
    const { w, gone, stays } = await twoKeys()
    remove(w.env.path)
    expect((await w.restore()).access!.passkeysUnverified).toBe(2)
    const s = serve(w.env)
    expect(await s.passkeyLogin(gone)).toBe(200)
    expect(await s.passkeyLogin(stays)).toBe(200)
  })
})

describe('spec 0024: parola (AC-5, AC-6)', () => {
  type Case = [name: string, prepare: (w: World) => Promise<Partial<RestoreDeps> | void>, state: string, works: string, rejected: string | null]
  const changed = async (w: World): Promise<void> => w.setPassword(PW.next, LATER)
  const cases: Case[] = [
    ['doğrulanmış, şu anki daha yeni', (w) => changed(w), 'current', PW.next, PW.old],
    ['doğrulanmış, değişmemiş', async () => {}, 'same', PW.old, null],
    ['doğrulanmış, yedekteki daha yeni', (w) => w.setPassword(PW.next, '2026-10-01T00:00:00.000Z'), 'backup', PW.old, PW.next],
    ['doğrulanmamış', async (w) => (await changed(w), { anchorsDir: join(w.env.dir, 'yok') }), 'unproven', PW.old, PW.next],
    ['bozuk', async (w) => (await changed(w), corrupt(w.env.path)), 'unproven', PW.old, PW.next],
    ['yok', async (w) => remove(w.env.path), 'unproven', PW.old, null],
    ['kullanıcı adı farklı', async (w) => (await changed(w), run(w.env.path, "UPDATE ceo_user SET username = 'baska'")), 'unproven', PW.old, PW.next],
  ]
  it.each(cases)('%s: geçerli parolayla ilk deneme girer (yedekte kilit olsa da), sonra üretilen reset-password kodu çalışır', async (_n, prepare, state, works, rejected) => {
    const w = await world()
    w.env.db.prepare("UPDATE ceo_user SET failed_logins = 7, locked_until = '2027-01-01T00:00:00.000Z', last_failed_at = '2026-11-18T09:59:00.000Z' WHERE id = 'ceo'").run()
    await w.backup()
    const over = (await prepare(w)) ?? {}
    expect((await w.restore(over)).access!.passwordState).toBe(state)
    const s = serve(w.env)
    expect((await s.login(works)).status).toBe(200)
    if (rejected) expect((await s.login(rejected)).status).toBe(401)
    expect(await s.useResetCode((await asSystem(() => s.services.password.issueResetCode())).code, PW.third)).toBe(200)
    expect((await s.login(PW.third)).status).toBe(200)
  })

  it.each([
    ['doğrulanmış', (): void => {}],
    ['doğrulanmamış', (w: World): Partial<RestoreDeps> => ({ anchorsDir: join(w.env.dir, 'yok') })],
    ['bozuk ama okunan', (w: World): void => corrupt(w.env.path)],
  ])('AC-7: ele geçirilme sırası, eski veritabanı %s: saldırganın parolası bir an bile geçmez', async (_n, spoil) => {
    const w = await world()
    await w.backup()
    await w.setPassword(PW.attacker, LATER) // yedekten sonra saldırgan
    const before = serve(w.env)
    const attacker = (await before.login(PW.attacker)).session!
    // 1) Parolayı kapat.
    await asSystem(() => before.services.password.issueResetCode())
    expect((await before.req('GET', '/me', { session: attacker })).statusCode).toBe(401)
    expect((await before.login(PW.attacker)).status).toBe(401)
    before.db.close()
    // 2) Geri yükle.
    const r = await w.restore(spoil(w) ?? {})
    expect(r.access!.passwordState).toBe('closed')
    const s = serve(w.env)
    expect((await s.login(PW.attacker)).status).toBe(401)
    expect((await s.login(PW.old)).status).toBe(401)
    // 3) Yeni kod.
    expect(await s.useResetCode((await asSystem(() => s.services.password.issueResetCode())).code, PW.third)).toBe(200)
    expect((await s.login(PW.third)).status).toBe(200)
  })

  it('kod üretilip kullanılmadan alınan yedek: daha yeni parola yoksa parola kapalı kalır', async () => {
    const w = await world()
    await asSystem(() => w.env.services.password.issueResetCode())
    await w.backup()
    remove(w.env.path)
    expect((await w.restore()).access!.passwordState).toBe('closed')
  })
})

describe('spec 0025: kurtarma anahtarı (REQ-13, AC-9)', () => {
  const setKey = (path: string, key: string): void => run(path, "UPDATE ceo_user SET recovery_key_hash = ?, recovery_key_created_at = ? WHERE id = 'ceo'", codeHash(`reckey:${key}`), PAST)
  const INVALID = 'kurtarma anahtarı geçersiz'
  type Case = [name: string, change: (w: World) => Partial<RestoreDeps> | void, state: 'kept' | 'invalidated']
  const cases: Case[] = [
    ['doğrulanmış ve aynı anahtar', () => {}, 'kept'],
    ['farklı anahtar', (w) => setKey(w.env.path, generateCode()), 'invalidated'],
    ['şu anki veritabanında anahtar yok', (w) => run(w.env.path, "UPDATE ceo_user SET recovery_key_hash = NULL, recovery_key_created_at = NULL WHERE id = 'ceo'"), 'invalidated'],
    ['veritabanı yok', (w) => remove(w.env.path), 'invalidated'],
    ['doğrulanmamış', (w) => ({ anchorsDir: join(w.env.dir, 'yok') }), 'invalidated'],
  ]
  it.each(cases)('%s', async (_n, change, state) => {
    const w = await world()
    const key = generateCode()
    setKey(w.env.path, key)
    await w.backup()
    const over = change(w) ?? {}
    expect((await w.restore(over)).access!.recoveryState).toBe(state)
    const notes = rows(w.env.path, "SELECT meta FROM notification WHERE title LIKE 'Geri yükleme: oturumlar kapatıldı%'")
    expect(notes).toHaveLength(1)
    expect(String(notes[0]!.meta ?? '').split(' · ').includes(INVALID)).toBe(state === 'invalidated')
    const audit = row(w.env.path, "SELECT payload_json p FROM audit_event WHERE action = 'restore' ORDER BY seq DESC LIMIT 1")!
    expect((JSON.parse(String(audit.p)) as { access: { recoveryState: string } }).access.recoveryState).toBe(state)
    expect(String(audit.p)).not.toContain(codeHash(`reckey:${key}`))
    const left = row(w.env.path, "SELECT recovery_key_hash h, recovery_key_created_at at FROM ceo_user WHERE id = 'ceo'")!
    if (state === 'invalidated') expect(left).toEqual({ h: null, at: null })
    expect(await serve(w.env).useResetCode(key, PW.next)).toBe(state === 'kept' ? 200 : 401)
  })

  it.each([
    ['yalnız şu anki veritabanında anahtar var', true, 'invalidated'],
    ['iki tarafta da anahtar yok', false, 'none'],
  ] as const)('yedekte anahtar yok, %s', async (_n, currentHasKey, state) => {
    const w = await world()
    await w.backup()
    const key = generateCode()
    if (currentHasKey) setKey(w.env.path, key)
    expect((await w.restore()).access!.recoveryState).toBe(state)
    expect(await serve(w.env).useResetCode(key, PW.next)).toBe(401)
  })

  it('anahtar sütunu olmayan (1.2.1 ve öncesi) veritabanında kapalı parola yine kapalı kalır', async () => {
    const w = await world()
    await w.backup()
    run(w.env.path, "UPDATE ceo_user SET password_hash = ? WHERE id = 'ceo'", DISABLED_HASH)
    for (const c of ['recovery_key_hash', 'recovery_key_created_at']) run(w.env.path, `ALTER TABLE ceo_user DROP COLUMN ${c}`)
    expect((await w.restore()).access!.passwordState).toBe('closed')
  })
})

describe('spec 0024: webhook sırrı (AC-8)', () => {
  const S0 = 'a'.repeat(64)
  const S1 = 'b'.repeat(64)
  const connect = (w: World, id: string, secret: string | null): void => {
    w.env.db.prepare("INSERT INTO project (id, code, title, start_date, target_date, created_at, updated_at) VALUES (?, ?, 'x', '2026-11-01', '2026-12-01', ?, ?)").run(id, id.toUpperCase(), PAST, PAST)
    w.env.db.prepare('INSERT INTO git_connection (id, project_id, repo_path, mode, webhook_secret, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(`gc-${id}`, id, `/yok/${id}`, secret ? 'webhook' : 'poll', secret, PAST, PAST)
  }
  const hook = async (s: ReturnType<typeof serve>, secret: string): Promise<number> => {
    const payload = '{}'
    return (await s.req('POST', '/projects/AA/git/webhook', { payload, headers: { 'content-type': 'application/json', 'x-tabtab-signature': `sha256=${createHmac('sha256', secret).update(payload).digest('hex')}`, 'x-github-event': 'ping' } })).statusCode
  }
  const cases: Array<[name: string, change: (w: World) => Partial<RestoreDeps> | void, old: number, current: number, cleared: number]> = [
    ['şu anki sır yazılır', (w) => run(w.env.path, "UPDATE git_connection SET webhook_secret = ? WHERE id = 'gc-aa'", S1), 401, 204, 0],
    ['değişmemiş sır sürer', () => {}, 204, 401, 0],
    ['bağlantı kaldırılmış', (w) => run(w.env.path, "DELETE FROM git_connection WHERE id = 'gc-aa'"), 401, 401, 1],
    ["poll'a çevrilmiş", (w) => run(w.env.path, "UPDATE git_connection SET mode = 'poll', webhook_secret = NULL WHERE id = 'gc-aa'"), 401, 401, 1],
    ['doğrulanmamış', (w) => ({ anchorsDir: join(w.env.dir, 'yok') }), 401, 401, 1],
  ]
  it.each(cases)('%s', async (_n, change, oldStatus, currentStatus, cleared) => {
    const w = await world()
    connect(w, 'aa', S0)
    connect(w, 'bb', null)
    await w.backup()
    const over = change(w) ?? {}
    expect((await w.restore(over)).access!.webhooksCleared).toBe(cleared)
    expect(row(w.env.path, "SELECT mode, webhook_secret FROM git_connection WHERE id = 'gc-bb'")).toEqual({ mode: 'poll', webhook_secret: null })
    const s = serve(w.env)
    expect(await hook(s, S0)).toBe(oldStatus)
    expect(await hook(s, S1)).toBe(currentStatus)
  })

  it('silinen sırdan sonra bağlantıyı yeniden kaydetmek yeni sır verir; yalnız o geçer', async () => {
    const w = await world()
    connect(w, 'aa', S0)
    await w.backup()
    expect((await w.restore({ anchorsDir: join(w.env.dir, 'yok') })).access!.webhooksCleared).toBe(1)
    const gitRoot = join(w.env.dir, 'repos')
    const repoPath = join(gitRoot, 'aa')
    mkdirSync(join(repoPath, '.git'), { recursive: true })
    const s = serve({ ...w.env, config: { ...w.env.config, gitRoot } })
    const { session } = await s.login(PW.old)
    const saved = await s.req('PUT', '/projects/AA/git', { session, body: { repoPath, mode: 'webhook' } })
    expect(saved.statusCode, saved.body).toBe(200)
    const { webhookSecret } = saved.json() as { webhookSecret: string }
    expect(await hook(s, webhookSecret)).toBe(204)
    expect(await hook(s, S0)).toBe(401)
  })
})

describe('spec 0024: onay kuralı (AC-9)', () => {
  const rule = (path: string, scope: string, kind: string, mode: string): void => run(path, 'INSERT OR REPLACE INTO approval_policy (scope, kind, mode, updated_at) VALUES (?, ?, ?, ?)', scope, kind, mode, PAST)
  const unrule = (path: string, scope: string, kind: string): void => run(path, 'DELETE FROM approval_policy WHERE scope = ? AND kind = ?', scope, kind)
  const rules = (path: string) => rows(path, 'SELECT scope, kind, mode FROM approval_policy ORDER BY scope, kind').map((r) => `${String(r.scope)} ${String(r.kind)}=${String(r.mode)}`)

  it('sıkılaştırılan kural sıkı kalır, gevşetilen yedeğe döner', async () => {
    const w = await world()
    w.env.db.prepare("INSERT INTO project (id, code, title, start_date, target_date, created_at, updated_at) VALUES ('p1', 'AA', 'x', '2026-11-01', '2026-12-01', ?, ?)").run(PAST, PAST)
    rule(w.env.path, '*', 'agent_project_create', 'auto')
    rule(w.env.path, '*', 'external_message', 'auto')
    rule(w.env.path, 'p1', 'git_tag', 'auto')
    rule(w.env.path, '*', 'deploy', 'webauthn')
    await w.backup()
    rule(w.env.path, '*', 'agent_project_create', 'session')
    unrule(w.env.path, '*', 'external_message')
    unrule(w.env.path, 'p1', 'git_tag')
    rule(w.env.path, '*', 'deploy', 'session')
    const r = await w.restore()
    expect(r.access).toMatchObject({ rulesKept: 3, rulesUnverified: false })
    expect(rules(w.env.path)).toEqual(['* agent_project_create=session', '* deploy=webauthn', '* external_message=session', 'p1 git_tag=session'])
  })

  it.each([
    ['sağlam ama doğrulanmamış', (w: World) => ({ anchorsDir: join(w.env.dir, 'yok') })],
    ['bozuk ama okunan', (w: World) => void corrupt(w.env.path)],
  ])('eski veritabanı %s olsa da sıkı kural korunur', async (_n, spoil) => {
    const w = await world()
    rule(w.env.path, '*', 'external_message', 'auto')
    await w.backup()
    rule(w.env.path, '*', 'external_message', 'session')
    const r = await w.restore(spoil(w) ?? {})
    expect(r.access).toMatchObject({ verified: false, rulesKept: 1, rulesUnverified: true })
    expect(rules(w.env.path)).toEqual(['* external_message=session'])
  })
})

/** Geri yüklemenin dokunduğu bütün satırlar. */
const accessRows = (path: string) =>
  Object.fromEntries(['session', 'password_reset_code', 'enroll_code', 'webauthn_challenge', 'agent', 'agent_token', 'webauthn_credential', 'ceo_user', 'git_connection', 'approval_policy', 'runner_setting'].map((t) => [t, rows(path, `SELECT * FROM ${t} ORDER BY 1`)]))

describe('spec 0024: kesinti ve onay bekleme (AC-10)', () => {
  async function prepared() {
    const w = await world()
    const t = w.token()
    await w.env.passwordLogin()
    await asSystem(() => w.env.services.codes.issue('enroll'))
    await w.backup()
    run(w.env.path, 'UPDATE agent_token SET revoked_at = ? WHERE id = ?', LATER, t.id)
    await record(w.env.adb, w.env.audit, 'z')
    w.env.db.close()
    const spoolDir = join(w.env.dir, 'spool')
    mkdirSync(spoolDir)
    return { w, spoolDir }
  }
  const stopAt = (at: RestoreStep) => (s: RestoreStep) => {
    if (s === at) throw new Error(`kesinti ${at}`)
  }

  it.each(['verified', 'locked', 'pre_restore', 'files', 'prepared', 'marker'] as const)('%s adımında kesilirse canlı erişim satırları aynıdır', async (at) => {
    const { w, spoolDir } = await prepared()
    const before = accessRows(w.env.path)
    await expect(restoreBackup(w.deps({ acceptLoss: true, spoolDir, onStep: stopAt(at) }))).rejects.toThrow(`kesinti ${at}`)
    expect(accessRows(w.env.path)).toEqual(before)
  })

  it('swapped adımında kesilirse bütün kurallar uygulanmıştır; onay beklerken hiçbir şey değişmez', async () => {
    const { w, spoolDir } = await prepared()
    const before = accessRows(w.env.path)
    const ask = await restoreBackup(w.deps({ spoolDir }))
    expect(ask).toMatchObject({ status: 'needs_confirmation', access: null })
    expect(accessRows(w.env.path)).toEqual(before)
    await expect(restoreBackup(w.deps({ acceptLoss: true, spoolDir, onStep: stopAt('swapped') }))).rejects.toThrow('kesinti swapped')
    expect(row(w.env.path, 'SELECT COUNT(*) c FROM session WHERE revoked_at IS NULL')).toEqual({ c: 0 })
    expect(row(w.env.path, 'SELECT COUNT(*) c FROM enroll_code WHERE used_at IS NULL')).toEqual({ c: 0 })
    expect(row(w.env.path, 'SELECT revoked_at FROM agent_token')).toEqual({ revoked_at: LATER })
    expect(row(w.env.path, "SELECT COUNT(*) c FROM audit_event WHERE action = 'restore'")).toEqual({ c: 1 })
  })
})

describe('spec 0024: bildirim, denetim, sızıntı (AC-11)', () => {
  it('kanıtsız durumda tek erişim bildirimi dört maddeyi taşır; denetim sayıları gerçek satırlarla aynı; hiçbir yerde sır yok', async () => {
    const w = await world()
    const [t1, t2] = [w.token(), w.token()]
    await w.env.passwordLogin()
    await w.env.enroll()
    const key = w.env.db.prepare('SELECT id FROM webauthn_credential').get() as { id: string }
    w.env.db.prepare("UPDATE webauthn_credential SET label = 'gizli-anahtar-etiketi'").run()
    const secret = randomBytes(32).toString('hex')
    w.env.db.prepare("INSERT INTO project (id, code, title, start_date, target_date, created_at, updated_at) VALUES ('p1', 'AA', 'x', '2026-11-01', '2026-12-01', ?, ?)").run(PAST, PAST)
    w.env.db.prepare("INSERT INTO git_connection (id, project_id, repo_path, mode, webhook_secret, created_at, updated_at) VALUES ('g', 'p1', '/yok', 'webhook', ?, ?, ?)").run(secret, PAST, PAST)
    const code = (await asSystem(() => w.env.services.codes.issue('recovery'))).code
    const passwordHash = (w.env.db.prepare('SELECT password_hash h FROM ceo_user').get() as { h: string }).h
    await w.backup()
    const r = await w.restore({ anchorsDir: join(w.env.dir, 'yok') })
    const access = { verified: false, sessionsClosed: 2, tokensOpen: 0, tokensRevoked: 0, tokensPaused: 2, tokensUnproven: 2, passkeysUnverified: 1, passwordState: 'unproven', passwordSource: 'backup', recoveryState: 'none', webhooksCleared: 1, rulesKept: 0, rulesUnverified: false, specSourcesReset: 0, limitsUnverified: false }
    // Eski veritabanı sağlam ama doğrulanmamış: kurallar okundu, yine de "doğrulanamadı".
    expect(r.access).toEqual({ ...access, rulesUnverified: true })
    expect(row(w.env.path, "SELECT COUNT(*) c FROM agent_token WHERE paused_reason = 'restore_unproven'")).toEqual({ c: 2 })
    const payload = JSON.parse(row(w.env.path, "SELECT payload_json p FROM audit_event WHERE action = 'restore'")!.p as string) as { access: unknown }
    expect(payload.access).toEqual(r.access)
    const notes = rows(w.env.path, "SELECT title, meta, to_path FROM notification WHERE title LIKE 'Geri yükleme: oturumlar%'")
    expect(notes).toEqual([{ title: 'Geri yükleme: oturumlar kapatıldı, 2 token duraklatıldı', meta: 'yedekteki parola geçerli · 1 passkey doğrulanamadı · 1 webhook sırrı silindi · onay kuralları doğrulanamadı', to_path: '/ayarlar/ajanlar' }])
    const seen = JSON.stringify([rows(w.env.path, "SELECT * FROM audit_event WHERE action = 'restore'"), rows(w.env.path, 'SELECT * FROM notification'), w.logger.lines, r.notes, r.warnings, r.access])
    for (const value of [t1.raw, t2.raw, sha256Hex(t1.raw), code, sha256Hex(code), passwordHash, secret, 'gizli-anahtar-etiketi', key.id]) expect(seen).not.toContain(value)
    expect(seen).not.toMatch(/\[redacted\]|\[gizli\]/)
  })
})

describe('spec 0024: yanlış yedekten dönüş ve boş bilgisayar (AC-13)', () => {
  it('pre-restore-* ile dönülünce sahip girer; iki yerde açık token çalışır, yalnız dönülende olan duraklar, iptaller kapalı', async () => {
    const w = await world()
    const [both, revoked] = [w.token(), w.token()]
    await w.backup()
    migrate(w.env.db)
    const newer = w.token()
    w.env.db.prepare('UPDATE agent_token SET revoked_at = ? WHERE id = ?').run(LATER, revoked.id)
    const wrong = await w.restore()
    expect(wrong.preRestoreBackup).toMatch(/pre-restore-/)
    const back = await w.restore({ file: wrong.preRestoreBackup! })
    expect(back.access).toMatchObject({ verified: true, tokensOpen: 1, tokensPaused: 1, tokensUnproven: 1 })
    const s = serve(w.env)
    expect((await s.login(PW.old)).status).toBe(200)
    expect(await s.me(both.raw)).toBe(200)
    expect(await s.me(newer.raw)).toBe(401)
    expect(await s.me(revoked.raw)).toBe(401)
  })

  it('boş bilgisayara yüklemede bütün açık token duraklar, yedekteki parola geçer', async () => {
    const w = await world()
    const [a, b] = [w.token(), w.token()]
    await w.backup()
    const path = join(w.env.dir, 'yeni', 'tabtab.db')
    const r = await w.restore({ dbPath: path })
    expect(r.access).toMatchObject({ verified: false, tokensPaused: 2, tokensUnproven: 2, passwordState: 'unproven' })
    const s = serve(w.env, path)
    expect((await s.login(PW.old)).status).toBe(200)
    expect([await s.me(a.raw), await s.me(b.raw)]).toEqual([401, 401])
    expect(readFileSync(path).subarray(0, 15).toString()).toBe('SQLite format 3')
  })
})

describe('spec 0029: runner verisi olan eski veritabanı (AC-11)', () => {
  /** Beş runner tablosu dolu, sihirbazda `runner` satırı ve bir `runner_cap` bildirimi (uydurma veri). */
  const fill = (w: World): void => {
    w.agent('a1')
    const q = (s: string, ...args: unknown[]): void => void w.env.db.prepare(s).run(...args)
    q("INSERT INTO runner_setting (key, value) VALUES ('enabled', 'true')")
    q("INSERT INTO runner_session (agent_id, item_kind, item_id, item_key, summary, updated_at) VALUES ('a1', 'issue', 'i1', 'AA-1', 'özet', ?)", PAST)
    q("INSERT INTO runner_run (id, agent_id, item_kind, item_id, item_key, model, mode, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, duration_ms, outcome, created_at) VALUES ('r1', 'a1', 'issue', 'i1', 'AA-1', 'm', 'fresh', 1, 1, 0, 0, 1, 'done', ?)", PAST)
    q("INSERT INTO runner_baseline (id, day, label, source, created_at) VALUES ('b1', '2026-11-01', 'x', 'manual', ?)", PAST)
    q("INSERT INTO runner_active (agent_id, item_kind, item_id, started_at) VALUES ('a1', 'issue', 'i1', ?)", PAST)
    q("INSERT INTO setup_state (step_id, status, data_json, updated_at, completed_at) VALUES ('runner', 'done', '{}', ?, ?)", PAST, PAST)
    // `runner_cap` olayının eskiden yazdığı satır; olay artık yok.
    q("INSERT INTO notification (id, kind, title, meta, to_path, tone, urgent, visibility, created_at) VALUES ('nt-old', 'bildirim', 'Günlük sınır doldu', '', '/ayarlar', 'warning', 0, 'internal', ?)", PAST)
  }
  const opens = async (w: World): Promise<void> => {
    const s = serve(w.env)
    expect((await s.app.inject('/readyz')).json()).toMatchObject({ status: 'ready', checks: { db: { ok: true } } })
    const { session } = await s.login(PW.old)
    const setup = await s.req('GET', '/setup', { session })
    expect(setup.statusCode, setup.body).toBe(200)
    expect(setup.body).not.toMatch(/runner/i)
    const notes = await s.req('GET', '/notifications', { session })
    expect(notes.statusCode, notes.body).toBe(200)
    expect(notes.body).toContain('Günlük sınır doldu')
    s.db.close()
  }
  const migrations = (path: string): unknown => row(path, 'SELECT COUNT(*) c FROM schema_migration')

  it.each([
    ['doğrulanmış', true],
    ['doğrulanmamış', false],
  ])('sunucu açılır; yedeği %s yolda geri yüklenir; çıktıda runner geçmez', async (_n, verified) => {
    const w = await world()
    fill(w)
    const before = migrations(w.env.path)
    await opens(w)
    await w.backup()
    const r = await w.restore(verified ? {} : { anchorsDir: join(w.env.dir, 'yok') })
    expect(r.access).toMatchObject({ verified })
    const output = JSON.stringify([r.access, r.notes, r.warnings, w.logger.lines, rows(w.env.path, "SELECT payload_json FROM audit_event WHERE action = 'restore'"), rows(w.env.path, "SELECT title, meta FROM notification WHERE title LIKE 'Geri yükleme%'")])
    expect(output).not.toMatch(/runner/i)
    expect(migrations(w.env.path)).toEqual(before)
    // Tablolar dokunulmadan kalır.
    expect(row(w.env.path, "SELECT value FROM runner_setting WHERE key = 'enabled'")).toEqual({ value: 'true' })
    await opens(w)
  })
})

describe('spec-0046 AC-12: geri yüklemede spec imza kaynağı', () => {
  const SOURCE = 'SELECT spec_signature_source s FROM project WHERE id = ?'
  const addProject = (path: string, id: string, code: string): void => run(path, "INSERT INTO project (id, code, title, start_date, target_date, created_at, updated_at) VALUES (?, ?, 'x', '2026-11-01', '2026-12-01', ?, ?)", id, code, PAST, PAST)
  const setSource = (path: string, id: string, source: 'tabtab' | 'git'): void => run(path, 'UPDATE project SET spec_signature_source = ? WHERE id = ?', source, id)
  const audited = (path: string): unknown => (JSON.parse(row(path, "SELECT payload_json p FROM audit_event WHERE action = 'restore'")!.p as string) as { access: { specSourcesReset: number } }).access.specSourcesReset
  const gitBackup = async () => {
    const w = await world()
    addProject(w.env.path, 'p1', 'AA')
    addProject(w.env.path, 'p2', 'BB')
    setSource(w.env.path, 'p1', 'git')
    setSource(w.env.path, 'p2', 'git')
    await w.backup()
    return w
  }
  const sources = (path: string): unknown[] => ['p1', 'p2'].map((id) => row(path, SOURCE, id)!.s)

  it('tabtab\'a dönülmüş proje tabtab kalır, iki tarafta da git olan git kalır; sayı özette ve denetimde yazar, onay kartı açılmaz', async () => {
    const w = await gitBackup()
    setSource(w.env.path, 'p1', 'tabtab')
    const r = await w.restore()
    expect(sources(w.env.path)).toEqual(['tabtab', 'git'])
    expect(r.access).toMatchObject({ verified: true, specSourcesReset: 1 })
    expect(audited(w.env.path)).toBe(1)
    expect(row(w.env.path, 'SELECT COUNT(*) c FROM approval')).toEqual({ c: 0 })
  })

  it.each([
    ['doğrulanmamış', (w: World) => ({ anchorsDir: join(w.env.dir, 'yok') })],
    ['açılamayan', (w: World) => void garble(w.env.path)],
    ['sütunu olmayan', (w: World) => void sql(w.env.path, (db) => db.exec('DROP TRIGGER f1_issue_start_guard_insert; DROP TRIGGER f1_issue_start_guard_update; ALTER TABLE project DROP COLUMN spec_signature_source'))],
    ['olmayan', (w: World) => void remove(w.env.path)],
  ])('şu anki veritabanı %s ise her proje tabtab olur', async (_n, spoil) => {
    const w = await gitBackup()
    w.env.db.close()
    const over = spoil(w) ?? {}
    const r = await w.restore(over)
    expect(sources(w.env.path)).toEqual(['tabtab', 'tabtab'])
    expect(r.access).toMatchObject({ specSourcesReset: 2 })
    expect(audited(w.env.path)).toBe(2)
  })

  it('şu anki veritabanında bulunmayan proje tabtab olur', async () => {
    const w = await gitBackup()
    run(w.env.path, "DELETE FROM project WHERE id = 'p2'")
    const r = await w.restore()
    expect(sources(w.env.path)).toEqual(['git', 'tabtab'])
    expect(r.access).toMatchObject({ verified: true, specSourcesReset: 1 })
  })
})

describe('spec-0041 AC-14: geri yüklemede günlük sınırlar ve sayaçlar', () => {
  const TODAY = '2026-11-18' // env saati
  const NOTE = 'sınırlar doğrulanamadı'
  const limit = (path: string, id: string, requests: number | null, writes: number | null): void => run(path, 'UPDATE agent SET daily_request_limit = ?, daily_write_limit = ? WHERE id = ?', requests, writes, id)
  const limits = (path: string, id = 'a1'): unknown[] => Object.values(row(path, 'SELECT daily_request_limit, daily_write_limit FROM agent WHERE id = ?', id)!)
  const use = (path: string, id: string, day: string, requests: number, writes: number): void => run(path, 'INSERT OR REPLACE INTO agent_usage_day (agent_id, day, requests, writes) VALUES (?, ?, ?, ?)', id, day, requests, writes)
  const usage = (path: string): string[] => rows(path, 'SELECT * FROM agent_usage_day ORDER BY agent_id, day').map((r) => `${String(r.agent_id)} ${String(r.day)} ${String(r.requests)}/${String(r.writes)}`)
  const meta = (path: string): string[] => String(row(path, "SELECT meta FROM notification WHERE title LIKE 'Geri yükleme: oturumlar kapatıldı%'")!.meta ?? '').split(' · ')
  /** Günlük kota tablosundan önceki şema. */
  const downgrade = (path: string): void =>
    sql(path, (db) =>
      db.exec("DROP TABLE agent_usage_day; ALTER TABLE agent DROP COLUMN daily_request_limit; ALTER TABLE agent DROP COLUMN daily_write_limit; ALTER TABLE agent DROP COLUMN question_rules; ALTER TABLE question DROP COLUMN rollback_cost; ALTER TABLE issue DROP COLUMN task_json; DELETE FROM schema_migration WHERE tag IN ('3900_agent_usage', '4000_question_rules', '4100_issue_task_json')"),
    )

  type Pairs = [backup: [number | null, number | null], current: [number | null, number | null], kept: [number | null, number | null]]
  const cases: Array<[name: string, ...Pairs]> = [
    ['güncel daha sıkı', [100, 50], [10, 5], [10, 5]],
    ['yedek daha sıkı', [10, 5], [100, 50], [10, 5]],
    ['güncel boş', [10, 5], [null, null], [10, 5]],
    ['yedek boş', [null, null], [10, 5], [10, 5]],
    ['karışık', [10, null], [null, 5], [10, 5]],
    ['ikisi de boş', [null, null], [null, null], [null, null]],
  ]
  it.each(cases)('sınır, %s: sıkı olan kalır', async (_n, backup, current, kept) => {
    const w = await world()
    w.agent('a1')
    limit(w.env.path, 'a1', ...backup)
    await w.backup()
    limit(w.env.path, 'a1', ...current)
    const r = await w.restore()
    expect(limits(w.env.path)).toEqual(kept)
    expect(r.access!.limitsUnverified).toBe(false)
    expect(meta(w.env.path)).not.toContain(NOTE)
  })

  it('bugünün sayaçlarının büyüğü kalır; tek tarafta olan satır ve ajan', async () => {
    const w = await world()
    for (const id of ['a1', 'a2', 'a3', 'a4']) w.agent(id)
    use(w.env.path, 'a4', TODAY, 2, 30)
    use(w.env.path, 'a1', TODAY, 10, 1)
    use(w.env.path, 'a2', TODAY, 7, 7) // yalnız yedekte satırı var
    use(w.env.path, 'a1', '2026-11-17', 3, 3)
    await w.backup()
    use(w.env.path, 'a1', TODAY, 4, 9)
    use(w.env.path, 'a4', TODAY, 20, 3)
    run(w.env.path, "DELETE FROM agent_usage_day WHERE agent_id = 'a2'")
    use(w.env.path, 'a3', TODAY, 5, 2) // satır yalnız güncelde
    use(w.env.path, 'a1', '2026-11-17', 99, 99) // dün: yedekteki kalır
    w.agent('yeni') // ajan yalnız güncelde
    limit(w.env.path, 'yeni', 1, 1)
    use(w.env.path, 'yeni', TODAY, 8, 8)
    await w.restore()
    expect(usage(w.env.path)).toEqual(['a1 2026-11-17 3/3', `a1 ${TODAY} 10/9`, `a2 ${TODAY} 7/7`, `a3 ${TODAY} 5/2`, `a4 ${TODAY} 20/30`])
    expect(row(w.env.path, "SELECT COUNT(*) c FROM agent WHERE id = 'yeni'")).toEqual({ c: 0 })
  })

  it.each([
    ['gün bitmeden', '2026-11-18T23:59:59.999Z', 50],
    ['gün döndükten sonra', '2026-11-19T00:00:00.000Z', 1],
  ] as const)('UTC gün sınırı, %s', async (_n, now, expected) => {
    const w = await world()
    w.agent('a1')
    use(w.env.path, 'a1', TODAY, 1, 1)
    await w.backup()
    use(w.env.path, 'a1', TODAY, 50, 50)
    w.env.clock.set(now)
    await w.restore()
    expect(usage(w.env.path)).toEqual([`a1 ${TODAY} ${expected}/${expected}`])
  })

  it('yalnız yedekte olan ajan yedekteki sınırı ve sayacı ile kalır', async () => {
    const w = await world()
    w.agent('a1')
    limit(w.env.path, 'a1', 10, 5)
    use(w.env.path, 'a1', TODAY, 2, 1)
    await w.backup()
    run(w.env.path, 'DELETE FROM agent_usage_day')
    run(w.env.path, "DELETE FROM agent WHERE id = 'a1'")
    await w.restore()
    expect(limits(w.env.path)).toEqual([10, 5])
    expect(usage(w.env.path)).toEqual([`a1 ${TODAY} 2/1`])
  })

  it('iki kez geri yükleme sıkı sınırı ve büyük sayacı korur', async () => {
    const w = await world()
    w.agent('a1')
    limit(w.env.path, 'a1', 100, 50)
    await w.backup()
    limit(w.env.path, 'a1', 10, 5)
    use(w.env.path, 'a1', TODAY, 9, 4)
    await w.restore()
    await w.restore()
    expect(limits(w.env.path)).toEqual([10, 5])
    expect(usage(w.env.path)).toEqual([`a1 ${TODAY} 9/4`])
  })

  it('tablodan önceki şemayla alınmış yedek açılır; güncel sınır ve sayaç kalır', async () => {
    const w = await world()
    w.agent('a1')
    downgrade(w.env.path)
    await w.backup()
    migrate(w.env.db)
    limit(w.env.path, 'a1', 10, 5)
    use(w.env.path, 'a1', TODAY, 9, 4)
    const r = await w.restore()
    expect(r.access!.limitsUnverified).toBe(false)
    expect(limits(w.env.path)).toEqual([10, 5])
    expect(usage(w.env.path)).toEqual([`a1 ${TODAY} 9/4`])
  })

  it.each([
    ['eski şemada', (w: World) => downgrade(w.env.path), true],
    ['açılamıyor', (w: World) => garble(w.env.path), false],
    ['yok', (w: World) => remove(w.env.path), false],
  ] as const)('güncel veri %s: yedeğin sınırları uygulanır ve özet bunu yazar', async (_n, spoil, keepsPause) => {
    const w = await world()
    w.agent('a1')
    limit(w.env.path, 'a1', 100, 50)
    await w.backup()
    run(w.env.path, 'UPDATE agent SET paused_at = ? WHERE id = ?', LATER, 'a1')
    w.env.db.close()
    spoil(w)
    const r = await w.restore()
    expect(limits(w.env.path)).toEqual([100, 50])
    expect(r.access!.limitsUnverified).toBe(true)
    expect(meta(w.env.path)).toContain(NOTE)
    expect(row(w.env.path, 'SELECT paused_at FROM agent')).toEqual({ paused_at: keepsPause ? LATER : null })
  })
})
