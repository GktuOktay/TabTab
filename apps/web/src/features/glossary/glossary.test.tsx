import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { useStore } from '../../mocks/store'
import { MarkdownView } from '../b3/MarkdownView'
import type { GlossaryTermT } from './glossaryApi'
import { buildMatcher, highlightText } from './glossaryMatch'

const term = (over: Partial<GlossaryTermT> = {}): GlossaryTermT => ({
  id: 'gl-1',
  projectId: 'p-1',
  term: 'Pano',
  definition: 'Sizi bekleyenlerin özeti',
  aliases: ['Dashboard'],
  links: [],
  createdBy: 'ceo',
  createdAt: '2026-11-18T10:00:00.000Z',
  updatedAt: '2026-11-18T10:00:00.000Z',
  ...over,
})

beforeEach(() => useStore.getState().resetMock())

describe('terim vurgulama (F-85)', () => {
  it('sözcük sınırı, takma ad ve Türkçe büyük/küçük harf', () => {
    const m = buildMatcher([term()])!
    const parts = highlightText('Pano açık, dashboard da, Panolar değil. PANO!', m)
    const marked = parts.filter((p) => typeof p !== 'string').length
    expect(marked).toBe(3) // Pano, dashboard, PANO; "Panolar" eşleşmez
    expect(buildMatcher([])).toBeNull()
  })

  it('belgede düz metin vurgulanır; kod bloğu ve bağlantı vurgulanmaz; tanım HTML yorumlanmaz', () => {
    const t = term({ definition: '<img src=x onerror=alert(1)> tanım' })
    render(
      <MemoryRouter>
        <MarkdownView md={'Pano burada.\n\n`Pano` kodda.\n\n[Pano](/belgeler/x)'} glossary={[t]} testId="md" />
      </MemoryRouter>,
    )
    const md = screen.getByTestId('md')
    const marks = md.querySelectorAll('abbr.gl-term')
    expect(marks).toHaveLength(1)
    expect(marks[0]!.getAttribute('title')).toBe('Pano: <img src=x onerror=alert(1)> tanım')
    expect(md.querySelector('img')).toBeNull()
    expect(within(md).getByText('Pano', { selector: 'code' })).toBeTruthy()
  })
})
