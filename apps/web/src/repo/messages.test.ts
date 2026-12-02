import { describe, expect, it } from 'vitest'
import { messageFor } from './messages'

describe('messageFor git alt kodları', () => {
  it('git_not_connected, git_ref_missing ve git_read_failed ayrı metin verir', () => {
    const a = messageFor(409, { code: 'rule_violation', subcode: 'git_not_connected' })
    const b = messageFor(409, { code: 'rule_violation', subcode: 'git_ref_missing' })
    const c = messageFor(502, { code: 'upstream_error', subcode: 'git_read_failed' })
    expect(new Set([a, b, c]).size).toBe(3)
    expect(a).toMatch(/bağlantı/i)
    expect(b).toMatch(/dal/i)
    expect(c).toMatch(/klon okunamadı/i)
  })
})
