import { describe, expect, it } from 'vitest'
import { AgentView, CreateIssueInput, generateOpenApiDocument, ERROR_CODES, Issue, IssuePatch, IssueSummary, IssueTaskInput, ListIssuesQuery, UpdateAgentRequest } from '../src/index.js'

type Doc = ReturnType<typeof generateOpenApiDocument>
const doc: Doc = generateOpenApiDocument()
const ops = Object.entries(doc.paths ?? {}).flatMap(([path, item]) =>
  (['get', 'post', 'put', 'patch', 'delete'] as const).flatMap((m) => {
    const op = (item as Record<string, unknown>)[m] as { responses: Record<string, unknown>; parameters?: Array<{ name: string; in: string }>; security?: unknown[] } | undefined
    return op ? [{ method: m, path, op }] : []
  }),
)
const has = (method: string, path: string) => ops.some((o) => o.method === method && o.path === path)

describe('OpenAPI 3.1 belgesi', () => {
  it('sürüm 3.1.0 ve servers', () => {
    expect(doc.openapi).toBe('3.1.0')
    expect(doc.servers?.[0]?.url).toBe('/api/v1')
  })
  it('tüm $ref çözülür', () => {
    const text = JSON.stringify(doc)
    const refs = [...text.matchAll(/"\$ref":"#\/components\/([a-zA-Z]+)\/([^"]+)"/g)]
    expect(refs.length).toBeGreaterThan(50)
    const comps = doc.components as unknown as Record<string, Record<string, unknown>>
    for (const [, kind, name] of refs) expect(comps[kind!]?.[name!], `${kind}/${name}`).toBeDefined()
  })
  it('§8.2 uçlarının tamamı kayıtlı', () => {
    const expected: Array<[string, string]> = [
      ['get', '/healthz'], ['get', '/readyz'], ['get', '/version'], ['get', '/openapi.json'], ['get', '/desk-contract.json'],
      ['get', '/auth/status'], ['post', '/auth/setup-admin'], ['post', '/auth/login'], ['post', '/auth/password'], ['post', '/auth/password/reset'], ['get', '/auth/recovery-key'], ['post', '/auth/recovery-key'],
      ['post', '/auth/register/options'], ['post', '/auth/register/verify'], ['post', '/auth/login/options'], ['post', '/auth/login/verify'], ['post', '/auth/logout'],
      ['get', '/me'], ['put', '/me/customer-view'], ['get', '/credentials'], ['patch', '/credentials/{id}'], ['delete', '/credentials/{id}'],
      ['get', '/agents'], ['post', '/agents'], ['patch', '/agents/{id}'], ['post', '/agents/{id}/tokens'], ['delete', '/agents/{id}/tokens/{tokenId}'], ['post', '/agents/{id}/tokens/{tokenId}:pause'], ['post', '/agents/{id}/tokens/{tokenId}:resume'], ['post', '/sign/options'],
      ['get', '/projects'], ['post', '/projects'], ['get', '/projects/{id}'], ['get', '/projects/{id}/archive-preview'], ['patch', '/projects/{id}'], ['post', '/projects/{id}/links'], ['delete', '/projects/{id}/links/{linkId}'],
      ['get', '/projects/meta'], ['get', '/projects/{id}/states'], ['get', '/projects/{id}/labels'], ['get', '/projects/{id}/cycles'], ['get', '/projects/{id}/modules'], ['get', '/projects/{id}/phases'],
      ['post', '/labels'], ['post', '/cycles'], ['post', '/modules'], ['patch', '/cycles/{id}'], ['patch', '/modules/{id}'], ['delete', '/cycles/{id}'], ['delete', '/modules/{id}'],
      ['get', '/issues'], ['post', '/issues'], ['get', '/issues/{id}'], ['patch', '/issues/{id}'], ['post', '/issues/{id}:move'], ['post', '/issues:bulk'], ['post', '/issues/{id}:archive'],
      ['post', '/issues/{id}:set-parent'], ['post', '/issues/{id}/relations'], ['delete', '/issues/{id}/relations/{targetId}'], ['post', '/issues/{id}/comments'],
      // Kanban tamamlayıcıları: birleşik etkinlik akışı, sütun WIP sınırı, arayüz tercihleri
      ['get', '/issues/{id}/activity'], ['patch', '/projects/{id}/states/{stateId}'], ['get', '/ui-prefs'], ['put', '/ui-prefs/{key}'],
      ['get', '/questions'], ['post', '/questions'], ['get', '/questions/{id}'], ['post', '/questions/{id}/answer'], ['post', '/questions/{id}:clarify'], ['post', '/questions/{id}:reply'], ['post', '/questions/{id}:withdraw'], ['post', '/questions/{id}:answer-typed'], ['put', '/questions/{id}/draft'], ['post', '/questions/{id}/changes'], ['post', '/questions/{id}:to-decision'],
      ['get', '/answers'], ['post', '/answers:ack'], ['get', '/decisions'], ['get', '/decisions/{id}'], ['post', '/decisions/{id}:accept'], ['post', '/decisions/{id}:supersede'], ['post', '/decisions/{id}:create-spec'],
      ['post', '/questions/{id}/comments'], ['post', '/decisions/{id}/comments'], ['post', '/specs/{id}/comments'],
      ['get', '/specs'], ['get', '/specs/{id}'], ['get', '/specs/{id}/versions'], ['get', '/specs/{id}/versions/{n}'], ['post', '/specs/{id}/versions'],
      ['put', '/specs/{id}/versions/{n}/gates/{gate}'], ['post', '/specs/{id}/sign'], ['post', '/specs/{id}:request-change'], ['post', '/specs/{id}:reject'], ['get', '/specs/{id}/signatures'],
      ['get', '/approvals'], ['get', '/approvals/{id}'], ['post', '/approvals'], ['post', '/approvals/{id}/decide'],
      ['get', '/expectations'], ['get', '/expectations/{id}'], ['post', '/expectations'], ['post', '/expectations/{id}:complete'],
      ['get', '/notifications'], ['post', '/notifications:mark-read'], ['get', '/notification-prefs'], ['put', '/notification-prefs'], ['get', '/notification-external'], ['post', '/notification-external/test'], ['get', '/dashboard/summary'], ['get', '/projects/summary'], ['get', '/projects/{id}/overview'], ['get', '/cycles/summary'], ['get', '/modules/summary'], ['get', '/plan/summary'], ['get', '/questions/{id}/neighbors'], ['get', '/decisions/{id}/neighbors'], ['get', '/refs'], ['get', '/deliveries/{id}/context'], ['get', '/counters'], ['get', '/audit'], ['get', '/audit/facets'], ['get', '/audit/verify'], ['get', '/records/{type}/{id}/chain'],
      ...['issues', 'questions', 'decisions', 'specs', 'expectations', 'phases', 'projects', 'requirements', 'risks', 'deliveries', 'reports', 'goals', 'work-packages'].map((t) => ['patch', `/${t}/{id}/visibility`] as [string, string]),
      ['get', '/projects/{id}/git'], ['put', '/projects/{id}/git'], ['delete', '/projects/{id}/git'], ['post', '/projects/{id}/git/sync'], ['get', '/projects/{id}/git/commits'], ['get', '/projects/{id}/git/branches'],
      ['get', '/projects/{id}/git/specs'], ['get', '/projects/{id}/git/specs/file'], ['get', '/projects/{id}/git/pulls'], ['get', '/projects/{id}/git/actions'], ['post', '/projects/{id}/git/actions'], ['post', '/projects/{id}/git/webhook'], ['get', '/system/update'],
      ...['phases', 'work-packages', 'goals', 'requirements', 'risks', 'deliveries', 'reports'].flatMap((t) => [['get', `/${t}`], ['get', `/${t}/{id}`], ['post', `/${t}`]] as Array<[string, string]>),
      ...['phases', 'work-packages', 'goals', 'requirements', 'risks', 'deliveries'].map((t) => ['patch', `/${t}/{id}`] as [string, string]),
      ['post', '/reports/{id}:mark-read'],
      // spec-0002 (B2)
      ['get', '/chat/channels'], ['get', '/chat/channels/{id}/messages'], ['post', '/chat/channels/{id}/messages'], ['post', '/chat/channels/{id}:read'], ['get', '/chat/unread'], ['post', '/chat/messages/{id}:convert'], ['post', '/chat/record-channels'], ['get', '/events'],
      ['get', '/schedules'], ['post', '/schedules'], ['patch', '/schedules/{id}'], ['delete', '/schedules/{id}'],
      // B3 (spec-0003 §5): belge, diyagram, dosya, arama
      ...['documents', 'diagrams'].flatMap((r) => [
        ['get', `/${r}`], ['post', `/${r}`], ['get', `/${r}/{id}`], ['patch', `/${r}/{id}`], ['get', `/${r}/{id}/versions`], ['get', `/${r}/{id}/versions/{n}`], ['get', `/${r}/{id}/diff`],
        ['get', `/${r}/{id}/proposals`], ['post', `/${r}/{id}/proposals`], ['post', `/${r}/{id}/proposals/{pid}:accept`], ['post', `/${r}/{id}/proposals/{pid}:reject`],
      ] as Array<[string, string]>),
      ['post', '/documents:sync'], ['get', '/documents/{id}/comments'], ['post', '/documents/{id}/comments'], ['get', '/diagrams/{id}/pins'], ['post', '/diagrams/{id}/pins'],
      // WP-14: onay politikaları
      ['get', '/approval-policies'], ['put', '/approval-policies/{kind}'], ['get', '/projects/{id}/signature-source'], ['put', '/projects/{id}/signature-source'], ['get', '/specs/{id}/git-signature'],
      // WP-6: iğne konuşması ve CEO işareti
      ['get', '/diagram-templates'], ['post', '/diagrams:from-template'], ['post', '/diagrams:from-compose'], ['get', '/diagrams/{id}/pin-threads'], ['post', '/diagrams/{id}/pins/{pid}/messages'], ['get', '/diagrams/{id}/marks'], ['post', '/diagrams/{id}/marks'],
      // WP-5: belge editörü
      ['get', '/document-templates'], ['get', '/documents/{id}/backlinks'], ['get', '/documents/{id}/links'], ['post', '/render/dot'],
      // WP-4: ajan masası ve iş kilitleri
      ['get', '/agent-work/desk'], ['get', '/agent-work/claims'], ['post', '/agent-work/claims/{id}:release'], ['get', '/agent-work/settings'], ['patch', '/agent-work/settings'],
      // WP-10: hızlı yakalama, proje açılışı; WP-11: CI, PR geri bağı, sürüm notu
      ['post', '/captures'], ['post', '/projects:init'], ['get', '/issues/{id}/git'], ['put', '/projects/{id}/git/github'], ['post', '/projects/{id}/git/ci/poll'], ['post', '/projects/{id}/git/release-notes'],
      // WP-8
      ['get', '/projects/{id}/plans'], ['post', '/projects/{id}/plans:ensure'], ['post', '/projects/{id}/plans/items'], ['patch', '/plans/items/{id}'], ['delete', '/plans/items/{id}'], ['get', '/projects/{id}/plans/customer-summary'], ['get', '/projects/{id}/plans/customer-export'],
      ['post', '/files'], ['get', '/files/{sha}'], ['post', '/projects/{id}/logo'], ['get', '/search'],
      // WP-15: kayıtlı görünümler (yalnız CEO)
      ['get', '/views'], ['post', '/views'], ['delete', '/views/{id}'],
      // WP-9: Penpot bağlantıları
      ['get', '/penpot/config'], ['get', '/penpot/links'], ['post', '/penpot/links'], ['delete', '/penpot/links/{id}'], ['get', '/penpot/links/{id}/thumbnail'],
      // WP-19: karar zaman çizelgesi, ajan karnesi, sözlük, draw.io
      ['get', '/decisions/timeline'], ['get', '/agents/scorecards'], ['get', '/glossary'], ['post', '/glossary'], ['patch', '/glossary/{id}'], ['delete', '/glossary/{id}'], ['post', '/diagrams:from-drawio'],
      // Haftalık CEO özeti
      ['get', '/digests/this-week'], ['get', '/digests/{id}'], ['post', '/digests:generate'],
      // Taşıma paketi (spec-0008)
      ['post', '/exports'], ['get', '/exports/{id}'], ['get', '/exports/{id}/events'], ['get', '/exports/{id}/download'], ['post', '/imports'], ['get', '/imports/{id}'], ['post', '/imports/{id}/apply'], ['get', '/imports/{id}/events'], ['get', '/imports/{id}/job'], ['delete', '/imports/{id}'],
      // İlk kurulum sihirbazı (setup)
      ['get', '/setup'], ['get', '/setup/environment'], ['get', '/setup/backup'], ['post', '/setup/backup:test'], ['post', '/setup/steps/{id}:complete'], ['post', '/setup/steps/{id}:skip'], ['put', '/setup/steps/{id}/data'], ['get', '/setup/agent-test'], ['post', '/setup/claude-connect'], ['get', '/setup/claude-install'], ['post', '/setup/agency-gate/confirm'],
    ]
    for (const [m, p] of expected) expect(has(m, p), `${m} ${p}`).toBe(true)
    expect(ops.length).toBe(expected.length)
  })
  it('spec-0029 AC-4: runner ve ajan kiti yolları belgede yok', () => {
    expect(Object.keys(doc.paths ?? {}).filter((p) => /^\/(agent\/(inbox|runner-runs)|runner\/)|agent-kit/.test(p))).toEqual([])
  })
  it('If-Match zorunlu uçlar başlığı ve 412 taşır; muaflar taşımaz (C-15)', () => {
    const find = (m: string, p: string) => ops.find((o) => o.method === m && o.path === p)!
    for (const [m, p] of [['patch', '/issues/{id}'], ['post', '/specs/{id}/sign'], ['post', '/approvals/{id}/decide'], ['delete', '/cycles/{id}'], ['post', '/specs/{id}/versions']] as const) {
      expect(find(m, p).op.parameters?.some((x) => x.in === 'header' && x.name === 'if-match'), `${m} ${p}`).toBe(true)
      expect(find(m, p).op.responses['412']).toBeDefined()
    }
    for (const [m, p] of [['put', '/me/customer-view'], ['put', '/specs/{id}/versions/{n}/gates/{gate}'], ['post', '/issues/{id}/comments'], ['delete', '/credentials/{id}']] as const) {
      expect(find(m, p).op.parameters?.some((x) => x.name === 'if-match') ?? false, `${m} ${p}`).toBe(false)
    }
  })
  it('ajan oluşturma uçları Idempotency-Key ister (428)', () => {
    const op = ops.find((o) => o.method === 'post' && o.path === '/issues')!.op
    expect(op.parameters?.some((x) => x.name === 'idempotency-key')).toBe(true)
    expect(op.responses['428']).toBeDefined()
  })
  it('hata yanıtları problem+json ve §20.6 kodlarını içerir', () => {
    const text = JSON.stringify(doc)
    expect(text).toContain('application/problem+json')
    const problem = (doc.components?.schemas as Record<string, { properties: { code: { enum: string[] } } }>).Problem!
    expect(problem.properties.code.enum).toEqual([...ERROR_CODES])
  })
  it('güvenlik: kimliksiz uçlarda boş, diğerlerinde şema', () => {
    expect(ops.find((o) => o.path === '/healthz')!.op.security).toEqual([])
    expect(ops.find((o) => o.path === '/answers')!.op.security).toEqual([{ agentBearer: [] }])
  })
  it('ULID yol parametresi desen taşır', () => {
    const p = ops.find((o) => o.path === '/issues/{id}' && o.method === 'get')!.op.parameters!
    expect(JSON.stringify(p)).toContain('0-9A-HJKMNP-TV-Z')
  })
})

describe('openapi.json', () => {
  it('depodaki dosya üreticiyle senkron (`npm run openapi -w packages/api-contract`)', async () => {
    const { readFileSync } = await import('node:fs')
    const committed = JSON.parse(readFileSync(new URL('../openapi.json', import.meta.url), 'utf8')) as unknown
    expect(committed).toEqual(JSON.parse(JSON.stringify(doc)))
  })
})

describe('git spec uçları 502 (Delta 3)', () => {
  it('liste ve dosya uçları 502 Problem yanıtı bildirir', () => {
    const doc = JSON.parse(JSON.stringify(generateOpenApiDocument())) as { paths: Record<string, { get: { responses: Record<string, unknown> } }> }
    expect(doc.paths['/projects/{id}/git/specs']!.get.responses['502']).toBeDefined()
    expect(doc.paths['/projects/{id}/git/specs/file']!.get.responses['502']).toBeDefined()
  })
})

describe('0021 CB-12/CB-13 sözleşme', () => {
  it('AuditVerify.acceptedLosses ve SetupBackup yeni alanları şemada; test yedeği kodu `incomplete`', () => {
    const c = JSON.parse(JSON.stringify(doc)).components.schemas as Record<string, { properties: Record<string, { enum?: string[] }>; required?: string[] }>
    expect(c.AuditVerify!.required).toContain('acceptedLosses')
    expect(Object.keys(c.AcceptedLoss!.properties).sort()).toEqual(['at', 'fromSeq', 'state', 'toSeq', 'unproven'])
    expect(c.AcceptedLoss!.properties.state!.enum).toEqual(['accepted', 'inactive'])
    for (const k of ['lastKind', 'lastFull', 'fullCount', 'missingFiles', 'problem', 'totalBytes']) expect(c.SetupBackup!.required, k).toContain(k)
    expect(c.SetupBackupTestResult!.properties.code!.enum).toContain('incomplete')
  })
})

describe('spec-0041: ajan günlük kotası', () => {
  it('PATCH /agents/{id} CEO oturumuyla belgelenir', () => {
    const op = ops.find((o) => o.method === 'patch' && o.path === '/agents/{id}')
    expect(op?.op.security).toEqual([{ cookieAuth: [], csrfToken: [] }])
  })
  it.each([{ displayName: 'A' }, { dailyRequestLimit: 1 }, { dailyWriteLimit: 1_000_000 }, { dailyRequestLimit: null, dailyWriteLimit: null }])('gövde kabul edilir: %o', (body) => {
    expect(UpdateAgentRequest.safeParse(body).success).toBe(true)
  })
  it.each([{}, { dailyWriteLimit: 0 }, { dailyWriteLimit: -1 }, { dailyWriteLimit: 1.5 }, { dailyWriteLimit: '5' }, { dailyRequestLimit: 1_000_001 }, { dailyWriteLimit: 5, x: 1 }])('gövde reddedilir: %o', (body) => {
    expect(UpdateAgentRequest.safeParse(body).success).toBe(false)
  })
  it('AgentView sınır ve kullanım alanları isteğe bağlıdır', () => {
    const base = { id: 'aa', displayName: 'A', pausedAt: null, tokens: [] }
    expect(AgentView.safeParse(base).success).toBe(true)
    const day = { day: '2026-12-30', requests: 2, writes: 0 }
    expect(AgentView.safeParse({ ...base, dailyRequestLimit: 10, dailyWriteLimit: null, usage: [day] }).success).toBe(true)
    expect(AgentView.safeParse({ ...base, usage: Array.from({ length: 8 }, () => day) }).success).toBe(false)
    expect(AgentView.safeParse({ ...base, usage: [{ ...day, writes: -1 }] }).success).toBe(false)
  })
})

describe('spec-0043: görev alanları ve bağımlılık sözleşmesi', () => {
  const s = (n: number) => 'a'.repeat(n)
  const item = { kind: 'dor', text: s(300), done: false }
  const many = <T>(n: number, v: T): T[] => Array.from({ length: n }, () => v)

  it('sınır değerleri kabul edilir', () => {
    const max = { taskCode: s(32), verifyCmd: s(500), fileOwnership: many(100, s(300)), skillsRequired: many(30, s(100)), checklist: many(50, item), deliverableRefs: many(50, s(500)) }
    expect(IssueTaskInput.parse(max)).toEqual(max)
  })

  it('null ve boş dizi temizleme için kabul edilir; alanlar isteğe bağlı', () => {
    const clear = { taskCode: null, verifyCmd: null, fileOwnership: null, skillsRequired: [], checklist: [], deliverableRefs: null }
    expect(IssueTaskInput.parse(clear)).toEqual(clear)
    expect(IssueTaskInput.parse({})).toEqual({})
  })

  it.each([
    { taskCode: 'a'.repeat(33) },
    { taskCode: '' },
    { verifyCmd: 'a'.repeat(501) },
    { verifyCmd: '' },
    { verifyCmd: 'npm test\nnpm run x' },
    { verifyCmd: 'npm test\r' },
    { verifyCmd: 'npm\ttest' },
    { verifyCmd: 'npm\u0000' },
    { verifyCmd: 'npm\u0085' },
    { verifyCmd: 'npm\u2028x' },
    { verifyCmd: 'npm\u2029x' },
    { verifyCmd: 'npm \u202Etest' },
    { verifyCmd: 'npm \u2066test' },
    { verifyCmd: 'npm \u200Ftest' },
    { verifyCmd: 'npm \u061Ctest' },
    { verifyCmd: 'npm\u200Btest' },
    { checklist: [{ kind: 'x', text: 'a', done: true }] },
    { checklist: [{ kind: 'dod', text: 'a' }] },
    { checklist: [{ kind: 'dod', text: 'a', done: true, x: 1 }] },
    { fileOwnership: [''] },
    { x: 1 },
  ])('reddedilir: %o', (task) => {
    expect(IssueTaskInput.safeParse(task).success).toBe(false)
  })

  it('dizi ve öğe sınırlarının bir fazlası reddedilir', () => {
    const over = [
      { fileOwnership: many(101, 'a') },
      { fileOwnership: [s(301)] },
      { skillsRequired: many(31, 'a') },
      { skillsRequired: [s(101)] },
      { checklist: many(51, item) },
      { checklist: [{ ...item, text: s(301) }] },
      { deliverableRefs: many(51, 'a') },
      { deliverableRefs: [s(501)] },
    ]
    for (const task of over) expect(IssueTaskInput.safeParse(task).success, Object.keys(task)[0]).toBe(false)
  })

  it('istekte task isteğe bağlı; yanıtta task yalnız ayrıntıda, openDependencies listede de var', () => {
    expect(IssuePatch.safeParse({ task: { taskCode: 'T-1' } }).success).toBe(true)
    expect(CreateIssueInput.safeParse({ projectId: '01J9Z3K8M6Q4W2T7V5X1B0C8DE', title: 't', task: { verifyCmd: 'npm test' } }).success).toBe(true)
    expect(Object.keys(Issue.shape)).toEqual(expect.arrayContaining(['task', 'openDependencies']))
    expect(Object.keys(IssueSummary.shape)).toContain('openDependencies')
    expect(Object.keys(IssueSummary.shape)).not.toContain('task')
    expect(Issue.shape.openDependencies.safeParse({ keys: ['SR-1'], hidden: 1 }).success).toBe(true)
    expect(Issue.shape.openDependencies.safeParse({ keys: ['SR-1'] }).success).toBe(false)
    expect(Issue.shape.task.safeParse({ verifyCmd: null }).success).toBe(false)
  })

  it('f.locked yalnız true ve false alır', () => {
    expect(ListIssuesQuery.parse({ 'f.locked': 'true' })['f.locked']).toBe(true)
    expect(ListIssuesQuery.parse({ 'f.locked': 'false' })['f.locked']).toBe(false)
    expect(ListIssuesQuery.parse({})['f.locked']).toBeUndefined()
    expect(ListIssuesQuery.safeParse({ 'f.locked': '1' }).success).toBe(false)
  })

  it('ilişki silme 409 bildirir', () => {
    const op = ops.find((o) => o.method === 'delete' && o.path === '/issues/{id}/relations/{targetId}')
    expect(op?.op.responses['409']).toBeDefined()
  })
})

describe('spec-0044: denetim satırında kuyruk zamanı', () => {
  it('AuditEntry.queuedAt isteğe bağlı', () => {
    const c = JSON.parse(JSON.stringify(doc)).components.schemas as Record<string, { properties: Record<string, unknown>; required: string[] }>
    expect(Object.keys(c.AuditEntry!.properties)).toContain('queuedAt')
    expect(c.AuditEntry!.required).not.toContain('queuedAt')
  })
})
