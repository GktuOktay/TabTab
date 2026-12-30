import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENCY_GATE_SCOPES, WORKER_AGENT_SCOPES, type Scope } from '@tabtab/domain'
import { createMockRepo } from '../../repo/mock'
import type { AgentAccount, AgentToken } from '../../repo'
import { SCOPES } from './agentsLib'

const createToken = vi.fn()
const data = vi.hoisted(() => ({ agents: [] as unknown[], status: 'ready', error: null as string | null }))
vi.mock('../../data', () => ({
  useActions: () => ({ createToken, resumeToken: vi.fn(), pauseToken: vi.fn(), revokeToken: vi.fn() }),
  useAllProjects: () => ({ data: [] }),
  useAgentAccounts: () => ({ data: data.agents as AgentAccount[], status: data.status, error: data.error }),
  useCustomerView: () => false,
}))
import { AgentsTab, TokenModal } from './AgentsTab'

const GATE_NOTE = 'Kapı yetkileri yalnız agency-gate kimliğine verilir.'
const AGENT_NOTE = 'İş ve soru açar, yalnız kendi açtıklarını düzeltir.'
const EXPLAIN = 'Kapı yetkisi, token açılışından 90 gün sonra biter. Gerekmiyorsa iptal edin.'
const CLOSED = 'Eski kapı yetkili token yeniden açılamaz. İptal edin ya da yeni token açın.'

const acc = (id: string, tokens: AgentToken[] = []): AgentAccount => ({ id, displayName: id, pausedAt: null, tokens })
const day = 86_400_000
const tok = (id: string, over: Partial<AgentToken> = {}): AgentToken => ({ id, prefix: `tt_${id}`, scopes: ['read', 'gate:appsec'], projects: '*', expiresAt: new Date(Date.now() + 30 * day).toISOString(), lastUsedAt: null, revokedAt: null, pausedAt: null, ...over })
const open = (id: string) => render(<TokenModal agent={acc(id)} onClose={() => undefined} />)
const checkedScopes = () => SCOPES.filter((s) => (screen.queryByRole('checkbox', { name: s.label }) as HTMLInputElement | null)?.checked).map((s) => s.value)
const list = (agent: AgentAccount) => {
  data.agents = [agent]
  return render(<MemoryRouter><AgentsTab /></MemoryRouter>)
}

beforeEach(() => {
  createToken.mockReset()
  data.agents = []
  data.status = 'ready'
  data.error = null
})

describe('spec-0040 AC-11: token penceresi', () => {
  it('çalışan ajan: kapı kutusu yok, not görünür, şablon çalışan kapsamlarını doldurur', () => {
    open('claude-code')
    expect(screen.queryByRole('checkbox', { name: /^Kapı:/ })).toBeNull()
    expect(screen.getByText(GATE_NOTE)).toBeTruthy()
    expect(screen.queryByText(AGENT_NOTE)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Kapı ajanı şablonu' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Çalışan ajan şablonu' }))
    expect(checkedScopes().sort()).toEqual([...WORKER_AGENT_SCOPES].sort())
  })

  it('agency-gate: üç kapı kutusu ve not görünür, şablon yedi kapsamı doldurur', () => {
    open('agency-gate')
    expect(screen.getAllByRole('checkbox', { name: /^Kapı:/ })).toHaveLength(3)
    expect(screen.getByText(AGENT_NOTE)).toBeTruthy()
    expect(screen.queryByText(GATE_NOTE)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Kapı ajanı şablonu' }))
    expect(checkedScopes().sort()).toEqual([...AGENCY_GATE_SCOPES].sort())
  })

  it('422 scopes: hata kapsam alanının altında', async () => {
    createToken.mockResolvedValue({ ok: false, code: 'validation_failed', reason: 'Kapsam reddedildi.', status: 422, fields: ['scopes'] })
    open('agency-gate')
    fireEvent.click(screen.getByRole('radio', { name: 'Tüm projeler' }))
    fireEvent.click(screen.getByRole('button', { name: 'Oluştur' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Kapsam reddedildi.')
    const field = screen.getByRole('group', { name: 'Kapsam' })
    expect(field.contains(alert)).toBe(true)
    expect(field.getAttribute('aria-describedby')).toBe(alert.id)
  })
})

describe('spec-0040 §4.2: token listesi', () => {
  it('yükleniyor, boş ve hata durumları', () => {
    data.status = 'loading'
    const a = render(<MemoryRouter><AgentsTab /></MemoryRouter>)
    expect(screen.queryByText('Henüz ajan yok')).toBeNull()
    a.unmount()
    data.status = 'error'
    data.error = 'Liste alınamadı.'
    const b = render(<MemoryRouter><AgentsTab /></MemoryRouter>)
    expect(screen.getByRole('alert').textContent).toBe('Liste alınamadı.')
    b.unmount()
    data.status = 'ready'
    data.error = null
    list(acc('claude-code'))
    expect(screen.getByText('Token yok.')).toBeTruthy()
  })

  it('etkin eski kapı tokenı: işaret ve açıklama', () => {
    list(acc('appsec', [tok('old')]))
    expect(screen.getByText('Eski kapı yetkisi')).toBeTruthy()
    expect(screen.getByText(EXPLAIN)).toBeTruthy()
  })

  it('duraklatılmış eski kapı tokenı: yeniden etkinleştirme kapalı, gerekçe düğmeye bağlı', () => {
    list(acc('appsec', [tok('old', { pausedAt: new Date().toISOString() })]))
    const b = screen.getByRole('button', { name: 'tt_old yeniden etkinleştir' }) as HTMLButtonElement
    expect(b.disabled).toBe(true)
    expect(b.textContent).toBe('Yeniden etkinleştir')
    expect(document.getElementById(b.getAttribute('aria-describedby')!)?.textContent).toContain(CLOSED)
    expect(screen.getByText('Eski kapı yetkisi')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'tt_old devam ettir' })).toBeNull()
    expect(screen.getByRole('button', { name: 'İptal et: tt_old' })).toBeTruthy()
  })

  it.each([
    ['iptal edilmiş', 'appsec', { revokedAt: new Date().toISOString() }],
    ['bitmiş', 'appsec', { expiresAt: new Date(Date.now() - day).toISOString() }],
    ['agency-gate tokenı', 'agency-gate', {}],
    ['kapı kapsamı olmayan', 'appsec', { scopes: ['read'] as Scope[] }],
  ])('işaret yok: %s', (_name, agentId, over) => {
    list(acc(agentId, [tok('t', over)]))
    expect(screen.queryByText('Eski kapı yetkisi')).toBeNull()
    expect(screen.queryByText(EXPLAIN)).toBeNull()
  })

  it('kapı kapsamı olmayan duraklatılmış token bugünkü gibi devam ettirilir', () => {
    list(acc('appsec', [tok('t', { scopes: ['read'], pausedAt: new Date().toISOString() })]))
    expect((screen.getByRole('button', { name: 'tt_t devam ettir' }) as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('spec-0040: mock token kuralları', () => {
  const req = (scopes: Scope[], ttlDays = 30) => ({ scopes, projects: '*' as const, ttlDays })

  it('kapı kapsamı agency-gate kimliğiyle verilir', async () => {
    const { agents } = createMockRepo()
    expect(await agents.createToken('claude-code', req(['read', 'gate:appsec']))).toMatchObject({ ok: false, status: 422, fields: ['scopes'] })
    expect((await agents.createToken('agency-gate', req(['read', 'gate:appsec']))).ok).toBe(true)
    expect((await agents.createToken('agency-gate', req([...AGENCY_GATE_SCOPES], 90))).ok).toBe(true)
  })

  it('agency-gate: liste dışı kapsam, read eksikliği ve 91 gün 422 alır', async () => {
    const { agents } = createMockRepo()
    for (const scopes of [['read', 'write:specs'], ['read', 'write:approvals'], ['write:comments']] satisfies Scope[][]) {
      expect(await agents.createToken('agency-gate', req(scopes))).toMatchObject({ status: 422, fields: ['scopes'] })
    }
    expect(await agents.createToken('agency-gate', req(['read'], 91))).toMatchObject({ status: 422, fields: ['ttlDays'] })
  })

  it('duraklatılmış eski kapı tokenı 409 alır; diğerleri etkinleşir', async () => {
    const { agents } = createMockRepo()
    const gate = await agents.createToken('agency-gate', req(['read', 'gate:appsec']))
    const plain = await agents.createToken('appsec', req(['read']))
    if (!gate.ok || !plain.ok) throw new Error('token açılamadı')
    expect((await agents.resumeToken('agency-gate', gate.data.tokenId)).ok).toBe(true)
    expect((await agents.resumeToken('appsec', plain.data.tokenId)).ok).toBe(true)
    // Eski kapı tokenı yeni kuralla açılamaz: listedeki kaydın kapsamı elle genişletilir.
    const listed = await agents.list()
    if (!listed.ok) throw new Error('liste alınamadı')
    const old = listed.data.find((a) => a.id === 'appsec')
    const row = old?.tokens.find((x) => x.id === plain.data.tokenId)
    if (!row) throw new Error('token listede yok')
    row.scopes.push('gate:appsec')
    await agents.pauseToken('appsec', plain.data.tokenId, 'deneme')
    expect(await agents.resumeToken('appsec', plain.data.tokenId)).toMatchObject({ ok: false, code: 'rule_violation', status: 409 })
  })
})
