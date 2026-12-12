import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { chatKeys, keys } from './keys'
import { connectLive, onLiveEvent, useLiveStatus, type LiveEventMsg } from './live'
import { typingKey, useTyping } from './typing'

// KA-45: SSE olayları sorguları geçersiz kılar; bağlantı yokken yedek yoklama, bağlanınca durur.

class FakeES {
  static all: FakeES[] = []
  readyState = 0
  closed = false
  private handlers = new Map<string, Array<(e: MessageEvent<string>) => void>>()
  constructor(
    readonly url: string,
    readonly init?: EventSourceInit,
  ) {
    FakeES.all.push(this)
  }
  addEventListener(type: string, fn: (e: MessageEvent<string>) => void) {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), fn])
  }
  close() {
    this.closed = true
    this.readyState = 2
  }
  emit(type: string, data: unknown = {}, id = '') {
    for (const h of this.handlers.get(type) ?? []) h({ data: JSON.stringify(data), lastEventId: id } as MessageEvent<string>)
  }
}

const ES = FakeES as unknown as typeof EventSource
let qc: QueryClient
let spy: { mock: { calls: unknown[][] }; mockClear: () => void }

beforeEach(() => {
  vi.useFakeTimers()
  FakeES.all = []
  qc = new QueryClient()
  spy = vi.spyOn(qc, 'invalidateQueries') as unknown as typeof spy
  useLiveStatus.setState({ status: 'off' })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

const keysInvalidated = () => spy.mock.calls.map((c) => (c[0] as { queryKey?: readonly unknown[] } | undefined)?.queryKey)
const tick = () => vi.advanceTimersByTimeAsync(300)

describe('runner.started / runner.finished', () => {
  it('başlangıç ve bitiş kayıt anahtarını açar/kapatır; yeniden kurulum (reset) hepsini boşaltır', () => {
    useTyping.setState({ keys: new Set<string>() })
    const stop = connectLive(qc, { url: '/api/v1/events', EventSourceImpl: ES })
    const es = FakeES.all[0]!
    es.emit('ready')
    es.emit('runner.started', { recordType: 'issue', recordId: 'i1' }, 'R1')
    es.emit('runner.started', { recordType: 'question', recordId: 'q1' }, 'R2')
    expect([...useTyping.getState().keys].sort()).toEqual([typingKey('issue', 'i1'), typingKey('question', 'q1')].sort())
    es.emit('runner.finished', { recordType: 'issue', recordId: 'i1' }, 'R3')
    expect([...useTyping.getState().keys]).toEqual([typingKey('question', 'q1')])
    // eşlemesiz olay göstergeyi değiştirmez
    es.emit('runner.started', { recordId: 'x' }, 'R4')
    expect(useTyping.getState().keys.size).toBe(1)
    es.emit('reset', {}, '')
    expect(useTyping.getState().keys.size).toBe(0)
    stop()
  })

  it('bağlantı düşünce gösterge boşalır (kaçan bitiş olayı takılı bırakmaz)', () => {
    useTyping.setState({ keys: new Set([typingKey('spec', 's1')]) })
    const stop = connectLive(qc, { url: '/api/v1/events', EventSourceImpl: ES })
    const es = FakeES.all[0]!
    es.emit('ready')
    es.emit('error')
    expect(useTyping.getState().keys.size).toBe(0)
    stop()
  })
})

describe('connectLive', () => {
  it('çerezli bağlanır, ready ile canlı olur, dispose kapatır', () => {
    const stop = connectLive(qc, { url: '/api/v1/events', EventSourceImpl: ES })
    const es = FakeES.all[0]!
    expect(es.url).toBe('/api/v1/events')
    expect(es.init).toEqual({ withCredentials: true })
    expect(useLiveStatus.getState().status).toBe('connecting')
    es.emit('ready', { at: 'x' })
    expect(useLiveStatus.getState().status).toBe('live')
    stop()
    expect(es.closed).toBe(true)
    expect(useLiveStatus.getState().status).toBe('off')
  })

  it('counter ve notification: sayaç ve bildirim listesi yenilenir; kısa sürede gelenler tek turda birleşir', async () => {
    connectLive(qc, { EventSourceImpl: ES })
    const es = FakeES.all[0]!
    es.emit('ready')
    es.emit('counter', {}, 'A1')
    es.emit('counter', {}, 'A2')
    es.emit('notification', { id: 'n', kind: 'soru', urgent: false, projectId: null }, 'A3')
    expect(spy).not.toHaveBeenCalled() // birleştirme gecikmesi
    await tick()
    const k = keysInvalidated()
    expect(k.filter((x) => JSON.stringify(x) === JSON.stringify(keys.counters))).toHaveLength(1)
    expect(k).toContainEqual(keys.list('notifications'))
  })

  it('record.changed: ilgili liste ve ayrıntı; bilinmeyen tür sorgu yenilemez; kanal olayı sohbet kanallarını', async () => {
    connectLive(qc, { EventSourceImpl: ES })
    const es = FakeES.all[0]!
    es.emit('record.changed', { type: 'question', id: 'Q1' })
    es.emit('record.changed', { type: 'spec', id: 'S1' })
    es.emit('record.changed', { type: 'whatever', id: 'X' })
    es.emit('record.changed', { type: 'channel', id: 'C1' })
    await tick()
    const k = keysInvalidated()
    expect(k).toContainEqual(keys.list('questions'))
    expect(k).toContainEqual(['detail', 'questions', 'Q1'])
    expect(k).toContainEqual(keys.list('specs'))
    expect(k).toContainEqual(chatKeys.channels)
    expect(k.some((x) => JSON.stringify(x).includes('whatever'))).toBe(false)
  })

  it('record.changed project (başka sekmede arşivleme): projeler, tüm listeler/ayrıntılar, özetler ve sayaçlar yenilenir', async () => {
    connectLive(qc, { EventSourceImpl: ES })
    FakeES.all[0]!.emit('record.changed', { type: 'project', id: 'P1' })
    await tick()
    const k = keysInvalidated()
    for (const want of [keys.projects, ['list'], ['detail'], ['sum'], keys.counters, keys.issueMeta]) expect(k).toContainEqual(want)
  })

  it('record.changed issue_claim / agent: Ajanlar masası ve rozet sorguları (agentwork) yenilenir', async () => {
    connectLive(qc, { EventSourceImpl: ES })
    const es = FakeES.all[0]!
    es.emit('record.changed', { type: 'issue_claim', id: 'C1' })
    await tick()
    expect(keysInvalidated()).toContainEqual(['agentwork'])
  })

  it('message: kanal ve mesaj sorguları yenilenir, abonelere ham olay iletilir', async () => {
    connectLive(qc, { EventSourceImpl: ES })
    const es = FakeES.all[0]!
    const got: LiveEventMsg[] = []
    const off = onLiveEvent((e) => got.push(e))
    es.emit('message', { channelId: 'CH1', projectId: null, seq: 3, author: 'alpha' }, 'M1')
    await tick()
    expect(keysInvalidated()).toContainEqual(chatKeys.messages('CH1'))
    expect(keysInvalidated()).toContainEqual(chatKeys.channels)
    expect(got).toEqual([{ id: 'M1', type: 'message', data: { channelId: 'CH1', projectId: null, seq: 3, author: 'alpha' } }])
    off()
  })

  it('reset: me hariç tüm sorgular yenilenir', () => {
    connectLive(qc, { EventSourceImpl: ES })
    FakeES.all[0]!.emit('reset')
    expect(spy).toHaveBeenCalledTimes(1)
    // `me` (CSRF döndüren oturum sorgusu) hariç hepsi
    const arg = spy.mock.calls[0]![0] as { predicate: (q: { queryKey: readonly unknown[] }) => boolean }
    expect(arg.predicate({ queryKey: keys.me })).toBe(false)
    expect(arg.predicate({ queryKey: keys.list('issues') })).toBe(true)
  })

  it('canlıdan düşüş: durum down ve tek seferlik yenileme; kalıcı kapanma yeniden bağlanır ve son olay kimliğini taşır', async () => {
    connectLive(qc, { EventSourceImpl: ES, url: '/e', reconnectMs: 1000 })
    const es = FakeES.all[0]!
    es.emit('ready')
    es.emit('counter', {}, 'ID-7')
    await tick()
    spy.mockClear()
    es.readyState = 2
    es.emit('error')
    expect(useLiveStatus.getState().status).toBe('down')
    expect(spy).toHaveBeenCalledTimes(1)
    es.emit('error') // aynı kopukluk: ikinci yenileme yok
    expect(spy).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(FakeES.all).toHaveLength(2)
    expect(FakeES.all[1]!.url).toBe('/e?lastEventId=ID-7')
    FakeES.all[1]!.emit('ready')
    expect(useLiveStatus.getState().status).toBe('live')
  })

  it('EventSource yoksa down (yedek yoklama devreye girer)', () => {
    const stop = connectLive(qc, { EventSourceImpl: undefined as unknown as typeof EventSource })
    // jsdom'da EventSource tanımsız
    expect(useLiveStatus.getState().status).toBe('down')
    stop()
  })
})

describe('yedek yoklama (fallbackInterval)', () => {
  it('http modunda canlı değilken 30 sn, canlıyken kapalı; mock modunda hep kapalı', async () => {
    vi.stubEnv('VITE_DATA_SOURCE', 'http')
    vi.resetModules()
    const m = await import('./live')
    m.useLiveStatus.setState({ status: 'down' })
    expect(m.fallbackInterval()).toBe(30_000)
    m.useLiveStatus.setState({ status: 'connecting' })
    expect(m.fallbackInterval()).toBe(30_000)
    m.useLiveStatus.setState({ status: 'live' })
    expect(m.fallbackInterval()).toBe(false)
    vi.stubEnv('VITE_DATA_SOURCE', 'mock')
    vi.resetModules()
    const mock = await import('./live')
    mock.useLiveStatus.setState({ status: 'down' })
    expect(mock.fallbackInterval()).toBe(false)
  })
})
