import { afterEach, describe, expect, it } from 'vitest'
import { body, workEnv, type WorkEnv } from '../work/env.js'
import { seedApproval, seedQuestion } from './seed.js'

// spec-0018 denetim turu: haftalık özet barındıran proje arşivlenince kalır, /counters adlandırılan arşivli projeyi tutarlı sayar,
// zincir komşuları ve sohbet bağ önizlemeleri arşivli kayıt için CEO'ya döner.

const AT = '2026-12-01T00:00:00.000Z'
let w: WorkEnv
afterEach(async () => w?.close())
const archive = (id: string) => w.env.db.prepare('UPDATE project SET archived_at = ? WHERE id = ?').run(AT, id)
let n = 0
function insert(table: string, vals: Record<string, unknown>): string {
  const cols = w.env.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; type: string; notnull: number; dflt_value: string | null; pk: number }>
  const row: Record<string, unknown> = { id: `01YY${String(++n).padStart(22, '0')}`, created_at: AT, updated_at: AT, created_by: 'ceo', ...vals }
  for (const c of cols) if (c.notnull && !c.pk && c.dflt_value === null && row[c.name] === undefined) row[c.name] = c.type === 'INTEGER' ? 1 : 'x'
  const names = Object.keys(row).filter((k) => cols.some((c) => c.name === k))
  w.env.db.prepare(`INSERT INTO ${table} (${names.map((x) => `"${x}"`).join(',')}) VALUES (${names.map((x) => `@${x}`).join(',')})`).run(row)
  return row.id as string
}
const digestCount = () => (w.env.db.prepare("SELECT COUNT(*) c FROM report WHERE kind = 'haftalik_ozet'").get() as { c: number }).c

describe('haftalık özet barındıran proje arşivlenince', () => {
  it('CEO listede ve kimlikle görür, yeniler, ikinci özet doğmaz; düz rapor gizli; ajan ve müşteri değişmez', async () => {
    w = await workEnv()
    const host = await w.project('DG')
    await w.project('DH')
    const g = await w.ceo('POST', '/digests:generate', { body: {} })
    expect(g.statusCode, g.body).toBe(201)
    const id = body<{ report: { id: string } }>(g).report.id
    expect((w.env.db.prepare('SELECT project_id FROM report WHERE id = ?').get(id) as { project_id: string }).project_id).toBe(host.id)
    const plain = insert('report', { ...(w.env.db.prepare('SELECT * FROM report WHERE id = ?').get(id) as object), id: '01YY00000000000000000000RP', key: 'DG-RP1', kind: 'rapor', period_key: null, data_json: null, title: 'düz' })
    archive(host.id)
    const ids = async (q = '') => {
      const r = await w.ceo('GET', `/reports${q}`)
      expect(r.statusCode, r.body).toBe(200)
      return body<{ items: Array<{ id: string }> }>(r).items.map((x) => x.id)
    }
    expect(await ids()).toEqual([id]) // özet kalır, arşivli projenin düz raporu gizli
    expect((await w.ceo('GET', `/digests/${id}`)).statusCode).toBe(200)
    expect(plain).toBeTruthy()
    const again = await w.ceo('POST', '/digests:generate', { body: { refresh: true } })
    expect(again.statusCode, again.body).toBe(200)
    expect(body<{ refreshed: boolean; report: { id: string } }>(again)).toMatchObject({ refreshed: true, report: { id } })
    expect(digestCount()).toBe(1)
    expect((await w.ceo('POST', `/reports/${id}:mark-read`, { headers: { 'if-match': (await w.ceo('GET', `/reports/${id}`)).headers.etag as string } })).statusCode).toBe(200)
    const ag = await w.agent('dg-ag', ['read'])
    expect((await ag.req('GET', `/digests/${id}`)).statusCode).toBe(403)
    expect(body<{ items: Array<{ id: string }> }>(await ag.req('GET', '/reports')).items.map((r) => r.id)).not.toContain(id)
  })
})

describe('/counters', () => {
  it('CEO tek arşivli projeyi adlandırınca sorular, onaylar ve bildirimler aynı kuralla sayılır', async () => {
    w = await workEnv()
    const a = await w.project('CA')
    const live = await w.project('CL')
    seedQuestion(w, a.id)
    seedApproval(w, a.id)
    seedQuestion(w, live.id)
    insert('notification', { kind: 'bildirim', title: 'n', to_path: '/x', visibility: 'internal', project_id: a.id, badge: 1 })
    archive(a.id)
    expect(body(await w.ceo('GET', '/counters?project=CA'))).toMatchObject({ questions: 1, approvals: 1, notifications: 1 })
    expect(body(await w.ceo('GET', '/counters'))).toMatchObject({ questions: 1, approvals: 0, notifications: 0 })
  })
})

describe('chain ve sohbet önizlemesi', () => {
  it('arşivli başlangıç: aynı projenin komşuları CEO ya döner, başka arşivli proje gizli, ajan 404', async () => {
    w = await workEnv()
    const a = await w.project('KA')
    const b = await w.project('KB')
    const issue = await w.issue(a.id)
    const q1 = seedQuestion(w, a.id)
    const q2 = seedQuestion(w, b.id)
    insert('record_link', { from_type: 'issue', from_id: issue.id, to_type: 'question', to_id: q1, kind: 'answers' })
    insert('record_link', { from_type: 'question', from_id: q1, to_type: 'question', to_id: q2, kind: 'derives' })
    archive(a.id)
    archive(b.id)
    const r = await w.ceo('GET', `/records/question/QK-${q1}/chain`)
    expect(r.statusCode, r.body).toBe(200)
    expect(body<{ nodes: Array<{ id: string }> }>(r).nodes.map((x) => x.id).sort()).toEqual([issue.id, q1].sort())
    const ag = await w.agent('ch-ag', ['read'], [a.id])
    expect((await ag.req('GET', `/records/question/QK-${q1}/chain`)).statusCode).toBe(404)
  })

  it('sohbet: arşivli kaydın bağ önizlemesi CEO ya archived:true ile döner, ajana dönmez', async () => {
    w = await workEnv()
    const a = await w.project('SA')
    const q = seedQuestion(w, a.id)
    archive(a.id)
    await w.ceo('GET', '/chat/channels')
    const ch = (w.env.db.prepare("SELECT id FROM chat_channel WHERE kind = 'general'").get() as { id: string }).id
    insert('chat_message', { channel_id: ch, author: 'ceo', body: 'bak', links: JSON.stringify([{ type: 'question', id: q, key: `QK-${q}` }]), seq: 5000 })
    const prev = async (who: { req: WorkEnv['ceo'] } | null) => {
      const r = who ? await who.req('GET', `/chat/channels/${ch}/messages`) : await w.ceo('GET', `/chat/channels/${ch}/messages`)
      expect(r.statusCode, r.body).toBe(200)
      return body<{ items: Array<{ previews: unknown[] }> }>(r).items.flatMap((m) => m.previews)
    }
    expect(await prev(null)).toMatchObject([{ id: q, archived: true }])
    const ag = await w.agent('sc-ag', ['read'])
    expect(await prev(ag)).toEqual([])
  })
})
