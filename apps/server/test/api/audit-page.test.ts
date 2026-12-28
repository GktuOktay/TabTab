import { afterEach, describe, expect, it } from 'vitest'
import { decodeCursor, encodeCursor } from '@tabtab/api-contract'
import { MiscRepo } from '../../src/misc/repo.js'
import { asSystem } from '../helpers.js'
import { body, problem } from '../work/env.js'
import { recEnv, type RecEnv } from '../records/env.js'
import { asyncOf } from '../../src/db/async.js'
import { inTx } from '../audit/helpers.js'

// spec 0020 CB-1 (GET /audit süzgeç, q, sort, imleç), CB-2 (GET /audit/facets), PB-1 (ajan yalnız kendini görür, müşteri 404).

let w: RecEnv
afterEach(async () => w?.close())

type Seed = { actor?: string; action: string; summary?: string; at?: string }
const seed = (rows: Seed[]): Promise<void> =>
  inTx(w.env.db, async () => {
      for (const r of rows) {
        if (r.at) w.env.clock.set(r.at)
        await w.env.audit.appendAsync({ principal: r.actor ? { kind: 'agent', agentId: r.actor, tokenId: 't', scopes: [], projects: [] } : { kind: 'ceo' }, action: r.action, recordType: 'issue', recordId: 'i1', summary: r.summary ?? 'özet' })
      }
  })
const get = async (path: string, who: { req: (m: 'GET', p: string) => ReturnType<RecEnv['ceo']> } = { req: (m, p) => w.ceo(m, p) }) => who.req('GET', path)
const seqs = (r: { json(): unknown }): number[] => (r.json() as { items: Array<{ seq: number }> }).items.map((i) => i.seq)

describe('GET /audit (CB-1)', () => {
  it('actor ve action virgüllü listedir; total süzgeçlidir', async () => {
    w = await recEnv()
    await seed([{ actor: 'alpha', action: 'a1' }, { actor: 'beta', action: 'a2' }, { actor: 'gamma', action: 'a1' }, { actor: 'alpha', action: 'a3' }])
    const r = body<{ items: Array<{ actor: string; action: string }>; total: number }>(await get('/audit?actor=alpha,gamma&action=a1,a3'))
    expect(r.items.map((i) => `${i.actor}/${i.action}`).sort()).toEqual(['alpha/a1', 'alpha/a3', 'gamma/a1'])
    expect(r.total).toBe(3)
    expect((await get(`/audit?actor=${Array.from({ length: 21 }, (_, i) => `x${i}`).join(',')}`)).statusCode).toBe(422)
  })

  it('q: özet/eylem/kayıt üzerinde aranır, % ve _ kaçışlıdır, 100 karakter sınırı', async () => {
    w = await recEnv()
    await seed([{ action: 'a', summary: 'yüzde %100 tamam' }, { action: 'a', summary: 'yüzde 1000 tamam' }, { action: 'a', summary: 'alt_çizgi' }, { action: 'a', summary: 'altXçizgi' }])
    expect((await get('/audit?q=' + encodeURIComponent('%100'))).json().total).toBe(1)
    expect((await get('/audit?q=' + encodeURIComponent('alt_ç'))).json().total).toBe(1)
    expect((await get('/audit?q=' + encodeURIComponent('%'))).json().total).toBe(1)
    expect((await get('/audit?q=' + 'x'.repeat(101))).statusCode).toBe(422)
  })

  it('q yalnız son AUDIT_SEARCH_WINDOW satırda aranır (repo pencere parametresi)', () => {
    // pencere dışındaki eski satır bulunmaz; pencere içindeki bulunur
    return (async () => {
      w = await recEnv()
      await seed([{ action: 'a', summary: 'eskiişaret' }, { action: 'a', summary: 'x1' }, { action: 'a', summary: 'x2' }, { action: 'a', summary: 'yeniişaret' }])
      const repo = new MiscRepo(asyncOf(w.env.db))
      const max = (w.env.db.prepare('SELECT MAX(seq) AS m FROM audit_event').get() as { m: number }).m
      expect((await asSystem(() => repo.listAudit({ q: 'eskiişaret', window: 3 }))).total).toBe(0)
      expect((await asSystem(() => repo.listAudit({ q: 'eskiişaret', window: max }))).total).toBe(1)
      expect((await asSystem(() => repo.listAudit({ q: 'yeniişaret', window: 3 }))).total).toBe(1)
    })()
  })

  it('sahte imleç tabanı pencereyi genişletemez: etkin taban = max(imleç tabanı, MAX(seq) - pencere)', async () => {
    w = await recEnv()
    await seed(Array.from({ length: 8 }, (_, i) => ({ action: 'p', summary: `s${i} bul` })))
    const repo = new MiscRepo(asyncOf(w.env.db))
    const f = { q: 'bul', window: 3, limit: 1 } as const
    const first = await asSystem(() => repo.listAudit(f))
    expect(first.nextCursor).not.toBeNull()
    const d = decodeCursor(first.nextCursor!)
    if (!d.ok) throw new Error('imleç çözülemedi')
    const forged = encodeCursor([d.values[0]!, d.values[1]!, 0], d.id) // taban 0: tüm tabloyu taratmayı dener
    const got = [...first.items.map((i) => i.seq)]
    let cur: string | null = forged
    while (cur !== null) {
      const pg = await asSystem(() => repo.listAudit({ ...f, cursor: cur! }))
      got.push(...pg.items.map((i) => i.seq))
      cur = pg.nextCursor
    }
    const max = (w.env.db.prepare('SELECT MAX(seq) AS m FROM audit_event').get() as { m: number }).m
    expect(got.length).toBe(3)
    expect(Math.min(...got)).toBeGreaterThan(max - 3)
  })

  it('sort=at:asc|at:desc; varsayılan yeniden eskiye', async () => {
    w = await recEnv()
    await seed([{ action: 'a', at: '2026-11-18T10:00:00.000Z' }, { action: 'b', at: '2026-11-18T11:00:00.000Z' }, { action: 'c', at: '2026-11-18T12:00:00.000Z' }])
    const asc = seqs(await get('/audit?action=a,b,c&sort=at:asc'))
    const desc = seqs(await get('/audit?action=a,b,c&sort=at:desc'))
    expect(asc).toEqual([...asc].sort((x, y) => x - y))
    expect(desc).toEqual([...asc].reverse())
    expect(seqs(await get('/audit?action=a,b,c'))).toEqual(desc)
    expect((await get('/audit?sort=seq:asc')).statusCode).toBe(422)
  })

  it('ajan yalnız kendi satırlarını görür: her süzgeç birleşiminde; müşteri görünümü 404', async () => {
    w = await recEnv()
    const a = await w.agent('alpha', ['read'])
    await seed([{ actor: 'alpha', action: 'mine', summary: 'ortak sözcük' }, { actor: 'beta', action: 'theirs', summary: 'ortak sözcük' }, { action: 'ceoact', summary: 'ortak sözcük' }])
    const paths = ['/audit', '/audit?actor=beta', '/audit?actor=alpha,beta', '/audit?action=theirs', '/audit?action=theirs,mine', '/audit?q=ortak', '/audit?q=ortak&actor=beta&action=theirs&sort=at:asc', '/audit?result=ok&from=2000-01-01T00:00:00Z']
    for (const p of paths) {
      const r = await a.req('GET', p)
      expect(r.statusCode, p).toBe(200)
      const j = body<{ items: Array<{ actor: string }>; total: number }>(r)
      expect(j.items.every((i) => i.actor === 'alpha'), p).toBe(true)
      expect(j.total, p).toBe(j.items.length)
    }
    expect((await w.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBe(200)
    expect((await get('/audit?q=x')).statusCode).toBe(404)
    expect((await get('/audit/facets')).statusCode).toBe(404)
  })

  it('imleç: yeni satırlar eklenirken sayfalar kayıpsız/çiftsiz; süzgeç ve sıraya bağlı', async () => {
    w = await recEnv()
    await seed(Array.from({ length: 6 }, (_, i) => ({ action: 'p', summary: `s${i} bul`, at: `2026-11-18T10:0${i}:00.000Z` })))
    for (const sort of ['', '&sort=at:desc', '&sort=at:asc']) {
      const base = `/audit?action=p&q=bul&limit=2${sort}`
      const first = await get(base)
      const c1 = body<{ nextCursor: string }>(first).nextCursor
      await seed([{ action: 'p', summary: 'yeni bul', at: '2026-11-18T10:30:00.000Z' }])
      const second = await get(`${base}&cursor=${c1}`)
      const c2 = body<{ nextCursor: string }>(second).nextCursor
      const third = await get(`${base}&cursor=${c2}`)
      const all = [...seqs(first), ...seqs(second), ...seqs(third)]
      expect(new Set(all).size, sort).toBe(all.length)
      expect(all.length, sort).toBeGreaterThanOrEqual(6)
      // başka süzgeç / başka sıra ile aynı imleç reddedilir
      expect((await get(`/audit?action=q&q=bul&limit=2${sort}&cursor=${c1}`)).statusCode, sort).toBe(400)
      expect((await get(`/audit?action=p&q=bul&limit=2${sort === '&sort=at:asc' ? '&sort=at:desc' : '&sort=at:asc'}&cursor=${c1}`)).statusCode, sort).toBe(400)
      expect(problem(await get(`/audit?action=p&limit=2${sort}&cursor=${c1}`)).code).toBe('bad_cursor')
    }
  })
})

describe('GET /audit/facets (CB-2)', () => {
  it('sıralı tekil aktör ve eylemler; yeni satırlardan sonra güncellenir; DB değişince eski önbellek sızmaz', async () => {
    w = await recEnv()
    await seed([{ actor: 'zeta', action: 'z1' }, { actor: 'alpha', action: 'a1' }, { actor: 'alpha', action: 'a1' }])
    const f1 = body<{ actors: string[]; actions: string[] }>(await get('/audit/facets'))
    expect([...f1.actors].sort()).toEqual(f1.actors)
    expect(f1.actors).toEqual(expect.arrayContaining(['alpha', 'zeta']))
    expect(f1.actions).toEqual(expect.arrayContaining(['a1', 'z1']))
    expect(new Set(f1.actions).size).toBe(f1.actions.length)
    await seed([{ actor: 'beta', action: 'b9' }])
    const f2 = body<{ actors: string[]; actions: string[] }>(await get('/audit/facets'))
    expect(f2.actors).toContain('beta')
    expect(f2.actions).toContain('b9')
    // geri yükleme/içe aktarma: satırlar başka içerikle değişir (aynı seq aralığı, farklı kimlikler)
    w.env.db.exec('DROP TRIGGER audit_no_delete')
    w.env.db.exec('DELETE FROM audit_event WHERE seq > 1')
    await seed([{ actor: 'omega', action: 'o1' }, { actor: 'omega', action: 'o2' }, { actor: 'omega', action: 'o3' }, { actor: 'omega', action: 'o4' }, { actor: 'omega', action: 'o5' }, { actor: 'omega', action: 'o6' }])
    const f3 = body<{ actors: string[]; actions: string[] }>(await get('/audit/facets'))
    expect(f3.actions).not.toContain('b9')
    expect(f3.actions).not.toContain('z1')
    expect(f3.actors).not.toContain('beta')
    expect(f3.actors).toContain('omega')
  })

  it('ajan başka aktörün adını ya da eylemini görmez', async () => {
    w = await recEnv()
    const a = await w.agent('alpha', ['read'])
    await seed([{ actor: 'alpha', action: 'mine' }, { actor: 'beta', action: 'theirs' }, { action: 'ceoact' }])
    const r = body<{ actors: string[]; actions: string[] }>(await a.req('GET', '/audit/facets'))
    expect(r.actors).toEqual(['alpha'])
    expect(r.actions).toContain('mine')
    for (const x of ['theirs', 'ceoact']) expect(r.actions).not.toContain(x)
  })
})
