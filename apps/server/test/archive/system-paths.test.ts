import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { backupSnapshotJob } from '../../src/jobs/handlers.js'
import { openDatabase } from '../../src/db/connection.js'
import { asSystem } from '../helpers.js'
import { body, etagOf } from '../work/env.js'
import { workEnv, type WorkEnv } from '../work/env.js'
import { ACTOR, exportTo, pair, seed, type Pair } from '../transfer/fixture.js'

// spec-0018 REQ-10: dışa aktarma, içe aktarma, denetim ve yedek arşivli projeyi de kapsar; `archived_at` gidiş-dönüşte korunur.

let p: Pair | undefined
let w: WorkEnv | undefined
afterEach(async () => {
  await p?.close()
  await w?.close()
  p = undefined
  w = undefined
})

const archivedAt = (db: { prepare: (s: string) => { get: (...a: unknown[]) => unknown } }, id: string) => (db.prepare('SELECT archived_at FROM project WHERE id = ?').get(id) as { archived_at: string | null } | undefined)?.archived_at

describe('dışa/içe aktarma (REQ-10)', () => {
  it('arşivli proje paketlenir; yeni kuruluma eklenince archived_at aynen korunur; arşivli yerel projeye birleştirme 409 project_archived', async () => {
    p = await pair()
    const s = await seed(p.src)
    const id = s.project.id as string
    const r = await p.src.ceoMatch('PATCH', `/projects/${id}`, etagOf(await p.src.ceo('GET', `/projects/${id}`)), { status: 'archived' })
    expect(r.statusCode, r.body).toBe(200)
    const at = archivedAt(p.src.env.db, id)
    expect(at).toBeTruthy()

    // hem kimlikle hem `all` kapsamı arşivliyi içerir
    for (const ids of [[id], 'all'] as const) {
      const path = await exportTo(p.src, p.dir, ids as string[] | 'all', 'parola-12345', `x-${Array.isArray(ids) ? 'id' : 'all'}.tabtab`)
      const up = join(p.dir, `up-${Array.isArray(ids) ? 'id' : 'all'}.bin`)
      copyFileSync(path, up)
      const dst = Array.isArray(ids) ? p.dst : (await pair()).dst
      const sess = await asSystem(() => dst.env.services.transfer.prepareImport(up, 'parola-12345'))
      const res = await asSystem(() => dst.env.services.transfer.applyNow(sess, [], { dryRun: false, confirmMerge: false }, ACTOR))
      await asSystem(() => dst.env.services.transfer.dropImport(sess.id))
      expect(res.filter((x) => x.status === 'failed'), JSON.stringify(res)).toEqual([])
      expect(archivedAt(dst.env.db, id), `archived_at (${Array.isArray(ids) ? 'id' : 'all'})`).toBe(at)
      expect((dst.env.db.prepare('SELECT COUNT(*) AS n FROM issue WHERE project_id = ?').get(id) as { n: number }).n).toBeGreaterThan(0)
    }

    // hedefte proje arşivliyken aynı paketle birleştirme: yazma yok, 409 project_archived
    const again = join(p.dir, 'again.bin')
    copyFileSync(join(p.dir, 'x-id.tabtab'), again)
    const issues = (p.dst.env.db.prepare('SELECT COUNT(*) AS n FROM issue').get() as { n: number }).n
    const sess = await asSystem(() => p!.dst.env.services.transfer.prepareImport(again, 'parola-12345'))
    await expect(asSystem(() => p!.dst.env.services.transfer.applyNow(sess, [{ projectId: id, action: 'merge' }], { dryRun: false, confirmMerge: true }, ACTOR))).rejects.toMatchObject({ code: 'project_archived' })
    await asSystem(() => p!.dst.env.services.transfer.dropImport(sess.id))
    expect((p.dst.env.db.prepare('SELECT COUNT(*) AS n FROM issue').get() as { n: number }).n).toBe(issues)
    expect(archivedAt(p.dst.env.db, id)).toBe(at)
  })
})

describe('denetim ve yedek (REQ-10)', () => {
  it('denetim listesi arşivli projenin kayıtlarını ve arşivleme olayını içerir, zincir doğrulanır; yedek anlık görüntüsü arşivli satırları taşır', async () => {
    w = await workEnv()
    const pr = await w.project('TW')
    const issue = await w.issue(pr.id)
    expect((await w.ceoMatch('PATCH', '/projects/TW', etagOf(await w.ceo('GET', '/projects/TW')), { status: 'archived' })).statusCode).toBe(200)
    const items = body<{ items: Array<{ recordId: string; recordType: string; action: string }> }>(await w.ceo('GET', '/audit?limit=200')).items
    expect(items.some((a) => a.recordId === issue.id), 'arşivli projenin iş kaydı denetimde').toBe(true)
    expect(items.some((a) => a.recordType === 'project' && a.recordId === pr.id)).toBe(true)
    const v = await w.ceo('GET', '/audit/verify')
    expect(v.statusCode, v.body).toBe(200)

    const name = w.env.db.name
    if (name && name !== ':memory:' && !name.startsWith('file::memory')) {
      const dir = mkdtempSync(join(tmpdir(), 'tabtab-snap-'))
      try {
        const out = join(dir, 'snap.db')
        expect(backupSnapshotJob(name, { outPath: out }).integrity).toBe('ok')
        const snap = openDatabase(out, { readonly: true })
        try {
          expect((snap.prepare('SELECT archived_at FROM project WHERE id = ?').get(pr.id) as { archived_at: string | null }).archived_at).not.toBeNull()
          expect((snap.prepare('SELECT COUNT(*) AS n FROM issue WHERE project_id = ?').get(pr.id) as { n: number }).n).toBe(1)
        } finally {
          snap.close()
        }
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    } else {
      throw new Error('test veritabanı dosya tabanlı değil: yedek anlık görüntüsü doğrulanamaz')
    }
  })
})

describe('bildirim okundu işareti (karar: arşivli projede etkisiz)', () => {
  it('arşivli projenin bildirimleri gizli olduğundan okundu işareti onlara dokunmaz: kimlikle 0, `all` 0, `project=<arşivli>` 404; arşivden çıkınca hâlâ okunmamış', async () => {
    w = await workEnv()
    const a = await w.project('AR')
    const l = await w.project('LV')
    const nt = w.env.services.notifications
    await asSystem(() => nt.notifyAsync({ event: 'info', title: 'arsiv', toPath: '/x', projectId: a.id }))
    await asSystem(() => nt.notifyAsync({ event: 'info', title: 'canli', toPath: '/x', projectId: l.id }))
    const idOf = (t: string) => (w!.env.db.prepare('SELECT id FROM notification WHERE title = ?').get(t) as { id: string }).id
    const unread = (t: string) => (w!.env.db.prepare('SELECT read_at FROM notification WHERE title = ?').get(t) as { read_at: string | null }).read_at === null
    expect((await w.ceoMatch('PATCH', '/projects/AR', etagOf(await w.ceo('GET', '/projects/AR')), { status: 'archived' })).statusCode).toBe(200)
    const arsivId = idOf('arsiv')
    expect(body(await w.ceo('POST', '/notifications:mark-read', { body: { ids: [arsivId] } }))).toEqual({ count: 0 })
    expect((await w.ceo('POST', '/notifications:mark-read', { body: { all: true, project: a.id } })).statusCode).toBe(404)
    expect(body(await w.ceo('POST', '/notifications:mark-read', { body: { all: true } }))).toEqual({ count: 1 }) // yalnız canlı
    expect(unread('arsiv')).toBe(true)
    expect(unread('canli')).toBe(false)
    expect((await w.ceoMatch('PATCH', '/projects/AR', etagOf(await w.ceo('GET', '/projects/AR?includeArchived=true')), { status: 'active' })).statusCode).toBe(200)
    expect(unread('arsiv')).toBe(true)
    expect(body(await w.ceo('POST', '/notifications:mark-read', { body: { ids: [arsivId] } }))).toEqual({ count: 1 })
  })
})
