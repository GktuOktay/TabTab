import { afterEach, describe, expect, it } from 'vitest'
import { highlightRanges, markText, queryTerms } from '../../src/search/highlight.js'
import { toMatchQuery } from '../../src/search/service.js'
import { b3Env, type B3Env, type Json } from './env.js'

// CB-6: tek belirteç + tek karakter => tam sözcük `"x"`; başka her sorgu bugünkü `"xx"*` dizesiyle aynı.
let w: B3Env
afterEach(async () => w?.close())

describe('toMatchQuery: tek harfli sorgu', () => {
  it('yalnız TEK belirteç ve TEK karakter tam sözcük olur', () => {
    expect(toMatchQuery('a')).toBe('"a"')
    expect(toMatchQuery('  A. ')).toBe('"A"')
    expect(toMatchQuery('5')).toBe('"5"')
    expect(toMatchQuery('İ')).toBe('"I"')
    expect(toMatchQuery('ı')).toBe('"i"')
    expect(toMatchQuery('ş')).toBe('"ş"')
    expect(toMatchQuery('𝒜')).toBe('"𝒜"') // vekil çift: tek karakter
    expect(toMatchQuery('😀a')).toBe('"a"') // simge belirteç değil; kalan tek belirteç tek harfli
  })

  it('çok sözcüklü ve 2+ harfli sorgular bugünkü dizeyle birebir aynı', () => {
    expect(toMatchQuery('plan a')).toBe('"plan" "a"*')
    expect(toMatchQuery('a plan')).toBe('"a" "plan"*')
    expect(toMatchQuery('a b')).toBe('"a" "b"*')
    expect(toMatchQuery('ab')).toBe('"ab"*')
    expect(toMatchQuery('şş')).toBe('"şş"*')
    expect(toMatchQuery('𝒜𝒜')).toBe('"𝒜𝒜"*')
    expect(toMatchQuery('1 2 3 4 5 6 7 8 9 x')).toBe('"1" "2" "3" "4" "5" "6" "7" "8"*')
    expect(toMatchQuery('a-b')).toBe('"a" "b"*')
    expect(toMatchQuery('!!!')).toBeNull()
  })
})

describe('vurgu aynı kuralı izler', () => {
  it('tek harfli sorguda yalnız o tek harfli sözcük işaretlenir; "plan a" önek kalır', () => {
    expect(markText('A seçeneği alma', queryTerms('a'))).toBe('[[A]] seçeneği alma')
    expect(markText('Madde 5 ve 55', queryTerms('5'))).toBe('Madde [[5]] ve 55')
    expect(markText('plan alma', queryTerms('plan a'))).toBe('[[plan]] [[alma]]')
    expect(highlightRanges('alma', queryTerms('ab'))).toEqual([])
    expect(markText('abc', queryTerms('ab'))).toBe('[[abc]]')
  })
})

describe('arama: tek harf', () => {
  const search = (q: string) => w.ceo('GET', `/search?q=${encodeURIComponent(q)}`)
  const titles = (r: { json(): unknown }): string[] => (r.json() as { items: Json[] }).items.map((i) => String(i.title)).sort()

  it('"A" yalnız tek harfli "A" sözcüğünü içerenleri getirir; 2. harfte önek geri gelir', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    await w.issue(p.id, { title: 'A seçeneği', body: 'x' })
    await w.issue(p.id, { title: 'alma işi', body: 'x' })
    await w.issue(p.id, { title: 'plan a taslağı', body: 'x' })
    await w.issue(p.id, { title: 'Madde 5', body: 'x' })
    expect(titles(await search('a'))).toEqual(['A seçeneği', 'plan a taslağı'])
    expect(titles(await search('5'))).toEqual(['Madde 5'])
    expect(titles(await search('al'))).toEqual(['alma işi'])
    expect(titles(await search('plan a'))).toEqual(['plan a taslağı'])
    expect(titles(await search('plan ta'))).toEqual(['plan a taslağı'])
  })
})
