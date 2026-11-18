import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { Textarea } from './Form'

function Field({ ghost, onAccept }: { ghost: string | null; onAccept?: (t: string) => void }) {
  const [v, setV] = useState('')
  return <Textarea label="Yorum" value={v} onChange={(e) => setV(e.target.value)} ghost={ghost} onAcceptGhost={(t) => { setV(t); onAccept?.(t) }} />
}
const box = () => screen.getByLabelText('Yorum') as HTMLTextAreaElement

describe('hayalet öneri (Tab)', () => {
  it('soluk öneri, ipucu ve canlı duyuru görünür; Tab kabul eder', () => {
    const onAccept = vi.fn()
    render(<Field ghost="Basit ve hızlı" onAccept={onAccept} />)
    expect(box().placeholder).toBe('Basit ve hızlı')
    expect(screen.getByText('⇥ öneriyi kabul et')).toBeTruthy()
    expect(screen.getByText('Öneri: Basit ve hızlı. Kabul için Tab')).toBeTruthy()
    expect(fireEvent.keyDown(box(), { key: 'Tab' })).toBe(false) // preventDefault
    expect(onAccept).toHaveBeenCalledWith('Basit ve hızlı')
    expect(box().value).toBe('Basit ve hızlı')
    expect(screen.queryByText('⇥ öneriyi kabul et')).toBeNull()
  })

  it('yazmak öneriyi kapatır; Esc de kapatır', () => {
    const { unmount } = render(<Field ghost="Öneri" />)
    fireEvent.change(box(), { target: { value: 'a' } })
    expect(screen.queryByText('⇥ öneriyi kabul et')).toBeNull()
    expect(fireEvent.keyDown(box(), { key: 'Tab' })).toBe(true)
    unmount()
    render(<Field ghost="Öneri" />)
    fireEvent.keyDown(box(), { key: 'Escape' })
    expect(box().placeholder).toBe('')
    expect(screen.queryByText('⇥ öneriyi kabul et')).toBeNull()
  })

  it('öneri yokken ya da Shift+Tab ile olağan odak gezintisi bozulmaz', () => {
    const onAccept = vi.fn()
    const { unmount } = render(<Field ghost={null} onAccept={onAccept} />)
    expect(fireEvent.keyDown(box(), { key: 'Tab' })).toBe(true)
    unmount()
    render(<Field ghost="Öneri" onAccept={onAccept} />)
    expect(fireEvent.keyDown(box(), { key: 'Tab', shiftKey: true })).toBe(true)
    expect(onAccept).not.toHaveBeenCalled()
  })
})
