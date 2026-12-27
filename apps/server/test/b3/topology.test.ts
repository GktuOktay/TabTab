import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { problem } from '../work/env.js'
import { b3Env, body, type B3Env } from './env.js'

// Topoloji diyagramı: docker compose içe aktarma (güvenli ayrıştırma), şablon (TabTab topolojisi), tipli özellikler, ajan önerisi.
let w: B3Env
afterEach(async () => w?.close())

const COMPOSE = `
name: demo
services:
  caddy:
    image: caddy:2.11
    ports: ["127.0.0.1:443:443", "80:80"]
    networks: [edge]
    depends_on: [app]
    volumes:
      - caddy-data:/data
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
  app:
    image: ghcr.io/x/app@sha256:abc
    expose: ["3000"]
    networks:
      edge:
        ipv4_address: 172.30.0.3
    volumes:
      - app-data:/data
  db:
    image: postgres:17
    networks: [edge]
networks:
  edge:
    ipam:
      config: [{ subnet: 172.30.0.0/24 }]
volumes:
  caddy-data:
  app-data:
`

const importCompose = (yaml: string, projectId: string) => w.ceo('POST', '/diagrams:from-compose', { body: { projectId, yaml } })
type L = { label: string }

describe('docker compose içe aktarma', () => {
  it('servis → kapsayıcı, ağ → bölge, port → ana makineden kenar, hacim → hacim düğümü', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const r = await importCompose(COMPOSE, p.id)
    expect(r.statusCode, r.body).toBe(201)
    const g = body(r)
    expect(g.body.kind).toBe('topology')
    const by = (label: string) => g.body.nodes.find((n: L) => n.label === label)
    expect(by('caddy').topo.type).toBe('reverse_proxy')
    expect(by('db').topo.type).toBe('database')
    expect(by('app').topo).toMatchObject({ type: 'container', props: { image: 'ghcr.io/x/app@sha256:abc', host: '172.30.0.3', port: '3000' } })
    const edge = by('edge')
    expect(edge).toMatchObject({ shape: 'grup', topo: { type: 'network_zone', props: { note: '172.30.0.0/24' } } })
    expect(by('caddy').parentId).toBe(edge.id)
    expect(by('app-data').topo.type).toBe('volume')
    expect(by('./Caddyfile').topo.props.note).toBe('bind mount')
    const labels = g.body.edges.map((e: L) => e.label)
    expect(labels).toEqual(expect.arrayContaining(['HTTPS 443', 'HTTP 80', 'HTTP 3000', '/data', '/etc/caddy/Caddyfile (ro)']))
    expect(g.body.edges.find((e: L) => e.label === 'HTTPS 443').topo).toMatchObject({ protocol: 'HTTPS', port: 443, encrypted: true })
    expect(g.body.edges.find((e: L) => e.label === 'HTTP 80').topo.encrypted).toBe(false)
    const again = body(await w.ceo('GET', `/diagrams/${g.id}`))
    expect(again.body.nodes).toHaveLength(g.body.nodes.length)
    // çocuklar bölgenin içinde (konumlar mutlak)
    for (const n of g.body.nodes.filter((x: { parentId?: string }) => x.parentId)) {
      const z = g.body.nodes.find((x: { id: string }) => x.id === n.parentId)
      expect(n.x).toBeGreaterThanOrEqual(z.x)
      expect(n.y).toBeGreaterThanOrEqual(z.y)
      expect(n.x).toBeLessThanOrEqual(z.x + z.w)
    }
  })

  it('deploy/compose.yaml: caddy, sunucu ve hacimler görünür', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const yaml = readFileSync(new URL('../../../../deploy/compose.yaml', import.meta.url), 'utf8')
    const r = await importCompose(yaml, p.id)
    expect(r.statusCode, r.body).toBe(201)
    const labels = body(r).body.nodes.map((n: L) => n.label)
    expect(labels).toEqual(expect.arrayContaining(['caddy', 'tabtab', 'tabtab-data', 'tabtab-backups']))
  })

  it('kötü amaçlı YAML: anchor bombası, aşırı boyut, özel etiket, derin iç içelik, boş/yanlış biçim reddedilir', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const lol = ['a: &a ["x","x","x","x","x","x","x","x","x"]']
    let prev = 'a'
    for (const k of 'bcdefghij') {
      lol.push(`${k}: &${k} [${Array(9).fill(`*${prev}`).join(',')}]`)
      prev = k
    }
    const bomb = `services:\n  x: { image: y }\nx-lol:\n  ${lol.join('\n  ')}\n`
    const r1 = await importCompose(bomb, p.id)
    expect([r1.statusCode, problem(r1).code]).toEqual([422, 'validation_failed'])
    expect(r1.body).toContain('alias_limit')

    expect((await importCompose(`services:\n  a: { image: ${'x'.repeat(120_000)} }`, p.id)).statusCode).toBe(422)
    expect((await importCompose('services:\n  a: !!python/object/apply:os.system ["id"]\n', p.id)).statusCode).toBe(422)
    expect((await importCompose(`services:\n  a: ${'['.repeat(50_000)}`, p.id)).statusCode).toBe(422)
    expect((await importCompose('- a\n- b\n', p.id)).statusCode).toBe(422)
    expect((await importCompose('services: {}\n', p.id)).statusCode).toBe(422)
    expect((await importCompose('services:\n  a: {image: x}\n  a: {image: y}\n', p.id)).statusCode).toBe(422)
    expect(w.env.db.prepare('SELECT COUNT(*) AS c FROM diagram').get()).toEqual({ c: 0 })
  })

  it('dosya sistemi okunmaz: include/extends/env_file başvuruları izlenmez; yalnız CEO içe aktarır', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const r = await importCompose('include:\n  - /etc/passwd\nservices:\n  a:\n    image: x\n    env_file: /etc/passwd\n    extends: { file: /etc/hosts, service: z }\n', p.id)
    expect(r.statusCode, r.body).toBe(201)
    expect(JSON.stringify(body(r))).not.toContain('root:')
    const a = await w.agent('writer', ['read', 'write:docs'])
    const denied = await a.req('POST', '/diagrams:from-compose', { body: { projectId: p.id, yaml: COMPOSE } })
    expect(denied.statusCode).toBe(403)
  })

  it('görünmez karakterler etiketten atılır; 100 servis sınırı', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const ok = await importCompose('services:\n  "a\\u202eb": {image: "x\\u0000y"}\n', p.id)
    expect(ok.statusCode, ok.body).toBe(201)
    expect(body(ok).body.nodes[0].label).toBe('ab')
    const many = await importCompose(`services:\n${Array.from({ length: 101 }, (_x, i) => `  s${i}: {image: x}`).join('\n')}\n`, p.id)
    expect(many.statusCode).toBe(422)
  })
})

describe('topoloji şablonları ve tipli gövde', () => {
  it('şablon listesi ve "TabTab topolojisi": bölgeler iç içe, kenarlarda protokol/şifreli bayrağı', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const list = body(await w.ceo('GET', '/diagram-templates'))
    expect(list.map((t: { id: string }) => t.id)).toContain('tabtab-topolojisi')
    const r = await w.ceo('POST', '/diagrams:from-template', { body: { projectId: p.id, templateId: 'tabtab-topolojisi' } })
    expect(r.statusCode, r.body).toBe(201)
    const g = body(r)
    expect(g.title).toBe('TabTab topolojisi')
    const types = new Set(g.body.nodes.map((n: { topo: { type: string } }) => n.topo.type))
    for (const t of ['reverse_proxy', 'container', 'volume', 'user', 'device', 'agent', 'trust_boundary', 'network_zone', 'environment']) expect(types.has(t)).toBe(true)
    expect(g.body.edges.map((e: L) => e.label)).toEqual(expect.arrayContaining(['HTTPS 443', 'SSE', 'MCP /mcp', 'SQLite file']))
    expect(g.body.nodes.find((n: { id: string }) => n.id === 'net').parentId).toBe('tb-vm')
    expect(JSON.stringify(g.body)).not.toMatch(/runner/i)
    expect((await w.ceo('POST', '/diagrams:from-template', { body: { projectId: p.id, templateId: 'yok' } })).statusCode).toBe(422)
  })

  it('bölge türü grup olmalı; bilinmeyen tür/özellik reddedilir; ajan topoloji önerir, CEO kabul eder', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const node = (over: object) => ({ id: 'n1', label: 'N', kind: 'süreç', status: null, x: 0, y: 0, ...over })
    const post = (nodes: object[]) => w.ceo('POST', '/diagrams', { body: { projectId: p.id, title: 'T', body: { kind: 'topology', nodes, edges: [] } } })
    expect((await post([node({ topo: { type: 'trust_boundary' } })])).statusCode).toBe(422)
    expect((await post([node({ topo: { type: 'ufo' } })])).statusCode).toBe(422)
    expect((await post([node({ topo: { type: 'server', props: { bilinmeyen: 'x' } } })])).statusCode).toBe(422)
    const ok = await post([node({ topo: { type: 'server', props: { host: '10.0.0.1' } } })])
    expect(ok.statusCode, ok.body).toBe(201)
    const g = body(ok)

    const a = await w.agent('writer', ['read', 'write:docs'])
    const next = { ...g.body, nodes: [...g.body.nodes, node({ id: 'db', label: 'DB', kind: 'veri', topo: { type: 'database', props: { port: '5432' } } })], edges: [{ id: 'e1', source: 'n1', target: 'db', label: 'TCP 5432', topo: { protocol: 'TCP', port: 5432, encrypted: false } }] }
    const pr = await a.req('POST', `/diagrams/${g.id}/proposals`, { body: { body: next, summary: 'veritabanı' } })
    expect(pr.statusCode, pr.body).toBe(201)
    const acc = await w.ceoMatch('POST', `/diagrams/${g.id}/proposals/${body(pr).id}:accept`, `W/"${g.id}:1"`, {})
    expect(acc.statusCode, acc.body).toBe(200)
    expect(body(acc).body.nodes.find((n: { id: string }) => n.id === 'db').topo.type).toBe('database')
  })
})
