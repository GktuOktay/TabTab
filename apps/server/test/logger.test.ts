import { describe, expect, it } from 'vitest'
import { memoryLogger } from './helpers.js'

describe('pino redact (KA-27)', () => {
  it('token, çerez, assertion, enrollCode, csrfToken maskelenir', () => {
    const { logger, lines } = memoryLogger()
    logger.info(
      {
        req: { headers: { authorization: 'Bearer tt_agent_SECRET', cookie: '__Host-sid=SECRET' } },
        res: { headers: { 'set-cookie': '__Host-sid=SECRET' } },
        headers: { authorization: 'Bearer tt_agent_SECRET' },
        authorization: 'Bearer tt_agent_SECRET',
        cookie: 'SECRET',
        body: { assertion: { response: 'SECRET' }, enrollCode: 'SECRET', csrfToken: 'SECRET', token: 'tt_agent_SECRET' },
        payload: { assertion: 'SECRET', token: 'SECRET' },
        a: { b: { token: 'SECRET', assertion: 'SECRET' } },
      },
      'x',
    )
    const raw = JSON.stringify(lines)
    expect(raw).not.toContain('SECRET')
    expect(raw).toContain('[redacted]')
  })

  it('düzey adı ve ISO zaman damgası, pid/hostname yok', () => {
    const { logger, lines } = memoryLogger()
    logger.warn('w')
    expect(lines[0]).toMatchObject({ level: 'warn', msg: 'w' })
    expect(String(lines[0]?.time)).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(lines[0]).not.toHaveProperty('pid')
    expect(lines[0]).not.toHaveProperty('hostname')
  })
})
