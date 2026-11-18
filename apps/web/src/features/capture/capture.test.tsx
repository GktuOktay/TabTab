import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../mocks/store'
import { useFlagStore } from '../../ui/flags'
import { CaptureDialog } from './CaptureDialog'
import { recordOfPath } from './pageContext'

const create = vi.fn()
vi.mock('./captureApi', () => ({ captureApi: () => ({ create, issueGit: vi.fn() }) }))

beforeEach(() => {
  useStore.getState().resetMock()
  useFlagStore.setState({ flags: [], ringTick: 0 })
  create.mockReset()
  create.mockResolvedValue({ ok: true, data: { id: 'c1', kind: 'expectation', projectId: 'p', record: { type: 'expectation', id: 'e1', key: 'SRI-B1' }, linkedKey: 'SRI-42', createdAt: '2026-01-01T00:00:00.000Z' } })
})

describe('hızlı yakalama bağlamı (WP-10)', () => {
  it('rotadan açık kayıt çıkarılır; liste ve alt sayfalar kayıt sayılmaz', () => {
    expect(recordOfPath('/isler/SRI-42')).toEqual({ recordType: 'issue', recordRef: 'SRI-42' })
    expect(recordOfPath('/sorular/abc/')).toEqual({ recordType: 'question', recordRef: 'abc' })
    expect(recordOfPath('/belgeler/D1')).toEqual({ recordType: 'document', recordRef: 'D1' })
    expect(recordOfPath('/isler')).toBeNull()
    expect(recordOfPath('/isler/cycle')).toBeNull()
    expect(recordOfPath('/ayarlar/x/y')).toBeNull()
  })

  it('iş sayfasından yakalama: metin, tür, rota ve açık iş sunucuya gider; boş metin gönderilmez', async () => {
    const onClose = vi.fn()
    render(
      <MemoryRouter initialEntries={['/isler/SRI-42?x=1']}>
        <CaptureDialog initialText="Docker proxy testini ekle" onClose={onClose} />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('capture-context').textContent).toContain('/isler/SRI-42')
    fireEvent.change(screen.getByLabelText('Tür'), { target: { value: 'expectation' } })
    fireEvent.click(screen.getByRole('button', { name: /Tab Tab/ }))
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    const arg = create.mock.calls[0]![0] as { kind: string; text: string; context: Record<string, unknown>; projectId: string }
    expect(arg).toMatchObject({ kind: 'expectation', text: 'Docker proxy testini ekle', context: { route: '/isler/SRI-42', recordType: 'issue', recordRef: 'SRI-42' } })
    expect(arg.projectId).toBeTruthy()
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(useFlagStore.getState().flags[0]?.title).toBe('Beklenen eklendi: SRI-B1')
  })

  it('boş metin sunucuya gitmez; sunucu hatası ekranda kalır', async () => {
    render(
      <MemoryRouter initialEntries={['/isler']}>
        <CaptureDialog initialText="" onClose={vi.fn()} />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: /Tab Tab/ }))
    expect(create).not.toHaveBeenCalled()
    expect(screen.getByText('Ne istediğinizi kısaca yazın.')).toBeTruthy()
    create.mockResolvedValueOnce({ ok: false, reason: 'Sunucu yanıt vermedi', status: 500 })
    fireEvent.change(screen.getByLabelText(/Ne istiyorsunuz/), { target: { value: 'x' } })
    fireEvent.click(screen.getByRole('button', { name: /Tab Tab/ }))
    await waitFor(() => expect(screen.getByText('Sunucu yanıt vermedi')).toBeTruthy())
  })
})
