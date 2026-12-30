import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { GitApi } from './gitApi'
import { GitTab } from './GitTab'

vi.mock('./SignatureSourceCard', () => ({ SignatureSourceCard: ({ connected }: { connected: unknown }) => <p data-testid="source">{String(connected)}</p> }))

const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data })
const list = () => ok([])
const api = (connection: GitApi['connection']) => ({ connection, commits: list, branches: list, pulls: list, actions: list }) as unknown as GitApi

describe('Git sekmesi: imza kaynağı kartına bağlantı durumu', () => {
  it.each([
    ['bağlantı var', () => ok({ repoPath: '/r', defaultBranch: 'main', mode: 'poll', commitCount: 0 }), 'true'],
    ['bağlantı yok', () => ok(null), 'false'],
    ['okunamadı', () => Promise.resolve({ ok: false as const, reason: 'olmadı' }), 'null'],
  ])('%s', async (_name, connection, expected) => {
    render(<MemoryRouter><GitTab projectId="p" api={api(connection as unknown as GitApi['connection'])} /></MemoryRouter>)
    expect(await screen.findByText(expected)).toBeTruthy()
  })

  it('görünümün okuma notu', async () => {
    render(<MemoryRouter><GitTab projectId="p" api={api(() => ok(null))} /></MemoryRouter>)
    expect(await screen.findByText(/Depo bilgisi burada yalnız okunur\./)).toBeTruthy()
  })
})
