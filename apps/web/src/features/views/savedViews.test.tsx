import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { repo } from '../../repo'
import { SavedViewsMenu } from './SavedViewsMenu'

// WP-15: "Görünümü kaydet" adres çubuğundaki query'yi kaydeder; kayıtlı görünüm aynı listeye bu query ile döner.
function Probe() {
  const loc = useLocation()
  return <output data-testid="loc">{`${loc.pathname}${loc.search}`}</output>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              <SavedViewsMenu list="sorular" />
              <Probe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  )
}

afterEach(async () => {
  // Mock deposu modül düzeyinde paylaşılır: her testten sonra temizlenir.
  const all = await repo.views.list()
  if (all.ok) for (const v of all.data) await repo.views.remove(v.id)
})

describe('kayıtlı görünümler (sunucu deposu, mock)', () => {
  it('görünümü kaydeder ve sonra aynı query ile listeye döner', async () => {
    const first = renderAt('/sorular?status=open&sort=-updated')
    fireEvent.click(screen.getByRole('button', { name: 'Görünümü kaydet' }))
    fireEvent.change(screen.getByLabelText('Görünüm adı'), { target: { value: '  Cevap bekleyenler  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Kayıtlı görünümler (1)' })).toBeTruthy())
    first.unmount()

    renderAt('/sorular')
    expect(screen.getByTestId('loc').textContent).toBe('/sorular')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Kayıtlı görünümler (1)' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Kayıtlı görünümler (1)' }))
    const list = screen.getByRole('list', { name: 'Kayıtlı görünümler' })
    fireEvent.click(within(list).getByRole('button', { name: 'Cevap bekleyenler' }))
    expect(screen.getByTestId('loc').textContent).toBe('/sorular?status=open&sort=-updated')
  })

  it('kayıtlı görünüm silinir; boş ad kaydetmez', async () => {
    renderAt('/sorular?status=open')
    fireEvent.click(screen.getByRole('button', { name: 'Görünümü kaydet' }))
    const save = screen.getByRole('button', { name: 'Kaydet' })
    expect((save as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Görünüm adı'), { target: { value: 'Geçici' } })
    fireEvent.click(save)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Kayıtlı görünümler (1)' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Kayıtlı görünümler (1)' }))
    fireEvent.click(screen.getByRole('button', { name: 'Geçici görünümünü sil' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Kayıtlı görünümler (0)' })).toBeTruthy())
  })
})
