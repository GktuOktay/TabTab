import { describe, expect, it } from 'vitest'
import { loadConfig } from '../../src/config.js'
import { originAccepted } from '../../src/http/origin.js'

// 0009 AC-8: saf Origin/Host kararı (yerel kip loopback kümesi; ham başlık, kırpma/çözümleme yok).
const local = loadConfig({ TABTAB_ORIGIN: 'http://localhost:7300' })
const ok = (o: unknown, h: unknown, c = local) => originAccepted(c, o, h)

describe('originAccepted (yerel kip, http://localhost:7300)', () => {
  it.each([
    ['http://localhost:7300', 'localhost:7300'],
    ['http://127.0.0.1:7300', '127.0.0.1:7300'],
    ['http://[::1]:7300', '[::1]:7300'],
    ['http://127.0.0.1:7300', 'LOCALHOST:7300'],
  ])('kabul: %s + %s', (o, h) => expect(ok(o, h)).toBe(true))

  it('kanonik Origin her Host ile geçer (REQ-4)', () => {
    expect(ok('http://localhost:7300', 'evil.test:1')).toBe(true)
    expect(ok('http://localhost:7300', undefined)).toBe(true)
  })

  it.each(['localhost.:7300', 'user@localhost:7300', 'localhost:7300/x', ' localhost:7300', 'evil.test:7300', 'localhost:7301', 'localhost'])('red Host: %s', (h) =>
    expect(ok('http://127.0.0.1:7300', h)).toBe(false))

  it.each(['HTTP://127.0.0.1:7300', 'http://LOCALHOST:7300', 'http://127.0.0.1:7300 ', 'http://127.0.0.1:7301', 'http://localhost', 'https://localhost:7300', 'http://192.168.1.5:7300', 'http://localhost.evil.test:7300', 'http://127.0.0.1.evil.test:7300', 'http://foo.localhost:7300', 'http://127.0.0.2:7300', 'http://localhost.:7300', 'null', 'http://127.0.0.1:7300,http://localhost:7300', ''])(
    'red Origin: %j',
    (o) => expect(ok(o, '127.0.0.1:7300')).toBe(false),
  )

  it('dizi ya da undefined (eksik/tekrarlı) red', () => {
    expect(ok(undefined, '127.0.0.1:7300')).toBe(false)
    expect(ok(['http://127.0.0.1:7300', 'http://127.0.0.1:7300'], '127.0.0.1:7300')).toBe(false)
    expect(ok('http://127.0.0.1:7300', undefined)).toBe(false)
    expect(ok('http://127.0.0.1:7300', ['127.0.0.1:7300'])).toBe(false)
    expect(ok('http://127.0.0.1:7300', '127.0.0.1:7300, 127.0.0.1:7300')).toBe(false)
  })

  it('port 80: portsuz biçim; :80 yazımı red', () => {
    const c = loadConfig({ TABTAB_ORIGIN: 'http://localhost' })
    expect(ok('http://127.0.0.1', '127.0.0.1', c)).toBe(true)
    expect(ok('http://127.0.0.1:80', '127.0.0.1', c)).toBe(false)
    expect(ok('http://127.0.0.1', '127.0.0.1:80', c)).toBe(false)
  })

  it('IP kanoniği: 127.0.0.1 yapılandırması localhost Origin kabul eder', () => {
    const c = loadConfig({ TABTAB_ORIGIN: 'http://127.0.0.1:7300' })
    expect(ok('http://localhost:7300', 'localhost:7300', c)).toBe(true)
  })

  it.each(['https://tabtab.home.arpa', 'https://localhost:7300', 'http://tabtab.lan:7300', 'http://127.0.0.2:7300'])('ağ kipi %s: yalnız tam eşitlik', (origin) => {
    const c = loadConfig({ TABTAB_ORIGIN: origin })
    expect(c.localOrigins).toEqual([origin])
    expect(ok(origin, 'x', c)).toBe(true)
    expect(ok('http://127.0.0.1:7300', '127.0.0.1:7300', c)).toBe(false)
    expect(ok('http://localhost:7300', 'localhost:7300', c)).toBe(false)
  })
})
