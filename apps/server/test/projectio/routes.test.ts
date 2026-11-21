import { afterEach, describe, expect, it } from 'vitest'
import { b3Env, body, PNG, type B3Env } from '../b3/env.js'

// REST: yalnız süper admin; ajan token'ı yasak; gidiş-dönüş API üzerinden (belge, diyagram, iş, logo).

const ws: B3Env[] = []
afterEach(async () => {
  while (ws.length) await ws.pop()!.close()
})
const mk = async (): Promise<B3Env> => {
  const w = await b3Env()
  ws.push(w)
  return w
}

describe('proje taşıma uçları', () => {
  it('dışa aktar → başka kuruluma içe aktar: belge, diyagram, iş, logo taşınır; denetim olayları yazılır', async () => {
    const a = await mk()
    const p = await a.project('EX')
    await a.issue(p.id, { title: 'Taşınacak iş' })
    const doc = await a.doc(p.id)
    await a.diagram(p.id)
    expect((await a.upload(`/projects/${p.id}/logo`, { name: 'logo.png', data: PNG })).statusCode).toBe(200)

    const ex = await a.ceo('GET', `/projects/${p.id}/export`)
    expect(ex.statusCode, ex.body).toBe(200)
    expect(ex.headers['content-type']).toBe('application/gzip')
    expect(String(ex.headers['content-disposition'])).toMatch(/attachment; filename="tabtab-EX-\d{4}-\d{2}-\d{2}\.tabtab\.tar\.gz"/)
    expect(ex.headers['x-audit-id']).toBeTruthy()

    const b = await mk()
    const im = await b.upload('/projects:import', { name: 'p.tar.gz', data: ex.rawPayload })
    expect(im.statusCode, im.body).toBe(201)
    const res = body(im)
    expect(res.code).toBe('EX')
    expect(res.projectId).not.toBe(p.id)
    expect(res.counts.issue).toBe(1)
    const issues = body(await b.ceo('GET', `/issues?project=${res.projectId}`)).items as Array<{ title: string }>
    expect(issues.map((i) => i.title)).toContain('Taşınacak iş')
    const docs = body(await b.ceo('GET', `/documents?project=${res.projectId}`)).items as Array<{ title: string; id: string }>
    expect(docs.map((d) => d.title)).toContain(doc.title)
    expect(docs.every((d) => d.id !== doc.id)).toBe(true)
    expect(body(await b.ceo('GET', `/projects/${res.projectId}`)).logo).toMatch(/^\/api\/v1\/files\/[0-9a-f]{64}$/)
    expect(body(await b.ceo('GET', '/audit/verify'))).toMatchObject({ ok: true })

    // Aynı kod ikinci kez: 409; farklı kodla kurulur.
    const dup = await b.upload('/projects:import', { name: 'p.tar.gz', data: ex.rawPayload })
    expect(dup.statusCode).toBe(409)
    const other = await b.upload('/projects:import', { name: 'p.tar.gz', data: ex.rawPayload }, { code: 'EY' })
    expect(other.statusCode, other.body).toBe(201)
    expect(body(other).code).toBe('EY')
    // Bozuk arşiv: 422.
    expect((await b.upload('/projects:import', { name: 'p.tar.gz', data: Buffer.from('bozuk') })).statusCode).toBe(422)
  })

  it('ajan token\'ı hem dışa hem içe aktarmada 403 alır; oturumsuz 401', async () => {
    const a = await mk()
    const p = await a.project('EX')
    const agent = await a.agent('ajan', ['read', 'write:issues', 'write:docs'], [p.id])
    expect((await agent.req('GET', `/projects/${p.id}/export`)).statusCode).toBe(403)
    expect((await a.upload('/projects:import', { name: 'p.tar.gz', data: Buffer.from('x') }, {}, agent)).statusCode).toBe(403)
    expect((await a.env.req('GET', `/projects/${p.id}/export`)).statusCode).toBe(401)
  })
})
