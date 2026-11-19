import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { useStore } from '../../mocks/store'
import { MarkdownView } from '../b3/MarkdownView'
import { GlossaryPage } from './GlossaryPage'
import { createMockGlossaryApi, type GlossaryTermT } from './glossaryApi'
import { buildMatcher, highlightText } from './glossaryLib'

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

describe('sözlük sayfası', () => {
  it('terim ekler, arar, düzenler ve siler (mock)', async () => {
    const api = createMockGlossaryApi()
    render(
      <MemoryRouter>
        <GlossaryPage api={api} />
      </MemoryRouter>,
    )
    fireEvent.change(await screen.findByLabelText('Terim'), { target: { value: 'Runner' } })
    fireEvent.change(screen.getByLabelText('Tanım'), { target: { value: 'İş çalıştırıcı' } })
    fireEvent.change(screen.getByLabelText('Takma adlar'), { target: { value: 'Koşucu, Agent runner' } })
    fireEvent.click(screen.getByRole('button', { name: 'Terim ekle' }))
    const li = await screen.findByRole('listitem', { name: 'Runner' })
    expect(within(li).getByText('İş çalıştırıcı')).toBeTruthy()
    expect(within(li).getByText('(Koşucu, Agent runner)')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Sözlükte ara'), { target: { value: 'yok böyle' } })
    expect(await screen.findByText('Eşleşen terim yok')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Sözlükte ara'), { target: { value: 'koşucu' } })
    await screen.findByRole('listitem', { name: 'Runner' })

    fireEvent.click(screen.getByRole('button', { name: 'Düzenle' }))
    fireEvent.change(screen.getByLabelText('Tanım'), { target: { value: 'Yeni tanım' } })
    fireEvent.click(screen.getByRole('button', { name: 'Güncelle' }))
    await screen.findByText('Yeni tanım')

    fireEvent.click(screen.getByRole('button', { name: 'Sil' }))
    await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Runner' })).toBeNull())
  })
})
