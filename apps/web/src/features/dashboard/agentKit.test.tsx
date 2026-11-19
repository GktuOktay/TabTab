import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../mocks/store'
import { AgentKitCard } from './AgentKitCard'
import { createMockAgentKitApi } from './agentKitApi'

describe('ajan kiti kartı', () => {
  beforeEach(() => act(() => useStore.getState().resetMock()))

  it('her proje için indirme bağlantısı (.zip) ve CLAUDE.md önizlemesi', async () => {
    const api = createMockAgentKitApi()
    const preview = vi.spyOn(api, 'preview')
    render(<MemoryRouter><AgentKitCard api={api} /></MemoryRouter>)
    const links = screen.getAllByRole('link', { name: /ajan kitini indir/i })
    expect(links.length).toBeGreaterThan(0)
    expect(links[0]!.getAttribute('href')).toMatch(/\/projects\/[^/]+\/agent-kit\.zip$/)
    expect(links[0]!.hasAttribute('download')).toBe(true)
    fireEvent.click(screen.getAllByRole('button', { name: /CLAUDE\.md önizle/ })[0]!)
    expect(await screen.findByLabelText(/CLAUDE\.md önizlemesi/)).toBeTruthy()
    expect(preview).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText(/CLAUDE\.md önizlemesi/).textContent).toContain('TabTab ajan kılavuzu')
  })
})
