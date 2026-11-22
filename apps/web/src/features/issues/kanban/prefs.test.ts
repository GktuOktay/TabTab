import { beforeEach, describe, expect, it } from 'vitest'
import { useKanbanPrefs, wipExceeded } from './prefs'

beforeEach(() => localStorage.clear())

describe('Kanban tercihleri', () => {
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
