import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { DataTable, type Column } from './DataTable'
import { SortMenu } from './SortMenu'
import { RelativeTime } from './RelativeTime'
import { relativeLabel } from './relative'
import { DEFAULT_SORT, PRIORITY_RANK, formatSort, parseSort, sortRows, useUrlSort } from './sort'

interface Row {
  id: string
  name: string
  updated: string
  due: string | null
  priority: string
}
const rows: Row[] = [
  { id: 'a', name: 'Çay', updated: '2026-11-10T10:00:00Z', due: '2026-12-01', priority: 'low' },
  { id: 'b', name: 'Armut', updated: '2026-11-17T10:00:00Z', due: null, priority: 'urgent' },
  { id: 'c', name: 'Bal', updated: '2026-11-12T10:00:00Z', due: '2026-11-20', priority: 'medium' },
]
const acc = { updated: (r: Row) => r.updated, due: (r: Row) => r.due, name: (r: Row) => r.name, priority: (r: Row) => PRIORITY_RANK[r.priority] }
const ids = (xs: Row[]) => xs.map((x) => x.id).join('')

describe('sıralama', () => {
  it('varsayılan Güncellenme ↓ ve adres biçimi', () => {
    expect(DEFAULT_SORT).toEqual({ key: 'updated', dir: 'desc' })
    expect(formatSort(DEFAULT_SORT)).toBe('updated:desc')
    expect(parseSort(null)).toEqual(DEFAULT_SORT)
    expect(parseSort('due:asc')).toEqual({ key: 'due', dir: 'asc' })
    expect(parseSort('yok:asc')).toEqual(DEFAULT_SORT)
    expect(parseSort('due:yukari')).toEqual(DEFAULT_SORT)
  })

  it('sortRows: tarih, öncelik, ad; boş değerler yön ne olursa olsun sonda', () => {
    expect(ids(sortRows(rows, { key: 'updated', dir: 'desc' }, acc))).toBe('bca')
    expect(ids(sortRows(rows, { key: 'updated', dir: 'asc' }, acc))).toBe('acb')
    expect(ids(sortRows(rows, { key: 'due', dir: 'asc' }, acc))).toBe('cab')
    expect(ids(sortRows(rows, { key: 'due', dir: 'desc' }, acc))).toBe('acb')
    expect(ids(sortRows(rows, { key: 'priority', dir: 'desc' }, acc))).toBe('bca')
    expect(ids(sortRows(rows, { key: 'name', dir: 'asc' }, acc))).toBe('bca')
    expect(ids(sortRows(rows, { key: 'bilinmez', dir: 'asc' }, acc))).toBe('abc')
  })

  it('useUrlSort adresi okur ve yazar; varsayılan adrese yazılmaz, sayfa sıfırlanır', () => {
    const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={['/isler?page=3&q=x']}>{children}</MemoryRouter>
    const { result } = renderHook(() => ({ s: useUrlSort(), loc: useLocation() }), { wrapper })
    expect(result.current.s[0]).toEqual(DEFAULT_SORT)
    act(() => result.current.s[1]({ key: 'due', dir: 'asc' }))
    expect(result.current.s[0]).toEqual({ key: 'due', dir: 'asc' })
    expect(result.current.loc.search).toContain('s=due%3Aasc')
    expect(result.current.loc.search).toContain('q=x')
    expect(result.current.loc.search).not.toContain('page')
    act(() => result.current.s[1](DEFAULT_SORT))
    expect(result.current.loc.search).not.toContain('s=')
  })
})

describe('SortMenu', () => {
  it('alan ve yön seçer', () => {
    const onChange = vi.fn()
    render(<SortMenu value={DEFAULT_SORT} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: /Sırala: Güncellenme/ }))
    const menu = screen.getByRole('menu', { name: 'Sırala' })
    for (const l of ['Güncellenme', 'Oluşturma', 'Bitiş tarihi', 'Öncelik', 'Ad']) expect(within(menu).getByRole('menuitemcheckbox', { name: l })).toBeTruthy()
    fireEvent.click(within(menu).getByRole('menuitemcheckbox', { name: 'Bitiş tarihi' }))
    expect(onChange).toHaveBeenCalledWith({ key: 'due', dir: 'desc' })
    fireEvent.click(screen.getByRole('button', { name: /Sırala:/ }))
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Artan' }))
    expect(onChange).toHaveBeenLastCalledWith({ key: 'updated', dir: 'asc' })
  })
})

describe('DataTable başlık sıralaması', () => {
  const columns: Column<Row>[] = [
    { key: 'name', header: 'Ad', sortValue: (r) => r.name },
    { key: 'updated', header: 'Güncellenme', sortValue: (r) => r.updated },
  ]
  it('başlığa tıklayınca aria-sort değişir ve satırlar sıralanır', () => {
    render(<DataTable caption="Deneme" columns={columns} rows={rows} getRowId={(r) => r.id} />)
    const th = screen.getByRole('columnheader', { name: /^Ad/ })
    expect(th.getAttribute('aria-sort')).toBe('none')
    fireEvent.click(within(th).getByRole('button'))
    expect(th.getAttribute('aria-sort')).toBe('ascending')
    expect(screen.getAllByRole('row').slice(1).map((r) => r.textContent?.slice(0, 2))).toEqual(['Ar', 'Ba', 'Ça'])
    fireEvent.click(within(th).getByRole('button'))
    expect(th.getAttribute('aria-sort')).toBe('descending')
  })
})

describe('DataTable bilinmeyen (undefined) değer her yönde sonda', () => {
  interface R { id: string; due: string | undefined }
  const data: R[] = [{ id: 'x', due: undefined }, { id: 'a', due: '2026-12-01' }, { id: 'b', due: '2026-11-01' }]
  const columns: Column<R>[] = [{ key: 'due', header: 'Bitiş', render: (r) => r.due ?? '-', sortValue: (r) => r.due }, { key: 'id', header: 'Kod' }]
  const order = () => screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').at(-1)!.textContent)
  it('artan ve azalan sıralamada undefined satır sonda kalır', () => {
    render(<DataTable caption="Deneme" columns={columns} rows={data} getRowId={(r) => r.id} />)
    const th = screen.getByRole('columnheader', { name: /^Bitiş/ })
    fireEvent.click(within(th).getByRole('button'))
    expect(th.getAttribute('aria-sort')).toBe('ascending')
    expect(order()).toEqual(['b', 'a', 'x'])
    fireEvent.click(within(th).getByRole('button'))
    expect(th.getAttribute('aria-sort')).toBe('descending')
    expect(order()).toEqual(['a', 'b', 'x'])
  })
})

describe('RelativeTime', () => {
  const now = new Date('2026-11-18T12:00:00Z')
  it('göreli metin ve tam tarih ipucu', () => {
    expect(relativeLabel('2026-11-18T10:00:00Z', now)).toBe('2 saat önce')
    expect(relativeLabel('2026-11-17T12:00:00Z', now)).toBe('dün')
    expect(relativeLabel('2026-11-21T12:00:00Z', now)).toBe('3 gün sonra')
    render(<RelativeTime value="2026-11-18T10:00:00Z" now={now} />)
    const t = screen.getByText('2 saat önce')
    expect(t.tagName).toBe('TIME')
    expect(t.getAttribute('title')).toContain('2026')
  })
})
