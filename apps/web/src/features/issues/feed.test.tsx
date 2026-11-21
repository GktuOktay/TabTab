import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import type { ActivityInfo } from '../../repo'
import type { Ctx } from './model'

const items: ActivityInfo[] = [
  { id: 'a3', at: '2026-11-18T10:03:00.000Z', kind: 'comment', actor: { kind: 'ceo', id: 'ceo', name: 'CEO' }, via: 'rest', summary: 'yorum yaptı', changes: [], text: 'Tamamdır' },
  { id: 'a2', at: '2026-11-18T10:02:00.000Z', kind: 'changed', actor: { kind: 'agent', id: 'worker', name: 'Çalışan ajan' }, via: 'mcp', summary: 'SR-1 güncellendi', changes: [{ field: 'status', from: 'backlog', to: 'doing' }, { field: 'priority', from: null, to: 'high' }] },
  { id: 'a1', at: '2026-11-18T10:01:00.000Z', kind: 'created', actor: { kind: 'ceo', id: 'ceo', name: 'CEO' }, via: 'rest', summary: 'İş oluşturuldu: SR-1', changes: [] },
]
const loadMore = vi.fn()
vi.mock('../../data/activity', () => ({ useIssueActivity: () => ({ items, total: 5, status: 'ready', hasMore: true, loadMore }) }))

import { FeedList } from './IssueDetailPage'

const ctx = { states: [{ id: 's1', projectId: 'p', slug: 'backlog', name: 'Bekleyen', group: 'backlog', color: '#999', order: 1 }, { id: 's2', projectId: 'p', slug: 'doing', name: 'Devam ediyor', group: 'started', color: '#09f', order: 2 }], agents: [] } as unknown as Ctx

describe('Birleşik etkinlik akışı (peek ve detay)', () => {
  it('ajan değişikliği "MCP üzerinden" rozeti ve eski → yeni farkıyla; CEO işi rozetsiz', () => {
    render(<FeedList issueId="i1" ctx={ctx} filter="all" />)
    const rows = screen.getAllByTestId('activity-entry')
    expect(rows).toHaveLength(3)
    const agent = rows[1]!
    expect(within(agent).getByText('Çalışan ajan')).toBeTruthy()
    expect(within(agent).getByTestId('activity-via').textContent).toBe('MCP üzerinden')
    expect(within(agent).getByText('Bekleyen').tagName).toBe('DEL')
    expect(within(agent).getByText('Devam ediyor').tagName).toBe('INS')
    expect(within(agent).getByText('Yüksek').tagName).toBe('INS')
    expect(within(rows[0]!).queryByTestId('activity-via')).toBeNull()
    expect(within(rows[0]!).getByText('Tamamdır')).toBeTruthy()
  })

  it('süzgeç yalnız yorumları ya da yalnız geçmişi gösterir; "Daha fazla" sonraki sayfayı ister', () => {
    const { rerender } = render(<FeedList issueId="i1" ctx={ctx} filter="comments" />)
    expect(screen.getAllByTestId('activity-entry')).toHaveLength(1)
    rerender(<FeedList issueId="i1" ctx={ctx} filter="activity" />)
    expect(screen.getAllByTestId('activity-entry')).toHaveLength(2)
    screen.getByRole('button', { name: /Daha fazla \(2\)/ }).click()
    expect(loadMore).toHaveBeenCalled()
  })
})
