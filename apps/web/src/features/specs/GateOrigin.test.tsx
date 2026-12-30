import { act, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { useStore } from '../../mocks/store'
import { SpecDetailPage } from './SpecDetailPage'

const MARK = 'Eski kapı yetkisiyle yazıldı'
const written = (by: string) => {
  act(() => useStore.setState((s) => ({ specs: s.specs.map((x) => (x.id === 'spec-0004' ? { ...x, gateTokens: { appsec: 'tok-1' }, gateAgents: { appsec: by } } : x)) })))
  render(
    <MemoryRouter initialEntries={['/specler/spec-0004']}>
      <Routes>
        <Route path="/specler/:id" element={<SpecDetailPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('spec-0040 §4.3: kapı sonucunun kaynağı', () => {
  beforeEach(() => useStore.getState().resetMock())

  it('agency-gate dışındaki kimliğin yazdığı sonuçta işaret görünür', () => {
    written('appsec')
    expect(screen.getAllByText(MARK)).toHaveLength(1)
  })

  it('agency-gate sonucunda işaret yok', () => {
    written('agency-gate')
    expect(screen.queryByText(MARK)).toBeNull()
  })
})
