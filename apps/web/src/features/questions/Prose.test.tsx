import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Prose } from './Prose'

// Tüm metinler uydurmadır.
const t = (md: string) => render(<Prose text={md} />)

describe('Prose tablo', () => {
  const MD = ['Giriş metni.', '', '| Ad | Not |', '|---|:-:|', '| Elma | **taze** |', '| Armut | `kod` ve *eğik* |', '', 'Son satır.'].join('\n')
  it('başlık + ayraç satırı gerçek tablo olur, kaydırılabilir bölgede', () => {
    t(MD)
    const region = screen.getByRole('region', { name: 'Tablo' })
    expect(region.getAttribute('tabindex')).toBe('0')
    const table = within(region).getByRole('table')
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Ad', 'Not'])
    expect(within(table).getAllByRole('row')).toHaveLength(3)
    expect(within(table).getByText('taze').tagName).toBe('STRONG')
    expect(within(table).getByText('kod').tagName).toBe('CODE')
    expect(within(table).getByText('eğik').tagName).toBe('EM')
    expect(screen.getByText('Giriş metni.').tagName).toBe('P')
    expect(screen.getByText('Son satır.').tagName).toBe('P')
    expect(document.body.textContent).not.toContain('|')
  })
  it('kaçışlı \\| hücre içinde çubuk olur', () => {
    t(['| a | b |', '|---|---|', '| x \\| y | z |'].join('\n'))
    expect(screen.getByRole('cell', { name: 'x | y' })).toBeTruthy()
  })
  it('eksik hücre boş tamamlanır, fazla hücre atılır', () => {
    t(['| a | b | c |', '|---|---|---|', '| 1 |', '| 1 | 2 | 3 | 4 |'].join('\n'))
    const rows = screen.getAllByRole('row')
    expect(within(rows[1]!).getAllByRole('cell')).toHaveLength(3)
    expect(within(rows[2]!).getAllByRole('cell').map((c) => c.textContent)).toEqual(['1', '2', '3'])
  })
  it('dış çubuksuz yazım da tablo', () => {
    t(['a | b', '--- | ---', '1 | 2'].join('\n'))
    expect(screen.getByRole('table')).toBeTruthy()
  })
  it('ayraç satırı yoksa ya da sütun sayısı uyuşmazsa paragraf kalır', () => {
    const { container } = t('Seçim a | b arasında.\nİkinci satır | var')
    expect(screen.queryByRole('table')).toBeNull()
    expect(container.querySelectorAll('p')).toHaveLength(1)
    expect(container.textContent).toContain('a | b')
    const r = t(['| a | b |', '|---|', '| 1 | 2 |'].join('\n'))
    expect(r.container.querySelectorAll('table')).toHaveLength(0)
  })
  it('HTML yorumlanmaz', () => {
    const { container } = t(['| a |', '|---|', '| <b>x</b><img src=x> |'].join('\n'))
    expect(container.querySelector('b')).toBeNull()
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByRole('cell').textContent).toBe('<b>x</b><img src=x>')
  })
  it('paragraftan hemen sonra gelen tablo da tablo', () => {
    t(['Bir önsöz', '| a | b |', '|---|---|', '| 1 | 2 |'].join('\n'))
    expect(screen.getByRole('table')).toBeTruthy()
    expect(screen.getByText('Bir önsöz').tagName).toBe('P')
  })
})

describe('Prose sıralı liste', () => {
  it('1. ile başlayan liste tek ol, her madde ayrı li', () => {
    const { container } = t('Adımlar:\n\n1. Birinci\n2. İkinci\n3. **Üçüncü**')
    const ol = container.querySelector('ol')!
    expect(within(ol).getAllByRole('listitem').map((l) => l.textContent)).toEqual(['Birinci', 'İkinci', 'Üçüncü'])
    expect(ol.getAttribute('start')).toBeNull()
  })
  it('başlangıç numarası korunur; 1) ayracı da olur', () => {
    const { container } = t('3) Üç\n4) Dört')
    const ol = container.querySelector('ol')!
    expect(ol.getAttribute('start')).toBe('3')
    expect(ol.querySelectorAll('li')).toHaveLength(2)
  })
  it('paragrafı 1. ile kesen liste ayrılır; 2. ile kesmez', () => {
    const a = t('Şunlar:\n1. a\n2. b')
    expect(a.container.querySelector('p')!.textContent).toBe('Şunlar:')
    expect(a.container.querySelectorAll('ol li')).toHaveLength(2)
    const b = t('Toplam\n2. madde gibi görünen')
    expect(b.container.querySelector('ol')).toBeNull()
  })
  it('numara sonrası boşluk yoksa liste değil', () => {
    const { container } = t('1.5 sürüm\n2024-01-01')
    expect(container.querySelector('ol')).toBeNull()
  })
})

describe('Prose satır içi', () => {
  it('*tek yıldız* eğik; yıldız çevresi boşlukluysa düz metin', () => {
    const { container } = t('Bu *önemli* bir şey, 2 * 3 * 4 ise çarpım.')
    expect(container.querySelectorAll('em')).toHaveLength(1)
    expect(container.querySelector('em')!.textContent).toBe('önemli')
    expect(container.textContent).toContain('2 * 3 * 4')
  })
  it('kapanmayan işaretler düz metin kalır; mevcut kalın ve kod aynı', () => {
    const { container } = t('Düz **kalın** ve `kod`, sonra **açık kalan')
    expect(container.querySelector('strong')!.textContent).toBe('kalın')
    expect(container.querySelector('code')!.textContent).toBe('kod')
    expect(container.textContent).toContain('**açık kalan')
  })
  it('düşmanca uzun girdi hızlı biter', () => {
    const t0 = Date.now()
    const { unmount } = t('*a '.repeat(30_000) + '\n\n' + '**'.repeat(30_000) + '\n\n' + '| a '.repeat(10_000))
    unmount()
    expect(Date.now() - t0).toBeLessThan(3000)
  })
})
