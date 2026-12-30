import { readFileSync } from 'node:fs'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { useStore } from '../../mocks/store'
import { SpecDetailPage } from './SpecDetailPage'

const open = () =>
  render(
    <MemoryRouter initialEntries={['/specler/spec-0004']}>
      <Routes>
        <Route path="/specler/:id" element={<SpecDetailPage />} />
      </Routes>
    </MemoryRouter>,
  )

const styleRules = (list: CSSRuleList): CSSStyleRule[] =>
  Array.from(list).flatMap((r) => ('selectorText' in r ? [r as CSSStyleRule] : 'cssRules' in r ? styleRules((r as CSSGroupingRule).cssRules) : []))

describe('spec ekranı erişilebilirliği', () => {
  beforeEach(() => useStore.getState().resetMock())

  it('spec metni alanının adı var', async () => {
    open()
    const box = await screen.findByRole('textbox', { name: 'Spec metni içeriği' })
    expect(box.getAttribute('aria-readonly')).toBe('true')
    expect(box.getAttribute('contenteditable')).toBe('false')
  })

  it('rozet rengini specs.css ezmez', () => {
    open()
    const badges = Array.from(document.querySelectorAll('.pbadge'))
    expect(badges.length).toBeGreaterThan(0)
    const style = document.head.appendChild(document.createElement('style'))
    style.textContent = readFileSync('src/features/specs/specs.css', 'utf8')
    const colored = styleRules(style.sheet!.cssRules).filter((r) => r.style.getPropertyValue('color'))
    style.remove()
    expect(colored.length).toBeGreaterThan(0)
    expect(colored.filter((r) => badges.some((b) => b.matches(r.selectorText))).map((r) => r.selectorText)).toEqual([])
  })
})
