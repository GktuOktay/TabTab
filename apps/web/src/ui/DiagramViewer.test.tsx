import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { DiagramViewer } from './DiagramViewer'

const SRC = 'data:image/svg+xml;base64,PHN2Zy8+'
const zoom = (): number => Number(screen.getByRole('img', { name: 'Şema' }).getAttribute('data-zoom'))
const setup = () => render(<DiagramViewer src={SRC} alt="Şema" />)
const viewer = () => screen.getByRole('group', { name: 'Şema: görüntüleyici' })

describe('DiagramViewer', () => {
  it('araç çubuğu: yakınlaştır, uzaklaştır, sığdır', () => {
    setup()
    expect(zoom()).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: 'Yakınlaştır' }))
    expect(zoom()).toBeCloseTo(1.25)
    fireEvent.click(screen.getByRole('button', { name: 'Uzaklaştır' }))
    fireEvent.click(screen.getByRole('button', { name: 'Uzaklaştır' }))
    expect(zoom()).toBeLessThan(1)
    fireEvent.click(screen.getByRole('button', { name: 'Sığdır' }))
    expect(zoom()).toBe(1)
  })

  it('dönüşüm CSSOM ile CSS değişkenine yazılır; style özniteliği yok', () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: 'Yakınlaştır' }))
    const img = screen.getByRole('img', { name: 'Şema' })
    expect(img.style.getPropertyValue('--dv-s')).toBe('1.25')
    expect(img.getAttribute('src')).toBe(SRC)
  })

  it('SVG indir veri adresini bağlantıyla indirir', () => {
    setup()
    const hrefs: Array<[string, string]> = []
    const orig = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      hrefs.push([this.href, this.download])
    }
    try {
      fireEvent.click(screen.getByRole('button', { name: 'SVG indir' }))
    } finally {
      HTMLAnchorElement.prototype.click = orig
    }
    expect(hrefs).toEqual([[SRC, 'diyagram.svg']])
  })

  it('açık zemin düğmesi basılı durumu değiştirir', () => {
    setup()
    const b = screen.getByRole('button', { name: 'Açık zemin' })
    expect(b.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(b)
    expect(b.getAttribute('aria-pressed')).toBe('false')
    expect(viewer().className).not.toContain('dv-light')
  })

  it('klavye: + - 0 ve oklar', () => {
    setup()
    fireEvent.keyDown(viewer(), { key: '+' })
    fireEvent.keyDown(viewer(), { key: '+' })
    expect(zoom()).toBeCloseTo(1.5625)
    fireEvent.keyDown(viewer(), { key: '-' })
    expect(zoom()).toBeCloseTo(1.25)
    fireEvent.keyDown(viewer(), { key: 'ArrowLeft' })
    expect(screen.getByRole('img', { name: 'Şema' }).style.getPropertyValue('--dv-x')).toBe('40px')
    fireEvent.keyDown(viewer(), { key: '0' })
    expect(zoom()).toBe(1)
    expect(screen.getByRole('img', { name: 'Şema' }).style.getPropertyValue('--dv-x')).toBe('0px')
  })

  it('çift tıklama yakınlaştırır, ikincisi sığdırır', () => {
    setup()
    const stage = screen.getByTestId('dv-stage')
    fireEvent.doubleClick(stage)
    expect(zoom()).toBe(2)
    fireEvent.doubleClick(stage)
    expect(zoom()).toBe(1)
  })

  it('sürükleme kaydırır', () => {
    setup()
    const stage = screen.getByTestId('dv-stage')
    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 10, clientY: 10 })
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 30, clientY: 25 })
    fireEvent.pointerUp(stage, { pointerId: 1 })
    const img = screen.getByRole('img', { name: 'Şema' })
    expect(img.style.getPropertyValue('--dv-x')).toBe('20px')
    expect(img.style.getPropertyValue('--dv-y')).toBe('15px')
  })

  it('iki parmakla kıstırma yakınlaştırır', () => {
    setup()
    const stage = screen.getByTestId('dv-stage')
    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 100, clientY: 100 })
    fireEvent.pointerDown(stage, { pointerId: 2, clientX: 200, clientY: 100 })
    fireEvent.pointerMove(stage, { pointerId: 2, clientX: 300, clientY: 100 })
    expect(zoom()).toBeGreaterThan(1.5)
  })

  it('Ctrl+tekerlek yakınlaştırır; düz tekerlek satır içinde sayfayı bozmaz', () => {
    setup()
    const stage = screen.getByTestId('dv-stage')
    fireEvent.wheel(stage, { deltaY: -100 })
    expect(zoom()).toBe(1)
    fireEvent.wheel(stage, { deltaY: -100, ctrlKey: true })
    expect(zoom()).toBeGreaterThan(1)
  })

  describe('tam ekran (Fullscreen API yok: kaplama yedeği)', () => {
    it('düğme ve F kaplamayı açar; Esc kapatır; odak geri gelir', () => {
      setup()
      expect(viewer().getAttribute('data-fullscreen')).toBe('off')
      const open = screen.getByRole('button', { name: 'Tam ekran' })
      open.focus()
      fireEvent.click(open)
      expect(viewer().getAttribute('data-fullscreen')).toBe('overlay')
      expect(viewer().className).toContain('dv-fs')
      expect(screen.getByRole('button', { name: 'Tam ekrandan çık' })).toBeTruthy()
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(viewer().getAttribute('data-fullscreen')).toBe('off')
      fireEvent.keyDown(viewer(), { key: 'f' })
      expect(viewer().getAttribute('data-fullscreen')).toBe('overlay')
      fireEvent.keyDown(viewer(), { key: 'F' })
      expect(viewer().getAttribute('data-fullscreen')).toBe('off')
    })

    it('odak kaplamanın içinde kalır (Tab döngüsü)', () => {
      setup()
      fireEvent.click(screen.getByRole('button', { name: 'Tam ekran' }))
      const buttons = screen.getAllByRole('button')
      buttons[buttons.length - 1]!.focus()
      fireEvent.keyDown(viewer(), { key: 'Tab' })
      expect(viewer().contains(document.activeElement)).toBe(true)
    })

    it('Fullscreen API varsa onu kullanır', async () => {
      let called = 0
      const el = HTMLElement.prototype as unknown as { requestFullscreen?: () => Promise<void> }
      el.requestFullscreen = () => {
        called++
        return Promise.reject(new Error('reddedildi'))
      }
      try {
        setup()
        fireEvent.click(screen.getByRole('button', { name: 'Tam ekran' }))
        await screen.findByRole('button', { name: 'Tam ekrandan çık' }) // reddedilince kaplamaya düşer
        expect(called).toBe(1)
        expect(viewer().getAttribute('data-fullscreen')).toBe('overlay')
      } finally {
        delete el.requestFullscreen
      }
    })
  })
})
