import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { problem } from '../work/env.js'
import { b3Env, body, etagOf, type B3Env, type Json } from './env.js'

// KA-B3-3 (kabul 4): repo senkronu iki kez çalışınca kopya yok; CEO düzeltmesi uyarısız ezilmez.
let w: B3Env
afterEach(async () => w?.close())

const sha = (s: string): string => createHash('sha1').update(s).digest('hex')
const item = (path: string, content: string, over: Json = {}): Json => ({ sourcePath: path, sourceSha: sha(content), title: `Başlık ${path}`, body: content, ...over })
const sync = (projectId: string, items: Json[]) => w.ceo('POST', '/documents:sync', { body: { projectId, items } })
const counts = () => ({ docs: w.count('document'), versions: w.count('document_version'), proposals: w.count('proposal') })

describe('repo senkronu', () => {
  it('ilk çalıştırma kayıt açar; ikinci çalıştırma kopya ve yeni sürüm üretmez (unchanged)', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const items = [item('docs/a.md', '# A\n\nmetin'), item('docs/b.md', '# B')]
    const r1 = await sync(p.id, items)
    expect(r1.statusCode, r1.body).toBe(200)
    expect(body(r1).counts).toEqual({ created: 2, updated: 0, unchanged: 0, conflict: 0 })
    expect(counts()).toEqual({ docs: 2, versions: 2, proposals: 0 })
    expect(r1.headers['x-audit-id']).toBeTruthy()

    const auditBefore = w.env.auditRows("action = 'syncDocs'").length
    const r2 = await sync(p.id, items)
    expect(body(r2).counts).toEqual({ created: 0, updated: 0, unchanged: 2, conflict: 0 })
    expect(body(r2).results.map((x: Json) => x.outcome)).toEqual(['unchanged', 'unchanged'])
    expect(counts()).toEqual({ docs: 2, versions: 2, proposals: 0 })
    // değişiklik yoksa denetim satırı da yok
    expect(w.env.auditRows("action = 'syncDocs'")).toHaveLength(auditBefore)

    const list = body(await w.ceo('GET', '/documents?project=SR'))
    expect(list.total).toBe(2)
    expect(list.items.find((d: Json) => d.sourcePath === 'docs/a.md')).toMatchObject({ status: 'published', syncState: 'clean', versionN: 1, kind: 'belge' })
  })

  it('CEO araya girmediyse repo değişikliği yeni sürüm olur (updated); başlık güncellenir', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    await sync(p.id, [item('docs/a.md', 'v1')])
    const r = await sync(p.id, [item('docs/a.md', 'v2', { title: 'Yeni başlık' })])
    expect(body(r).counts.updated).toBe(1)
    const doc = body(await w.ceo('GET', `/documents/${body(r).results[0].documentId}`))
    expect(doc).toMatchObject({ versionN: 2, body: 'v2', title: 'Yeni başlık', syncState: 'clean' })
    expect(w.env.db.prepare('SELECT source FROM document_version WHERE n = 2').get()).toEqual({ source: 'repo' })
    expect(counts()).toEqual({ docs: 1, versions: 2, proposals: 0 })
  })

  it('CEO düzeltmesi ezilmez: conflict + öneri; aynı sha tekrar → öneri çoğalmaz; kabul → uzlaşma', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const first = await sync(p.id, [item('docs/a.md', 'repo v1')])
    const id = body(first).results[0].documentId as string
    // CEO uygulamada düzeltir
    const g = await w.ceo('GET', `/documents/${id}`)
    const edit = await w.ceoMatch('PATCH', `/documents/${id}`, etagOf(g), { body: 'CEO düzeltmesi' })
    expect(body(edit)).toMatchObject({ versionN: 2, body: 'CEO düzeltmesi' })

    // repo değişir
    const r = await sync(p.id, [item('docs/a.md', 'repo v2')])
    expect(body(r).counts).toEqual({ created: 0, updated: 0, unchanged: 0, conflict: 1 })
    const proposalId = body(r).results[0].proposalId as string
    expect(proposalId).toBeTruthy()
    const doc = body(await w.ceo('GET', `/documents/${id}`))
    expect(doc).toMatchObject({ body: 'CEO düzeltmesi', versionN: 2, syncState: 'conflict', pendingProposals: 1 })
    expect(counts()).toEqual({ docs: 1, versions: 2, proposals: 1 })
    expect(body(await w.ceo('GET', `/documents/${id}/proposals`))[0]).toMatchObject({ id: proposalId, source: 'repo', status: 'pending', body: 'repo v2', baseVersion: 2, stale: false })
    // bildirim: CEO'ya bildirilir
    expect(w.env.db.prepare("SELECT COUNT(*) c FROM notification WHERE record_type = 'document' AND record_id = ?").get(id)).toEqual({ c: 1 })

    // aynı repo sürümü tekrar: kopya öneri yok, bildirim yok
    for (let i = 0; i < 2; i++) {
      const again = await sync(p.id, [item('docs/a.md', 'repo v2')])
      expect(body(again).results[0]).toMatchObject({ outcome: 'conflict', proposalId })
    }
    expect(counts()).toEqual({ docs: 1, versions: 2, proposals: 1 })
    expect(w.env.db.prepare("SELECT COUNT(*) c FROM notification WHERE record_type = 'document' AND record_id = ?").get(id)).toEqual({ c: 1 })
    // ajan senkronu yapamaz
    const a = await w.agent('writer', ['read', 'write:docs'])
    const denied = await a.req('POST', '/documents:sync', { body: { projectId: p.id, items: [item('docs/a.md', 'x')] } })
    expect([denied.statusCode, problem(denied).code]).toEqual([403, 'agent_not_allowed'])

    // CEO repo sürümünü kabul eder → temiz; aynı sha artık unchanged
    const cur = await w.ceo('GET', `/documents/${id}`)
    const acc = await w.ceoMatch('POST', `/documents/${id}/proposals/${proposalId}:accept`, etagOf(cur), {})
    expect(body(acc)).toMatchObject({ versionN: 3, body: 'repo v2', syncState: 'clean', pendingProposals: 0 })
    expect(w.env.db.prepare('SELECT source, author FROM document_version WHERE n = 3').get()).toEqual({ source: 'proposal', author: 'ceo' })
    expect(body(await sync(p.id, [item('docs/a.md', 'repo v2')])).counts.unchanged).toBe(1)
    expect(counts()).toEqual({ docs: 1, versions: 3, proposals: 1 })
    // ve sonraki repo değişikliği yine temiz güncelleme
    expect(body(await sync(p.id, [item('docs/a.md', 'repo v3')])).counts.updated).toBe(1)
  })

  it('CEO repo sürümünü reddederse aynı sha bir daha çakışma üretmez; yeni sha yine çakışır', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const id = body(await sync(p.id, [item('docs/a.md', 'r1')])).results[0].documentId as string
    await w.ceoMatch('PATCH', `/documents/${id}`, `W/"${id}:1"`, { body: 'CEO' })
    const pid = body(await sync(p.id, [item('docs/a.md', 'r2')])).results[0].proposalId as string
    const rej = await w.ceo('POST', `/documents/${id}/proposals/${pid}:reject`, { body: {} })
    expect(body(rej).status).toBe('rejected')
    expect(body(await w.ceo('GET', `/documents/${id}`))).toMatchObject({ body: 'CEO', syncState: 'none' })
    expect(body(await sync(p.id, [item('docs/a.md', 'r2')])).results[0].outcome).toBe('unchanged')
    expect(body(await sync(p.id, [item('docs/a.md', 'r3')])).results[0].outcome).toBe('conflict')
    expect(counts().proposals).toBe(2)
  })

  it('repo gövdesi süzülür; CEO aynı içeriği yazmışsa çakışma olmaz; yol bazında proje kapsamı; doğrulama', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const q = await w.project('IA')
    const evil = '# A\n<script>alert(1)</script>\n[x](javascript:alert(1))'
    const r = await sync(p.id, [item('docs/evil.md', evil)])
    const d = body(await w.ceo('GET', `/documents/${body(r).results[0].documentId}`))
    expect(d.body).not.toMatch(/script|javascript/)
    // aynı yol başka projede ayrı kayıt
    await sync(q.id, [item('docs/evil.md', evil)])
    expect(counts().docs).toBe(2)
    // CEO repo ile aynı gövdeyi yazarsa: çakışma yok
    const id = body(r).results[0].documentId as string
    await w.ceoMatch('PATCH', `/documents/${id}`, `W/"${id}:1"`, { body: 'aynı gövde' })
    const same = await sync(p.id, [item('docs/evil.md', 'aynı gövde')])
    expect(body(same).results[0].outcome).toBe('unchanged')
    expect(body(await w.ceo('GET', `/documents/${id}`)).syncState).toBe('clean')
    // doğrulama
    expect((await sync(p.id, [])).statusCode).toBe(422)
    expect((await sync(p.id, [{ ...item('x.md', 'a'), sourceSha: 'ZZ' }])).statusCode).toBe(422)
    expect((await sync('YOK', [item('x.md', 'a')])).statusCode).toBe(404)
  })
})
