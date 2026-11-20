import { beforeEach, describe, expect, it } from 'vitest'
import { clearLegacyWip, readLegacyWip, useKanbanPrefs, wipExceeded } from './prefs'

beforeEach(() => localStorage.clear())

describe('Kanban tercihleri', () => {
  it('eski yerel WIP değerleri okunur: proje başına olanlar taşınır, `all:` taşınmaz, bozuk değer atlanır', () => {
    localStorage.setItem('tabtab-kanban', JSON.stringify({ wip: { 'P1:doing': 3, 'all:todo': 5, 'P2:review': 0, 'P3:done': 'x', bozuk: 2 }, collapsed: { 'P1:backlog': true } }))
    expect(readLegacyWip()).toEqual([{ projectId: 'P1', slug: 'doing', limit: 3 }])
  })

  it('taşıma bitince WIP silinir, daraltma durumu kalır', () => {
    localStorage.setItem('tabtab-kanban', JSON.stringify({ wip: { 'P1:doing': 3 }, collapsed: { 'P1:backlog': true } }))
    useKanbanPrefs.setState({ collapsed: { 'P1:backlog': true } })
    clearLegacyWip()
    expect(readLegacyWip()).toEqual([])
    expect(JSON.parse(localStorage.getItem('tabtab-kanban')!)).toEqual({ collapsed: { 'P1:backlog': true } })
  })

  it('daraltma değiştirilir ve kalıcıdır', () => {
    useKanbanPrefs.setState({ collapsed: {} })
    useKanbanPrefs.getState().toggleCollapsed('P1:done')
    expect(JSON.parse(localStorage.getItem('tabtab-kanban')!).collapsed).toEqual({ 'P1:done': true })
    useKanbanPrefs.getState().toggleCollapsed('P1:done')
    expect(useKanbanPrefs.getState().collapsed).toEqual({})
  })

  it('WIP aşımı: sınır yok ya da null aşılmaz', () => {
    expect(wipExceeded(4, 3)).toBe(true)
    expect(wipExceeded(3, 3)).toBe(false)
    expect(wipExceeded(9, undefined)).toBe(false)
    expect(wipExceeded(9, null)).toBe(false)
  })
})
