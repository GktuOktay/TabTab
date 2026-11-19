import { deflateRawSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { drawioToDiagram } from '../../src/docs/drawio-import.js'
import { call, mcpEnv, type McpEnv } from '../mcp/env.js'
import { body, problem, workEnv, type WorkEnv } from '../work/env.js'

// WP-19: sözlük (F-85) ve draw.io içe aktarma (F-59).

let w: WorkEnv | undefined
let m: McpEnv | undefined
afterEach(async () => {
  await w?.close()
  await m?.close()
  w = undefined
  m = undefined
})

const MODEL = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
<mxCell id="a" value="Başla &amp; hazırla" style="rounded=1" vertex="1" parent="1"><mxGeometry x="10" y="20" width="120" height="40" as="geometry"/></mxCell>
<mxCell id="b" value="&lt;b&gt;Karar&lt;/b&gt;" style="rhombus" vertex="1" parent="1"><mxGeometry x="200" y="20" width="80" height="80" as="geometry"/></mxCell>
<mxCell id="e1" value="evet" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell>
<mxCell id="e2" edge="1" parent="1" source="a" target="yok"><mxGeometry relative="1" as="geometry"/></mxCell>
</root></mxGraphModel>`

describe('draw.io içe aktarma', () => {
  it('açık XML: düğüm ve kenarlar; etiket düz metin; sarkan kenar atılır', () => {
    const b = drawioToDiagram(`<mxfile><diagram name="S">${MODEL}</diagram></mxfile>`)
    expect(b.nodes.map((n) => [n.label, n.kind, n.x, n.y])).toEqual([
      ['Başla & hazırla', 'süreç', 10, 20],
      ['Karar', 'karar', 200, 20],
    ])
    expect(b.edges).toHaveLength(1)
    expect(b.edges[0]).toMatchObject({ label: 'evet', source: 'dx-a', target: 'dx-b' })
  })

  it('sıkıştırılmış gövde (deflate+base64) açılır', () => {
    const z = deflateRawSync(Buffer.from(encodeURIComponent(MODEL))).toString('base64')
    expect(drawioToDiagram(`<mxfile><diagram>${z}</diagram></mxfile>`).nodes).toHaveLength(2)
  })

  it('DTD, varlık, işlem yönergesi ve zip bombası reddedilir', () => {
    const bad = (x: string) => {
      try {
        drawioToDiagram(x)
        return 'ok'
      } catch (e) {
        return (e as { extra?: { errors?: Array<{ message: string }> } }).extra?.errors?.[0]?.message ?? String(e)
      }
    }
    expect(bad(`<!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]><mxGraphModel/>`)).toBe('dtd_not_allowed')
    expect(bad(`<mxGraphModel><root><mxCell id="a" value="&xxe;" vertex="1"/></root></mxGraphModel>`)).toBe('entity_not_allowed')
    expect(bad(`<?xml-stylesheet href="x"?><mxGraphModel/>`)).toBe('processing_instruction_not_allowed')
    const bomb = deflateRawSync(Buffer.alloc(6_000_000, 0x41)).toString('base64')
    expect(bad(`<mxfile><diagram>${bomb}</diagram></mxfile>`)).toBe('too_large')
    expect(bad('<mxGraphModel><root></root></mxGraphModel>')).toBe('no_shapes')
    expect(bad('düz metin')).toBe('invalid_xml')
  })

  it('REST: yalnız CEO; 201 diyagram; ajan 403', async () => {
    w = await workEnv()
    const p = await w.project('DX')
    const r = await w.ceo('POST', '/diagrams:from-drawio', { body: { projectId: p.id, xml: `<mxfile><diagram>${MODEL}</diagram></mxfile>` }, headers: { 'idempotency-key': 'drawio-key-0001' } })
    expect(r.statusCode, r.body).toBe(201)
    expect(body(r)).toMatchObject({ title: 'draw.io içe aktarma', nodeCount: 2 })
    const ag = await w.agent('dx-agent', ['read', 'write:docs'], [p.id])
    const f = await ag.req('POST', '/diagrams:from-drawio', { body: { projectId: p.id, xml: `<mxfile><diagram>${MODEL}</diagram></mxfile>` }, headers: { 'idempotency-key': 'drawio-key-0002' } })
    expect(f.statusCode).toBe(403)
    const bad = await w.ceo('POST', '/diagrams:from-drawio', { body: { projectId: p.id, xml: '<!DOCTYPE a><a/>' }, headers: { 'idempotency-key': 'drawio-key-0003' } })
    expect(problem(bad).code).toBe('validation_failed')
  })
})

describe('sözlük', () => {
  it('ekle, tekil terim, ara, güncelle, sil; ajan ekler ama silemez; müşteri görünümü boş; MCP okur (untrusted)', async () => {
    m = await mcpEnv()
    const p = await m.project('GL')
    const mk = (term: string, extra: Record<string, unknown> = {}) => m!.ceo('POST', '/glossary', { body: { projectId: p.id, term, definition: `${term} tanımı`, ...extra } })
    const r = await mk('Pano', { aliases: ['Dashboard'], links: [{ label: 'Belge', href: '/belgeler/x' }] })
    expect(r.statusCode, r.body).toBe(201)
    const t = body<{ id: string }>(r)
    expect(problem(await mk('pano')).code).toBe('validation_failed') // büyük/küçük harf duyarsız tekil
    expect((await mk('Kötü', { links: [{ label: 'x', href: 'javascript:alert(1)' }] })).statusCode).toBe(422)
    await mk('Runner')
    expect(body<{ items: unknown[] }>(await m.ceo('GET', `/glossary?project=${p.key}&q=dashboard`)).items).toHaveLength(1)
    expect(body<{ items: unknown[] }>(await m.ceo('GET', `/glossary?project=${p.key}`)).items).toHaveLength(2)
    expect(body(await m.ceo('PATCH', `/glossary/${t.id}`, { body: { definition: 'yeni' } }))).toMatchObject({ definition: 'yeni' })

    const ag = await m.agent('gl-agent', ['read', 'write:docs'], [p.id])
    const ar = await ag.req('POST', '/glossary', { body: { projectId: p.id, term: 'Karne', definition: 'x' } })
    expect(ar.statusCode, ar.body).toBe(201)
    expect((await ag.req('DELETE', `/glossary/${t.id}`)).statusCode).toBe(403)

    const c = await m.client(ag.token)
    const out = await call(c, 'list_glossary', { project: p.key, q: 'pano' })
    expect(out.isError, out.text).toBe(false)
    expect(out.s).toMatchObject({ items: [{ term: 'Pano', untrusted: { definition: 'yeni', aliases: ['Dashboard'] } }] })

    expect((await m.ceo('DELETE', `/glossary/${t.id}`)).statusCode).toBe(204)
    expect(body<{ items: unknown[] }>(await m.ceo('GET', `/glossary?project=${p.key}`)).items).toHaveLength(2) // Runner + Karne
  })
})

describe('diyagram şablonları (F-56)', () => {
  it('C4 bağlam/kapsayıcı ve süreç akışı şablonları listelenir ve geçerli diyagram üretir; sekans belge şablonu var', async () => {
    w = await workEnv()
    const p = await w.project('TP')
    const list = body<Array<{ id: string }>>(await w.ceo('GET', '/diagram-templates')).map((t) => t.id)
    expect(list).toEqual(expect.arrayContaining(['c4-baglam', 'c4-kapsayici', 'surec-akisi']))
    for (const [i, templateId] of ['c4-baglam', 'c4-kapsayici', 'surec-akisi'].entries()) {
      const r = await w.ceo('POST', '/diagrams:from-template', { body: { projectId: p.id, templateId }, headers: { 'idempotency-key': `tpl-key-000${i}` } })
      expect(r.statusCode, r.body).toBe(201)
      expect(body<{ nodeCount: number }>(r).nodeCount).toBeGreaterThan(3)
    }
    expect(body<Array<{ id: string }>>(await w.ceo('GET', '/document-templates')).map((t) => t.id)).toContain('sekans-diyagrami')
  })
})
