import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { DemoSeedError, runDemoSeed } from '../../src/cli/demo-seed.js'
import { identityEnv, type Env } from '../auth/env.js'
import { testConfig } from '../helpers.js'
import { body } from '../work/env.js'

// KA-32 (T-30): demo-seed çalışır, zincir doğrulanır, üretim modunda reddedilir; demo imzaları `signatureValid:false`.

const cfg = () => testConfig()
const CLI = fileURLToPath(new URL('../../dist/cli.js', import.meta.url))
let env: Env | undefined
const dirs: string[] = []
afterEach(async () => {
  await env?.close()
  env = undefined
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('T-30 demo-seed (KA-32)', () => {
  it('boş DB\'ye 4 proje, iş, soru, karar, spec, onay yazar; zincir geçerli; ikinci çalışma reddedilir', async () => {
    env = identityEnv()
    const r = await runDemoSeed({ db: env.db, config: cfg(), clock: env.clock, logger: env.logs.logger, spool: env.spool })
    expect(r).toMatchObject({ projects: 4, chain: { ok: true } })
    expect(r.issues).toBeGreaterThanOrEqual(20)
    expect(r.questions).toBeGreaterThanOrEqual(12)
    expect(r.decisions).toBeGreaterThanOrEqual(4)
    expect(r.specs).toBe(5)
    expect(r.approvals).toBeGreaterThanOrEqual(5)
    await expect(runDemoSeed({ db: env.db, config: cfg(), clock: env.clock, logger: env.logs.logger })).rejects.toMatchObject({ code: 'not_empty' })
  })

  it('API üzerinden: zincir doğrulama ok; imzalı spec\'ler signatureValid=false; imzasız spec\'e bağlı işler blocked (K-3); kurallar geçerli', async () => {
    env = identityEnv()
    await runDemoSeed({ db: env.db, config: cfg(), clock: env.clock, logger: env.logs.logger })
    const { session } = await env.enroll()
    const ceo = (m: 'GET', p: string) => env!.req(m, p, { session })
    const v = body(await ceo('GET', '/audit/verify'))
    expect(v).toMatchObject({ ok: true })
    const specs = body<{ items: Array<{ key: string; status: string; signed: boolean }> }>(await ceo('GET', '/specs?limit=50')).items
    expect(Object.fromEntries(specs.map((s) => [s.key, s.status]))).toEqual({ 'spec-0001': 'signed', 'spec-0002': 'signed', 'spec-0003': 'signed', 'spec-0004': 'awaiting_signature', 'spec-0005': 'review' })
    for (const key of ['spec-0001', 'spec-0002', 'spec-0003']) {
      const sigs = body<Array<{ signatureValid: boolean }>>(await ceo('GET', `/specs/${key}/signatures`))
      expect(sigs).toHaveLength(1)
      expect(sigs[0]!.signatureValid).toBe(false)
    }
    // spec-0004/0005'e bağlı başlangıç durumlu işler engelli doğdu; imzalı spec'lere bağlılar serbest.
    const blocked = body<{ items: Array<{ key: string; status: string }>; total: number }>(await ceo('GET', '/issues?f.status=blocked&limit=50'))
    expect(blocked.total).toBe(4)
    const projects = body<{ items: Array<{ key: string }> }>(await ceo("GET", "/projects")).items.map((p) => p.key).sort()
    expect(projects).toEqual(['IAN', 'SRI', 'TTB', 'TWI'])
    // Demo'da gerçek passkey kaydı engellenmez: örnek credential iptalli.
    expect(env.db.prepare('SELECT COUNT(*) c FROM webauthn_credential WHERE revoked_at IS NULL').get()).toMatchObject({ c: 1 }) // yalnız enroll() ile eklenen
    // Açık soru, imza bekleyen onay ve zarf onayı CEO kutusunda.
    const c = body<Record<string, number>>(await ceo('GET', '/counters'))
    expect(c.questions).toBeGreaterThanOrEqual(7)
    expect(c.approvals).toBeGreaterThanOrEqual(3)
    expect(env.auditRows("action='demoSeed'")).toHaveLength(1)
  })

  it('üretim modunda reddedilir: ayrıştırılmış hata ve CLI çıkış 2 (veritabanına dokunmaz)', async () => {
    env = identityEnv()
    const prod = { ...cfg(), env: 'production' as const }
    await expect(runDemoSeed({ db: env.db, config: prod, clock: env.clock, logger: env.logs.logger })).rejects.toBeInstanceOf(DemoSeedError)
    expect(env.db.prepare('SELECT COUNT(*) c FROM project').get()).toEqual({ c: 0 })
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-demo-'))
    dirs.push(dir)
    const run = (nodeEnv: string) => spawnSync(process.execPath, [CLI, 'demo-seed'], { env: { PATH: process.env.PATH ?? '', NODE_ENV: nodeEnv, TABTAB_DB_FILE: join(dir, 'x.db') }, encoding: 'utf8' })
    const p = run('production')
    expect(p.status).toBe(2)
    expect(p.stderr).toMatch(/üretim modunda çalışmaz/)
    const ok = run('development')
    expect(ok.status, ok.stderr).toBe(0)
    expect(ok.stderr).toMatch(/demo-seed ok: 4 proje.*zincir geçerli/)
    expect(run('development').status).toBe(1)
  })
})
