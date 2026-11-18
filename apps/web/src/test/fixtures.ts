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
