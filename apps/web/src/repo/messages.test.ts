import { describe, expect, it } from 'vitest'
import { messageFor, RELATION_FORBIDDEN_TEXT } from './messages'
import { HttpClient } from './http-client'
import { problemResponse } from '../test/fixtures'

const viaClient = (status: number, code: string) => new HttpClient({ fetchImpl: async () => problemResponse(status, code) }).request('GET', '/x')

describe('messageFor git alt kodları', () => {
  it('git_not_connected, git_ref_missing ve git_read_failed ayrı metin verir', () => {
    const a = messageFor(409, { code: 'rule_violation', subcode: 'git_not_connected' })
    const b = messageFor(409, { code: 'rule_violation', subcode: 'git_ref_missing' })
    const c = messageFor(502, { code: 'upstream_error', subcode: 'git_read_failed' })
    expect(new Set([a, b, c]).size).toBe(3)
    expect(a).toMatch(/bağlantı/i)
    expect(b).toMatch(/dal/i)
    expect(c).toMatch(/depo okunamadı/i)
  })
})

describe('spec-0027: hata kodları', () => {
  it.each([
    ['not_configured', 'Dış bildirim kanalı yapılandırılmamış.'],
    ['step_not_available', 'Bu adım bu kurulumda yok; atlayabilirsiniz.'],
    ['step_not_verified', 'Adım doğrulanamadı; önce eksikleri giderin.'],
    ['step_not_skippable', 'Bu adım atlanamaz.'],
  ])('%s kendi metnini verir', async (code, text) => {
    expect(await viaClient(409, code)).toMatchObject({ ok: false, code, reason: text, status: 409 })
  })

  it('409 admin_exists gövdesi gerçek istemciden kodu ve metniyle gelir', async () => {
    expect(await viaClient(409, 'admin_exists')).toMatchObject({ ok: false, code: 'admin_exists', reason: 'Süper admin zaten oluşturulmuş; giriş yapın.' })
  })

  it('bilinmeyen kod http_<status> ve genel metin olur', async () => {
    expect(await viaClient(409, 'nope')).toMatchObject({ ok: false, code: 'http_409', reason: 'İşlem tamamlanamadı.' })
  })

  it('403 forbidden ve 503 verify_unavailable metinleri aynı kalır', async () => {
    expect(await viaClient(403, 'forbidden')).toMatchObject({ code: 'forbidden', reason: 'İşlem reddedildi.' })
    expect(await viaClient(503, 'verify_unavailable')).toMatchObject({ code: 'verify_unavailable', reason: 'Sunucu hatası. Yeniden deneyin.' })
  })
})

describe('spec-0043: ilişki alt kodu', () => {
  it('dependency_protected yetki metnini verir', () => {
    expect(messageFor(409, { code: 'rule_violation', subcode: 'dependency_protected' })).toBe(RELATION_FORBIDDEN_TEXT)
  })
})
