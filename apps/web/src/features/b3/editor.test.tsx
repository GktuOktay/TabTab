import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { DocEditor } from '../specs/DocEditor'
import { mdToHtml } from '../specs/md'
import { sanitizeHtml } from '../../trustedTypes'

// WP-5: blok editörü ⇄ markdown: kod bloğu dili ([[bağ]], ```mermaid) kaybolmaz; kayıpsız gösterilemeyen belge markdown modunda açılır.
afterEach(cleanup)

const WIKI = [{ id: 'doc:D1', label: 'Mimari notu', hint: 'Belge', key: 'SR-DOK1' }]

describe('DocEditor (belge editörü)', () => {
  it('blok → markdown geçişi: mermaid dili ve [[bağ]] metni korunur', async () => {
    const md = '# Plan\n\nbkz [[SR-DOK1]]\n\n```mermaid\nflowchart LR\n  A --> B\n```\n'
    const changes: string[] = []
    render(<DocEditor initialMd={md} pinKey="S-1" guardLossless wikiSearch={() => WIKI} onChange={(m) => changes.push(m)} />)
    fireEvent.click(await screen.findByRole('radio', { name: 'Markdown' }))
    const ta = (await screen.findByLabelText('Markdown metni')) as HTMLTextAreaElement
    expect(ta.value.trim()).toBe(md.trim())
    expect(screen.queryByText(/kayıpsız gösterilemiyor/)).toBeNull()
  })

  it('iç içe liste gibi kayıplı belge markdown modunda açılır ve uyarı verir; değişiklik bildirilmez', async () => {
    const md = '- a\n  - iç\n- b\n'
    const changes: string[] = []
    render(<DocEditor initialMd={md} pinKey="S-1" guardLossless onChange={(m) => changes.push(m)} />)
    const ta = (await screen.findByLabelText('Markdown metni')) as HTMLTextAreaElement
    expect(ta.value).toBe(md)
    expect(await screen.findByText(/kayıpsız gösterilemiyor/)).toBeTruthy()
    // blok moduna dönüş denemesi: kayıplı olduğundan markdown'da kalınır
    fireEvent.click(screen.getByRole('radio', { name: 'Blok' }))
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Markdown' }).getAttribute('aria-checked')).toBe('true'))
    expect(changes).toEqual([])
  })

  it('markdown modunda yazılan metin onChange ile hemen bildirilir', async () => {
    const onChange = vi.fn()
    render(<DocEditor initialMd={'# A\n'} pinKey="S-1" guardLossless onChange={onChange} />)
    fireEvent.click(await screen.findByRole('radio', { name: 'Markdown' }))
    fireEvent.change(await screen.findByLabelText('Markdown metni'), { target: { value: '# B\n\n[[SR-DOK1]]\n' } })
    expect(onChange).toHaveBeenLastCalledWith('# B\n\n[[SR-DOK1]]\n')
  })
})

describe('Trusted Types süzgeci ve kod dili', () => {
  it('md → html: dil sınıfı üretilir; sanitizeHtml yalnız language-* sınıfını bırakır', () => {
    const html = mdToHtml('```mermaid\nA --> B\n```')
    expect(html).toBe('<pre><code class="language-mermaid">A --&gt; B</code></pre>')
    expect(sanitizeHtml(html)).toBe(html)
    expect(sanitizeHtml('<code class="evil onclick">x</code><p class="language-x">y</p>')).toBe('<code>x</code><p>y</p>')
    expect(sanitizeHtml('<svg><script>alert(1)</script></svg><p onclick="x">a</p>')).toBe('<p>a</p>')
  })
})
