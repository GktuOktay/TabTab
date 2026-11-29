import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { TimeField, TimeRange } from './TimeField'
import { rangeHint } from './TimeField.lib'

function Host({ initial = '09:30' }: { initial?: string }) {
  const [v, setV] = useState(initial)
  return (
    <>
      <TimeField name="Başlangıç" value={v} onChange={setV} />
      <output data-testid="val">{v}</output>
    </>
  )
}
const val = () => screen.getByTestId('val').textContent
const hour = () => screen.getByLabelText('Başlangıç, saat') as HTMLInputElement
const min = () => screen.getByLabelText('Başlangıç, dakika') as HTMLInputElement
const type = (el: HTMLElement, digits: string) => {
  for (const d of digits) fireEvent.change(el, { target: { value: (el as HTMLInputElement).value + d } })
}

describe('TimeField', () => {
  it('SS : DD segmentlerini gösterir ve Türkçe adlandırır', () => {
    render(<Host />)
    expect(hour().value).toBe('09')
    expect(min().value).toBe('30')
    expect(hour().getAttribute('role')).toBe('spinbutton')
    expect(screen.getByRole('button', { name: 'Başlangıç: saat seçiciyi aç' })).toBeTruthy()
  })

  it('↑↓ saati ve dakikayı değiştirir, uçlarda sarar', () => {
    render(<Host initial="23:59" />)
    fireEvent.keyDown(hour(), { key: 'ArrowUp' })
    expect(val()).toBe('00:59')
    fireEvent.keyDown(min(), { key: 'ArrowUp' })
    expect(val()).toBe('00:00')
    fireEvent.keyDown(min(), { key: 'ArrowDown' })
    expect(val()).toBe('00:59')
    fireEvent.keyDown(hour(), { key: 'ArrowDown' })
    expect(val()).toBe('23:59')
  })

  it('←→ segmentler arasında geçer', () => {
    render(<Host />)
    hour().focus()
    fireEvent.keyDown(hour(), { key: 'ArrowRight' })
    expect(document.activeElement).toBe(min())
    fireEvent.keyDown(min(), { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(hour())
  })

  it('rakam yazımı: iki hane tamamlar ve dakikaya geçer; büyük rakam tek basışta tamamlar', () => {
    render(<Host initial="00:00" />)
    hour().focus()
    type(hour(), '17')
    expect(val()).toBe('17:00')
    expect(document.activeElement).toBe(min())
    type(min(), '45')
    expect(val()).toBe('17:45')
    type(hour(), '8')
    expect(val()).toBe('08:45')
    expect(document.activeElement).toBe(min())
    type(min(), '7')
    expect(val()).toBe('08:07')
  })

  it('geçersiz ikinci rakam yeni girişi başlatır (ör. 2 sonra 9 → 09)', () => {
    render(<Host initial="00:00" />)
    type(hour(), '29')
    expect(val()).toBe('09:00')
  })

  it('Backspace segmenti 00 yapar', () => {
    render(<Host />)
    fireEvent.keyDown(min(), { key: 'Backspace' })
    expect(val()).toBe('09:00')
  })

  it('saat simgesi ızgara açar; saat ve dakika seçilir, dakikada kapanır', () => {
    render(<Host initial="10:00" />)
    fireEvent.click(screen.getByRole('button', { name: 'Başlangıç: saat seçiciyi aç' }))
    expect(screen.getByRole('dialog', { name: 'Başlangıç, saat seçici' })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /^Saat \d\d$/ })).toHaveLength(24)
    expect(screen.getAllByRole('button', { name: /^Dakika \d\d$/ })).toHaveLength(12)
    fireEvent.click(screen.getByRole('button', { name: 'Saat 22' }))
    expect(val()).toBe('22:00')
    fireEvent.click(screen.getByRole('button', { name: 'Dakika 35' }))
    expect(val()).toBe('22:35')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('devre dışıyken segmentler ve düğme kilitlidir', () => {
    render(<TimeField name="X" value="08:00" onChange={() => {}} disabled />)
    expect((screen.getByLabelText('X, saat') as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: /saat seçiciyi aç/ }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('TimeRange', () => {
  function R({ s, e }: { s: string; e: string }) {
    const [a, setA] = useState(s)
    const [b, setB] = useState(e)
    return <TimeRange label="Sessiz saatler" start={a} end={b} onStartChange={setA} onEndChange={setB} />
  }

  it('gece yarısını geçince ipucu gösterir', () => {
    render(<R s="23:00" e="07:00" />)
    expect(screen.getByRole('status').textContent).toBe("ertesi gün 07:00'a kadar")
  })

  it('aynı gün aralığında ipucu yoktur ve düzenleyince güncellenir', () => {
    render(<R s="09:00" e="17:00" />)
    expect(screen.queryByRole('status')).toBeNull()
    fireEvent.keyDown(screen.getByLabelText('Sessiz saatler bitişi, saat'), { key: 'ArrowDown', repeat: false })
    fireEvent.keyDown(screen.getByLabelText('Sessiz saatler başlangıcı, saat'), { key: 'ArrowUp' })
    expect(screen.queryByRole('status')).toBeNull() // 10:00 – 16:00
    for (let i = 0; i < 7; i++) fireEvent.keyDown(screen.getByLabelText('Sessiz saatler bitişi, saat'), { key: 'ArrowDown' })
    expect(screen.getByRole('status').textContent).toBe("ertesi gün 09:00'a kadar")
  })

  it('rangeHint boş/eşit değerde null', () => {
    expect(rangeHint('', '07:00')).toBeNull()
    expect(rangeHint('07:00', '07:00')).toBeNull()
    expect(rangeHint('22:30', '06:15')).toBe("ertesi gün 06:15'a kadar")
  })
})
