import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { SetupWizard } from '../setup/SetupWizard'
import { createMockSetupApi } from '../setup/setupApi'
import { TokenModal } from './AgentsTab'

vi.mock('../../data', async (orig) => ({
  ...(await orig<typeof import('../../data')>()),
  useActions: () => ({ createToken: vi.fn().mockResolvedValue({ ok: true, data: { tokenId: 'T', token: 'tt_x' } }) }),
  useAllProjects: () => ({ data: [{ id: 'P1', short: 'SR', title: 'Sahra' }] }),
  useAgentAccounts: () => ({ data: [], status: 'success', error: null }),
}))

const ROLES = ['button', 'textbox', 'checkbox', 'radio', 'combobox', 'listbox', 'spinbutton'] as const

/** Erişilebilir adı olmayan düğme ve form alanlarının HTML'i. */
const unnamed = (root: HTMLElement) => {
  const named = new Set(ROLES.flatMap((role) => within(root).queryAllByRole(role, { name: /\S/, hidden: true })))
  const controls = Array.from(root.querySelectorAll<HTMLElement>('button, input:not([type="hidden"]), select, textarea'))
  expect(controls.length).toBeGreaterThan(0)
  return controls.filter((c) => !named.has(c)).map((c) => c.outerHTML)
}

describe('token penceresi ve ajan adımında adsız denetim yok', () => {
  it('token penceresi: form ve oluşturulan token', async () => {
    render(<TokenModal agent={{ id: 'claude-code', displayName: 'Claude', pausedAt: null, tokens: [] }} onClose={() => undefined} />)
    expect(unnamed(document.body)).toEqual([])
    fireEvent.click(screen.getByRole('checkbox', { name: /SR · Sahra/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Oluştur' }))
    await screen.findByRole('heading', { name: 'Token oluşturuldu' })
    expect(unnamed(document.body)).toEqual([])
  })

  it('sihirbazın ajan adımı: özel ayarlar ve agency-gate rolü', async () => {
    render(
      <MemoryRouter initialEntries={['/baslangic?s=ajan']}>
        <SetupWizard api={createMockSetupApi()} />
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByRole('radio', { name: 'Seçili projeler' }))
    expect(screen.getByRole('checkbox', { name: /SR · Sahra/, hidden: true })).toBeTruthy()
    expect(unnamed(document.body)).toEqual([])
    fireEvent.click(screen.getByRole('radio', { name: /Agency gate/ }))
    expect(unnamed(document.body)).toEqual([])
  })
})
