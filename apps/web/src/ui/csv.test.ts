import { describe, expect, it } from 'vitest'
import { CSV_BOM, csvCell, toCsv } from './csv'

describe('csvCell (formül enjeksiyonu ve kaçış)', () => {
  it('= + - @ sekme ve CR ile başlayan metni tek tırnakla önekler', () => {
    expect(csvCell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`)
    expect(csvCell('+SUM(A1)')).toBe("'+SUM(A1)")
    expect(csvCell('-2+3')).toBe("'-2+3")
    expect(csvCell('@cmd')).toBe("'@cmd")
    expect(csvCell('\tgizli')).toBe("'\tgizli")
  })

  it('sayı ve boole formül sayılmaz (negatif sayı olduğu gibi kalır)', () => {
    expect(csvCell(-5)).toBe('-5')
    expect(csvCell(0)).toBe('0')
    expect(csvCell(true)).toBe('true')
  })

  it('ayraç, tırnak ve satır sonu olan metin tırnaklanır; tırnaklar iki katına çıkar', () => {
    expect(csvCell('a;b')).toBe('"a;b"')
    expect(csvCell('say "merhaba"')).toBe('"say ""merhaba"""')
    expect(csvCell('satır1\nsatır2')).toBe('"satır1\nsatır2"')
  })

  it('boş değer boş hücre; Türkçe karakterler olduğu gibi; Date ISO', () => {
    expect(csvCell(null)).toBe('')
    expect(csvCell(undefined)).toBe('')
    expect(csvCell('Ğüşiöç ı İ')).toBe('Ğüşiöç ı İ')
    expect(csvCell(new Date('2026-11-19T00:00:00.000Z'))).toBe('2026-11-19T00:00:00.000Z')
  })

  it('düz metin değişmez', () => {
    expect(csvCell('Bekleyen soru')).toBe('Bekleyen soru')
  })
})

describe('toCsv', () => {
  it('UTF-8 BOM ile başlar, Türkçe başlıkları ve süzülmüş satırları yazar', () => {
    const rows = [
      { key: 'S-1', title: 'Hangi DB?', asker: '=ajan' },
      { key: 'S-2', title: 'Ödeme; kart', asker: 'ceo' },
    ]
    const text = toCsv([{ header: 'No', value: (r) => r.key }, { header: 'Soru', value: (r) => r.title }, { header: 'Soran', value: (r) => r.asker }], rows)
    expect(text.startsWith(CSV_BOM)).toBe(true)
    expect(text).toBe(`${CSV_BOM}No;Soru;Soran\r\nS-1;Hangi DB?;'=ajan\r\nS-2;"Ödeme; kart";ceo\r\n`)
  })

  it('satır yoksa yalnız başlık', () => {
    expect(toCsv([{ header: 'No', value: () => '' }], [])).toBe(`${CSV_BOM}No\r\n`)
  })
})
