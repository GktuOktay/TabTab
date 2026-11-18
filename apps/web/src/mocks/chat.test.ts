import { mockAgent } from './principal'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GENERAL, cancelAgentReplies, useStore } from './store'
import { unreadCount } from './selectors'
import type { Principal } from '@tabtab/domain'

const st = () => useStore.getState()
const AGENT: Principal = mockAgent('qa-engineer')

beforeEach(() => {
  cancelAgentReplies()
  st().resetMock()
})
afterEach(() => {
  vi.useRealTimers()
  cancelAgentReplies()
})

describe('sohbet store modeli', () => {
  it('her proje ve Genel için kanal vardır; Genel mesajları store\'dadır', () => {
    expect(st().channels.map((c) => c.id)).toEqual(['sr', 'ia', 'tw', 'tt', GENERAL])
    expect(st().channels.find((c) => c.id === GENERAL)).toMatchObject({ projectId: null, lastReadAt: '' })
    expect(st().channels.find((c) => c.id === 'sr')?.projectId).toBe('sr')
    expect(st().chat.filter((m) => m.projectId === GENERAL).length).toBeGreaterThanOrEqual(3)
    expect(st().chat.find((m) => m.id === 'g-2')?.diagramId).toBe('sr-dagitim')
  })

  it('okunmamış sayısı store verisinden hesaplanır; markChannelRead sıfırlar', () => {
    const count = (id: string) => unreadCount(st().chat, st().channels.find((c) => c.id === id), id)
    expect(count(GENERAL)).toBe(3)
    expect(count('sr')).toBe(0) // son mesaj CEO'nundur
    st().sendMessage('sr', 'Durum ne?', AGENT)
    st().sendMessage('sr', 'İkinci', AGENT)
    expect(count('sr')).toBe(2)
    st().markChannelRead('sr')
    expect(count('sr')).toBe(0)
    st().markChannelRead(GENERAL)
    expect(count(GENERAL)).toBe(0)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 5000)
    st().sendMessage(GENERAL, 'Yeni genel mesaj', AGENT)
    expect(count(GENERAL)).toBe(1)
    // CEO yazınca ajan mesajları okunmuş sayılır
    st().sendMessage(GENERAL, 'Tamam', { kind: 'ceo' })
    expect(count(GENERAL)).toBe(0)
  })

  it('ajan mesajı sendMessage + as:agent ile yazılır; yazar ve denetim kaydı ajanındır', () => {
    st().sendMessage(GENERAL, '  Gece testleri geçti  ', AGENT)
    expect(st().chat.at(-1)).toMatchObject({ projectId: GENERAL, author: 'qa-engineer', text: 'Gece testleri geçti' })
    expect(st().audit.at(-1)).toMatchObject({ action: 'sendMessage', actor: 'qa-engineer', result: 'başarılı' })
  })

  it('scheduleAgentReply: yazıyor durumu sonra ajan cevabı store\'a eylemle düşer', () => {
    vi.useFakeTimers()
    const n = st().chat.length
    st().scheduleAgentReply('sr', '@appsec bakar mısın')
    expect(st().typing).toEqual({ channel: 'sr', agent: 'appsec' })
    vi.advanceTimersByTime(2500)
    expect(st().typing).toBeNull()
    expect(st().chat.length).toBe(n + 1)
    expect(st().chat.at(-1)).toMatchObject({ projectId: 'sr', author: 'appsec' })
    expect(st().audit.at(-1)).toMatchObject({ action: 'sendMessage', actor: 'appsec' })
  })

  it('cancelAgentReplies bekleyen cevabı iptal eder', () => {
    vi.useFakeTimers()
    const n = st().chat.length
    st().scheduleAgentReply('sr', 'merhaba')
    cancelAgentReplies()
    vi.advanceTimersByTime(3000)
    expect(st().chat.length).toBe(n)
    expect(st().typing).toBeNull()
  })

  it('yeni proje kanalı da olur', () => {
    const p = st().createProject({ title: 'Yeni Proje X' })!
    expect(st().channels.some((c) => c.id === p.id && c.projectId === p.id)).toBe(true)
  })
})
