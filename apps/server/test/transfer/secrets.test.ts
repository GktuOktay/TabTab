import { afterEach, describe, expect, it } from 'vitest'
import { ZipReader } from '../../src/transfer/zip.js'
import { REGISTRY } from '../../src/transfer/registry.js'
import { exportTo, pair, seed, type Pair } from './fixture.js'

let p: Pair
afterEach(async () => p?.close())

describe('taşıma paketi: gizli bilgi canary testi (spec-0008 §3.1)', { timeout: 180_000 }, () => {
  it("parola özeti, oturum, ajan token'ı, webhook/SMTP/Penpot gizlileri paketin hiçbir girdisinde yok", async () => {
    p = await pair()
    const s = await seed(p.src)
    const db = p.src.env.db
    // gizli değerler (canary): bilinen, aranabilir dizgeler
    const ag = await p.src.agent('canary-agent', ['read', 'write:issues'])
    const pw = (db.prepare("SELECT password_hash FROM ceo_user WHERE id = 'ceo'").get() as { password_hash: string }).password_hash
    const tokHash = (db.prepare('SELECT token_hash FROM agent_token LIMIT 1').get() as { token_hash: string }).token_hash
    const sess = (db.prepare('SELECT id_hash FROM session LIMIT 1').get() as { id_hash: string }).id_hash
    db.prepare("INSERT INTO git_connection (id, project_id, repo_path, default_branch, mode, webhook_secret, is_product, created_at, updated_at, version) VALUES ('gc1', ?, '/repo', 'main', 'poll', 'CANARY-WEBHOOK-SECRET-9f3a', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 1)").run(s.project.id)
    db.prepare("INSERT INTO notify_pref (id, prefs_json, updated_at) VALUES ('ceo', '{\"smtpPass\":\"CANARY-SMTP-PASS-77\"}', '2026-01-01T00:00:00.000Z')").run()
    db.prepare("INSERT OR REPLACE INTO system_flag (key, value, updated_at) VALUES ('penpot_token', 'CANARY-PENPOT-TOKEN-55', '2026-01-01T00:00:00.000Z')").run()
    db.prepare("INSERT OR REPLACE INTO setup_state (step_id, status, data_json, updated_at) VALUES ('ortam', 'done', '{\"pass\":\"CANARY-SETUP-SECRET-31\"}', '2026-01-01T00:00:00.000Z')").run()
    expect(ag.token.length).toBeGreaterThan(20)

    for (const scope of [[s.project.id as string], 'all' as const]) {
      const path = await exportTo(p.src, p.dir, scope, undefined, `c-${Array.isArray(scope) ? 'p' : 'a'}.tabtab`)
      const z = await ZipReader.open(path)
      const allowed = new Set(REGISTRY.map((t) => `records/${t.table}.jsonl`))
      let text = ''
      for (const name of z.entries.keys()) {
        if (name.startsWith('records/')) expect(allowed.has(name), `${name} izin listesinde`).toBe(true)
        if (name.startsWith('files/')) continue
        text += (await z.read(name)).toString('utf8')
      }
      for (const canary of [pw, tokHash, sess, ag.token, 'CANARY-WEBHOOK-SECRET', 'CANARY-SMTP-PASS', 'CANARY-PENPOT-TOKEN', 'CANARY-SETUP-SECRET', 'password_hash', 'token_hash', 'webhook_secret', 'csrf_token_hash']) {
        expect(text.includes(canary), `paket "${canary.slice(0, 12)}…" içeriyor`).toBe(false)
      }
      for (const t of ['ceo_user', 'session', 'agent_token', 'agent', 'git_connection', 'notify_pref', 'system_flag', 'setup_state', 'enroll_code', 'webauthn_challenge', 'idempotency_key']) {
        expect(z.has(`records/${t}.jsonl`), t).toBe(false)
      }
    }
  })

  it('ajan günlük sınırları ve sayaçları pakete girmez (spec-0041 AC-14)', async () => {
    p = await pair()
    await seed(p.src)
    const db = p.src.env.db
    await p.src.agent('sayacli-ajan', ['read'])
    db.prepare('UPDATE agent SET daily_request_limit = 987654, daily_write_limit = 876543').run()
    db.prepare("INSERT INTO agent_usage_day (agent_id, day, requests, writes) SELECT id, '2026-11-18', 765432, 654321 FROM agent").run()
    const z = await ZipReader.open(await exportTo(p.src, p.dir, 'all'))
    expect(z.has('records/agent_usage_day.jsonl')).toBe(false)
    let text = ''
    for (const name of z.entries.keys()) if (!name.startsWith('files/')) text += (await z.read(name)).toString('utf8')
    for (const value of ['daily_request_limit', 'daily_write_limit', 'agent_usage_day', '987654', '876543', '765432', '654321']) expect(text).not.toContain(value)
  })

  it('onaydaki passkey kanıtı (assertion_json) boşlanır; bekleyen onay pakete girmez', async () => {
    p = await pair()
    const s = await seed(p.src)
    const db = p.src.env.db
    db.prepare("UPDATE approval SET assertion_json = '{\"canary\":\"ASSERT-CANARY\"}' WHERE project_id = ?").run(s.project.id)
    const path = await exportTo(p.src, p.dir, [s.project.id as string])
    const z = await ZipReader.open(path)
    const text = (await z.read('records/approval.jsonl')).toString('utf8')
    expect(text).not.toContain('ASSERT-CANARY')
    expect(text.split('\n').filter(Boolean).every((l) => (JSON.parse(l) as { status: string }).status !== 'pending')).toBe(true)
  })
})
