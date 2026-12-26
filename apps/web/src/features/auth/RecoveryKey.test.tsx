import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fullDate } from '../../mocks/format'
import { RecoveryKey } from './RecoveryKey'

const KEY = 'alfa bravo delta eko fokstrot golf hotel indiya'
const show = (onDone = vi.fn()) => ({ onDone, ...render(<RecoveryKey recoveryKey={KEY} continueLabel="Devam" onDone={onDone} />) })
const clipboard = (writeText?: () => Promise<void>) => Object.defineProperty(navigator, 'clipboard', { value: writeText ? { writeText } : undefined, configurable: true })
const click = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })))

describe('RecoveryKey (spec-0025 AC-12)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    clipboard()
  })

  it('metinler, odak başlıkta, anahtar tek metin ve canlı bölgede değil', () => {
    const { container } = show()
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: 'Kurtarma anahtarınız' }))
    for (const t of [
      'Parolanızı unutursanız bu anahtarla yeni parola belirlersiniz. E-posta gönderilmez. Anahtarın süresi dolmaz, ama bir kez kullanılır; ardından yenisi verilir.',
      'Anahtarı yalnız şimdi görebilirsiniz. Uygulama okunabilir hâlini saklamadığı için yeniden gösteremez.',
      "Parola yöneticinize ya da güvenli bir yere kaydedin. Kaybederseniz Ayarlar > Güvenlik'ten, mevcut parolanızla yenisini oluşturun.",
    ]) expect(container.textContent).toContain(t)
    const box = screen.getByRole('group', { name: 'Kurtarma anahtarı' })
    expect(box.textContent).toBe(KEY)
    expect(box.getAttribute('tabindex')).toBe('0')
    expect(box.closest('[aria-live],[role="status"],[role="alert"]')).toBeNull()
    expect([...container.querySelectorAll('svg')].every((s) => s.getAttribute('aria-hidden') === 'true')).toBe(true)
  })

  it('onaysız devam kapalı; onayla açılır', () => {
    const { onDone } = show()
    const next = screen.getByRole('button', { name: 'Devam' })
    expect(next.hasAttribute('disabled')).toBe(true)
    fireEvent.click(next)
    expect(onDone).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Anahtarı sakladım' }))
    fireEvent.click(next)
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('kopyalama başarısı durum olarak duyurulur', async () => {
    const write = vi.fn(async () => undefined)
    clipboard(write)
    show()
    await click('Kopyala')
    expect(write).toHaveBeenCalledWith(KEY)
    expect(screen.getByRole('status').textContent).toBe('Kopyalandı.')
  })

  it.each([['reddi', () => Promise.reject(new Error('no'))], ['yokluğu', undefined]])('pano %s uyarı olarak duyurulur', async (_n, write) => {
    clipboard(write)
    show()
    await click('Kopyala')
    expect(screen.getByRole('alert').textContent).toBe('Kopyalanamadı. Anahtarı seçip elle kopyalayın ya da indirin.')
    expect(screen.getByRole('group', { name: 'Kurtarma anahtarı' }).textContent).toBe(KEY)
  })

  it('indirme: dosya adı ve içeriği', async () => {
    let blob: Blob | undefined
    let name = ''
    URL.createObjectURL = vi.fn((b: Blob | MediaSource) => ((blob = b as Blob), 'blob:x'))
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      name = this.download
    })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 0, 5, 12))
    show()
    await click('İndir')
    expect(name).toBe('tabtab-kurtarma-anahtari-2026-01-05.txt')
    expect(blob!.type).toBe('text/plain;charset=utf-8')
    const text = await new Promise<string>((res) => {
      const r = new FileReader()
      r.onload = () => res(r.result as string)
      r.readAsText(blob!)
    })
    expect(text).toBe(`TabTab kurtarma anahtarı\nOluşturulma: ${fullDate(new Date().toISOString())}\n\nParolanızı unutursanız giriş ekranındaki "Parolamı unuttum" sayfasında bu anahtarı girin.\nAnahtar bir kez kullanılır; kullanınca yenisi verilir. Bu dosyayı güvenli bir yerde saklayın.\n\nAnahtar:\n${KEY}\n`)
  })
})
