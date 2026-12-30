import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentAccount } from '../../repo'
import { timeOfDay } from '../../mocks/format'

const updateAgent = vi.fn()
const data = vi.hoisted(() => ({ agents: [] as unknown[], status: 'ready', customer: false }))
vi.mock('../../data', () => ({
  useActions: () => ({ updateAgent }),
  useAllProjects: () => ({ data: [] }),
  useAgentAccounts: () => ({ data: data.agents as AgentAccount[], status: data.status, error: null }),
  useCustomerView: () => data.customer,
}))
import { AgentsTab } from './AgentsTab'

const TODAY = '2026-12-30'
const INVALID = '1 ile 1.000.000 arasında bir tam sayı girin ya da boş bırakın.'
type Over = Partial<AgentAccount> & { requests?: number; writes?: number }
const acc = ({ requests = 340, writes = 25, ...over }: Over = {}): AgentAccount => ({
  id: 'claude-code', displayName: 'Claude', pausedAt: null, tokens: [], dailyRequestLimit: null, dailyWriteLimit: null,
  usage: [{ day: '2026-12-29', requests: 7, writes: 3 }, { day: TODAY, requests, writes }],
  ...over,
})
const show = (over: Over = {}) => {
  data.agents = [acc(over)]
  return render(<MemoryRouter><AgentsTab /></MemoryRouter>)
}
const card = () => within(screen.getByLabelText('Ajan Claude'))
const openEditor = () => {
  const button = card().getByRole('button', { name: 'Sınırları düzenle' })
  button.focus()
  fireEvent.click(button)
  return button
}
const requestsBox = () => screen.getByLabelText('Günlük istek sınırı') as HTMLInputElement
const writesBox = () => screen.getByLabelText('Günlük yazma sınırı') as HTMLInputElement
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(`${TODAY}T12:00:00.000Z`))
  updateAgent.mockReset()
  data.status = 'ready'
  data.customer = false
})
afterEach(() => vi.useRealTimers())

describe('spec-0041 AC-15: ajan kartında günlük kota', () => {
  it.each([
    ['sınır yok', null, null, 'Bugün: 340 istek, 25 yazma. Günlük sınır yok.'],
    ['yazma sınırı', null, 2000, 'Bugün: 340 istek, 25 / 2.000 yazma'],
    ['istek sınırı', 20000, null, 'Bugün: 340 / 20.000 istek, 25 yazma'],
    ['iki sınır', 20000, 2000, 'Bugün: 340 / 20.000 istek, 25 / 2.000 yazma'],
  ])('%s', (_name, dailyRequestLimit, dailyWriteLimit, line) => {
    show({ dailyRequestLimit, dailyWriteLimit })
    expect(card().getByText(line)).toBeTruthy()
    expect(card().queryByText('Kotaya yaklaştı')).toBeNull()
    expect(card().queryByText(/kotası doldu|Yenilenme/)).toBeNull()
  })

  it('bugünün satırı yoksa sıfır yazar', () => {
    show({ usage: [] })
    expect(card().getByText('Bugün: 0 istek, 0 yazma. Günlük sınır yok.')).toBeTruthy()
    expect(card().getByText('Son 7 günde kullanım yok.')).toBeTruthy()
    expect(card().queryByRole('table')).toBeNull()
  })

  it.each([
    ['yüzde 80 altı', 79, 10, 0, []],
    ['yüzde 80', 80, 10, 1, []],
    ['ikisi de yakın, tek etiket', 90, 90, 1, []],
    ['istek dolu', 100, 10, 0, ['İstek kotası doldu']],
    ['yazma dolu, istek yakın', 85, 101, 1, ['Yazma kotası doldu']],
    ['ikisi de dolu', 100, 100, 0, ['İstek kotası doldu', 'Yazma kotası doldu']],
  ])('etiketler: %s', (_name, requests, writes, near, full) => {
    show({ requests, writes, dailyRequestLimit: 100, dailyWriteLimit: 100 })
    expect(card().queryAllByText('Kotaya yaklaştı')).toHaveLength(near)
    expect(card().queryAllByText(/kotası doldu$/).map((e) => e.textContent)).toEqual(full)
    const reset = `Yenilenme: ${timeOfDay('2026-12-31T00:00:00.000Z')}`
    expect(card().queryAllByText(reset)).toHaveLength(full.length ? 1 : 0)
  })

  it('son 7 gün tablosu yeniden eskiye sıralı', () => {
    show()
    const table = card().getByRole('table', { name: 'Son 7 gün' })
    expect(within(table).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Gün', 'İstek', 'Yazma'])
    expect(within(table).getAllByRole('row').slice(1).map((r) => r.textContent)).toEqual(['30 Aralık34025', '29 Aralık73'])
  })

  it('pencere: yerel düğmeler, açıklama, mevcut değerler; sınır kaydedilir ve pencere kapanır', async () => {
    updateAgent.mockResolvedValue({ ok: true, data: acc() })
    show({ dailyWriteLimit: 2000 })
    const opener = openEditor()
    const dialog = screen.getByRole('dialog', { name: 'Sınırları düzenle' })
    expect(within(dialog).getByText('Boş bırakırsanız sınır olmaz.')).toBeTruthy()
    for (const b of [opener, ...within(dialog).getAllByRole('button')]) expect(b.tagName).toBe('BUTTON')
    expect(requestsBox().value).toBe('')
    expect(writesBox().value).toBe('2000')
    expect(document.activeElement).toBe(requestsBox())
    fireEvent.change(requestsBox(), { target: { value: ' 1000000 ' } })
    save()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(updateAgent).toHaveBeenCalledWith('claude-code', { dailyRequestLimit: 1_000_000, dailyWriteLimit: 2000 })
  })

  it('boşaltılan alan sınırı kaldırır (null)', () => {
    updateAgent.mockResolvedValue({ ok: true, data: acc() })
    show({ dailyRequestLimit: 50, dailyWriteLimit: 2000 })
    openEditor()
    fireEvent.change(requestsBox(), { target: { value: '1' } })
    fireEvent.change(writesBox(), { target: { value: '' } })
    save()
    expect(updateAgent).toHaveBeenCalledWith('claude-code', { dailyRequestLimit: 1, dailyWriteLimit: null })
  })

  it.each([['0'], ['-5'], ['1.5'], ['2,5'], ['abc'], ['1e3'], ['1000001']])('geçersiz değer %s: uyarır, istek göndermez, değeri korur', (value) => {
    show()
    openEditor()
    fireEvent.change(writesBox(), { target: { value } })
    save()
    expect(screen.getByRole('alert').textContent).toContain(INVALID)
    expect(writesBox().getAttribute('aria-invalid')).toBe('true')
    expect(requestsBox().getAttribute('aria-invalid')).toBeNull()
    expect(writesBox().value).toBe(value)
    expect(updateAgent).not.toHaveBeenCalled()
  })

  it('kaydederken düğmeler kilitli ve Escape kapatmaz; hata duyurulur, değer korunur', async () => {
    let done: (v: unknown) => void = () => undefined
    updateAgent.mockReturnValue(new Promise((r) => (done = r)))
    show()
    openEditor()
    fireEvent.change(writesBox(), { target: { value: '10' } })
    save()
    expect((screen.getByRole('button', { name: 'Kaydet' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Vazgeç' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByRole('dialog')).toBeTruthy()
    done({ ok: false, code: 'internal', reason: 'Sunucu hatası.', status: 500 })
    expect((await screen.findByRole('alert')).textContent).toBe('Sunucu hatası.')
    expect(writesBox().value).toBe('10')
    expect((screen.getByRole('button', { name: 'Kaydet' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it.each([['Escape'], ['Vazgeç']])('%s pencereyi istek göndermeden kapatır, odak açan düğmeye döner', (how) => {
    show()
    const opener = openEditor()
    if (how === 'Escape') fireEvent.keyDown(document, { key: 'Escape' })
    else fireEvent.click(screen.getByRole('button', { name: how }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
    expect(updateAgent).not.toHaveBeenCalled()
  })

  it('müşteri görünümünde kota görünmez', () => {
    data.customer = true
    show()
    expect(screen.queryByText(/Bugün:/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Sınırları düzenle' })).toBeNull()
  })

  it('kullanım alanı gelmediyse kota bölümü çizilmez', () => {
    show({ usage: undefined })
    expect(screen.queryByText(/Bugün:/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Sınırları düzenle' })).toBeNull()
  })
})
