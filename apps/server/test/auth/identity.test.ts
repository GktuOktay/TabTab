import { afterEach, describe, expect, it } from 'vitest'
import { COOKIE_NAME } from '../../src/auth/sessions.js'
import { FakeAuthenticator } from './fake-authenticator.js'
import { identityEnv, type Env, type OptionsBody } from './env.js'

let env: Env
afterEach(async () => env?.close())

const problem = (r: { json(): unknown }) => r.json() as { code: string; status: number; subcode?: string }

describe('KA-1 passkey tek yol', () => {
  it('parola ile giriş yolu yok; passkey/oturum yokken /me 401', async () => {
    env = identityEnv()
    expect((await env.req('POST', '/auth/login', { body: { password: 'x' } })).statusCode).toBe(404)
    expect((await env.req('POST', '/auth/password', { body: { password: 'x' } })).statusCode).toBe(404)
    const me = await env.req('GET', '/me')
    expect(me.statusCode).toBe(401)
    expect(problem(me).code).toBe('unauthenticated')
  })
})

describe('KA-2 ilk kayıt ve kurtarma', () => {
  it('kod → seçenekler (UV, resident, attestation none, rp.id) → doğrulama → oturum; denetim + olay çapası', async () => {
    env = identityEnv()
    const { code } = env.services.codes.issue('enroll')
    const o = await env.req('POST', '/auth/register/options', { body: { enrollCode: code } })
    expect(o.statusCode).toBe(200)
    const { nonce, options } = o.json() as OptionsBody
    expect(options.rp!.id).toBe('tabtab.home.arpa')
    expect(options.authenticatorSelection).toMatchObject({ residentKey: 'required', userVerification: 'required' })
    expect(options.attestation).toBe('none')

    const auth = new FakeAuthenticator()
    const v = await env.req('POST', '/auth/register/verify', { body: { nonce, attestation: auth.attestation(options.challenge) } })
    expect(v.statusCode).toBe(200)
    expect(v.json()).toMatchObject({ credentialId: auth.id, csrfToken: expect.any(String) })
    const c = v.cookies.find((x) => x.name === COOKIE_NAME)!
    expect(c).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict', path: '/' })
    expect(c.domain).toBeUndefined()

    const session = { cookie: c.value, csrf: (v.json() as { csrfToken: string }).csrfToken }
    expect((await env.req('GET', '/me', { session })).json()).toEqual({ kind: 'ceo', customerView: false, csrfToken: expect.any(String) })
    const rows = env.auditRows("action='credentialRegistered'")
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ actor_kind: 'ceo', via: 'rest', result: 'ok' })
    expect(env.db.prepare('SELECT COUNT(*) c FROM audit_anchor WHERE event_id = ?').get(rows[0]!.id)).toEqual({ c: 1 })
    // DB'de kayıt kodu ve ham oturum belirteci yok
    expect(JSON.stringify(env.auditRows())).not.toContain(code)
    expect(JSON.stringify(env.db.prepare('SELECT * FROM session').all())).not.toContain(session.cookie)
  })

  it('kod ikinci kullanımda ve 10 dk sonra 401; yanlış kod 401', async () => {
    env = identityEnv()
    await env.enroll()
    const used = env.services.codes.issue('enroll') // passkey varken enroll kodu: tek başına ek passkey ekleyemez
    expect((await env.req('POST', '/auth/register/options', { body: { enrollCode: used.code } })).statusCode).toBe(401)

    await env.close()
    env = identityEnv()
    const { code } = env.services.codes.issue('enroll')
    env.clock.set('2026-11-18T10:10:01.000Z')
    expect((await env.req('POST', '/auth/register/options', { body: { enrollCode: code } })).statusCode).toBe(401)
    expect((await env.req('POST', '/auth/register/options', { body: { enrollCode: 'balden-kimor-zenal-hasur-pelar-dikon-fumer-gasis' } })).statusCode).toBe(401)
    expect((await env.req('POST', '/auth/register/options', { body: { enrollCode: 'kısa' } })).statusCode).toBe(422)
  })

  it('aynı kod ikinci kez kullanılamaz (iki seçenek, tek doğrulama): ikincisi 409 enroll_used', async () => {
    env = identityEnv()
    const { code } = env.services.codes.issue('enroll')
    const a = (await env.req('POST', '/auth/register/options', { body: { enrollCode: code } })).json() as OptionsBody
    const b = (await env.req('POST', '/auth/register/options', { body: { enrollCode: code } })).json() as OptionsBody
    const x = new FakeAuthenticator()
    const y = new FakeAuthenticator()
    expect((await env.req('POST', '/auth/register/verify', { body: { nonce: a.nonce, attestation: x.attestation(a.options.challenge) } })).statusCode).toBe(200)
    const second = await env.req('POST', '/auth/register/verify', { body: { nonce: b.nonce, attestation: y.attestation(b.options.challenge) } })
    expect(second.statusCode).toBe(409)
    expect(problem(second).code).toBe('enroll_used')
  })

  it('kurtarma: oturumsuz yeni passkey; tüm oturumlar düşer, eski passkey kalır ve listelenir, recoveryUsed + urgent bildirim', async () => {
    env = identityEnv()
    const { auth: old, session } = await env.enroll()
    const { code } = env.services.codes.issue('recovery')
    const o = (await env.req('POST', '/auth/register/options', { body: { recoveryCode: code } })).json() as OptionsBody
    const fresh = new FakeAuthenticator()
    const v = await env.req('POST', '/auth/register/verify', { body: { nonce: o.nonce, attestation: fresh.attestation(o.options.challenge) } })
    expect(v.statusCode).toBe(200)
    expect(v.cookies.find((c) => c.name === COOKIE_NAME)).toBeUndefined() // kurtarma oturum açmaz
    expect((await env.req('GET', '/me', { session })).statusCode).toBe(401) // eski oturum düştü

    const s2 = await env.login(fresh)
    const me2 = (await env.req('GET', '/me', { session: s2 })).json() as { csrfToken: string }
    expect(me2).toEqual({ kind: 'ceo', customerView: false, recoveryReview: true, csrfToken: expect.any(String) })
    expect((await env.req('DELETE', '/me/recovery-review', { session: s2 })).statusCode).toBe(403) // `GET /me` CSRF belirtecini yeniledi: eski belirteç geçmez
    s2.csrf = me2.csrfToken
    const list = (await env.req('GET', '/credentials', { session: s2 })).json() as Array<{ id: string }>
    expect(list.map((c) => c.id).sort()).toEqual([old.id, fresh.id].sort())
    expect((await env.req('DELETE', '/me/recovery-review', { session: s2 })).statusCode).toBe(204)
    expect((await env.req('GET', '/me', { session: s2 })).json()).toEqual({ kind: 'ceo', customerView: false, csrfToken: expect.any(String) })
    expect(env.auditRows("action='recoveryUsed'")).toHaveLength(1)
    expect(env.notifications.list({ kind: 'ceo' }).find((n) => n.title.includes('Kurtarma'))).toMatchObject({ urgent: true })
    // kurtarma kodu tek kullanım
    expect((await env.req('POST', '/auth/register/options', { body: { recoveryCode: code } })).statusCode).toBe(401)
  })
})

describe('KA-3 oturum, çerez, CSRF, Origin', () => {
  it('yanlış ya da eksik Origin ve eksik/yanlış X-CSRF-Token ile yazma 403', async () => {
    env = identityEnv()
    const { session } = await env.enroll()
    const noOrigin = await env.req('PUT', '/me/customer-view', { session, origin: null, body: { on: true } })
    expect(noOrigin.statusCode).toBe(403)
    expect(problem(noOrigin).code).toBe('origin')
    const bad = await env.req('PUT', '/me/customer-view', { session, origin: 'https://evil.example', body: { on: true } })
    expect(problem(bad).code).toBe('origin')
    const noCsrf = await env.req('PUT', '/me/customer-view', { session, csrf: false, body: { on: true } })
    expect(noCsrf.statusCode).toBe(403)
    expect(problem(noCsrf).code).toBe('csrf')
    const wrong = await env.req('PUT', '/me/customer-view', { session: { ...session, csrf: 'x'.repeat(43) }, body: { on: true } })
    expect(problem(wrong).code).toBe('csrf')
    expect((await env.req('PUT', '/me/customer-view', { session, body: { on: true } })).statusCode).toBe(200)
    // reddedilen CSRF/Origin denetim satırı yazmaz (§20.5: sayaç + log)
    expect(env.auditRows("result='denied'")).toHaveLength(0)
  })

  it('/auth/*/verify uçlarında Origin zorunlu', async () => {
    env = identityEnv()
    const auth = new FakeAuthenticator()
    const o = (await env.req('POST', '/auth/login/options', { body: {} })).json() as OptionsBody
    const r = await env.req('POST', '/auth/login/verify', { origin: null, body: { nonce: o.nonce, assertion: auth.assertion(o.options.challenge) } })
    expect(r.statusCode).toBe(403)
    expect(problem(r).code).toBe('origin')
    expect(problem(await env.req('POST', '/auth/register/verify', { origin: 'https://x.test', body: {} })).code).toBe('origin')
  })

  it('çıkıştan sonra eski çerez 401; çıkış çerezi temizler', async () => {
    env = identityEnv()
    const { session } = await env.enroll()
    const out = await env.req('POST', '/auth/logout', { session })
    expect(out.statusCode).toBe(204)
    expect(String(out.headers['set-cookie'])).toMatch(/__Host-tt_sid=;/)
    expect((await env.req('GET', '/me', { session })).statusCode).toBe(401)
  })

  it('boşta 12 sa düşer; etkinlik süreyi uzatır; mutlak 7 gün', async () => {
    env = identityEnv()
    const { session } = await env.enroll()
    env.clock.set('2026-11-18T21:59:00.000Z') // +11 sa 59 dk
    expect((await env.req('GET', '/me', { session })).statusCode).toBe(200)
    env.clock.set('2026-11-19T09:58:00.000Z') // son etkinlikten +11 sa 59 dk
    expect((await env.req('GET', '/me', { session })).statusCode).toBe(200)
    env.clock.set('2026-11-19T22:00:00.000Z') // +12 sa 02 dk boşta
    expect((await env.req('GET', '/me', { session })).statusCode).toBe(401)

    await env.close()
    env = identityEnv()
    const s = (await env.enroll()).session
    // 11 saatte bir etkinlik: kayan süre uzar, ama 7. gün dolunca mutlak süre keser
    const start = Date.parse('2026-11-18T10:00:00.000Z')
    let t = start
    let cut = false
    for (let i = 0; i < 20 && !cut; i++) {
      t += 11 * 3600_000
      env.clock.set(new Date(t).toISOString())
      const r = await env.req('GET', '/me', { session: s })
      if (t - start < 7 * 86400_000) expect(r.statusCode).toBe(200)
      else {
        expect(r.statusCode).toBe(401)
        cut = true
      }
    }
    expect(cut).toBe(true)
  })

  it('her girişte yeni oturum belirteci; eski oturum (varsa) iptal edilir', async () => {
    env = identityEnv()
    const { auth, session } = await env.enroll()
    const s2 = await env.login(auth, { previous: session })
    expect(s2.cookie).not.toBe(session.cookie)
    expect((await env.req('GET', '/me', { session })).statusCode).toBe(401)
    expect((await env.req('GET', '/me', { session: s2 })).statusCode).toBe(200)
    expect(env.auditRows("action='login'")).toHaveLength(1)
  })

  it('çerez + Bearer birlikte 400 ambiguous_auth', async () => {
    env = identityEnv()
    const { session } = await env.enroll()
    const r = await env.req('GET', '/me', { session, headers: { authorization: 'Bearer tt_agent_x' } })
    expect(r.statusCode).toBe(400)
    expect(problem(r).code).toBe('ambiguous_auth')
  })

  it('/auth/* Bearer kabul etmez (401)', async () => {
    env = identityEnv()
    const r = await env.req('POST', '/auth/login/options', { body: {}, headers: { authorization: 'Bearer tt_agent_x' } })
    expect(r.statusCode).toBe(401)
  })
})

describe('KA-6 (giriş kısmı) assertion doğrulaması, B-16', () => {
  async function loginOptions(e: Env) {
    return (await e.req('POST', '/auth/login/options', { body: {} })).json() as { nonce: string; options: { challenge: string; userVerification: string; rpId: string; allowCredentials?: unknown[] } }
  }

  it('seçenekler: UV required, rpId; keşfedilebilir (allowCredentials yok)', async () => {
    env = identityEnv()
    const o = await loginOptions(env)
    expect(o.options).toMatchObject({ userVerification: 'required', rpId: 'tabtab.home.arpa' })
    expect(o.options.allowCredentials).toBeUndefined()
    expect(o.nonce.length).toBeGreaterThanOrEqual(16)
  })

  it('senkron passkey (signCount=0) kabul edilir, tekrar tekrar', async () => {
    env = identityEnv()
    const { auth } = await env.enroll(new FakeAuthenticator({ counter: 'zero' }))
    await env.login(auth)
    await env.login(auth)
    expect(env.db.prepare('SELECT sign_count FROM webauthn_credential').get()).toEqual({ sign_count: 0 })
  })

  it('artan sayaç kabul edilir ve saklanır; gerileyen sayaç 422 assertion_invalid + urgent bildirim', async () => {
    env = identityEnv()
    const { auth } = await env.enroll(new FakeAuthenticator({ counter: 'increment' }))
    await env.login(auth) // 1
    await env.login(auth) // 2
    expect(env.db.prepare('SELECT sign_count FROM webauthn_credential').get()).toEqual({ sign_count: 2 })
    const o = await loginOptions(env)
    const r = await env.req('POST', '/auth/login/verify', { body: { nonce: o.nonce, assertion: auth.assertion(o.options.challenge, { counter: 1 }) } })
    expect(r.statusCode).toBe(422)
    expect(problem(r).code).toBe('assertion_invalid')
    expect(env.notifications.list({ kind: 'ceo' }).some((n) => n.urgent && n.title.includes('sayacı'))).toBe(true)
    // kayıtlı sayaç korunur
    expect(env.db.prepare('SELECT sign_count FROM webauthn_credential').get()).toEqual({ sign_count: 2 })
  })

  it('yanlış clientData.type, crossOrigin=true, yanlış origin, UV yok, yanlış challenge: hepsi 401', async () => {
    env = identityEnv()
    const { auth } = await env.enroll()
    const cases = [{ type: 'webauthn.create' }, { crossOrigin: true }, { origin: 'https://evil.example' }, { noUv: true }, { challenge: 'AAAA' }]
    for (const c of cases) {
      const o = await loginOptions(env)
      const r = await env.req('POST', '/auth/login/verify', { body: { nonce: o.nonce, assertion: auth.assertion(o.options.challenge, c) } })
      expect(r.statusCode, JSON.stringify(c)).toBe(401)
    }
    expect(env.auditRows("action='login'")).toHaveLength(0)
    expect(env.logs.lines.some((l) => String(l.msg).includes('assertion rejected'))).toBe(true)
  })

  it('başka passkey ile imzalanmış assertion 401; bilinmeyen credential 401', async () => {
    env = identityEnv()
    await env.enroll()
    const stranger = new FakeAuthenticator()
    const o = await loginOptions(env)
    expect((await env.req('POST', '/auth/login/verify', { body: { nonce: o.nonce, assertion: stranger.assertion(o.options.challenge) } })).statusCode).toBe(401)
  })

  it('nonce ikinci kez kullanılamaz; 120 sn sonra geçmez', async () => {
    env = identityEnv()
    const { auth } = await env.enroll()
    const o = await loginOptions(env)
    const body = { nonce: o.nonce, assertion: auth.assertion(o.options.challenge) }
    expect((await env.req('POST', '/auth/login/verify', { body })).statusCode).toBe(200)
    expect((await env.req('POST', '/auth/login/verify', { body })).statusCode).toBe(401)

    const o2 = await loginOptions(env)
    env.clock.set('2026-11-18T10:02:01.000Z')
    expect((await env.req('POST', '/auth/login/verify', { body: { nonce: o2.nonce, assertion: auth.assertion(o2.options.challenge) } })).statusCode).toBe(401)
  })

  it('kayıtta yanlış type (webauthn.get), crossOrigin, origin ve UV yok reddedilir', async () => {
    env = identityEnv()
    for (const bad of [{ type: 'webauthn.get' }, { crossOrigin: true }, { origin: 'https://evil.example' }, { noUv: true }]) {
      const { code } = env.services.codes.issue('enroll')
      const o = (await env.req('POST', '/auth/register/options', { body: { enrollCode: code } })).json() as OptionsBody
      const r = await env.req('POST', '/auth/register/verify', { body: { nonce: o.nonce, attestation: new FakeAuthenticator().attestation(o.options.challenge, bad) } })
      expect(r.statusCode, JSON.stringify(bad)).toBe(422)
      expect(problem(r).code).toBe('assertion_invalid')
    }
    expect(env.db.prepare('SELECT COUNT(*) c FROM webauthn_credential').get()).toEqual({ c: 0 })
  })
})

describe('ek passkey, silme, oturum düşürme (KA-3, §20.4, V3.3.3)', () => {
  it('ek passkey: oturum + mevcut passkey assertion; diğer oturumlar düşer, mevcut kalır', async () => {
    env = identityEnv()
    const { auth, session } = await env.enroll()
    const other = await env.login(auth) // ikinci cihaz oturumu
    const { nonce, assertion } = await env.signed(session, auth, { subjectType: 'credential', subjectId: 'add' })
    const o = await env.req('POST', '/auth/register/options', { session, body: { assertion, nonce } })
    expect(o.statusCode).toBe(200)
    const body = o.json() as OptionsBody
    expect(body.options.excludeCredentials!.map((c) => c.id)).toEqual([auth.id])
    const second = new FakeAuthenticator()
    const v = await env.req('POST', '/auth/register/verify', { session, body: { nonce: body.nonce, attestation: second.attestation(body.options.challenge) } })
    expect(v.statusCode).toBe(200)
    expect(v.json()).toEqual({ credentialId: second.id })
    expect((await env.req('GET', '/me', { session })).statusCode).toBe(200)
    expect((await env.req('GET', '/me', { session: other })).statusCode).toBe(401)
    expect((await env.req('GET', '/credentials', { session })).json()).toHaveLength(2)
    const row = env.auditRows("action='addCredential'")[0]!
    expect(env.db.prepare('SELECT COUNT(*) c FROM audit_anchor WHERE event_id = ?').get(row.id)).toEqual({ c: 1 })
  })

  it('ek passkey: oturumsuz 401; başka konu için alınmış assertion 422', async () => {
    env = identityEnv()
    const { auth, session } = await env.enroll()
    const wrong = await env.signed(session, auth, { subjectType: 'credential', subjectId: auth.id }).catch((e: Error) => e)
    // tek passkey: silme challenge'ı alınamaz (409), bu yüzden add challenge'ını başka nonce ile yanlış kullan
    expect(wrong).toBeInstanceOf(Error)
    const fine = await env.signed(session, auth, { subjectType: 'credential', subjectId: 'add' })
    const r = await env.req('POST', '/auth/register/options', { session, body: { assertion: fine.assertion, nonce: 'A'.repeat(22) } })
    expect(r.statusCode).toBe(422)
    expect(problem(r).code).toBe('assertion_invalid')
    const anon = await env.req('POST', '/auth/register/options', { body: fine })
    expect(anon.statusCode).toBe(401)
  })

  it('son etkin passkey silinemez (409 last_credential); iki varken silinir, diğer oturumlar düşer, kayıt iptal edilir ama silinmez', async () => {
    env = identityEnv()
    const { auth, session } = await env.enroll()
    const last = await env.req('POST', '/sign/options', { session, body: { subjectType: 'credential', subjectId: auth.id } })
    expect(last.statusCode).toBe(409)
    expect(problem(last)).toMatchObject({ code: 'rule_violation', subcode: 'last_credential' })

    const a = await env.signed(session, auth, { subjectType: 'credential', subjectId: 'add' })
    const o = (await env.req('POST', '/auth/register/options', { session, body: a })).json() as OptionsBody
    const second = new FakeAuthenticator()
    await env.req('POST', '/auth/register/verify', { session, body: { nonce: o.nonce, attestation: second.attestation(o.options.challenge) } })
    const other = await env.login(second)

    const del = await env.signed(session, auth, { subjectType: 'credential', subjectId: second.id })
    const r = await env.req('DELETE', `/credentials/${second.id}`, { session, body: del })
    expect(r.statusCode).toBe(204)
    expect((await env.req('GET', '/me', { session: other })).statusCode).toBe(401)
    expect((await env.req('GET', '/credentials', { session })).json()).toHaveLength(1)
    expect(env.db.prepare('SELECT public_key IS NOT NULL AS pk, revoked_at IS NOT NULL AS rv FROM webauthn_credential WHERE id = ?').get(second.id)).toEqual({ pk: 1, rv: 1 })
    expect(env.auditRows("action='deleteCredential'")).toHaveLength(1)
    // tek kalan artık silinemez
    expect((await env.req('POST', '/sign/options', { session, body: { subjectType: 'credential', subjectId: auth.id } })).statusCode).toBe(409)
  })

  it('silme assertion\'sız 403 webauthn_required (denied satırı); başka credential için alınmış assertion 422', async () => {
    env = identityEnv()
    const { auth, session } = await env.enroll()
    const a = await env.signed(session, auth, { subjectType: 'credential', subjectId: 'add' })
    const o = (await env.req('POST', '/auth/register/options', { session, body: a })).json() as OptionsBody
    const second = new FakeAuthenticator()
    await env.req('POST', '/auth/register/verify', { session, body: { nonce: o.nonce, attestation: second.attestation(o.options.challenge) } })

    const noAssertion = await env.req('DELETE', `/credentials/${second.id}`, { session, body: {} })
    expect(noAssertion.statusCode).toBe(403)
    expect(problem(noAssertion).code).toBe('webauthn_required')
    expect(env.auditRows("result='denied' AND action='deleteCredential'")).toHaveLength(1)

    const forOther = await env.signed(session, auth, { subjectType: 'credential', subjectId: auth.id })
    const r = await env.req('DELETE', `/credentials/${second.id}`, { session, body: forOther })
    expect(r.statusCode).toBe(422)
    expect(problem(r).code).toBe('assertion_invalid')
  })
})

describe('passkey listesi ve yeniden adlandırma', () => {
  it('liste cihaz türünü verir; PATCH adı değiştirir, denetler, oturumları düşürmez; bilinmeyen 404', async () => {
    env = identityEnv()
    const { auth, session } = await env.enroll()
    const other = await env.login(auth)
    const list = (await env.req('GET', '/credentials', { session })).json() as Array<{ id: string; label: string; deviceType: string }>
    expect(list).toEqual([expect.objectContaining({ id: auth.id, label: 'Passkey 1', deviceType: 'platform' })])
    const r = await env.req('PATCH', `/credentials/${auth.id}`, { session, body: { label: '  Telefonum  ' } })
    expect(r.statusCode).toBe(200)
    expect(r.json()).toMatchObject({ id: auth.id, label: 'Telefonum' })
    expect((await env.req('GET', '/me', { session: other })).statusCode).toBe(200)
    expect(env.auditRows("action='renameCredential'")).toHaveLength(1)
    expect((await env.req('PATCH', `/credentials/${auth.id}`, { session, body: { label: '' } })).statusCode).toBe(422)
    expect((await env.req('PATCH', '/credentials/yok', { session, body: { label: 'x' } })).statusCode).toBe(404)
  })
})

describe('müşteri görünümü (§20.7)', () => {
  it('anahtar oturumda saklanır; /agents ve /credentials 404; yazma uçları 403 customer_view_readonly', async () => {
    env = identityEnv()
    const { session } = await env.enroll()
    expect((await env.req('PUT', '/me/customer-view', { session, body: { on: true } })).json()).toEqual({ on: true })
    const me = (await env.req('GET', '/me', { session })).json() as { csrfToken: string }
    expect(me).toEqual({ kind: 'ceo', customerView: true, csrfToken: expect.any(String) })
    session.csrf = me.csrfToken // `GET /me` belirteci yeniler
    expect((await env.req('GET', '/agents', { session })).statusCode).toBe(404)
    expect((await env.req('GET', '/credentials', { session })).statusCode).toBe(404)
    expect((await env.req('POST', '/agents', { session, body: { id: 'x-agent', displayName: 'X' } })).statusCode).toBe(404)
    const w = await env.req('POST', '/sign/options', { session, body: { subjectType: 'credential', subjectId: 'add' } })
    expect(w.statusCode).toBe(403)
    expect(problem(w).code).toBe('customer_view_readonly')
    expect((await env.req('PUT', '/me/customer-view', { session, body: { on: false } })).json()).toEqual({ on: false })
    expect((await env.req('GET', '/agents', { session })).statusCode).toBe(200)
  })
})

describe('KA-20 (kimliksiz sel) CEO kilitlenmez', () => {
  it('ajan adresinden 1000 kimliksiz login/options sonrası bilinen credentialId ile giriş başarılı', async () => {
    env = identityEnv()
    const { auth } = await env.enroll()
    let limited = 0
    for (let i = 0; i < 1000; i++) {
      const r = await env.req('POST', '/auth/login/options', { body: {} })
      if (r.statusCode === 429) limited++
    }
    expect(limited).toBeGreaterThanOrEqual(990)
    const blocked = await env.req('POST', '/auth/login/options', { body: {} })
    expect(blocked.statusCode).toBe(429)
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0)
    // bilinen credentialId kendi kovasında
    const o = await env.req('POST', '/auth/login/options', { body: { credentialId: auth.id } })
    expect(o.statusCode).toBe(200)
    const { nonce, options } = o.json() as OptionsBody
    expect(options.allowCredentials!.map((c) => c.id)).toEqual([auth.id])
    const v = await env.req('POST', '/auth/login/verify', { body: { nonce, assertion: auth.assertion(options.challenge) } })
    expect(v.statusCode).toBe(200)
    // kimliksiz challenge sayısı 200'ü geçmez (B-13)
    expect((env.db.prepare('SELECT COUNT(*) c FROM webauthn_challenge WHERE session_id IS NULL AND used_at IS NULL').get() as { c: number }).c).toBeLessThanOrEqual(200)
  })

  it('kimliksiz challenge toplamı 200 ile sınırlı; en eskiler silinir', async () => {
    env = identityEnv()
    for (let i = 0; i < 230; i++) env.services.challenges.create({ purpose: 'login' })
    expect((env.db.prepare('SELECT COUNT(*) c FROM webauthn_challenge').get() as { c: number }).c).toBe(200)
  })

  it('verify uçları IP başına 10/dk', async () => {
    env = identityEnv()
    let last = 0
    for (let i = 0; i < 11; i++) last = (await env.req('POST', '/auth/login/verify', { body: { nonce: 'n'.repeat(22), assertion: new FakeAuthenticator().assertion('AAAA') } })).statusCode
    expect(last).toBe(429)
  })
})
