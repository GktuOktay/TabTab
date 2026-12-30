import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentAccount } from '../../repo'
import { makeAgents } from '../../repo/http-modules'
import type { HttpClient } from '../../repo/http-client'

// spec-0042 AC-13: ajan kartında soru kuralı ayarı.

const updateAgent = vi.fn()
const data = vi.hoisted(() => ({ agents: [] as unknown[], status: 'ready', customer: false }))
vi.mock('../../data', () => ({
  useActions: () => ({ updateAgent }),
  useAllProjects: () => ({ data: [] }),
  useAgentAccounts: () => ({ data: data.agents as AgentAccount[], status: data.status, error: null }),
  useCustomerView: () => data.customer,
}))
import { AgentsTab } from './AgentsTab'

const SAVED = 'Soru kuralı güncellendi.'
const FAILED = 'Soru kuralı kaydedilemedi. Tekrar deneyin.'
const acc = (over: Partial<AgentAccount> = {}): AgentAccount => ({ id: 'agent-a', displayName: 'Ajan A', pausedAt: null, tokens: [], ...over })
const show = (...agents: AgentAccount[]) => {
  data.agents = agents
  return render(<MemoryRouter><AgentsTab /></MemoryRouter>)
}
const select = (name = 'Ajan A') => within(screen.getByLabelText(`Ajan ${name}`)).getByLabelText('Soru kuralları') as HTMLSelectElement
const pick = (value: string) => fireEvent.change(select(), { target: { value } })

beforeEach(() => {
  updateAgent.mockReset()
  data.status = 'ready'
  data.customer = false
})

describe('spec-0042 AC-13: ajan kartında soru kuralları', () => {
  it('etiketli seçim, iki seçenek ve yardım metni; alan yoksa warn', () => {
    show(acc())
    expect(select().value).toBe('warn')
    expect([...select().options].map((o) => [o.value, o.textContent])).toEqual([
      ['warn', 'Uyar: soru açılır, eksikler işaretlenir'],
      ['reject', 'Reddet: eksik soru açılmaz'],
    ])
    expect(screen.getByText('Yalnız bu ajanın yeni soruları etkilenir.')).toBeTruthy()
    expect(screen.queryByText(SAVED)).toBeNull()
    expect(screen.queryByText(FAILED)).toBeNull()
  })

  it('her kart kendi kayıtlı değerini gösterir', () => {
    show(acc({ questionRules: 'reject' }), acc({ id: 'agent-b', displayName: 'Ajan B', questionRules: 'warn' }))
    expect(select().value).toBe('reject')
    expect(select('Ajan B').value).toBe('warn')
  })

  it('kayıt sürerken seçim kapalı; başarıda yeni değer seçili ve mesaj görünür', async () => {
    let done: (v: unknown) => void = () => undefined
    updateAgent.mockReturnValue(new Promise((r) => (done = r)))
    show(acc())
    pick('reject')
    expect(updateAgent).toHaveBeenCalledWith('agent-a', { questionRules: 'reject' })
    expect(select().disabled).toBe(true)
    expect(select().value).toBe('reject')
    done({ ok: true, data: acc({ questionRules: 'reject' }) })
    expect((await screen.findByRole('status')).textContent).toBe(SAVED)
    expect(select().value).toBe('reject')
    expect(select().disabled).toBe(false)
  })

  it('kayıttan sonra başka yerde değişen kip karta yansır', async () => {
    updateAgent.mockResolvedValue({ ok: true, data: acc({ questionRules: 'reject' }) })
    const view = show(acc())
    const refresh = (questionRules: 'warn' | 'reject') => {
      data.agents = [acc({ questionRules })]
      view.rerender(<MemoryRouter><AgentsTab /></MemoryRouter>)
    }
    pick('reject')
    await screen.findByRole('status')
    refresh('reject')
    expect(select().value).toBe('reject')
    refresh('warn')
    expect(select().value).toBe('warn')
  })

  it('hatada eski değer seçili kalır, hata metni duyurulur, yeniden denenebilir', async () => {
    updateAgent.mockResolvedValueOnce({ ok: false, code: 'internal', reason: 'x', status: 500 })
    show(acc({ questionRules: 'reject' }))
    pick('warn')
    expect((await screen.findByRole('alert')).textContent).toBe(FAILED)
    expect(select().value).toBe('reject')
    expect(select().disabled).toBe(false)
    updateAgent.mockResolvedValueOnce({ ok: true, data: acc({ questionRules: 'warn' }) })
    pick('warn')
    await waitFor(() => expect(select().value).toBe('warn'))
    expect(screen.queryByText(FAILED)).toBeNull()
  })

  it('ajan yoksa seçim çizilmez', () => {
    show()
    expect(screen.getByText('Henüz ajan yok')).toBeTruthy()
    expect(screen.queryByLabelText('Soru kuralları')).toBeNull()
  })

  it('yüklenirken seçim çizilmez', () => {
    data.status = 'loading'
    show()
    expect(screen.queryByLabelText('Soru kuralları')).toBeNull()
  })

  it('müşteri görünümünde seçim yok', () => {
    data.customer = true
    show(acc())
    expect(screen.queryByLabelText('Soru kuralları')).toBeNull()
  })

  it('http eşlemesi alanı taşır', async () => {
    const view = { id: 'agent-a', displayName: 'Ajan A', pausedAt: null, tokens: [], questionRules: 'reject' }
    const client = { request: async () => ({ ok: true, data: [view] }) } as unknown as HttpClient
    const r = await makeAgents(client).list()
    expect(r.ok && r.data[0]?.questionRules).toBe('reject')
  })
})
