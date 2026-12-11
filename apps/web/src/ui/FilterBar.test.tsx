import { useState } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { FilterBar } from './FilterBar'
import { applyFilter, emptyFilter, filterFromParams, filterToParams, type FilterSpec, type FilterState } from './filter'

interface Row {
  title: string
  status: string
  project: string
  date: string
  mine: boolean
}
const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString()
const ROWS: Row[] = [
  { title: 'Yedekleme hedefi', status: 'Açık', project: 'Atlas Stok', date: iso(0), mine: true },
  { title: 'Docker erişimi', status: 'Açık', project: 'Atlas Stok', date: iso(3), mine: false },
  { title: 'Hesap silme', status: 'Karar', project: 'Güney Analiz', date: iso(10), mine: false },
]
const SPEC: FilterSpec<Row> = {
  search: (r) => r.title,
  facets: { status: (r) => r.status, project: (r) => r.project },
  date: (r) => r.date,
  fields: { title: (r) => r.title },
  quick: { mine: (r) => r.mine },
}

describe('applyFilter', () => {
  it('arama Türkçe büyük/küçük harfe duyarsızdır', () => {
    const f = { ...emptyFilter(), q: 'HESAP' }
    expect(applyFilter(ROWS, f, SPEC).map((r) => r.title)).toEqual(['Hesap silme'])
    expect(applyFilter([{ ...ROWS[0], title: 'IŞIK' }], { ...emptyFilter(), q: 'ışık' }, SPEC)).toHaveLength(1)
  })

  it('aynı süzgeçte VEYA, süzgeçler arasında VE uygular', () => {
    const f: FilterState = { ...emptyFilter(), facets: { status: ['Açık', 'Karar'], project: ['Atlas Stok'] } }
    expect(applyFilter(ROWS, f, SPEC)).toHaveLength(2)
  })

  it('son N gün ve hızlı çipleri uygular', () => {
    expect(applyFilter(ROWS, { ...emptyFilter(), days: 1 }, SPEC)).toHaveLength(1)
    expect(applyFilter(ROWS, { ...emptyFilter(), days: 7 }, SPEC)).toHaveLength(2)
    expect(applyFilter(ROWS, { ...emptyFilter(), quick: ['mine'] }, SPEC)).toHaveLength(1)
  })

  it('gelişmiş koşulları (içerir / değildir) uygular; boş değer yok sayılır', () => {
    const f = { ...emptyFilter(), conditions: [{ field: 'title', op: 'contains' as const, value: 'dock' }, { field: 'title', op: 'equals' as const, value: '' }] }
    expect(applyFilter(ROWS, f, SPEC).map((r) => r.title)).toEqual(['Docker erişimi'])
    expect(applyFilter(ROWS, { ...emptyFilter(), conditions: [{ field: 'title', op: 'notEquals', value: 'Hesap silme' }] }, SPEC)).toHaveLength(2)
  })

  it('durum adrese yazılıp geri okunur (F-0i)', () => {
    const f: FilterState = { q: 'yedek', facets: { status: ['Açık'] }, days: 7, from: '', to: '', quick: ['mine'], conditions: [{ field: 'title', op: 'contains', value: 'a~b' }] }
    const back = filterFromParams(new URLSearchParams(filterToParams(f).toString()))
    expect(back).toEqual(f)
  })
})

const FACETS = [{ key: 'status', label: 'Durum', options: [{ value: 'Açık', count: 2 }, { value: 'Karar', count: 1 }] }]

function Harness({ onChange }: { onChange?: (f: FilterState) => void }) {
  const [f, setF] = useState(emptyFilter())
  return (
    <FilterBar
      value={f}
      onChange={(n) => {
        setF(n)
        onChange?.(n)
      }}
      facets={FACETS}
      quick={[{ key: 'mine', label: 'Beni bekleyen' }]}
    />
  )
}

describe('FilterBar', () => {
  it('arama kutusuna yazınca durumu günceller', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    fireEvent.change(screen.getByRole('searchbox', { name: 'Bu listede ara' }), { target: { value: 'docker' } })
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'docker' }))
  })

  it('çoklu seçimde seçilen değer uygulanan çip olarak görünür ve çipten kaldırılır', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: /^Durum/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Açık/ }))
    const applied = screen.getByRole('group', { name: 'Uygulanan süzgeçler' })
    expect(within(applied).getByText('Durum: Açık')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Durum: Açık süzgecini kaldır' }))
    expect(screen.queryByRole('group', { name: 'Uygulanan süzgeçler' })).toBeNull()
  })

  it('hızlı çip aria-pressed ile açılıp kapanır ve "Tümünü temizle" hepsini sıfırlar', () => {
    render(<Harness />)
    const chip = screen.getByRole('button', { name: 'Beni bekleyen' })
    expect(chip.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(chip)
    expect(screen.getByRole('button', { name: 'Beni bekleyen' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Tümünü temizle' }))
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('')
    expect(screen.getByRole('button', { name: 'Beni bekleyen' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('Esc açılır katmanı kapatır', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: /^Durum/ }))
    expect(screen.getByRole('dialog', { name: 'Durum' })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Durum' })).toBeNull()
  })
})
