import { render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { AuthPanel } from './AuthPanel'
import { COPY } from './loginCopy'

const SOURCES = ['AuthPanel.tsx', '../../app/TabTabLineLogo.tsx', 'LoginIcons.tsx', 'loginPanelGeometry.ts'].map((f) => [f, readFileSync(new URL(f, import.meta.url), 'utf8')] as const)
const q = (c: HTMLElement, s: string) => c.querySelector(s)

describe('AuthPanel (spec-0017 AC-3, AC-9)', () => {
  it('panel aria-hidden değil; heading yok; tek [role=img] ve adı auth.panel.label', () => {
    const { container } = render(<AuthPanel />)
    const panel = q(container, '.auth-panel')!
    expect(panel.getAttribute('aria-hidden')).toBeNull()
    expect(panel.querySelectorAll('h1,h2,h3,h4,h5,h6,[role=heading]')).toHaveLength(0)
    const imgs = panel.querySelectorAll('[role=img]')
    expect(imgs).toHaveLength(1)
    expect(imgs[0]!.tagName.toLowerCase()).toBe('svg')
    expect(imgs[0]!.getAttribute('aria-label')).toBe(COPY.panelLabel)
    expect(screen.getByRole('img', { name: COPY.panelLabel })).toBe(imgs[0])
  })

  it('panelde etkileşimli öğe yok; görünür TabTab bir kez', () => {
    const { container } = render(<AuthPanel />)
    expect(container.querySelectorAll('a,button,input,[tabindex]')).toHaveLength(0)
    expect(screen.getAllByText('TabTab')).toHaveLength(1)
  })

  it('başlık ve paragraf <p>; başlık iki blok span, <br> yok', () => {
    const { container } = render(<AuthPanel />)
    const title = q(container, 'p.lp-title')!
    expect(title.querySelectorAll('span')).toHaveLength(2)
    expect(title.querySelector('br')).toBeNull()
    expect(title.textContent).toBe('Ajanlar çalışır.Kararı siz verirsiniz.')
    expect(q(container, 'p.lp-text')!.textContent).toBe('Soru, karar, spec ve iş tek zincirde ilerler. İmzasız spec\'in işi başlamaz.')
  })

  it('çizim: viewBox, dört durak, üç bağlayıcı pathLength=1, imleç rect', () => {
    const { container } = render(<AuthPanel />)
    const svg = q(container, 'svg.lp-draw')!
    expect(svg.getAttribute('viewBox')).toBe('0 0 480 296')
    expect([...svg.querySelectorAll('text.lp-num')].map((t) => t.textContent)).toEqual(['01', '02', '03', '04'])
    expect([...svg.querySelectorAll('text.lp-t')].map((t) => t.textContent)).toEqual(['Soru', 'Karar', 'Spec', 'İş'])
    expect(svg.querySelectorAll('path[pathLength="1"]')).toHaveLength(4)
    const caret = svg.querySelector('rect.lp-caret')!
    expect(['411', '249', '2', '18']).toEqual([caret.getAttribute('x'), caret.getAttribute('y'), caret.getAttribute('width'), caret.getAttribute('height')])
  })

  it('kaynaklarda yasaklı yapı ve sabit renk yok', () => {
    const forbidden = [/style=/i, /<style/i, /<script/i, /<animate/i, /<set\s/i, /<foreignObject/i, /<use[\s/>]/i, /\bon[A-Z]\w*=/, /dangerouslySetInnerHTML/, /href=/, /#[0-9a-f]{3,8}\b/i, /rgba?\(/i]
    for (const [f, src] of SOURCES) for (const re of forbidden) expect(src, `${f} ${re}`).not.toMatch(re)
  })
})
