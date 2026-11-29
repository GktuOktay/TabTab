import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { motionOff, useCountUp } from './motion'

function Num({ n }: { n: number }) {
  return <span>{useCountUp(n)}</span>
}

describe('hareket yardımcıları', () => {
  it('matchMedia olmayan ortamda hareket kapalı sayılır; sayı hemen hedefe gelir', () => {
    expect(motionOff()).toBe(true)
    const { rerender } = render(<Num n={12} />)
    expect(screen.getByText('12')).toBeTruthy()
    rerender(<Num n={5} />)
    expect(screen.getByText('5')).toBeTruthy()
  })

  it('data-motion=full ve matchMedia varken hareket açık', () => {
    const orig = window.matchMedia
    window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia
    document.documentElement.setAttribute('data-motion', 'full')
    expect(motionOff()).toBe(false)
    document.documentElement.setAttribute('data-motion', 'reduced')
    expect(motionOff()).toBe(true)
    document.documentElement.removeAttribute('data-motion')
    window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia
    expect(motionOff()).toBe(true)
    window.matchMedia = orig
  })
})
