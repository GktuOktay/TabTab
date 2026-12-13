import { describe, expect, it } from 'vitest'
import { bodyOptions } from '../src/index.js'

const labels = (b: string) => bodyOptions(b).map((o) => o.label)

describe('bodyOptions tablo', () => {
  const t = [
    'Soru metni.',
    '',
    '| Seçenek | Ne olur | Bedeli |',
    '|---|---|---|',
    '| **A (önerilen)** Yalnız siz | Tek kasa, tek sahip | Aile giremez |',
    '| B Siz + aile | Ortak kasa | Daha çok kurulum |',
    '',
  ].join('\n')

  it('ek metinli kalın ve düz ilk hücre', () => {
    expect(bodyOptions(t)).toEqual([
      { label: 'A · Yalnız siz', pros: 'Tek kasa, tek sahip', cons: 'Aile giremez', recommended: true },
      { label: 'B · Siz + aile', pros: 'Ortak kasa', cons: 'Daha çok kurulum', recommended: false },
    ])
  })
  it('ek metin yoksa Ne olur metni, o da yoksa yalnız anahtar', () => {
    const b = [
      '| Seçenek | Ne olur | Bedeli |',
      '| --- | --- | --- |',
      '| **A (önerilen)** | Kabul: ek ücret yok | bedel |',
      '| B | | |',
    ].join('\n')
    expect(labels(b)).toEqual(['A · Kabul: ek ücret yok', 'B'])
    expect(bodyOptions(b)[0]).toMatchObject({ recommended: true, cons: 'bedel' })
  })
  it('yalnız anahtar: açıklama etikette ise pros boş, kesildiyse tam metin pros', () => {
    const r = bodyOptions('| Seçenek | Ne olur |\n|---|---|\n| A | kısa metin |\n| B | y |')
    expect(r.map((o) => [o.label, o.pros])).toEqual([['A · kısa metin', ''], ['B · y', '']])
    const long = 'x'.repeat(500)
    const r2 = bodyOptions(`| Seçenek | Ne olur |\n|---|---|\n| A | ${long} |\n| B | y |`)
    expect(r2[0]!.pros).toBe(long)
  })
  it('kaçışlı boru ve CRLF', () => {
    const b = t.replace(/\n/g, '\r\n').replace('Tek kasa, tek sahip', 'Tek \\| kasa')
    expect(bodyOptions(b)[0]!.pros).toBe('Tek | kasa')
    expect(bodyOptions(b)).toHaveLength(2)
  })
  it('sıradan tablo şık değil', () => {
    expect(bodyOptions('| Ad | Değer |\n|---|---|\n| a | 1 |\n| b | 2 |')).toEqual([])
  })
  it('tek satır: []', () => {
    expect(bodyOptions('| Seçenek | Ne olur |\n|---|---|\n| A | x |')).toEqual([])
  })
  it('200 karaktere kesilir', () => {
    const b = `| Seçenek | Ne olur |\n|---|---|\n| A | ${'x'.repeat(500)} |\n| B | y |`
    expect(bodyOptions(b)[0]!.label.length).toBeLessThanOrEqual(200)
  })
})

describe('bodyOptions madde listesi (b)', () => {
  it('iki noktalı, iki noktasız, kod içi iki nokta, öneri', () => {
    const b = [
      'Soru.',
      '**Seçenekler:**',
      '- Evet: açıklama burada',
      '- `durum=x` (parantez); devam',
      '- Yalnız `X` (… dahil).',
      '- Kod `a: b` içinde: sonra',
      '**Öneri:** Evet. Çünkü.',
    ].join('\n')
    const r = bodyOptions(b)
    expect(r.map((o) => o.label)).toEqual(['Evet', 'durum=x (parantez); devam', 'Yalnız X (… dahil).', 'Kod a: b içinde'])
    expect(r[0]).toMatchObject({ pros: 'açıklama burada', cons: '', recommended: true })
    expect(r.filter((o) => o.recommended)).toHaveLength(1)
    expect(r[3]!.pros).toBe('sonra')
  })
  it('liste öncesi boş satır ve öneri boş satırla', () => {
    const b = '**Seçenekler:**\n\n- Evet: a\n- Hayır (v1): b\n\n**Öneri:** Hayır (v1). Gerekçe'
    const r = bodyOptions(b)
    expect(r.map((o) => o.recommended)).toEqual([false, true])
  })
  it('öneri belirsizse rozet yok', () => {
    const b = '**Seçenekler:**\n- Evet: a\n- Evet, ama: b\n**Öneri:** Evet, ama sonra'
    expect(bodyOptions(b).some((o) => o.recommended)).toBe(false)
  })
  it('öneri hiçbir etiketle başlamıyorsa rozet yok', () => {
    const b = '**Seçenekler:**\n- Evet: a\n- Hayır: b\n**Öneri:** Belki'
    expect(bodyOptions(b).some((o) => o.recommended)).toBe(false)
  })
  it('Seçenekler satırı yoksa liste şık değil', () => {
    expect(bodyOptions('Liste:\n- Evet: a\n- Hayır: b')).toEqual([])
  })
  it('tek madde: []', () => {
    expect(bodyOptions('**Seçenekler:**\n- Evet: a')).toEqual([])
  })
  it('aynı etiketli iki madde: []', () => {
    expect(bodyOptions('**Seçenekler:**\n- Evet: a\n- Evet: b')).toEqual([])
  })
})

describe('bodyOptions numaralı liste (c)', () => {
  const c = [
    'Soru.',
    '',
    '## Seçenekler',
    '',
    '1. **≤ 5.000 kişi, ≤ 100 kullanıcı** — *önerim*: Varsayım.',
    '2. **Gönüllü** — *önerim*',
    '3. **Henüz bilmiyorum**',
    '',
    '## Başka başlık',
    '1. **Dışarıda** — x',
  ].join('\n')
  it('etiket, önerim, açıklama', () => {
    expect(bodyOptions(c)).toEqual([
      { label: '≤ 5.000 kişi, ≤ 100 kullanıcı', pros: 'Varsayım.', cons: '', recommended: true },
      { label: 'Gönüllü', pros: '', cons: '', recommended: true },
      { label: 'Henüz bilmiyorum', pros: '', cons: '', recommended: false },
    ])
  })
  it('önerimsiz, açıklamalı', () => {
    const r = bodyOptions('## Seçenekler\n1. **A** — açık a\n2. **B** — açık b')
    expect(r).toEqual([
      { label: 'A', pros: 'açık a', cons: '', recommended: false },
      { label: 'B', pros: 'açık b', cons: '', recommended: false },
    ])
  })
  it('etiketten sonra ayraç açıklamaya sızmaz', () => {
    const r = bodyOptions('## Seçenekler\n1. **X**: a1\n2. **Y** : a2\n3. **Z** - a3\n4. **W** — a4')
    expect(r.map((o) => o.pros)).toEqual(['a1', 'a2', 'a3', 'a4'])
  })
  it('CRLF', () => {
    expect(bodyOptions(c.replace(/\n/g, '\r\n'))).toHaveLength(3)
  })
  it('Seçenekler başlığı olmayan numaralı liste şık değil', () => {
    expect(bodyOptions('## Adımlar\n1. **A** — x\n2. **B** — y')).toEqual([])
  })
  it('aynı etiket: []', () => {
    expect(bodyOptions('## Seçenekler\n1. **A** — x\n2. **A** — y')).toEqual([])
  })
})

describe('bodyOptions genel', () => {
  it('kod çiti içi atlanır', () => {
    const b = '```\n**Seçenekler:**\n- A: x\n- B: y\n```'
    expect(bodyOptions(b)).toEqual([])
  })
  it('12 üstü: []; 12 tamam', () => {
    const mk = (n: number) =>
      '**Seçenekler:**\n' + Array.from({ length: n }, (_, i) => `- Şık${i}: a`).join('\n')
    expect(bodyOptions(mk(12))).toHaveLength(12)
    expect(bodyOptions(mk(13))).toEqual([])
  })
  it('tablo, listeden önce gelir', () => {
    const b = '**Seçenekler:**\n- L1: a\n- L2: b\n\n| Seçenek | Ne olur |\n|---|---|\n| A | x |\n| B | y |'
    expect(labels(b)).toEqual(['A · x', 'B · y'])
  })
  it('seçenek yoksa []', () => {
    expect(bodyOptions('**Öneri:** Evet')).toEqual([])
    expect(bodyOptions('')).toEqual([])
  })
  it('büyük düşmanca gövde hızlı biter', () => {
    const bodies = [
      '|'.repeat(200_000),
      '**'.repeat(100_000),
      '`'.repeat(200_000),
      '- a: '.repeat(40_000),
      ('| Seçenek |' + ' \\|'.repeat(50)).concat('\n').repeat(2_000),
      '**Seçenekler:**\n' + '- x\n'.repeat(50_000),
      '## Seçenekler\n' + '1. **'.repeat(40_000),
      '\n'.repeat(200_000),
    ]
    const t0 = Date.now()
    for (const b of bodies) bodyOptions(b)
    expect(Date.now() - t0).toBeLessThan(2000)
  })
})

describe('bodyOptions Türkçe büyük harf ve vekil çift', () => {
  const row = (first: string) => ['| Seçenek | Ne olur |', '|---|---|', `| ${first} | x |`, '| B Koyu | y |'].join('\n')
  it('İ içeren kalın hücrede önerilen işareti etiketi bozmaz', () => {
    expect(bodyOptions(row('**A İstanbul (önerilen)**'))[0]).toMatchObject({ label: 'A İstanbul · x', recommended: true })
  })
  it('üç yazım kabul edilir: (önerilen), (Önerilen), (ÖNERİLEN)', () => {
    for (const m of ['(önerilen)', '(Önerilen)', '(ÖNERİLEN)']) {
      expect(bodyOptions(row(`**A İzmir ${m}**`))[0], m).toMatchObject({ label: 'A İzmir · x', recommended: true })
      expect(bodyOptions(row(`A İzmir ${m}`))[0], m).toMatchObject({ label: 'A · İzmir', recommended: true })
    }
  })
  it('işaret yoksa önerilen değil', () => {
    expect(bodyOptions(row('**A İstanbul**'))[0]).toMatchObject({ label: 'A İstanbul · x', recommended: false })
  })
  it('cap vekil çifti ortadan kesmez', () => {
    const b = `**Seçenekler:**\n- ${'a'.repeat(199)}😀 son: x\n- B: y`
    const l = bodyOptions(b)[0]!.label
    expect(l).toBe('a'.repeat(199))
    expect(/[\uD800-\uDBFF]$/.test(l)).toBe(false)
  })
})
