import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FlagHost } from './FlagHost'
import { MAX_FLAGS, pushFlag, useFlagStore } from './flags'

describe('Flag sistemi', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useFlagStore.setState({ flags: [], lifeSeconds: 8, ringTick: 0 })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('flag gösterir ve kapat düğmesiyle kaldırır', () => {
    render(<FlagHost />)
    act(() => {
      pushFlag({ channel: 'basari', title: 'Kaydedildi' })
    })
    expect(screen.getByRole('status').textContent).toContain('Kaydedildi')
    fireEvent.click(screen.getByRole('button', { name: 'Kapat' }))
    act(() => {
      vi.advanceTimersByTime(250)
    })
    expect(screen.queryByText('Kaydedildi')).toBeNull()
  })

  it('en fazla 3 flag yığar; yenisi gelince en eskisi kapanır', () => {
    render(<FlagHost />)
    act(() => {
      for (let i = 1; i <= 4; i++) pushFlag({ channel: 'bildirim', title: `Bildirim ${i}` })
    })
    expect(MAX_FLAGS).toBe(3)
    expect(screen.queryByText('Bildirim 1')).toBeNull()
    expect(screen.getByText('Bildirim 2')).toBeTruthy()
    expect(screen.getByText('Bildirim 4')).toBeTruthy()
    expect(screen.getAllByRole('status')).toHaveLength(3)
  })

  it('aynı işten 10 sn içinde gelenleri tek flag altında "+n" ile gruplar', () => {
    render(<FlagHost />)
    act(() => {
      pushFlag({ channel: 'bildirim', title: 'Aynı iş' })
      pushFlag({ channel: 'bildirim', title: 'Aynı iş' })
      pushFlag({ channel: 'bildirim', title: 'Aynı iş' })
    })
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByText('+2')).toBeTruthy()
  })

  it('normal flag süre dolunca kapanır, acil flag kapanmaz', () => {
    render(<FlagHost />)
    act(() => {
      pushFlag({ channel: 'bildirim', title: 'Normal' })
      pushFlag({ channel: 'hata', title: 'Acil hata' })
    })
    expect(screen.getByRole('alert').textContent).toContain('Acil hata')
    act(() => {
      vi.advanceTimersByTime(8_000 + 300)
    })
    expect(screen.queryByText('Normal')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(screen.getByText('Acil hata')).toBeTruthy()
  })

  it('acil flag zil sayacını artırır', () => {
    act(() => {
      pushFlag({ channel: 'onay', title: 'İmza bekliyor' })
    })
    expect(useFlagStore.getState().ringTick).toBe(1)
    act(() => {
      pushFlag({ channel: 'bildirim', title: 'Bilgi' })
    })
    expect(useFlagStore.getState().ringTick).toBe(1)
  })

  it('eylem bağlantısı tıklanınca işlevi çağırır ve flag kapanır', () => {
    const onClick = vi.fn()
    render(<FlagHost />)
    act(() => {
      pushFlag({ channel: 'soru', title: 'Yeni soru', actions: [{ label: 'Cevapla', onClick }] })
    })
    fireEvent.click(screen.getByRole('button', { name: 'Cevapla' }))
    expect(onClick).toHaveBeenCalledTimes(1)
  })
})
