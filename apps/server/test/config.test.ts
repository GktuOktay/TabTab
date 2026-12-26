import { describe, expect, it } from 'vitest'
import { ConfigError, DEFAULT_TRUSTED_PROXY, loadConfig } from '../src/config.js'

describe('config', () => {
  it('varsayılanlar: yalnız Caddy proxy, sabit origin', () => {
    const c = loadConfig({})
    expect(c.port).toBe(3000)
    expect(c.origin).toBe('https://tabtab.home.arpa')
    expect(c.trustedProxy).toEqual([DEFAULT_TRUSTED_PROXY])
    expect(c.webDir).toBeUndefined()
  })

  it('boş dize ayarlanmamış sayılır', () => {
    expect(loadConfig({ PORT: '', TABTAB_WEB_DIR: '' }).port).toBe(3000)
  })

  it('geçersiz değerde ConfigError (alan adıyla)', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(ConfigError)
    expect(() => loadConfig({ TABTAB_LOG_LEVEL: 'loud' })).toThrow(/TABTAB_LOG_LEVEL/)
    expect(() => loadConfig({ TABTAB_ORIGIN: 'https://tabtab.home.arpa/path' })).toThrow(ConfigError)
  })

  it.each(['true', '127.0.0.1', '0.0.0.0/0', '10.0.0.0/8', '172.30.0.0/16', '172.30.0.2/32,0.0.0.0/0', 'caddy'])(
    'TABTAB_TRUSTED_PROXY=%s reddedilir',
    (v) => {
      expect(() => loadConfig({ TABTAB_TRUSTED_PROXY: v })).toThrow(/TABTAB_TRUSTED_PROXY/)
    },
  )

  it('dar blok kabul edilir', () => {
    expect(loadConfig({ TABTAB_TRUSTED_PROXY: '172.30.0.2/32, 172.30.0.3' }).trustedProxy).toEqual(['172.30.0.2/32', '172.30.0.3'])
  })

  it('yerel kip: localOrigins/localHosts (0009 REQ-2, AC-6)', () => {
    const l = loadConfig({ TABTAB_ORIGIN: 'http://localhost:7300' })
    expect(l.localOrigins).toEqual(['http://localhost:7300', 'http://127.0.0.1:7300', 'http://[::1]:7300'])
    expect(l.localHosts).toEqual(['localhost:7300', '127.0.0.1:7300', '[::1]:7300'])
    expect(l.localMode).toBe(true)
    const p80 = loadConfig({ TABTAB_ORIGIN: 'http://localhost' })
    expect(p80.localHosts).toEqual(['localhost', '127.0.0.1', '[::1]'])
    const net = loadConfig({})
    expect([net.localMode, net.localOrigins, net.localHosts]).toEqual([false, ['https://tabtab.home.arpa'], []])
  })
})

describe('config: oturum çerezi (spec 0010)', () => {
  it.each([
    ['http://localhost:7300', 'tt_sid_7300', false],
    ['http://127.0.0.1:5186', 'tt_sid_5186', false],
    ['http://[::1]:7300', 'tt_sid_7300', false],
    ['http://localhost', 'tt_sid_80', false],
    ['https://localhost:7300', '__Host-tt_sid', true],
    ['http://192.168.1.5:7300', '__Host-tt_sid', true],
    ['http://127.0.0.2:7300', '__Host-tt_sid', true],
    ['https://tabtab.home.arpa', '__Host-tt_sid', true],
  ])('%s -> %s', (origin, name, secure) => {
    expect(loadConfig({ TABTAB_ORIGIN: origin }).sessionCookie).toEqual({ name, secure })
  })
})

describe('config: TABTAB_SETUP_OPEN_SOURCE (spec 0025)', () => {
  it('tek IP kabul edilir; boş = ayar yok', () => {
    expect(loadConfig({ TABTAB_SETUP_OPEN_SOURCE: '172.30.0.1' }).setupOpenSource).toBe('172.30.0.1')
    expect(loadConfig({ TABTAB_SETUP_OPEN_SOURCE: 'fd00::1' }).setupOpenSource).toBe('fd00::1')
    expect(loadConfig({ TABTAB_SETUP_OPEN_SOURCE: '' }).setupOpenSource).toBeUndefined()
  })

  it.each(['172.30.0.1,127.0.0.1', '172.30.0.0/24', '172.30.0.1/32', 'localhost', 'fe80::1%en0', '*', ' '])('"%s" her kipte açılışı durdurur', (v) => {
    for (const origin of ['http://localhost:7300', 'https://tabtab.home.arpa']) {
      expect(() => loadConfig({ TABTAB_ORIGIN: origin, TABTAB_SETUP_OPEN_SOURCE: v })).toThrow(/TABTAB_SETUP_OPEN_SOURCE/)
    }
  })
})
