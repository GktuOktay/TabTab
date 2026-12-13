import { afterEach, describe, expect, it } from 'vitest'
import { generateOpenApiDocument } from '@tabtab/api-contract'
import { createUlid } from '../../src/ids.js'
import { body, problem } from '../work/env.js'
import { recEnv, type Json, type RecEnv } from '../records/env.js'

// CB-12: `ProjectFilter` kullanan HER uç çok projeli seçimi (60 id) kabul eder; 200 kabul, 201 red; ajan kapsamı genişlemez.

let w: RecEnv
afterEach(async () => w?.close())

const nextId = createUlid(() => Date.parse('2026-01-01T00:00:00Z'))
const NOW = '2026-01-01T00:00:00.000Z'

/** OpenAPI belgesinden: sorgusunda `project` parametresi olan her GET ucu (yeni uç eklenince otomatik girer). */
const ROUTES: string[] = Object.entries(generateOpenApiDocument().paths ?? {}).flatMap(([path, item]) => {
  const op = (item as Record<string, { parameters?: Array<{ name: string; in: string; schema?: { maxLength?: number } }> }>).get
  // ProjectFilter = `project` sorgu parametresi, maxLength 6000 (tek-id kullanan /approval-policies, /glossary vb. dışarıda kalır).
  return op?.parameters?.some((p) => p.name === 'project' && p.in === 'query' && p.schema?.maxLength === 6000) ? [path] : []
})

function insertProjects(env: RecEnv, n: number): string[] {
  const out: string[] = []
  const ins = env.env.db.prepare('INSERT INTO project (id, code, title, start_date, target_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
  for (let i = 0; i < n; i++) {
    const id = nextId()
    ins.run(id, `ZF${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`, `Dolgu ${i}`, '2026-01-01', '2026-12-31', NOW, NOW)
    out.push(id)
  }
  return out
}

async function setup() {
  w = await recEnv()
  const a = await w.project('PA')
  const b = await w.project('PB')
  const fillers = insertProjects(w, 200)
  const qOf = async (pid: string) => body<Json>(await w.ceo('POST', '/questions', { body: { projectId: pid, title: `S ${pid}` } }))
  const qa = await qOf(a.id)
  const qb = await qOf(b.id)
  const dec = await w.decision(a.id)
  const ia = await w.issue(a.id)
  const ib = await w.issue(b.id)
  return { a, b, fillers, qa, qb, ia, ib, dec }
}

/** Yol parametreleri: kayıt kimlikleri sabit düzenekten; düzeneği olmayan yeni bir uç testi bilerek düşürür. */
function fill(path: string, fx: Awaited<ReturnType<typeof setup>>): string {
  const m: Record<string, string> = { '/questions/{id}/neighbors': `/questions/${fx.qa.id}/neighbors`, '/decisions/{id}/neighbors': `/decisions/${fx.dec.id}/neighbors` }
  if (path.includes('{')) {
    const p = m[path]
    if (!p) throw new Error(`Yol parametreli uç için düzenek yok: ${path}`)
    return p
  }
  return path
}

const leakText = (_path: string, text: string): string => text

/** OpenAPI `security` içinde agentBearer olmayan uçlar yalnız CEO oturumuna açıktır. */
const CEO_ONLY = new Set(
  Object.entries(generateOpenApiDocument().paths ?? {}).flatMap(([path, item]) => {
    const sec = (item as Record<string, { security?: Array<Record<string, unknown>> }>).get?.security ?? []
    return sec.some((x) => 'agentBearer' in x) ? [] : [path]
  }),
)

const qs = (refs: string[]) => `project=${encodeURIComponent(refs.join(','))}`

describe('CB-12: ProjectFilter sınırı (6.000 karakter, 200 girdi)', () => {
  it('uç listesi OpenAPI\'den türetilir ve beklenen uçları içerir', () => {
    for (const p of ['/issues', '/questions', '/documents', '/dashboard/summary', '/counters', '/projects/summary', '/search']) expect(ROUTES, p).toContain(p)
    expect(ROUTES.length).toBeGreaterThanOrEqual(20)
  })

  it('her uç: 60 proje kimliği 200 döner, yalnız seçilen projelerin kaydı görünür', async () => {
    const fx = await setup()
    const sel = [fx.a.id, ...fx.fillers.slice(0, 59)]
    for (const path of ROUTES) {
      const url = `${fill(path, fx)}?${qs(sel)}${path === '/search' ? '&q=S' : ''}`
      const r = await w.ceo('GET', url)
      expect([path, r.statusCode, r.statusCode === 200 ? '' : r.body.slice(0, 120)]).toEqual([path, 200, ''])
      expect(leakText(path, r.body), `${path}: seçilmeyen proje kaydı`).not.toContain(fx.b.id)
    }
    const iss = body<{ items: Json[] }>(await w.ceo('GET', `/issues?${qs(sel)}`))
    expect(iss.items.map((x) => x.id)).toContain(fx.ia.id)
    expect(iss.items.every((x) => x.projectId === fx.a.id)).toBe(true)
    const qq = body<{ items: Json[] }>(await w.ceo('GET', `/questions?${qs(sel)}`))
    expect(qq.items.map((x) => x.id)).toContain(fx.qa.id)
    expect(qq.items.every((x) => x.projectId === fx.a.id)).toBe(true)
  })

  it('her uç: 200 girdi kabul (200), 201 girdi 422', async () => {
    const fx = await setup()
    const all = [fx.a.id, fx.b.id, ...fx.fillers]
    for (const path of ROUTES) {
      const extra = path === '/search' ? '&q=S' : ''
      const ok = await w.ceo('GET', `${fill(path, fx)}?${qs(all.slice(0, 200))}${extra}`)
      expect([path, ok.statusCode]).toEqual([path, 200])
      const bad = await w.ceo('GET', `${fill(path, fx)}?${qs(all.slice(0, 201))}${extra}`)
      expect([path, bad.statusCode]).toEqual([path, 422])
      expect(problem(bad).code).toBeDefined()
    }
  })

  it('ajan: kapsamı dışındaki projeyi çok projeli seçimle de göremez', async () => {
    const fx = await setup()
    const ag = await w.agent('scoped', ['read'], [fx.a.id])
    const sel = [fx.a.id, fx.b.id, ...fx.fillers.slice(0, 58)]
    for (const path of ROUTES) {
      // CEO-only uç ajana 403 verir; tekrarlanan 403 token'ı kilitler (401). Ajana açık her uç denenir (liste OpenAPI'den).
      if (CEO_ONLY.has(path)) continue
      const r = await ag.req('GET', `${fill(path, fx)}?${qs(sel)}${path === '/search' ? '&q=S' : ''}`)
      expect([path, r.statusCode, r.statusCode === 200 ? '' : r.body.slice(0, 100)]).toEqual([path, 200, ''])
      expect(leakText(path, r.body), `${path}: kapsam dışı proje`).not.toContain(fx.b.id)
    }
    const ir = await ag.req('GET', `/issues?${qs(sel)}`)
    expect([ir.statusCode, ir.body.slice(0, 150)]).toEqual([200, ir.body.slice(0, 150)])
    const iss = body<{ items: Json[] }>(ir)
    expect(iss.items.map((x) => x.id)).toContain(fx.ia.id)
    expect(iss.items.every((x) => x.projectId === fx.a.id)).toBe(true)
    const qq = body<{ items: Json[] }>(await ag.req('GET', `/questions?${qs(sel)}`))
    expect(qq.items.map((x) => x.id)).toContain(fx.qa.id)
    expect(qq.items.every((x) => x.projectId === fx.a.id)).toBe(true)
  })

  it('CB-11: pano bildirimleri seçime uyar; projesiz bildirim kalır; LIMIT süzgeçten sonra', async () => {
    const fx = await setup()
    const ins = w.env.db.prepare("INSERT INTO notification (id, kind, title, meta, project_id, record_type, record_id, to_path, tone, urgent, visibility, created_at) VALUES (?, 'bildirim', ?, '', ?, NULL, NULL, '/x', 'info', 0, 'internal', ?)")
    ins.run(nextId(), 'PROJESIZ-BILDIRIM', null, '2026-01-01T00:00:00.000Z')
    // B projesinin 35 yeni bildirimi: süzgeç LIMIT'ten sonra uygulansaydı A'nın bildirimi 30'luk pencerenin dışında kalırdı
    for (let i = 0; i < 35; i++) ins.run(nextId(), `B-BILDIRIM-${i}`, fx.b.id, `2026-01-02T00:00:${String(i).padStart(2, '0')}.000Z`)
    ins.run(nextId(), 'A-BILDIRIM', fx.a.id, '2026-01-01T00:00:01.000Z')
    const sel = body<{ notifications: Json[] }>(await w.ceo('GET', `/dashboard/summary?project=${fx.a.id}`))
    const titles = sel.notifications.map((n) => n.title)
    expect(titles).toContain('PROJESIZ-BILDIRIM')
    expect(titles).toContain('A-BILDIRIM')
    expect(titles.some((t) => String(t).startsWith('B-BILDIRIM'))).toBe(false)
    const all = body<{ notifications: Json[] }>(await w.ceo('GET', '/dashboard/summary'))
    expect(all.notifications).toHaveLength(30)
  })

  it('arşiv kuralı: tek ad arşivli projeyi açar, 60 adlı seçim arşivliyi göstermez', async () => {
    const fx = await setup()
    w.env.db.prepare('UPDATE project SET archived_at = ? WHERE id = ?').run(NOW, fx.b.id)
    const one = body<{ items: Json[] }>(await w.ceo('GET', `/questions?project=${fx.b.id}`))
    expect(one.items.map((x) => x.id)).toEqual([fx.qb.id])
    const many = body<{ items: Json[] }>(await w.ceo('GET', `/questions?${qs([fx.b.id, ...fx.fillers.slice(0, 59)])}`))
    expect(many.items).toEqual([])
  })
})
