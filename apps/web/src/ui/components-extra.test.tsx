import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Combobox } from './Combobox'
import { DateRange } from './DateRange'
import { isoDay, presetRange } from './DateRange.lib'
import { FileInput } from './FileInput'
import { formatBytes } from './FileInput.lib'
import { ErrorState, LoadingState } from './States'
import { ToggleChip } from './ToggleChip'

describe('ToggleChip', () => {
  it('aria-pressed taşır ve basınca tersini bildirir', () => {
    const on = vi.fn()
    render(<ToggleChip pressed={false} onPressedChange={on}>Acil</ToggleChip>)
    const b = screen.getByRole('button', { name: 'Acil' })
    expect(b.getAttribute('aria-pressed')).toBe('false')
    expect(b.getAttribute('type')).toBe('button')
    fireEvent.click(b)
    expect(on).toHaveBeenCalledWith(true)
  })
  it('seçiliyken .on sınıfı', () => {
    render(<ToggleChip pressed>Açık</ToggleChip>)
    expect(screen.getByRole('button', { name: 'Açık' }).className).toContain('on')
  })
})

describe('FileInput', () => {
  const file = (name: string, size = 3) => new File(['x'.repeat(size)], name)
  function Host(p: { accept?: string; maxBytes?: number }) {
    const [f, setF] = useState<File | null>(null)
    return <FileInput label="Paket" value={f} onChange={setF} {...p} />
  }
  it('seçilen dosyanın adı ve boyutu görünür, kaldırılabilir', () => {
    render(<Host />)
    fireEvent.change(screen.getByLabelText('Paket'), { target: { files: [file('a.tabtab', 2048)] } })
    expect(screen.getByText('a.tabtab')).toBeTruthy()
    expect(screen.getByText('2.0 KB')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'a.tabtab dosyasını kaldır' }))
    expect(screen.queryByText('a.tabtab')).toBeNull()
  })
  it('sürükle-bırak dosyayı alır', () => {
    render(<Host />)
    const zone = screen.getByRole('button', { name: 'Dosya seç' }).closest('.fdrop') as HTMLElement
    fireEvent.drop(zone, { dataTransfer: { files: [file('d.tabtab')] } })
    expect(screen.getByText('d.tabtab')).toBeTruthy()
  })
  it('uzantı ve boyut hatası uyarır, dosyayı almaz', () => {
    render(<Host accept=".tabtab" maxBytes={10} />)
    const input = screen.getByLabelText('Paket')
    fireEvent.change(input, { target: { files: [file('x.zip')] } })
    expect(screen.getByRole('alert').textContent).toContain('desteklenmeyen')
    fireEvent.change(input, { target: { files: [file('b.tabtab', 50)] } })
    expect(screen.getByRole('alert').textContent).toContain('çok büyük')
    expect(screen.queryByText('b.tabtab')).toBeNull()
  })
  it('biçimler', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
  })
})

describe('Combobox', () => {
  const options = [
    { value: 'a', label: 'Istanbul' },
    { value: 'b', label: 'Ankara' },
    { value: 'c', label: 'İzmir' },
  ]
  function Host({ onPick }: { onPick?: (v: string) => void }) {
    const [v, setV] = useState('a')
    return <Combobox label="Şehir" value={v} options={options} onChange={(x) => { setV(x); onPick?.(x) }} />
  }
  it('aranır, ok + Enter ile seçer', () => {
    const pick = vi.fn()
    render(<Host onPick={pick} />)
    const box = screen.getByRole('combobox', { name: 'Şehir' })
    expect((box as HTMLInputElement).value).toBe('Istanbul')
    fireEvent.focus(box)
    expect(box.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getAllByRole('option')).toHaveLength(3)
    fireEvent.change(box, { target: { value: 'ank' } })
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Ankara'])
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(pick).toHaveBeenCalledWith('b')
    expect((box as HTMLInputElement).value).toBe('Ankara')
    expect(box.getAttribute('aria-expanded')).toBe('false')
  })
  it('aria-activedescendant ok tuşlarıyla ilerler, Esc kapatır', () => {
    render(<Host />)
    const box = screen.getByRole('combobox')
    fireEvent.focus(box)
    const first = box.getAttribute('aria-activedescendant')
    expect(first).toBeTruthy()
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    const second = box.getAttribute('aria-activedescendant')
    expect(second).not.toBe(first)
    expect(document.getElementById(second!)?.getAttribute('role')).toBe('option')
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(box.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('listbox')).toBeNull()
  })
  it('fare ile seçer; eşleşme yoksa bildirir', () => {
    const pick = vi.fn()
    render(<Host onPick={pick} />)
    const box = screen.getByRole('combobox')
    fireEvent.focus(box)
    fireEvent.click(screen.getByRole('option', { name: 'İzmir' }))
    expect(pick).toHaveBeenCalledWith('c')
    fireEvent.focus(box)
    fireEvent.change(box, { target: { value: 'zzz' } })
    expect(screen.getByText('Eşleşme yok')).toBeTruthy()
  })
  it('emptyLabel boş değerli seçenek ekler', () => {
    const on = vi.fn()
    render(<Combobox label="Proje" value="a" options={options} emptyLabel="Tüm projeler" onChange={on} />)
    fireEvent.focus(screen.getByRole('combobox'))
    fireEvent.click(screen.getByRole('option', { name: 'Tüm projeler' }))
    expect(on).toHaveBeenCalledWith('')
  })
})

describe('DateRange', () => {
  const today = new Date(2026, 10, 28)
  it('hazır aralık bugünü sonuna koyar', () => {
    expect(presetRange(7, today)).toEqual({ from: '2026-11-22', to: '2026-11-28' })
    expect(isoDay(today)).toBe('2026-11-28')
  })
  it('çip aralığı yazar, seçiliyken tekrar basınca temizler', () => {
    const on = vi.fn()
    const { rerender } = render(<DateRange from="" to="" today={today} onChange={on} />)
    fireEvent.click(screen.getByRole('button', { name: 'Son 30 gün' }))
    expect(on).toHaveBeenLastCalledWith({ from: '2026-10-30', to: '2026-11-28' })
    rerender(<DateRange from="2026-10-30" to="2026-11-28" today={today} onChange={on} />)
    const chip = screen.getByRole('button', { name: 'Son 30 gün' })
    expect(chip.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(chip)
    expect(on).toHaveBeenLastCalledWith({ from: '', to: '' })
  })
  it('tarih alanları aralığı sınırlar', () => {
    const on = vi.fn()
    render(<DateRange from="2026-11-01" to="2026-11-10" onChange={on} />)
    expect(screen.getByLabelText('Başlangıç').getAttribute('max')).toBe('2026-11-10')
    expect(screen.getByLabelText('Bitiş').getAttribute('min')).toBe('2026-11-01')
    fireEvent.change(screen.getByLabelText('Bitiş'), { target: { value: '2026-11-20' } })
    expect(on).toHaveBeenCalledWith({ from: '2026-11-01', to: '2026-11-20' })
  })
})

describe('States', () => {
  it('ErrorState yeniden dene düğmesi', () => {
    const retry = vi.fn()
    render(<ErrorState description="Bağlantı kurulamadı." onRetry={retry} />)
    expect(screen.getByRole('alert').textContent).toContain('Bağlantı kurulamadı.')
    fireEvent.click(screen.getByRole('button', { name: 'Yeniden dene' }))
    expect(retry).toHaveBeenCalled()
  })
  it('LoadingState erişilebilir durum bildirir', () => {
    render(<LoadingState />)
    expect(screen.getByRole('status', { name: 'Yükleniyor' })).toBeTruthy()
  })
})
