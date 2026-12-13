import { describe, expect, it } from 'vitest'
import { MCP_TOOL_CATALOG } from '@tabtab/api-contract'
import { identityEnv } from '../auth/env.js'
import { ROUTE_CLASSES, routeKey, type RouteClass } from './route-classes.js'

// spec-0018 K-7: Fastify `onRoute` kancası tüm HTTP rotalarını toplar; sınıfsız ya da sınıfı artık olmayan rota testi kırar.
// `buildApp` içinde doğrudan kaydedilen üç uç (sağlık, hazırlık, sürüm) kanca eklenmeden önce oluşur: `hasRoute` ile doğrulanır.
const ROOT_ROUTES = ['GET /healthz', 'GET /readyz', 'GET /version']
const CLASSES: readonly RouteClass[] = ['list', 'single', 'mutation', 'exempt']

async function collect(): Promise<string[]> {
  const env = identityEnv()
  try {
    const keys = new Set<string>()
    env.app.addHook('onRoute', (r) => {
      for (const m of [r.method].flat()) if (m !== 'HEAD' && m !== 'OPTIONS') keys.add(routeKey(m, r.url))
    })
    await env.app.ready()
    for (const k of ROOT_ROUTES) {
      const [method, url] = k.split(' ') as [string, string]
      expect(env.app.hasRoute({ method: method as 'GET', url }), k).toBe(true)
      keys.add(k)
    }
    return [...keys].sort()
  } finally {
    await env.close()
  }
}

describe('K-7 rota envanteri', () => {
  it('her HTTP rotasının sınıfı var; tabloda artık olmayan rota yok', async () => {
    const routes = await collect()
    expect(routes.length).toBeGreaterThan(250)
    expect(routes.filter((k) => !(k in ROUTE_CLASSES)), 'sınıfsız rota').toEqual([])
    expect(Object.keys(ROUTE_CLASSES).filter((k) => !routes.includes(k)), 'artık olmayan sınıf satırı').toEqual([])
  })

  it('sınıf geçerli; gerekçe dolu; okuma rotası mutation, yazma rotası list/single olamaz', () => {
    for (const [k, [cls, why]] of Object.entries(ROUTE_CLASSES)) {
      expect(CLASSES, k).toContain(cls)
      expect(why.trim().length, k).toBeGreaterThan(5)
      const method = k.split(' ')[0]
      if (method === 'GET') expect(cls, k).not.toBe('mutation')
      else expect(['mutation', 'exempt'], k).toContain(cls)
    }
  })

  it('arşiv uçları sınıflı: önizleme tek okuma; PATCH /projects/:id yazma', () => {
    expect(ROUTE_CLASSES['GET /projects/:id/archive-preview']?.[0]).toBe('single')
    expect(ROUTE_CLASSES['PATCH /projects/:id']?.[0]).toBe('mutation')
    expect(ROUTE_CLASSES['GET /projects']?.[0]).toBe('list')
  })

  it('routeKey önek ve regex kısıtlarını atar', () => {
    expect(routeKey('GET', '/api/v1/projects/:id([A-Za-z0-9]{2,26})/states')).toBe('GET /projects/:id/states')
    expect(routeKey('POST', '/api/v1/issues/:id([A-Za-z0-9-]{1,40})::move')).toBe('POST /issues/:id::move')
    expect(routeKey('GET', '/healthz')).toBe('GET /healthz')
  })
})

describe('REQ-2 MCP: arşiv aracı yok', () => {
  it('katalogda arşiv eylemi ya da arşivle/çıkar adlı araç bulunmaz (arşivle-iş `archive_issue` türü yok)', () => {
    const forbidden = new Set(['archiveProject', 'unarchiveProject', 'readArchivePreview'])
    for (const t of MCP_TOOL_CATALOG) {
      expect(forbidden.has(t.action), t.name).toBe(false)
      expect(t.name, t.name).not.toMatch(/archive_project|unarchive|archive_preview|project_archive/)
    }
    expect(MCP_TOOL_CATALOG.length).toBeGreaterThan(10)
  })
})
