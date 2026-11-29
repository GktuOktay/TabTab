import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { act } from 'react'
import { Tour, type TourStep } from './Tour'
import { StarterTour } from '../features/tour/StarterTour'
import { PageGuideButton } from '../features/tour/PageGuideButton'
import { PAGE_GUIDE } from '../features/tour/pageGuide'
import { STARTER_STEPS } from '../features/tour/steps'
import { useTour } from '../features/tour/tourStore'
import { usePreferences } from '../app/preferences'

const STEPS: TourStep[] = [
  { id: 'a', title: 'Bir', body: 'Birinci adım' },
  { id: 'b', target: '#hedef', title: 'İki', body: 'İkinci adım', does: 'Bir şey yap' },
  { id: 'c', target: '#yok', title: 'Üç', body: 'Üçüncü adım' },
]

describe('Tour', () => {
  it('ileri/geri gezinir, son adımda Başla yazar ve finish bildirir', () => {
    const onClose = vi.fn()
    render(<Tour steps={STEPS} open onClose={onClose} />)
    const dlg = screen.getByRole('dialog')
    expect(dlg.getAttribute('aria-modal')).toBe('true')
    expect(screen.getByRole('dialog', { name: 'Bir' })).toBe(dlg)
    expect(screen.getByText('Birinci adım')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Geri' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'İleri' }))
    expect(screen.getByText('İkinci adım')).toBeTruthy()
    expect(screen.getByText(/Bir şey yap/)).toBeTruthy()
    fireEvent.keyDown(document, { key: 'ArrowRight' })
    expect(screen.getByText('Üçüncü adım')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'ArrowLeft' })
    expect(screen.getByText('İkinci adım')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'ArrowRight' })
    fireEvent.click(screen.getByRole('button', { name: 'Başla' }))
    expect(onClose).toHaveBeenCalledWith('finish')
  })

  it('Esc ve Atla skip bildirir', () => {
    const onClose = vi.fn()
    render(<Tour steps={STEPS} open onClose={onClose} />)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenLastCalledWith('skip')
    fireEvent.click(screen.getByRole('button', { name: 'Atla' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('hedef yokken kart ortada, delik yok; hedef varken delik açık', () => {
    document.body.insertAdjacentHTML('beforeend', '<div id="hedef">h</div>')
    render(<Tour steps={STEPS} open onClose={() => {}} />)
    expect(document.querySelector('.tour-pop')!.classList.contains("mid")).toBe(true)
    expect(document.querySelector('.tour-hole')!.classList.contains('on')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'İleri' }))
    expect(document.querySelector('.tour-hole')!.classList.contains("on")).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'İleri' }))
    expect(document.querySelector('.tour-hole')!.classList.contains('on')).toBe(false)
    expect(document.querySelector('.tour-pop')!.classList.contains("mid")).toBe(true)
    document.getElementById('hedef')?.remove()
  })

  it('kapalıyken hiçbir şey çizmez', () => {
    render(<Tour steps={STEPS} open={false} onClose={() => {}} />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('StarterTour', () => {
  it('test ortamında kendiliğinden açılmaz; atlayınca görüldü kaydedilir', () => {
    act(() => usePreferences.getState().setStarterTourSeen(false))
    render(<StarterTour />)
    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => useTour.getState().start())
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Atla' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(usePreferences.getState().starterTourSeen).toBe(true)
    expect(localStorage.getItem('tabtab-baslangic-turu')).toBe('1')
  })

  it('adım sayısı 9u geçmez ve gruplar sayfa listesi taşır', () => {
    expect(STARTER_STEPS.length).toBeLessThanOrEqual(9)
    expect(STARTER_STEPS.find((s) => s.id === 'bilgi')?.list).toHaveLength(6)
  })
})

describe('PageGuideButton', () => {
  it('"?" tek kaynaktan sayfa amacını gösterir', () => {
    render(<PageGuideButton id="sorular" />)
    fireEvent.click(screen.getByRole('button', { name: 'Sorular sayfası ne işe yarar?' }))
    expect(screen.getByText(PAGE_GUIDE.sorular.purpose)).toBeTruthy()
  })
})
