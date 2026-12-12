/** HttpRepo testleri için sözleşmeye uygun örnek veri (ULID'ler 26 karakter, Crockford). */
export const P1 = '01J9Z3K8M6Q4W2T7V5X1B0C8DE'
export const P2 = '01J9Z3K8M6Q4W2T7V5X1B0C8DF'
export const PH = '01J9Z3K8M6Q4W2T7V5X1B0C8DG'

export const project = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  key: 'SR',
  title: 'Sunucu Ropörtaj',
  phaseId: PH,
  projectId: id,
  visibility: 'customer',
  createdAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-02T10:00:00.000Z',
  rowVersion: 3,
  status: 'active',
  short: 'SR',
  color: '#0c66e4',
  logo: null,
  client: 'Acme',
  description: 'Açıklama',
  startDate: '2026-11-01',
  targetDate: '2026-12-01',
  repo: '',
  agents: [],
  tags: [],
  externalLinks: [],
  activePhaseId: PH,
  archivedAt: null,
  ...over,
})

export const problem = (status: number, code: string, extra: Record<string, unknown> = {}) => ({
  type: `urn:tabtab:problem:${code}`,
  title: code,
  status,
  code,
  detail: 'iç ayrıntı sızmamalı',
  ...extra,
})

export const problemResponse = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  new Response(JSON.stringify(problem(status, code, extra)), { status, headers: { 'content-type': 'application/problem+json' } })

/* ---------- T-28: modül fixture'ları (sözleşmeye uygun; strictObject) ---------- */

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
/** Deterministik geçerli ULID: son iki karakter n'den türer. */
export const uid = (n: number) => `01J9Z3K8M6Q4W2T7V5X1B0C8${CROCKFORD[Math.floor(n / 32) % 32]}${CROCKFORD[n % 32]}`

export const B64 = 'AAAAAAAAAAAAAAAAAAAAAAAA'
export const AT = '2026-11-02T10:00:00.000Z'
export const HASH = 'a'.repeat(64)

const base = (id: string, key: string, over: Record<string, unknown> = {}) => ({
  id,
  key,
  title: `Kayıt ${key}`,
  phaseId: null,
  projectId: P1,
  visibility: 'customer',
  createdAt: AT,
  updatedAt: AT,
  rowVersion: 2,
  ...over,
})

export const issueSummary = (id: string, over: Record<string, unknown> = {}) => ({
  ...base(id, 'SR-1'),
  status: 'todo',
  stateId: 'sr-todo',
  priority: 'medium',
  assignees: [],
  labelIds: [],
  cycleId: null,
  moduleId: null,
  estimate: 0,
  startDate: null,
  dueDate: null,
  parentId: null,
  paused: false,
  archived: false,
  sequence: 1,
  workPackageId: null,
  specRef: null,
  ...over,
})

export const issueFull = (id: string, over: Record<string, unknown> = {}) => ({
  ...issueSummary(id),
  description: 'Açıklama',
  relations: [],
  refs: [],
  attachments: [],
  comments: [],
  activity: [],
  ...over,
})

export const question = (id: string, over: Record<string, unknown> = {}) => ({
  ...base(id, 'S-1'),
  status: 'open',
  askedBy: 'business-analyst',
  body: 'Gövde',
  options: [{ id: 'o1', label: 'A', pros: '', cons: '' }],
  recommendedOptionId: 'o1',
  answer: null,
  comments: [],
  roundId: null,
  decisionId: null,
  ...over,
})

export const decision = (id: string, over: Record<string, unknown> = {}) => ({
  ...base(id, 'ADR-1'),
  status: 'proposed',
  kind: 'adr',
  context: 'Bağlam',
  options: [{ id: 'o1', label: 'A', summary: 'Özet A' }],
  criteria: [],
  scores: {},
  chosenOptionId: null,
  rationale: '',
  consequences: '',
  supersededBy: null,
  sourceQuestionId: null,
  comments: [],
  ...over,
})

export const specRec = (id: string, over: Record<string, unknown> = {}) => ({
  ...base(id, 'spec-0004'),
  status: 'awaiting_signature',
  versionN: 3,
  versionLabel: '1.2',
  lane: 2,
  gates: [{ name: 'spec-critic', status: 'passed' }],
  findings: [],
  signature: null,
  signatureHistory: [],
  body: '## Amaç\n\nMetin',
  bodyHash: HASH,
  versions: [
    { n: 3, label: '1.2', at: AT, summary: 'Son' },
    { n: 2, label: '1.1', at: AT, summary: 'Önceki' },
  ],
  comments: [],
  ...over,
})

export const approvalRec = (id: string, over: Record<string, unknown> = {}) => ({
  ...base(id, 'O-1'),
  status: 'pending',
  type: 'push',
  action: 'main dalına push',
  impact: 'Etki',
  reversible: true,
  evidence: ['CI yeşil'],
  requestedBy: 'devops-sre',
  specId: null,
  decision: null,
  ...over,
})

export const expectationRec = (id: string, over: Record<string, unknown> = {}) => ({
  ...base(id, 'B-1'),
  status: 'open',
  kind: 'is',
  hint: '5 dk',
  to: '/isler',
  note: '',
  doneAt: null,
  ...over,
})

export const notificationRec = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: 'bildirim',
  title: 'Başlık',
  meta: 'ajan',
  projectId: P1,
  visibility: 'customer',
  read: false,
  urgent: false,
  to: '/isler',
  recordId: null,
  createdAt: AT,
  channel: 'bildirim',
  recordType: null,
  actions: [{ type: 'open', to: '/isler' }],
  ...over,
})

export const page = <T,>(items: T[], nextCursor: string | null = null) => ({ items, nextCursor, total: items.length })

export const assertionJson = { id: 'a', rawId: 'a', type: 'public-key', response: { clientDataJSON: 'x', authenticatorData: 'y', signature: 'z' } }
