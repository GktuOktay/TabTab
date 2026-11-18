import { act, render } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../mocks/store'
import { DEFAULT_NOTIFY_PREFS, type NotifyPrefsValue } from '@tabtab/domain'
import { usePreferences } from './preferences'
import { useServerNotifyPrefs } from './notifyPrefs'
import { plainShort, useBrowserNotify } from './browserNotify'

const created: Array<{ title: string; opts: NotificationOptions; onclick: (() => void) | null; close: () => void }> = []
class FakeNotification {
  static permission: NotificationPermission = 'granted'
  onclick: (() => void) | null = null
  close = vi.fn()
  constructor(
    public title: string,
    public opts: NotificationOptions,
  ) {
    created.push(this)
  }
}

function Probe() {
  useBrowserNotify()
  return <span data-testid="loc">{useLocation().pathname}</span>
}
const mount = () =>
  render(
    <MemoryRouter>
      <Probe />
    </MemoryRouter>,
  )

const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  vi.spyOn(document, 'hasFocus').mockReturnValue(!hidden)
}
const addQuestion = (id: string) => {
  const base = useStore.getState().questions[0]
  act(() => useStore.setState((s) => ({ questions: [{ ...base, id, key: id, title: `Başlık ${id}`, status: 'open' }, ...s.questions] })))
}

describe('tarayıcı bildirimleri', () => {
  beforeEach(() => {
    created.length = 0
    FakeNotification.permission = 'granted'
    vi.stubGlobal('Notification', FakeNotification)
    useStore.getState().resetMock()
    void useServerNotifyPrefs.getState().save(DEFAULT_NOTIFY_PREFS)
    usePreferences.setState({ browserNotify: { enabled: true, questions: true, approvals: true } })
    setHidden(true)
  })

  it('mevcut birikim için bildirim çıkarmaz, yeni soru için bir kez çıkarır', () => {
    mount()
    expect(created).toHaveLength(0)
    addQuestion('q-yeni')
    expect(created).toHaveLength(1)
    expect(created[0].title).toBe('Yeni soru')
    expect(created[0].opts.tag).toBe('q-yeni#0')
    expect(created[0].opts.icon).toBe('/favicon.svg')
    expect(created[0].opts.body).toContain('Başlık q-yeni')
    act(() => useStore.setState((s) => ({ questions: [...s.questions] })))
    expect(created).toHaveLength(1)
  })

  it('netleştirme sonrası ajan yanıtı soruyu yeniden bekleyen yapar: tekrar bildirim çıkar (spec-0005)', () => {
    mount()
    addQuestion('q-net')
    expect(created).toHaveLength(1)
    act(() => useStore.getState().requestClarification('q-net', 'Hangi sürüm?'))
    expect(created).toHaveLength(1) // top ajandadır; CEO'ya bildirim yok
    act(() => {
      useStore.getState().replyToQuestion('q-net', 'Şu sürüm.', undefined, { kind: 'agent', agentId: 'business-analyst', tokenId: 't', scopes: ['read', 'write:questions'], projects: '*' })
    })
    expect(created).toHaveLength(2)
    expect(created[1].opts.tag).toBe('q-net#2')
  })

  it('sekme görünürken çıkarmaz', () => {
    mount()
    setHidden(false)
    addQuestion('q-gorunur')
    expect(created).toHaveLength(0)
  })

  it('kapalı tür için çıkarmaz', () => {
    usePreferences.setState({ browserNotify: { enabled: true, questions: false, approvals: true } })
    mount()
    addQuestion('q-kapali')
    expect(created).toHaveLength(0)
  })

  it('izin yoksa çıkarmaz', () => {
    FakeNotification.permission = 'denied'
    mount()
    addQuestion('q-izinsiz')
    expect(created).toHaveLength(0)
  })

  it('yeni onay isteği "Onay bekliyor" / imza "İmza bekliyor" başlığıyla gelir', () => {
    mount()
    const base = useStore.getState().approvals[0]
    act(() => useStore.setState((s) => ({ approvals: [{ ...base, id: 'a-imza', type: 'imza', specId: 'sp-1', status: 'pending' }, { ...base, id: 'a-push', type: 'push', specId: null, status: 'pending' }, ...s.approvals] })))
    expect(created.map((c) => c.title).sort()).toEqual(['Onay bekliyor', 'İmza bekliyor'])
  })

  it('tıklayınca pencereyi öne alır ve öğeye gider', () => {
    const focus = vi.spyOn(window, 'focus').mockImplementation(() => {})
    const { getByTestId } = mount()
    addQuestion('q-git')
    act(() => created[0].onclick?.())
    expect(focus).toHaveBeenCalled()
    expect(getByTestId('loc').textContent).toBe('/sorular/q-git')
  })

  describe('sunucu tercihleri (WP-13)', () => {
    const ALL_DAY: NotifyPrefsValue['quiet'] = { enabled: true, start: '00:00', end: '23:59', timezone: 'UTC' }
    const withPrefs = async (patch: Partial<NotifyPrefsValue>) => {
      await act(async () => {
        await useServerNotifyPrefs.getState().save({ ...DEFAULT_NOTIFY_PREFS, ...patch })
      })
    }

    it('sessiz saat tarayıcı bildirimini bastırır', async () => {
      await withPrefs({ quiet: ALL_DAY })
      mount()
      addQuestion('q-sessiz')
      expect(created).toHaveLength(0)
    })

    it('sessiz saat kapalıysa ya da kanal tarayıcı anahtarı açıksa bildirim çıkar; kanal kapalıysa çıkmaz', async () => {
      await withPrefs({ quiet: { ...ALL_DAY, enabled: false } })
      mount()
      addQuestion('q-acik')
      expect(created).toHaveLength(1)
      await withPrefs({ channels: { ...DEFAULT_NOTIFY_PREFS.channels, soru: { badge: true, push: true, browser: false } } })
      addQuestion('q-kanal-kapali')
      expect(created).toHaveLength(1)
    })

    it('susturulan projenin sorusu bildirim çıkarmaz; başka proje çıkarır', async () => {
      const base = useStore.getState().questions[0]
      await withPrefs({ mutedProjects: [base.projectId] })
      mount()
      addQuestion('q-susturulmus')
      expect(created).toHaveLength(0)
      act(() => useStore.setState((s) => ({ questions: [{ ...base, id: 'q-diger', key: 'q-diger', title: 'Başka', status: 'open', projectId: 'baska-proje' }, ...s.questions] })))
      expect(created).toHaveLength(1)
    })

    it('acil onay/imza sessiz saatte ve susturmada da gelir (istisna açıkken); kapalıysa gelmez', async () => {
      const base = useStore.getState().approvals[0]
      await withPrefs({ quiet: ALL_DAY, mutedProjects: [base.projectId] })
      mount()
      act(() => useStore.setState((s) => ({ approvals: [{ ...base, id: 'a-acil', type: 'push', specId: null, status: 'pending' }, ...s.approvals] })))
      expect(created.map((c) => c.title)).toEqual(['Onay bekliyor'])
      await withPrefs({ quiet: ALL_DAY, mutedProjects: [base.projectId], urgentBypass: false })
      act(() => useStore.setState((s) => ({ approvals: [{ ...base, id: 'a-acil-2', type: 'push', specId: null, status: 'pending' }, ...s.approvals] })))
      expect(created).toHaveLength(1)
    })
  })

  it('metni düz ve kısa tutar', () => {
    const t = plainShort(`<b>x</b>\n${'a'.repeat(300)}`)
    expect(t.length).toBeLessThanOrEqual(120)
    expect(t).not.toContain('\n')
  })
})
