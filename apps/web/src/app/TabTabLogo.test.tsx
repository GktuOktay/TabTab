import { render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TabTabLogo } from './TabTabLogo'

describe('TabTabLogo (spec-0015 AC-11)', () => {
  it('işaret + görünür TabTab yazısı; ad bir kez, işaret aria-hidden', () => {
    const { container } = render(<TabTabLogo />)
    expect(screen.getAllByText('TabTab')).toHaveLength(1)
    expect(container.querySelector('span.logo-lockup > svg.logo-mark')!.getAttribute('aria-hidden')).toBe('true')
    expect(container.querySelector('span.logo-lockup > span.logo-word')!.textContent).toBe('TabTab')
  })

  it('children yazıdan sonra gelir; wordClassName yazıya uygulanır; size iletilir', () => {
    const { container } = render(<TabTabLogo size={28} wordClassName="hide-m"><span className="subtle">Kurulum</span></TabTabLogo>)
    const kids = [...container.querySelector('.logo-lockup')!.children].map((c) => c.getAttribute('class'))
    expect(kids[1]).toBe('logo-word hide-m')
    expect(kids[2]).toBe('subtle')
    expect(container.querySelector('svg')!.getAttribute('width')).toBe('28')
    expect(screen.getByText('Kurulum')).toBeTruthy()
  })

  it('animate ve busy işarete geçer; showWord=false yazıyı kaldırır', () => {
    const { container } = render(<TabTabLogo animate busy showWord={false} />)
    const c = container.querySelector('svg')!.getAttribute('class')!
    expect(c).toContain('lm-in')
    expect(c).toContain('lm-busy')
    expect(screen.queryByText('TabTab')).toBeNull()
  })

  it('varsayılanda animate/busy yok', () => {
    const { container } = render(<TabTabLogo />)
    const c = container.querySelector('svg')!.getAttribute('class')!
    expect(c).not.toContain('lm-in')
    expect(c).not.toContain('lm-busy')
  })

  it('çağrı yerleri TabTabMark içe aktarmaz, TabTabLogo kullanır; eski işaret kuralları kalkmış', () => {
    for (const f of ['src/app/Topbar.tsx', 'src/features/auth/AuthLayout.tsx', 'src/features/setup/Shell.tsx']) {
      const src = readFileSync(f, 'utf8')
      expect(src, f).not.toMatch(/TabTabMark/)
      expect(src, f).toMatch(/TabTabLogo/)
    }
    expect(readFileSync('src/app/app.css', 'utf8')).not.toMatch(/\.logo \.tile/)
    expect(readFileSync('src/features/auth/auth.css', 'utf8')).not.toMatch(/\.auth-brand/)
    expect(readFileSync('src/features/setup/setup.css', 'utf8')).not.toMatch(/\.sw-brand/)
  })
})
