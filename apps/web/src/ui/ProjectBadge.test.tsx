import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../mocks/store'
import { LOGO_MAX_BYTES } from '../mocks/projects'
import { LogoUpload } from './LogoUpload'
import { ProjectBadge } from './ProjectBadge'

const PNG = 'data:image/png;base64,iVBORw0KGgo='

describe('ProjectBadge', () => {
  beforeEach(() => act(() => useStore.getState().resetMock()))

  it('logo yoksa renkli kod karesi', () => {
    const { container } = render(<ProjectBadge short="SR" color="#0C66E4" title="Atlas Stok" />)
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByRole('img', { name: 'Atlas Stok' }).textContent).toBe('SR')
  })

  it('logo verilirse görsel çizilir', () => {
    const { container } = render(<ProjectBadge short="SR" color="#0C66E4" logo={PNG} />)
    expect(container.querySelector('img')?.getAttribute('src')).toBe(PNG)
    expect(container.textContent).toBe('')
  })

  it('logo verilmezse projenin kayıtlı logosu store üzerinden gelir', () => {
    const { container } = render(<ProjectBadge short="SR" color="#0C66E4" />)
    expect(container.querySelector('img')).toBeNull()
    act(() => useStore.getState().updateProject('sr', { logo: PNG }))
    expect(container.querySelector('img')?.getAttribute('src')).toBe(PNG)
  })
})

describe('LogoUpload', () => {
  const file = (size: number, type: string) => new File([new Uint8Array(size)], 'logo', { type })
  const input = () => screen.getByLabelText('Logo dosyası') as HTMLInputElement

  it('512 KB üstü dosyayı reddeder', async () => {
    const onChange = vi.fn()
    render(<LogoUpload value={null} onChange={onChange} short="SR" color="#0C66E4" />)
    fireEvent.change(input(), { target: { files: [file(LOGO_MAX_BYTES + 1, 'image/png')] } })
    expect((await screen.findByRole('alert')).textContent).toMatch(/512 KB/)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('desteklenmeyen türü reddeder', async () => {
    const onChange = vi.fn()
    render(<LogoUpload value={null} onChange={onChange} short="SR" color="#0C66E4" />)
    fireEvent.change(input(), { target: { files: [file(100, 'image/gif')] } })
    expect((await screen.findByRole('alert')).textContent).toMatch(/PNG, SVG/)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('geçerli dosyayı dataURL olarak verir; kaldır null verir', async () => {
    const onChange = vi.fn()
    const { rerender } = render(<LogoUpload value={null} onChange={onChange} short="SR" color="#0C66E4" />)
    fireEvent.change(input(), { target: { files: [file(200, 'image/png')] } })
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    expect(String(onChange.mock.calls[0][0])).toMatch(/^data:image\/png/)
    rerender(<LogoUpload value={PNG} onChange={onChange} short="SR" color="#0C66E4" />)
    fireEvent.click(screen.getByRole('button', { name: /Kaldır/ }))
    expect(onChange).toHaveBeenLastCalledWith(null)
  })

  it('bırakılan dosya da işlenir', async () => {
    const onChange = vi.fn()
    render(<LogoUpload value={null} onChange={onChange} short="SR" color="#0C66E4" />)
    fireEvent.drop(screen.getByRole('group', { name: 'Logo' }), { dataTransfer: { files: [file(300, 'image/jpeg')] } })
    await waitFor(() => expect(onChange).toHaveBeenCalled())
  })
})
