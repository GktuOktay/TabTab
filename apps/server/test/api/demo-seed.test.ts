import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { ApprovalPage, Counters, Cycle, DecisionPage, ExpectationPage, Issue as IssueSchema, IssuePage, IssueState, Label, Module, ProjectDetail, NotificationPage, QuestionPage, Spec as SpecSchema, SpecPage } from '@tabtab/api-contract'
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
    const r = await runDemoSeed({ db: env.db, adb: env.adb, config: cfg(), clock: env.clock, logger: env.logs.logger, spool: env.spool })
    expect(r).toMatchObject({ projects: 4, chain: { ok: true } })
    expect(r.issues).toBeGreaterThanOrEqual(20)
    expect(r.questions).toBeGreaterThanOrEqual(12)
    expect(r.decisions).toBeGreaterThanOrEqual(4)
    expect(r.specs).toBe(5)
    expect(r.approvals).toBeGreaterThanOrEqual(5)
    await expect(runDemoSeed({ db: env.db, adb: env.adb, config: cfg(), clock: env.clock, logger: env.logs.logger })).rejects.toMatchObject({ code: 'not_empty' })
  })

  it('API üzerinden: zincir doğrulama ok; imzalı spec\'ler signatureValid=false; imzasız spec\'e bağlı işler blocked (K-3); kurallar geçerli', async () => {
    env = identityEnv()
    await runDemoSeed({ db: env.db, adb: env.adb, config: cfg(), clock: env.clock, logger: env.logs.logger })
    const { session } = await env.enroll()
    const ceo = (m: 'GET', p: string) => env!.req(m, p, { session })
    const v = body(await ceo('GET', '/audit/verify'))
    expect(v).toMatchObject({ ok: true })
    const specs = body<{ items: Array<{ key: string; status: string; signed: boolean }> }>(await ceo('GET', '/specs?limit=50')).items
    expect(Object.fromEntries(specs.map((s) => [s.key, s.status]))).toEqual({ 'spec-0001': 'signed', 'spec-0002': 'signed', 'spec-0003': 'signed', 'spec-0004': 'awaiting_signature', 'spec-0005': 'review' })
    for (const key of ['spec-0001', 'spec-0002', 'spec-0003']) {
      const sigs = body<Array<{ signatureValid: boolean; method: string }>>(await ceo('GET', `/specs/${key}/signatures`))
      expect(sigs).toHaveLength(1)
      expect(sigs[0]!.signatureValid).toBe(false)
      expect(sigs[0]!.method).toBe('demo') // arayüz "örnek imza" etiketi bunu kullanır
      const detail = body<{ signature: { method: string; signatureValid: boolean } }>(await ceo('GET', `/specs/${key}`))
      expect(detail.signature).toMatchObject({ method: 'demo', signatureValid: false })
      expect(SpecSchema.safeParse(detail).success, JSON.stringify(SpecSchema.safeParse(detail).error?.issues)).toBe(true)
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

  it('demo verisinin tüm liste yanıtları api-contract şemasına uyar (strict): web http modu bad_response vermez', async () => {
    env = identityEnv()
    await runDemoSeed({ db: env.db, adb: env.adb, config: cfg(), clock: env.clock, logger: env.logs.logger })
    const { session } = await env.enroll()
    const get = async (path: string) => env!.req('GET', path, { session }).then((r) => r.json())
    const cases: Array<[string, { safeParse(v: unknown): { success: boolean; error?: { issues: unknown[] } } }]> = [
      ['/specs?limit=50', SpecPage],
      ['/issues?limit=200', IssuePage],
      ['/questions?limit=200', QuestionPage],
      ['/decisions?limit=200', DecisionPage],
      ['/approvals?limit=200', ApprovalPage],
      ['/expectations?limit=200', ExpectationPage],
      ['/notifications?limit=200', NotificationPage],
      ['/counters', Counters],
    ]
    for (const [path, schema] of cases) {
      const r = schema.safeParse(await get(path))
      expect(r.success, `${path}: ${JSON.stringify(r.error?.issues.slice(0, 3))}`).toBe(true)
    }
    // tek kayıtlar: iş ayrıntısı (moduleIds/assignees), proje ve alt listeleri
    const issues = (await get('/issues?limit=200')) as { items: Array<{ id: string }> }
    for (const i of issues.items) {
      const r = IssueSchema.safeParse(await get(`/issues/${i.id}`))
      expect(r.success, `/issues/${i.id}: ${JSON.stringify(r.error?.issues.slice(0, 3))}`).toBe(true)
    }
    const projects = (await get('/projects?limit=50')) as { items: Array<{ id: string }> }
    for (const p of projects.items) {
      for (const [sub, schema] of [['', ProjectDetail], ['/states', z.array(IssueState)], ['/labels', z.array(Label)], ['/cycles', z.array(Cycle)], ['/modules', z.array(Module)]] as const) {
        const r = schema.safeParse(await get(`/projects/${p.id}${sub}`))
        expect(r.success, `/projects/${p.id}${sub}: ${JSON.stringify(r.error?.issues.slice(0, 3))}`).toBe(true)
      }
    }
  })

  it('üretim modunda reddedilir: ayrıştırılmış hata ve CLI çıkış 2 (veritabanına dokunmaz)', async () => {
    env = identityEnv()
    const prod = { ...cfg(), env: 'production' as const }
    await expect(runDemoSeed({ db: env.db, adb: env.adb, config: prod, clock: env.clock, logger: env.logs.logger })).rejects.toBeInstanceOf(DemoSeedError)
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
