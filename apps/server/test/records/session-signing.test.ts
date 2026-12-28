import { afterEach, describe, expect, it } from 'vitest'
import { anchorsSpooled } from '../db/testdb.js'
import { asSystem } from '../helpers.js'
import { problem } from '../work/env.js'
import { body, etagOf, recEnv, type Json, type RecEnv } from './env.js'

// ADR-0008: oturumlu süper admin spec imzalar ve onayları verir (WebAuthn şart değil). İmza gövde özetine ve sürüme bağlıdır;
// 1 karakter değişirse geçersiz; ajan hiçbir koşulda imzalayamaz/onaylayamaz/yanıtlayamaz.

let w: RecEnv
afterEach(async () => w?.close())

/** İmzaya hazır (awaiting_signature) lane 1 spec. */
async function ready(projectId: string) {
  const { spec } = await w.spec(projectId, 1)
  expect((await w.submit(spec.id)).statusCode).toBe(200)
  return (await w.getSpec(spec.id)).spec as Json
}

describe('oturumla imza (method=session)', () => {
  it('assertion/nonce olmadan imza 200: method=session, signatureValid=true, sentinel credential iptalli, denetim `signSpec` (authMethod yok passkey değil)', async () => {
    w = await recEnv()
    const p = await w.project()
    const spec = await ready(p.id)
    const cur = await w.getSpec(spec.id)
    const r = await w.ceoMatch('POST', `/specs/${spec.id}/sign`, cur.etag, { versionN: spec.versionN, bodyHash: spec.bodyHash })
    expect(r.statusCode, r.body).toBe(200)
    expect(body(r)).toMatchObject({ signature: { by: 'ceo', versionN: 1, method: 'session', bodyHash: spec.bodyHash, signatureValid: true, credentialRevoked: false } })
    expect(w.env.db.prepare('SELECT credential_id, proof_kind, nonce IS NOT NULL AS n FROM signature WHERE spec_id = ?').get(spec.id)).toEqual({ credential_id: 'session', proof_kind: 'session', n: 1 })
    // sentinel passkey sayılmaz: etkin passkey listesi/sayısı etkilenmez
    expect(await asSystem(() => w.env.services.identity.activeCredentialCount())).toBe(1)
    const sigs = body(await w.ceo('GET', `/specs/${spec.id}/signatures`))
    expect(sigs).toMatchObject([{ versionN: 1, method: 'session', signatureValid: true, credentialRevoked: false }])
    const a = w.env.auditRows("action='signSpec'")
    expect(a).toHaveLength(1)
    expect(JSON.parse(a[0]!.payload_json)).toMatchObject({ method: 'session' })
    expect(JSON.parse(a[0]!.payload_json).credentialId).toBeUndefined()
    await anchorsSpooled(w.env.db)
    expect(w.env.spool.entries.filter((e) => e.kind === 'sign' && e.event_id === a[0]!.id)).toHaveLength(1)
    expect(body(await w.ceo('GET', `/specs/${spec.id}`))).toMatchObject({ status: 'signed', signature: { method: 'session', signatureValid: true } })
  })

  it('gövde özeti ve sürüm bağlaması: yanlış özet/sürüm 409; imzadan sonra 1 karakter değişince imza geçersiz (revize: imza düşer, spec imzasız)', async () => {
    w = await recEnv()
    const p = await w.project()
    const spec = await ready(p.id)
    const cur = await w.getSpec(spec.id)
    const wrongHash = await w.ceoMatch('POST', `/specs/${spec.id}/sign`, cur.etag, { versionN: 1, bodyHash: 'a'.repeat(64) })
    expect([wrongHash.statusCode, problem(wrongHash).code]).toEqual([409, 'version_conflict'])
    const wrongN = await w.ceoMatch('POST', `/specs/${spec.id}/sign`, cur.etag, { versionN: 2, bodyHash: spec.bodyHash })
    expect([wrongN.statusCode, problem(wrongN).code]).toEqual([409, 'version_conflict'])
    expect((await w.ceo('POST', `/specs/${spec.id}/sign`, { body: { versionN: 1, bodyHash: spec.bodyHash } })).statusCode).toBe(428) // ETag şart
    const ok = await w.ceoMatch('POST', `/specs/${spec.id}/sign`, cur.etag, { versionN: 1, bodyHash: spec.bodyHash })
    expect(ok.statusCode, ok.body).toBe(200)
    const signed = (await w.getSpec(spec.id)).spec
    expect(signed.signature.signatureValid).toBe(true)

    // Gövde altyapıda 1 karakter oynarsa (kurcalama) imza geçersiz görünür: özet artık güncel gövdeyle eşleşmez.
    w.env.db.exec('DROP TRIGGER IF EXISTS spec_version_immutable_update')
    w.env.db.prepare('UPDATE spec_version SET body_hash = ? WHERE spec_id = ? AND n = 1').run('b'.repeat(64), spec.id)
    const tampered = (await w.getSpec(spec.id)).spec
    expect(tampered.signature.signatureValid).toBe(false)
  })

  it('revize (yeni sürüm): önceki imza düşer ve geçersiz sayılır; yeni sürüm yeniden imzalanır', async () => {
    w = await recEnv()
    const p = await w.project()
    const spec = await ready(p.id)
    const cur = await w.getSpec(spec.id)
    expect((await w.ceoMatch('POST', `/specs/${spec.id}/sign`, cur.etag, { versionN: 1, bodyHash: spec.bodyHash })).statusCode).toBe(200)
    const rev = await w.ceoMatch('POST', `/specs/${spec.id}/versions`, etagOf(await w.ceo('GET', `/specs/${spec.id}`)), { body: `${spec.body}!`, note: 'bir karakter' })
    expect(rev.statusCode, rev.body).toBeLessThan(300)
    const after = (await w.getSpec(spec.id)).spec
    expect(after).toMatchObject({ versionN: 2, signature: null })
    expect(after.signatureHistory[0]).toMatchObject({ versionN: 1, method: 'session', signatureValid: false })
    expect(after.bodyHash).not.toBe(spec.bodyHash)
  })

  it('politika spec_sign=webauthn (isteğe bağlı ek sıkılık): oturum tek başına yetmez 403 webauthn_required; passkey ile imza method=passkey', async () => {
    w = await recEnv()
    const p = await w.project()
    expect((await w.ceo('PUT', '/approval-policies/spec_sign', { body: { mode: 'webauthn' } })).statusCode).toBe(200)
    const spec = await ready(p.id)
    const cur = await w.getSpec(spec.id)
    const none = await w.ceoMatch('POST', `/specs/${spec.id}/sign`, cur.etag, { versionN: 1, bodyHash: spec.bodyHash })
    expect([none.statusCode, problem(none).code]).toEqual([403, 'webauthn_required'])
    const s = await w.signedFor({ subjectType: 'spec', subjectId: spec.id, versionN: 1 })
    const ok = await w.ceoMatch('POST', `/specs/${spec.id}/sign`, cur.etag, { versionN: 1, bodyHash: spec.bodyHash, ...s })
    expect(ok.statusCode, ok.body).toBe(200)
    expect(body(ok)).toMatchObject({ signature: { method: 'passkey', signatureValid: true } })
  })

  it('imza onayı decide ile oturumla verilir (tek imza yolu): approved + method=session; versionN/bodyHash şart', async () => {
    w = await recEnv()
    const p = await w.project()
    const spec = await ready(p.id)
    const a = body<{ items: Json[] }>(await w.ceo('GET', '/approvals?f.status=pending')).items[0]!
    const bare = await w.ceoMatch('POST', `/approvals/${a.id}/decide`, `W/"${a.id}:1"`, { decision: 'approved' })
    expect(bare.statusCode).toBe(422)
    const ok = await w.ceoMatch('POST', `/approvals/${a.id}/decide`, `W/"${a.id}:1"`, { decision: 'approved', note: 'tamam', versionN: 1, bodyHash: spec.bodyHash })
    expect(ok.statusCode, ok.body).toBe(200)
    expect(body(ok)).toMatchObject({ status: 'approved', decision: { by: 'ceo' } })
    expect(body(await w.ceo('GET', `/specs/${spec.id}`))).toMatchObject({ status: 'signed', signature: { method: 'session', signatureValid: true } })
  })
})

describe('ajan hiçbir koşulda imzalayamaz, onaylayamaz, karar kabul edemez', () => {
  it('ajan Bearer ile sign / decide / accept / politika değiştirme 403 agent_not_allowed (assertion olsun olmasın); veri değişmez', async () => {
    w = await recEnv()
    const p = await w.project()
    const spec = await ready(p.id)
    const cur = await w.getSpec(spec.id)
    const ag = await w.agent('rogue', ['read', 'write:specs', 'write:approvals', 'write:questions', 'write:issues', 'write:comments', 'write:docs'])
    const sign = await ag.req('POST', `/specs/${spec.id}/sign`, { body: { versionN: 1, bodyHash: spec.bodyHash }, headers: { 'if-match': cur.etag } })
    expect([sign.statusCode, problem(sign).code]).toEqual([403, 'agent_not_allowed'])
    const a = body<{ items: Json[] }>(await w.ceo('GET', '/approvals?f.status=pending')).items[0]!
    const dec = await ag.req('POST', `/approvals/${a.id}/decide`, { body: { decision: 'approved', versionN: 1, bodyHash: spec.bodyHash }, headers: { 'if-match': `W/"${a.id}:1"` } })
    expect([dec.statusCode, problem(dec).code]).toEqual([403, 'agent_not_allowed'])
    const pol = await ag.req('PUT', '/approval-policies/git_tag', { body: { mode: 'auto' } })
    expect([pol.statusCode, problem(pol).code]).toEqual([403, 'agent_not_allowed'])
    const tok = await ag.req('POST', '/agents/rogue/tokens', { body: { scopes: ['read'], projects: '*', ttlDays: 1 } })
    expect(tok.statusCode).toBe(403)
    expect(w.env.db.prepare('SELECT COUNT(*) c FROM signature').get()).toEqual({ c: 0 })
    expect(body(await w.ceo('GET', `/specs/${spec.id}`)).status).toBe('awaiting_signature')
    expect(etagOf(await w.ceo('GET', `/specs/${spec.id}`))).toBe(cur.etag)
  })

  it('oturum yokken (çerezsiz, Bearer\'sız) sign 401', async () => {
    w = await recEnv()
    const p = await w.project()
    const spec = await ready(p.id)
    const r = await w.env.req('POST', `/specs/${spec.id}/sign`, { body: { versionN: 1, bodyHash: spec.bodyHash }, headers: { 'if-match': (await w.getSpec(spec.id)).etag } })
    expect(r.statusCode).toBe(401)
  })
})
