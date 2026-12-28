import { afterEach, describe, expect, it } from 'vitest'
import { body, etagOf, type Json } from '../records/env.js'
import { ACTOR, exportTo, pair, type Pair } from './fixture.js'
import { asSystem } from '../helpers.js'

// Spec 0036: yanıt ve netleştirme numaraları ortak `*`/answer sayacından, aktarımdan sonra da tekrarsız verilir.

let p: Pair
afterEach(async () => p?.close())

type W = Pair['src']

const ask = async (w: W, pid: string): Promise<{ id: string; etag: string; optionId: string }> => {
  const r = await w.ceo('POST', '/questions', { body: { projectId: pid, title: 'Soru', body: 'b', options: [{ label: 'A', pros: 'x', cons: 'y' }, { label: 'B', pros: 'x', cons: 'y' }] } })
  expect(r.statusCode, r.body).toBe(201)
  const id = body<Json>(r).id as string
  const d = await w.ceo('GET', `/questions/${id}`)
  return { id, etag: etagOf(d), optionId: body<Json>(d).options[0].id as string }
}
const answer = async (w: W, pid: string): Promise<string> => {
  const q = await ask(w, pid)
  const r = await w.ceoMatch('POST', `/questions/${q.id}/answer`, q.etag, { optionId: q.optionId })
  expect(r.statusCode, r.body).toBe(200)
  return q.id
}
const clarify = async (w: W, pid: string): Promise<string> => {
  const q = await ask(w, pid)
  const r = await w.ceoMatch('POST', `/questions/${q.id}:clarify`, q.etag, { text: 'Açar mısın?' })
  expect(r.statusCode, r.body).toBe(200)
  return q.id
}

/** İki tablonun birleşik numara listesi. */
const seqs = (w: W): number[] => (w.env.db.prepare('SELECT seq FROM question_answer UNION ALL SELECT seq FROM question_clarification ORDER BY seq').all() as Array<{ seq: number }>).map((r) => r.seq)
const counter = (w: W): number => (w.env.db.prepare("SELECT next FROM project_counter WHERE project_id = '*' AND kind = 'answer'").get() as { next: number } | undefined)?.next ?? 1

/** Kaynakta bir yanıt ve bir netleştirme içeren projeyi paketler. */
async function packet(code: string): Promise<{ path: string; projectId: string }> {
  const projectId = (await p.src.project(code)).id
  await answer(p.src, projectId)
  await clarify(p.src, projectId)
  return { path: await exportTo(p.src, p.dir, [projectId], undefined, `${code}.tabtab`), projectId }
}

async function importPacket(path: string): Promise<Array<{ projectId: string | null; inserted: Record<string, number> }>> {
  const up = await asSystem(() => p.dst.env.services.transfer.prepareImport(path, undefined))
  const r = await asSystem(() => p.dst.env.services.transfer.applyNow(up, [], { dryRun: false, confirmMerge: true }, ACTOR))
  expect(r.map((x) => x.status), JSON.stringify(r)).toEqual(['applied'])
  return r
}

describe('aktarımdan sonra yanıt sayacı', () => {
  it('CB-1: eski ve içe aktarılan projede yanıt ve netleştirme üçer kez kabul edilir', async () => {
    p = await pair()
    const old = (await p.dst.project('DD')).id
    const imported = (await importPacket((await packet('SR')).path))[0]!.projectId!
    for (const pid of [old, imported]) {
      for (let i = 0; i < 3; i++) {
        await answer(p.dst, pid)
        await clarify(p.dst, pid)
      }
    }
    expect(new Set(seqs(p.dst)).size).toBe(seqs(p.dst).length)
  })

  it('CB-2: bozulmuş kurulum elle işlem olmadan iyileşir', async () => {
    p = await pair()
    const pid = (await p.dst.project('DD')).id
    await answer(p.dst, pid)
    const next = counter(p.dst)
    const db = p.dst.env.db
    const at = '2026-01-01T00:00:00.000Z'
    for (const seq of [next, next + 1, next + 2]) {
      const q = await ask(p.dst, pid)
      db.prepare("INSERT INTO question_answer (question_id, seq, option_id, custom, comment, by, at) VALUES (?, ?, ?, NULL, NULL, 'ceo', ?)").run(q.id, seq, q.optionId, at)
    }
    const q = await ask(p.dst, pid)
    db.prepare("INSERT INTO comment (id, record_type, record_id, author, text, at, visibility) VALUES ('cm_bozuk', 'question', ?, 'ceo', 't', ?, 'internal')").run(q.id, at)
    db.prepare("INSERT INTO question_clarification (seq, question_id, comment_id, at) VALUES (?, ?, 'cm_bozuk', ?)").run(next + 50, q.id, at)

    const a = await answer(p.dst, pid)
    const c = await clarify(p.dst, pid)
    const seqOf = (table: string, id: string): number => (db.prepare(`SELECT seq FROM ${table} WHERE question_id = ?`).get(id) as { seq: number }).seq
    expect(seqOf('question_answer', a)).toBeGreaterThan(next + 50)
    expect(seqOf('question_clarification', c)).toBeGreaterThan(seqOf('question_answer', a))
  })

  it('CB-3: art arda iki paket tek artan sırada kalır; yeniden alma numara harcamaz', async () => {
    p = await pair()
    const agent = await p.dst.agent('business-analyst', ['read', 'write:questions'])
    const old = (await p.dst.project('DD')).id
    await answer(p.dst, old)
    const packets = [await packet('SR'), await packet('IA')]
    for (const k of packets) {
      const before = seqs(p.dst)
      await importPacket(k.path)
      const added = seqs(p.dst).filter((s) => !before.includes(s))
      expect(added).toHaveLength(2)
      expect(Math.min(...added)).toBeGreaterThan(Math.max(...before))
      await answer(p.dst, old)
      await clarify(p.dst, old)
    }
    const all = seqs(p.dst)
    const next = counter(p.dst)
    const again = await importPacket(packets[1]!.path)
    expect([again[0]!.inserted.question_answer, again[0]!.inserted.question_clarification]).toEqual([undefined, undefined])
    expect(seqs(p.dst)).toEqual(all)
    expect(counter(p.dst)).toBe(next)

    const feed = (body<Json>(await agent.req('GET', '/answers?since=0')).items as Json[]).map((i) => i.seq as number)
    expect(feed).toEqual(all)
    expect(new Set(all).size).toBe(all.length)
  })
})
