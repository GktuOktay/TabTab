import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { canonicalLink } from './originNotice.lib'
import { OriginNotice } from './originNotice'

const at = (url: string) => vi.stubGlobal('location', new URL(url))
afterEach(() => vi.unstubAllGlobals())

describe('canonicalLink', () => {
  it.each([
    ['http://localhost:7300', '/giris', 'http://localhost:7300/giris'],
    ['http://localhost:7300', '//evil.test/x', 'http://localhost:7300/evil.test/x'],
    ['http://localhost:7300', 'giris', 'http://localhost:7300/giris'],
    ['javascript:alert(1)', '/giris', null],
    ['ftp://localhost:7300', '/giris', null],
  ])('%s + %s -> %s', (origin, path, want) => {
    expect(canonicalLink(origin, path)).toBe(want)
  })
})

describe('OriginNotice', () => {
  it('canonicalOrigin yoksa genel metin, bağlantısız', () => {
    at('http://localhost:7300/giris')
    render(<OriginNotice code="origin" canonicalOrigin={undefined} />)
    expect(screen.getByRole('alert').textContent).toBe('İstek kaynağı kabul edilmedi.')
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('sayfa loopback değilse uzak metin, bağlantısız', () => {
    at('http://192.168.1.5:7300/giris')
    render(<OriginNotice code="origin" canonicalOrigin="http://localhost:7300" />)
    expect(screen.getByRole('alert').textContent).toBe('Sunucuya yalnız kendi makinesinden localhost ile erişilebilir')
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('canonicalOrigin güvenli değilse (javascript:) bağlantı yok, uzak metin', () => {
    at('http://localhost:7300/giris')
    render(<OriginNotice code="origin" canonicalOrigin="javascript:alert(1)" />)
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.getByRole('alert').textContent).toMatch(/^Sunucuya yalnız/)
  })

  it('sayfa loopback: uyarı + arama/parçasız bağlantı', () => {
    at('http://127.0.0.1:7300/giris?a=1#x')
    render(<OriginNotice code="origin" canonicalOrigin="http://localhost:7300" />)
    expect(screen.getByRole('alert').textContent).toBe('Bu sayfayı http://localhost:7300 adresinden açın.')
    expect(screen.getByRole('link').getAttribute('href')).toBe('http://localhost:7300/giris')
  })

  it('code origin değilse hiçbir şey çizmez', () => {
    at('http://localhost:7300/giris')
    const { container } = render(<OriginNotice code="invalid" canonicalOrigin="http://localhost:7300" />)
    expect(container.textContent).toBe('')
  })
})
