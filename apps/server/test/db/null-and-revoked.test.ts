import { copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { body, recEnv, type Json, type RecEnv } from '../records/env.js'
import { exportTo, pair, seed, type Pair } from '../transfer/fixture.js'
import { asSystem } from '../helpers.js'

// spec-0030 IA-1 ve IA-3: iptal edilmiş imza ile NULL karşılaştırmaları gerçek kod yolundan sınanır.

let w: RecEnv | undefined
let p: Pair | undefined
afterEach(async () => {
  await w?.close()
  await p?.close()
  w = undefined
  p = undefined
})

describe('iptal edilmiş imza (IA-1)', () => {
  it('güncel gövdeye atılan imza spec’i imzalı sayar; aynı imza iptal edilince yeni iş `blocked` doğar', async () => {
    w = await recEnv()
    const proj = await w.project()
    const { spec } = await w.spec(proj.id, 1)
    expect((await w.submit(spec.id)).statusCode).toBe(200)
    const signed = await w.sign(spec.id)
    expect(signed.statusCode, signed.body).toBe(200)
    const create = () => w!.ceo('POST', '/issues', { body: { projectId: proj.id, title: 'i', status: 'todo', specRef: spec.id } })

    const before = await create()
    expect(before.statusCode, before.body).toBe(201)
    expect(body(before)).toMatchObject({ status: 'todo', blockedBy: [] })

    // Ürün iptali sürümü de yükseltir; burada yalnız `revoked_at` yazılır, böylece tek fark iptal işaretidir.
    w.env.db.prepare("UPDATE signature SET revoked_at = ?, revoked_reason = 'revize' WHERE spec_id = ?").run('2026-11-18T10:00:00.000Z', spec.id)

    const after = await create()
    expect(after.statusCode, after.body).toBe(201)
    expect(body(after)).toMatchObject({ status: 'blocked', blockedBy: [spec.key], blockedBySpecId: spec.id })
  })
})

describe('NULL karşılaştırmaları (IA-3)', () => {
  it('fazı olmayan teslim kanıtı yalnız fazı olmayan rapordan toplar', async () => {
    w = await recEnv()
    const proj = await w.project()
    const post = async (path: string, payload: Json): Promise<Json> => {
      const r = await w!.ceo('POST', path, { body: { projectId: proj.id, ...payload } })
      expect(r.statusCode, r.body).toBe(201)
      return body<Json>(r)
    }
    const phase = await post('/phases', { title: 'Faz 1', start: '2026-01-01', end: '2026-02-01' })
    const delivery = await post('/deliveries', { title: 'v1' })
    await post('/reports', { title: 'Fazsız', attachments: ['fazsiz.txt'] })
    const phased = await post('/reports', { title: 'Fazlı', attachments: ['fazli.txt'] })
    // Rapor oluşturma girdisi faz almaz; faz bağı satıra yazılır.
    w.env.db.prepare('UPDATE report SET phase_id = ? WHERE id = ?').run(phase.id, phased.id)

    const r = await w.ceo('GET', `/deliveries/${delivery.id}/context`)
    expect(r.statusCode, r.body).toBe(200)
    expect(body<Json>(r).evidence).toEqual(['fazsiz.txt'])
  })

  it('paketteki kimlik yerelde projesiz (NULL) bir dosyadaysa başka yerde kullanılıyor sayılır', { timeout: 180_000 }, async () => {
    p = await pair()
    const s = await seed(p.src)
    const path = await exportTo(p.src, p.dir, [s.project.id as string], 'parola-12345')
    const analyse = async (name: string): Promise<string[]> => {
      const up = join(p!.dir, name)
      copyFileSync(path, up)
      const session = await asSystem(() => p!.dst.env.services.transfer.prepareImport(up, 'parola-12345'))
      const kinds = session.analysis.groups.flatMap((g) => g.conflicts.map((c) => c.kind))
      await p!.dst.env.services.transfer.dropImport(session.id)
      return kinds
    }
    expect(await analyse('once.bin')).not.toContain('id_in_other_project')

    const file = p.src.env.db.prepare('SELECT * FROM file WHERE project_id = ? LIMIT 1').get(s.project.id) as Json
    p.dst.env.db
      .prepare('INSERT INTO file (id, sha256, name, mime, size, kind, project_id, visibility, created_by, created_at) VALUES (@id, @sha256, @name, @mime, @size, @kind, NULL, @visibility, @created_by, @created_at)')
      .run(file)
    expect(await analyse('sonra.bin')).toContain('id_in_other_project')
  })
})
