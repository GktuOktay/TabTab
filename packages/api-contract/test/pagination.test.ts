import { describe, expect, it } from 'vitest'
import { Cursor, PageQuery, base64urlDecode, base64urlEncode, decodeCursor, encodeCursor, pageOf, sortOf, z } from '../src/index.js'

const ID = '01J9Z3K8M6Q4W2T7V5X1B0C8DE'

describe('imleç', () => {
  it('gidiş-dönüş', () => {
    const c = encodeCursor(['2026-11-18T10:00:00.000Z', 3, null], ID)
    expect(c).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(decodeCursor(c)).toEqual({ ok: true, values: ['2026-11-18T10:00:00.000Z', 3, null], id: ID })
    expect(Cursor.safeParse(c).success).toBe(true)
  })
  it('base64url Buffer ile aynı çıktıyı verir (UTF-8 dahil)', () => {
    for (const s of ['', 'a', 'ab', 'abc', 'İş şğü 😀', '{"a":[1,2,3]}']) {
      expect(base64urlEncode(s)).toBe(Buffer.from(s, 'utf8').toString('base64url'))
      expect(base64urlDecode(base64urlEncode(s))).toBe(s)
    }
  })
  it('biçim dışı imleç reddedilir (400 bad_cursor)', () => {
    const bad = ['', '!!!', 'abc', base64urlEncode('not json'), base64urlEncode('{}'), base64urlEncode('[]'), base64urlEncode('["x"]'), base64urlEncode('[{"a":1},"' + ID + '"]'), base64urlEncode('[1,2]')]
    for (const c of bad) {
      expect(decodeCursor(c).ok).toBe(false)
      expect(Cursor.safeParse(c).success).toBe(false)
    }
  })
  it('geçersiz UTF-8 baytları reddedilir', () => {
    expect(base64urlDecode('_w')).toBeNull()
  })
})

describe('sayfa sorgusu', () => {
  it('varsayılan 50, en çok 200', () => {
    expect(PageQuery.parse({}).limit).toBe(50)
    expect(PageQuery.parse({ limit: '200' }).limit).toBe(200)
    expect(PageQuery.safeParse({ limit: '201' }).success).toBe(false)
    expect(PageQuery.safeParse({ limit: '0' }).success).toBe(false)
  })
  it('bilinmeyen sorgu anahtarı reddedilir', () => {
    expect(PageQuery.safeParse({ nope: 1 }).success).toBe(false)
  })
  it('sayfa yanıtı {items,nextCursor,total}', () => {
    const P = pageOf(z.string())
    expect(P.safeParse({ items: ['a'], nextCursor: null, total: 1 }).success).toBe(true)
    expect(P.safeParse({ items: ['a'], nextCursor: 'x!', total: 1 }).success).toBe(false)
    expect(P.safeParse({ items: [], total: 0 }).success).toBe(false)
  })
})

describe('sort', () => {
  const S = sortOf(['updated', 'priority'] as const)
  it('updated:desc,priority:asc', () => {
    expect(S.parse('updated:desc,priority:asc')).toEqual([{ key: 'updated', dir: 'desc' }, { key: 'priority', dir: 'asc' }])
    expect(S.parse('updated')).toEqual([{ key: 'updated', dir: 'asc' }])
  })
  it('bilinmeyen alan ya da yön reddedilir', () => {
    expect(S.safeParse('title:asc').success).toBe(false)
    expect(S.safeParse('updated:up').success).toBe(false)
    expect(S.safeParse('updated:asc:x').success).toBe(false)
  })
})
