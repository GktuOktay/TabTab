import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useState } from 'react'
import { AutoTextarea } from './AutoTextarea'
import { Textarea } from './Form'

// jsdom yerleşim yapmaz: scrollHeight içerik satırı sayısından türetilir (20px/satır).
let proto: PropertyDescriptor | undefined
beforeEach(() => {
  proto = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'scrollHeight')
  Object.defineProperty(HTMLTextAreaElement.prototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLTextAreaElement) {
      return Math.max(60, (this.value.split('\n').length || 1) * 20)
    },
  })
})
afterEach(() => {
  if (proto) Object.defineProperty(HTMLTextAreaElement.prototype, 'scrollHeight', proto)
  else delete (HTMLTextAreaElement.prototype as unknown as Record<string, unknown>).scrollHeight
})

function Controlled({ max }: { max?: number | string }) {
  const [v, setV] = useState('')
  return <AutoTextarea aria-label="metin" value={v} onChange={(e) => setV(e.target.value)} {...(max !== undefined ? { maxHeight: max } : {})} />
}

describe('AutoTextarea', () => {
  it('varsayılan en az 3 satır; içerik büyüdükçe yükseklik artar, iç kaydırma çubuğu yok, üst sınır yok', () => {
    render(<Controlled />)
    const ta = screen.getByLabelText('metin') as HTMLTextAreaElement
    expect(ta.rows).toBe(3)
    expect(ta.style.height).toBe('60px')
    fireEvent.change(ta, { target: { value: Array.from({ length: 30 }, (_, i) => `satır ${i}`).join('\n') } })
    expect(ta.style.height).toBe('600px') // 30 satır: sınır yok
    expect(ta.style.overflowY).toBe('hidden')
    fireEvent.change(ta, { target: { value: 'tek' } })
    expect(ta.style.height).toBe('60px') // küçülür
  })

  it('maxHeight verilirse (istisna: sohbet yazma kutusu) o sınırda durur ve kendi içinde kayar', () => {
    render(<Controlled max={200} />)
    const ta = screen.getByLabelText('metin') as HTMLTextAreaElement
    fireEvent.change(ta, { target: { value: Array.from({ length: 30 }, () => 'x').join('\n') } })
    expect(ta.style.height).toBe('200px')
    expect(ta.style.overflowY).toBe('auto')
  })

  it('form Textarea de otomatik uzar (cevap, yorum, gerekçe alanları)', () => {
    function F() {
      const [v, setV] = useState('')
      return <Textarea label="Gerekçe" rows={3} value={v} onChange={(e) => setV(e.target.value)} />
    }
    render(<F />)
    const ta = screen.getByLabelText('Gerekçe') as HTMLTextAreaElement
    expect(ta.className).toContain('autota')
    fireEvent.change(ta, { target: { value: 'a\nb\nc\nd\ne\nf\ng\nh' } })
    expect(ta.style.height).toBe('160px')
  })
})
