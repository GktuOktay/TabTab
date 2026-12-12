import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { TabTabLineLogo } from './TabTabLineLogo'

describe('TabTabLineLogo (spec-0017 §4)', () => {
  it('işaret aria-hidden 24x24, iki ok yolu; yazı TabTab bir kez; .logo-mark yok', () => {
    const { container } = render(<TabTabLineLogo />)
    const svg = container.querySelector('.ll-lockup > svg.ll-mark')!
    expect(svg.getAttribute('aria-hidden')).toBe('true')
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24')
    expect(svg.querySelectorAll('path.ll-a1, path.ll-a2')).toHaveLength(2)
    expect(screen.getAllByText('TabTab')).toHaveLength(1)
    expect(container.querySelector('.ll-word')!.textContent).toBe('TabTab')
    expect(container.querySelector('.logo-mark')).toBeNull()
  })

  it('className kök öğeye eklenir', () => {
    const { container } = render(<TabTabLineLogo className="auth-side-logo" />)
    expect(container.querySelector('.ll-lockup.auth-side-logo')).not.toBeNull()
  })
})
