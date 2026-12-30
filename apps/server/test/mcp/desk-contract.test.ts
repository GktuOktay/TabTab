import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ERROR_CODES, RULE_VIOLATION_SUBCODES } from '@tabtab/api-contract'
import { canonicalJson, sha256Hex } from '@tabtab/domain'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { checkManifest, generateManifest } from '../../src/cli/tools-manifest.js'
import type { ToolsManifest } from '../../src/cli/tools-manifest-diff.js'
import { generateContract } from '../../src/mcp/contract.js'
import { DESK_TOOL_NAMES } from '../../src/mcp/desk.js'
import { ALL_SCOPES, call, idem, mcpEnv, type McpEnv } from './env.js'

// spec-0034 F1-T2: üretilen masa sözleşmesi, REST ucu ve `tools:manifest:check` denetimi.
const api = (f: string): string => fileURLToPath(new URL(`../../../../packages/api-contract/${f}`, import.meta.url))
const committed = (): string => readFileSync(api('desk-contract.v1.json'), 'utf8')

const tampered = (): string => committed().replace(/"contractVersion": "[^"]*"/, '"contractVersion": "9.9"')

let m: McpEnv | undefined
afterEach(async () => {
  await m?.close()
  m = undefined
})

describe('AC-5 sözleşme dosyası', () => {
  it('anahtarlar, sabitler, sha256 ve iki üretim', async () => {
    const text = committed()
    expect(await generateContract()).toBe(text)
    expect(await generateContract()).toBe(text)
    const c = JSON.parse(text) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(text).toBe(`${JSON.stringify(c, null, 2)}\n`)
    expect(Object.keys(c)).toEqual(['contractVersion', 'description', 'mcpPath', 'restPaths', 'errorCodes', 'ruleSubcodes', 'tools', 'sha256'])
    expect(c.contractVersion).toBe('1.1')
    expect(c.description).toMatch(/minor.*major.*new file name/s)
    expect(c.description).toMatch(/optional retryAfterSeconds.*only on a quota refusal/s)
    expect(c.mcpPath).toBe('/mcp/desk')
    expect(c.restPaths).toEqual(['/api/v1/desk-contract.json'])
    expect(c.errorCodes).toEqual([...ERROR_CODES])
    expect(c.ruleSubcodes).toEqual([...RULE_VIOLATION_SUBCODES])
    expect(c.ruleSubcodes).toEqual(expect.arrayContaining(['daily_request_quota', 'daily_write_quota']))
    const { sha256, ...rest } = c
    expect(sha256).toBe(sha256Hex(canonicalJson(rest)))
  })

  it('araçlar /mcp tools/list ile aynı; deprecated yalnız yalın set dışında false değil', async () => {
    m = await mcpEnv()
    const a = await m.agent('claude-a', ['read'])
    const live = (await (await m.client(a.token)).listTools()).tools
    const tools = (JSON.parse(committed()) as { tools: Array<Record<string, unknown>> }).tools
    expect(tools.map((t) => t.name)).toEqual(live.map((t) => t.name).sort())
    for (const t of tools) {
      expect(Object.keys(t)).toEqual(['name', 'title', 'description', 'readOnly', 'inputSchema', 'outputSchema', 'deprecated'])
      const l = live.find((x) => x.name === t.name)!
      expect(t).toEqual({ name: l.name, title: l.title, description: l.description, readOnly: l.annotations?.readOnlyHint === true, inputSchema: l.inputSchema, outputSchema: l.outputSchema, deprecated: !DESK_TOOL_NAMES.includes(l.name) })
      expect([typeof t.title, typeof t.description, typeof t.inputSchema, typeof t.outputSchema]).toEqual(['string', 'string', 'object', 'object'])
    }
    expect(tools.filter((t) => t.deprecated === false).map((t) => t.name)).toEqual([...DESK_TOOL_NAMES].sort())
  })
})

describe('spec-0042 AC-10: soru sözleşmesi', () => {
  it('ask_question: rollbackCost girdide isteğe bağlı, warnings çıktıda isteğe bağlı', () => {
    const c = JSON.parse(committed()) as { tools: Array<{ name: string; inputSchema: { properties: object; required: string[] }; outputSchema: { properties: object; required: string[] } }> }
    const t = c.tools.find((x) => x.name === 'ask_question')!
    expect(Object.keys(t.inputSchema.properties)).toContain('rollbackCost')
    expect([...t.inputSchema.required].sort()).toEqual(['idempotencyKey', 'projectId', 'title'])
    expect(Object.keys(t.outputSchema.properties)).toContain('warnings')
    expect([...t.outputSchema.required].sort()).toEqual(['id', 'key', 'status', 'version'])
  })
})

describe('spec-0044 AC-11: kuyruk zamanı sözleşmesi', () => {
  type Tool = { name: string; inputSchema: { properties: Record<string, unknown>; required?: string[] } }
  const tools = (): Tool[] => (JSON.parse(committed()) as { tools: Tool[] }).tools
  // Zorunlu alan listeleri bu teslimden öncekiyle aynı.
  const REQUIRED: Record<string, string[]> = {
    ask_question: ['idempotencyKey', 'projectId', 'title'],
    comment: ['id', 'recordType', 'text'],
    create_delivery: ['idempotencyKey', 'projectId', 'title'],
    create_issue: ['idempotencyKey', 'projectId', 'title'],
    create_report: ['body', 'idempotencyKey', 'projectId', 'title'],
    create_risk: ['idempotencyKey', 'impact', 'probability', 'projectId', 'title'],
    save_work_summary: ['item', 'summary'],
  }

  it('yalnız yedi araçta, kısa şema ile, isteğe bağlı', () => {
    const withField = tools().filter((t) => 'queuedAt' in t.inputSchema.properties)
    expect(withField.map((t) => t.name)).toEqual(Object.keys(REQUIRED).sort())
    for (const t of withField) {
      expect([t.name, t.inputSchema.properties.queuedAt]).toEqual([t.name, { type: 'string', maxLength: 30 }])
      expect([t.name, [...(t.inputSchema.required ?? [])].sort()]).toEqual([t.name, REQUIRED[t.name]])
    }
  })

  it('dört queue_* alt kodu ruleSubcodes içinde', () => {
    const c = JSON.parse(committed()) as { ruleSubcodes: string[] }
    expect(c.ruleSubcodes).toEqual(expect.arrayContaining(['queue_key_missing', 'queue_time_invalid', 'queue_line_expired', 'queue_line_stale', 'project_archived', 'question_too_long']))
  })
})

describe('spec-0043: görev alanı sözleşmesi', () => {
  type Schema = { type?: string; properties?: Record<string, Schema>; description?: string; required?: string[] }
  const inputOf = (name: string): Schema => (JSON.parse(committed()) as { tools: Array<{ name: string; inputSchema: Schema }> }).tools.find((t) => t.name === name)!.inputSchema

  it('task ayrıntısız nesnedir, açıklaması altı alanı sayar, isteğe bağlıdır', () => {
    const tasks = [inputOf('create_issue').properties!.task!, inputOf('update_issue').properties!.patch!.properties!.task!]
    for (const t of tasks) {
      expect(t.type).toBe('object')
      expect(t.properties ?? {}).toEqual({})
      for (const f of ['taskCode', 'verifyCmd', 'fileOwnership', 'skillsRequired', 'checklist', 'deliverableRefs']) expect(t.description).toContain(f)
    }
    expect(inputOf('create_issue').required).not.toContain('task')
  })

  it('sunucu task alanını REST şemasıyla denetler (422, iş yazılmaz)', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const a = await m.agent('claude-a', ALL_SCOPES)
    const c = await m.client(a.token)
    for (const task of [{ verifyCmd: 'a\nb' }, { taskCode: 'a'.repeat(33) }, { unknown: 1 }]) {
      const r = await call(c, 'create_issue', { projectId: p.id, title: 'x', task, idempotencyKey: idem() })
      expect([r.isError, r.s.code]).toEqual([true, 'validation_failed'])
    }
    expect((await call(c, 'list_issues')).s.total).toBe(0)
    const made = await call(c, 'create_issue', { projectId: p.id, title: 'x', task: { verifyCmd: 'npm test' }, idempotencyKey: idem() })
    expect(made.isError, JSON.stringify(made.s)).toBe(false)
    const bad = await call(c, 'update_issue', { id: made.s.id, ifRowVersion: made.s.version, patch: { title: 'y', task: { verifyCmd: 'a\u202Eb' } } })
    expect([bad.isError, bad.s.code]).toEqual([true, 'validation_failed'])
    expect((await call(c, 'get_issue', { idOrKey: made.s.id })).s.version).toBe(made.s.version)
  })
})

describe('spec-0043: bağımlılık sözleşmesi', () => {
  type Schema = { type?: string; properties?: Record<string, Schema>; description?: string; required?: string[]; minItems?: number; maxItems?: number }
  const tool = (name: string): { inputSchema: Schema; outputSchema: Schema } => (JSON.parse(committed()) as { tools: Array<{ name: string; inputSchema: Schema; outputSchema: Schema }> }).tools.find((t) => t.name === name)!

  it('AC-15: addDependsOn, openDependencies ve untrusted.task yalnız isteğe bağlı eklemedir', () => {
    const patch = tool('update_issue').inputSchema.properties!.patch!
    expect(patch.properties!.addDependsOn).toMatchObject({ type: 'array', minItems: 1, maxItems: 20 })
    expect(patch.required ?? []).not.toContain('addDependsOn')
    const out = tool('get_issue').outputSchema.properties!
    const issue = out.issue!
    expect(Object.keys(issue.properties!.openDependencies!.properties!)).toEqual(['keys', 'hidden'])
    expect(issue.required).not.toContain('openDependencies')
    const untrusted = out.untrusted!
    for (const f of ['taskCode', 'verifyCmd', 'fileOwnership', 'skillsRequired', 'checklist', 'deliverableRefs']) expect(untrusted.properties!.task!.description).toContain(f)
    expect(untrusted.required).not.toContain('task')
  })
})

describe('AC-6 ve AC-8 denetim işlevi', () => {
  let manifest: ToolsManifest
  let dir: string
  beforeAll(async () => {
    manifest = await generateManifest()
    dir = mkdtempSync(join(tmpdir(), 'tt-desk-'))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('temiz klasör boş liste; bozuk ve silinmiş sözleşme dosyanın adıyla hata', async () => {
    const out = join(dir, 'mcp-tools.json')
    const contract = join(dir, 'desk-contract.v1.json')
    copyFileSync(api('mcp-tools.json'), out)
    copyFileSync(api('desk-contract.v1.json'), contract)
    expect(await checkManifest(manifest, out)).toEqual([])
    writeFileSync(contract, tampered())
    expect(await checkManifest(manifest, out)).toEqual([expect.stringContaining('desk-contract.v1.json')])
    rmSync(contract)
    expect(await checkManifest(manifest, out)).toEqual([expect.stringContaining('desk-contract.v1.json')])
  })

  it('CLI --check: temiz klasörde 0, tek bayt değişince sıfır dışı ve dosya adı stderr', () => {
    const cli = fileURLToPath(new URL('../../dist/cli/tools-manifest.js', import.meta.url))
    const out = join(dir, 'mcp-tools.json')
    copyFileSync(api('mcp-tools.json'), out)
    copyFileSync(api('desk-contract.v1.json'), join(dir, 'desk-contract.v1.json'))
    const check = () => spawnSync(process.execPath, [cli, '--check', out], { encoding: 'utf8' })
    const clean = check()
    expect(clean.status, clean.stderr).toBe(0)
    writeFileSync(join(dir, 'desk-contract.v1.json'), tampered())
    const stale = check()
    expect(stale.status).not.toBe(0)
    expect(stale.stderr).toContain('desk-contract.v1.json')
  })

  it('yalın set bütçesi: 58.000 geçer, 58.001 geçmez', async () => {
    const sized = (total: number): ToolsManifest => ({
      ...manifest,
      // Set dışı bir aracın baytı sayılmaz.
      tools: [...DESK_TOOL_NAMES, 'create_project'].map((name, i) => ({ name, readOnly: false, inputSchemaSha: '', schemaBytes: i === 0 ? total : i === DESK_TOOL_NAMES.length ? 99_999 : 0 })),
    })
    const budget = async (total: number): Promise<string[]> => (await checkManifest(sized(total), join(dir, 'mcp-tools.json'))).filter((e) => e.includes('budget'))
    expect(await budget(58_000)).toEqual([])
    expect(await budget(58_001)).toEqual([expect.stringContaining('58001')])
  })
})

describe('AC-7 GET /api/v1/desk-contract.json', () => {
  it('sahip ve kapsamsız ajan bayt bayt aynı; müşteri görünümü 404; kimliksiz 401', async () => {
    m = await mcpEnv()
    const a = await m.agent('claude-a', ['read'])
    for (const r of [await m.ceo('GET', '/desk-contract.json'), await a.req('GET', '/desk-contract.json')]) {
      expect(r.statusCode, r.body).toBe(200)
      expect(r.headers['content-type']).toMatch(/^application\/json/)
      expect(r.body).toBe(committed())
    }
    const anon = await m.env.app.inject({ method: 'GET', url: '/api/v1/desk-contract.json', headers: { host: 'tabtab.home.arpa' } })
    expect(anon.statusCode).toBe(401)
    await m.ceo('PUT', '/me/customer-view', { body: { on: true } })
    expect((await m.ceo('GET', '/desk-contract.json')).statusCode).toBe(404)
  })
})
