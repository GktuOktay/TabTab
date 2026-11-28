import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { Burndown, HeatMatrix, LineChart, MiniDonut, ProgressRing, Sparkline, StackedBar, StatTile } from '.'
import { dailyCounts } from '../../features/dashboard/panoCharts'

describe('grafik bileşenleri', () => {
  it('ProgressRing: role=img, özet etiket, değer sınırlanır', () => {
    render(<ProgressRing value={140} label="Faz 1 ilerleme" />)
    const el = screen.getByRole('img', { name: 'Faz 1 ilerleme: %100' })
    expect(el.querySelector('.cht-arc')).toBeTruthy()
    expect(el.textContent).toBe('%100')
  })

  it('ProgressRing: 0 değerde ark çizilmez, metin gizlenebilir', () => {
    render(<ProgressRing value={0} text={false} />)
    const el = screen.getByRole('img', { name: 'İlerleme: %0' })
    expect(el.querySelector('.cht-arc')).toBeNull()
    expect(el.textContent).toBe('')
  })

  it('Sparkline: özet etiket; <2 nokta "veri yok"; decorative gizlenir', () => {
    const { rerender, container } = render(<Sparkline values={[1, 4, 2, 8]} label="Etkinlik" />)
    expect(screen.getByRole('img', { name: 'Etkinlik: 4 nokta, en düşük 1, en yüksek 8, son 8' })).toBeTruthy()
    rerender(<Sparkline values={[3]} label="Etkinlik" />)
    expect(screen.getByRole('img', { name: 'Etkinlik: veri yok' })).toBeTruthy()
    rerender(<Sparkline values={[1, 2]} decorative />)
    expect(screen.queryByRole('img')).toBeNull()
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
  })

  it('StackedBar: sıfır dilimler atılır, özet toplamı içerir, legend sayıları gösterir', () => {
    render(<StackedBar label="Teslimler" segments={[{ label: 'Bitti', value: 3, tone: 'success' }, { label: 'Boş', value: 0 }, { label: 'Hata', value: 1, tone: 'danger' }]} />)
    expect(screen.getByRole('img', { name: 'Teslimler: Bitti 3, Hata 1 (toplam 4)' })).toBeTruthy()
    expect(screen.queryByText('Boş')).toBeNull()
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  it('StackedBar: veri yoksa nazik boş durum', () => {
    render(<StackedBar label="Teslimler" segments={[{ label: 'Bitti', value: 0 }]} empty="Teslim yok." />)
    expect(screen.getByText('Teslim yok.')).toBeTruthy()
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('MiniDonut: özet ve merkez toplam; dilim üzerine gelince değer değişir', () => {
    const { container } = render(<MiniDonut label="CI" segments={[{ label: 'Geçti', value: 3, tone: 'success' }, { label: 'Kaldı', value: 1, tone: 'danger' }]} />)
    const svg = screen.getByRole('img', { name: 'CI: Geçti 3, Kaldı 1 (toplam 4)' })
    expect(svg.textContent).toContain('4')
    fireEvent.pointerEnter(container.querySelectorAll('.cht-arc')[1]!)
    expect(svg.textContent).toContain('Kaldı')
    fireEvent.pointerLeave(svg)
    expect(svg.textContent).toContain('toplam')
  })

  it('LineChart / Burndown: özet son değerleri ve aralığı söyler; veri yoksa boş durum', () => {
    render(<Burndown total={10} remaining={[10, 8, 7, null]} labels={['1 Kas', '2 Kas', '3 Kas', '4 Kas']} />)
    const svg = screen.getByRole('img', { name: /Burndown: İdeal son değer 0, Kalan son değer 7; 1 Kas ile 4 Kas arası/ })
    fireEvent.keyDown(svg, { key: 'ArrowRight' })
    expect(screen.getByText('1 Kas', { selector: '.cht-tip-h' })).toBeTruthy()
    fireEvent.keyDown(svg, { key: 'Escape' })
    expect(document.querySelector('.cht-tip')).toBeNull()
  })

  it('LineChart: tek nokta ya da boş veri çizilmez', () => {
    render(<LineChart label="x" labels={['a']} series={[{ name: 's', values: [1] }]} />)
    expect(screen.getByText('Çizilecek veri yok.')).toBeTruthy()
  })

  it('HeatMatrix: seviye sayıları etikette; hücre sayısı çizilir', () => {
    const { container } = render(<HeatMatrix items={[{ probability: 5, impact: 5 }, { probability: 5, impact: 5 }, { probability: 2, impact: 2 }, { probability: 3, impact: 3 }]} />)
    expect(screen.getByRole('img', { name: 'Risk matrisi: 4 risk; yüksek 2, orta 1, düşük 1' })).toBeTruthy()
    expect(container.querySelectorAll('.cht-hn')).toHaveLength(3)
    expect(container.querySelector('.cht-hc.h.on')).toBeTruthy()
  })

  it('StatTile: sayı gösterir (hareket yokken hemen), bağlantı ve değişim', () => {
    render(
      <MemoryRouter>
        <StatTile label="Açık sorular" value={7} to="/sorular" delta={-2} goodWhen="down" hint="son 7 gün" series={[1, 2, 3]} />
      </MemoryRouter>,
    )
    const link = screen.getByRole('link', { name: /Açık sorular/ })
    expect(link.getAttribute('href')).toBe('/sorular')
    expect(link.querySelector('.kpi-n')?.textContent).toBe('7')
    expect(link.querySelector('.cht-delta.good')?.textContent).toBe('-2')
    expect(link.querySelector('svg[aria-hidden="true"]')).toBeTruthy()
  })

  it('StatTile: bağlantısız sıfır değer sönük', () => {
    const { container } = render(<StatTile label="Risk" value={0} />)
    expect(container.querySelector('.cht-tile.zero')).toBeTruthy()
    expect(container.querySelector('a')).toBeNull()
  })

  it('dailyCounts: son N günü eskiden yeniye sayar, dışarıdakini atar', () => {
    const now = new Date('2026-11-28T12:00:00').getTime()
    const r = dailyCounts(['2026-11-28T09:00:00', '2026-11-28T20:00:00', '2026-11-26T10:00:00', '2026-11-01T10:00:00', 'bozuk'], 3, now)
    expect(r.values).toEqual([1, 0, 2])
    expect(r.labels).toHaveLength(3)
  })
})
