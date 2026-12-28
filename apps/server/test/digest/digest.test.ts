import { asSystem } from '../helpers.js'
import { afterEach, describe, expect, it } from 'vitest'
import { WeeklyDigestData } from '@tabtab/api-contract'
import { latestScheduledAt, isDue } from '../../src/jobs/runner.js'
import { isoWeekOfDay, parseWeekKey, previousWeek, weekOf, weekWindow, zonedToUtc } from '../../src/digest/tz.js'
import { standardJobs, JOB_WEEKLY_DIGEST } from '../../src/jobs/standard.js'
import { recEnv, body, etagOf, idemKey, type RecEnv } from '../records/env.js'

// Haftalık CEO özeti: SQL toplulaştırma (tohumlanmış hafta), hafta başına tek kayıt (idempotans), saat dilimi sınırı, zamanlama,
// bildirim ve görünürlük (ajan göremez).

const TZ = 'Europe/Istanbul'
const D = (s: string): Date => new Date(s)

let w: RecEnv | undefined
afterEach(async () => {
  await w?.close()
  w = undefined
})

describe('hafta ve saat dilimi yardımcıları', () => {
  it('ISO hafta: yıl sınırı ve 53. hafta', () => {
    expect(isoWeekOfDay(2026, 11, 18)).toEqual({ year: 2026, week: 47 })
    expect(isoWeekOfDay(2027, 1, 1)).toEqual({ year: 2026, week: 53 })
    expect(isoWeekOfDay(2024, 12, 30)).toEqual({ year: 2025, week: 1 })
    expect(parseWeekKey('2026-W53')).toEqual({ year: 2026, week: 53 })
    expect(parseWeekKey('2025-W53')).toBeNull()
    expect(parseWeekKey('2026-W00')).toBeNull()
    expect(parseWeekKey('bozuk')).toBeNull()
    expect(previousWeek({ year: 2026, week: 1 })).toEqual({ year: 2025, week: 52 })
  })

  it('hafta Europe/Istanbul pazartesi 00:00 (UTC+3) ile başlar; gece yarısı sınırı kaymaz', () => {
    const win = weekWindow({ year: 2026, week: 47 }, TZ)
    expect(win.from.toISOString()).toBe('2026-11-15T21:00:00.000Z')
    expect(win.to.toISOString()).toBe('2026-11-22T21:00:00.000Z')
    expect([win.fromDay, win.toDay]).toEqual(['2026-11-16', '2026-11-22'])
    // Pazar 23:59 (yerel) hâlâ W47, pazartesi 00:00 (yerel) W48.
    expect(weekOf(D('2026-11-22T20:59:59Z'), TZ)).toEqual({ year: 2026, week: 47 })
    expect(weekOf(D('2026-11-22T21:00:00Z'), TZ)).toEqual({ year: 2026, week: 48 })
    // UTC'de aynı an hâlâ pazar: dilim olmasaydı W47 sayılırdı.
    expect(weekOf(D('2026-11-22T21:00:00Z'), 'UTC')).toEqual({ year: 2026, week: 47 })
  })

  it('DST olan dilimde de sınır doğru (New_York, yaz saati)', () => {
    expect(zonedToUtc(2026, 7, 6, 0, 0, 'America/New_York').toISOString()).toBe('2026-07-06T04:00:00.000Z')
    expect(zonedToUtc(2026, 12, 7, 0, 0, 'America/New_York').toISOString()).toBe('2026-12-07T05:00:00.000Z')
  })

  it('zamanlama: pazartesi 08:00 Istanbul = 05:00Z; saat dilimi verilince yerel duvar saati', () => {
    const s = { kind: 'weekly', day: 1, hour: 8, minute: 0, tz: TZ } as const
    expect(latestScheduledAt(s, D('2026-11-23T04:59:00Z'))!.toISOString()).toBe('2026-11-16T05:00:00.000Z')
    expect(latestScheduledAt(s, D('2026-11-23T05:00:00Z'))!.toISOString()).toBe('2026-11-23T05:00:00.000Z')
    expect(latestScheduledAt(s, D('2026-11-18T10:00:00Z'))!.toISOString()).toBe('2026-11-16T05:00:00.000Z')
    expect(isDue(s, '2026-11-16T05:00:10Z', D('2026-11-23T04:59:00Z'))).toBe(false)
    expect(isDue(s, '2026-11-16T05:00:10Z', D('2026-11-23T05:00:00Z'))).toBe(true)
    // Pazar 23:30 yerel (20:30Z) henüz önceki pazartesiye aittir.
    expect(latestScheduledAt(s, D('2026-11-22T20:30:00Z'))!.toISOString()).toBe('2026-11-16T05:00:00.000Z')
  })
})

/** İşi duruma taşır (durum kimliği projenin durum listesinden). */
const mv = async (e: RecEnv, p: { states: Array<{ id: string; slug: string }> }, id: string, status: string, v = 1) => {
  const r = await e.ceoMatch('PATCH', `/issues/${id}`, `W/"${id}:${v}"`, { stateId: p.states.find((x) => x.slug === status)!.id })
  expect(r.statusCode, r.body).toBe(200)
}

interface Data {
  week: string
  partial: boolean
  completed: { total: number; groups: Array<{ projectId: string; count: number; items: Array<{ key: string }> }> }
  deliveries: Array<{ key: string }>
  decisions: Array<{ key: string }>
  signedSpecs: Array<{ key: string }>
  waiting: { questions: { count: number; oldest: { key: string } | null }; approvals: { count: number } }
  stuck: Array<{ key: string; reason: string }>
  risks: Array<{ key: string; change: string; level: string }>
  agents: Array<{ agentId: string; completed: number; questionsAsked: number; tokens?: { runs: number; inputTokens: number; outputTokens: number } | null }>
  nextWeek: { overdue: number; issues: Array<{ key: string }> }
}

describe('haftalık özet toplulaştırması', () => {
  it('tohumlanmış hafta: biten işler (projeye göre), karar, teslim, spec, bekleyen, engelli, risk, ajan, gelecek hafta', async () => {
    w = await recEnv()
    const clock = w.env.clock
    const A = await w.project('AA')
    const B = await w.project('BB')
    // Çarşamba 2026-11-18 10:00Z (W47).
    clock.set('2026-11-16T09:00:00.000Z')
    const i1 = await w.issue(A.id, { title: 'Bitecek bir' })
    const i2 = await w.issue(A.id, { title: 'Bitecek iki' })
    const i3 = await w.issue(B.id, { title: 'B işi' })
    const old = await w.issue(A.id, { title: 'Geçen hafta bitti' })
    const blocked = await w.issue(B.id, { title: 'Engelli iş' })
    // Hafta öncesi (W46): sayılmamalı.
    clock.set('2026-11-15T20:00:00.000Z')
    await mv(w, A, old.id, 'done', 1)
    clock.set('2026-11-17T09:00:00.000Z')
    await mv(w, A, i1.id, 'done', 1)
    await mv(w, A, i2.id, 'done', 1)
    clock.set('2026-11-17T12:00:00.000Z')
    await mv(w, B, i3.id, 'done', 1)
    await mv(w, B, blocked.id, 'blocked', 1)
    // Gelecek hafta vadesi gelen ve geciken iş.
    const dueNext = await w.issue(A.id, { title: 'Gelecek hafta', due: '2026-11-25' })
    const overdue = await w.issue(A.id, { title: 'Gecikmiş', due: '2026-11-10' })
    expect(dueNext.id).toBeTruthy()
    expect(overdue.id).toBeTruthy()

    clock.set('2026-11-17T14:00:00.000Z')
    const dec = await w.decision(A.id)
    const sp = await w.spec(A.id)
    expect((await w.submit(sp.spec.id)).statusCode).toBe(200)
    const dl = body(await w.ceo('POST', '/deliveries', { body: { projectId: A.id, title: 'Sürüm 1', version: '1.0.0' } }))
    for (const patch of [{ status: 'in_review', ci: 'passed', issueIds: [i1.id] }, { status: 'delivered' }]) {
      const r = await w.ceoMatch('PATCH', `/deliveries/${dl.id}`, etagOf(await w.ceo('GET', `/deliveries/${dl.id}`)), patch)
      expect(r.statusCode, r.body).toBe(200)
    }
    await w.ceo('POST', '/risks', { body: { projectId: A.id, title: 'Büyük risk', probability: 5, impact: 4 } })
    await w.ceo('POST', '/questions', { body: { projectId: B.id, title: 'Açık soru', body: 'b', options: [{ label: 'x', pros: '', cons: '' }, { label: 'y', pros: '', cons: '' }] } })

    // Ajan ve eski ölçüm satırı (spec-0029: okunmaz).
    await w.agent('rapor-ajan', ['read', 'write:issues'], ['*'])
    const db = w.env.db
    db.prepare("INSERT INTO runner_run (id, agent_id, item_kind, item_id, item_key, project_id, model, mode, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, duration_ms, outcome, created_at) VALUES ('r1', 'rapor-ajan', 'issue', ?, 'AA-1', ?, 'm', 'fresh', 100, 50, 0, 0, 10, 'done', '2026-11-17T15:00:00.000Z')").run(i1.id, A.id)

    clock.set('2026-11-18T10:00:00.000Z')
    const r = await w.ceo('POST', '/digests:generate', { body: {} })
    expect(r.statusCode, r.body).toBe(201)
    const res = body<{ created: boolean; report: { id: string; key: string; kind: string; period: string; visibility: string; authorId: string; body: string } }>(r)
    expect(res).toMatchObject({ created: true, report: { key: 'HO-2026-W47', kind: 'haftalik_ozet', period: '2026-W47', visibility: 'internal', authorId: 'sistem' } })
    expect(res.report.body).toContain('Tamamlanan işler (3)')
    expect(res.report.body).toContain(`](/isler/${i1.id})`)

    const v = await w.ceo('GET', `/digests/${res.report.id}`)
    expect(v.statusCode, v.body).toBe(200)
    const d = body<{ data: Data; report: { id: string } }>(v).data
    expect(d).toMatchObject({ week: '2026-W47', partial: true })
    expect(d.completed.total).toBe(3)
    expect(d.completed.groups.map((g) => [g.count, g.items.map((i) => i.key)])).toEqual([[2, [i1.key, i2.key]], [1, [i3.key]]])
    expect(d.completed.groups.flatMap((g) => g.items.map((i) => i.key))).not.toContain(old.key)
    // Spec yardımcısı kendi kararını da kabul eder: iki karar.
    expect(d.decisions).toHaveLength(2)
    expect(d.decisions.map((x) => x.key)).toContain(dec.key)
    expect(d.deliveries).toHaveLength(1)
    expect(d.deliveries[0]!.key).toBe(dl.key)
    expect(d.waiting.questions.count).toBeGreaterThanOrEqual(1)
    expect(d.waiting.questions.oldest).toMatchObject({ key: expect.any(String) })
    expect(d.stuck.map((s) => [s.key, s.reason])).toEqual([[blocked.key, 'blocked']])
    expect(d.risks).toEqual([expect.objectContaining({ change: 'new', level: 'high' })])
    expect(d.agents.find((a) => a.agentId === 'rapor-ajan')).toMatchObject({ completed: 0, questionsAsked: 0 })
    for (const a of d.agents) expect(a).not.toHaveProperty('tokens')
    expect(res.report.body).not.toContain('token')
    expect(d.nextWeek.issues.map((i) => i.key)).toEqual([dueNext.key])
    expect(d.nextWeek.overdue).toBe(1)
    // Spec imza bekliyor (imzalanmadı): imzalanan spec listesi boş.
    expect(d.signedSpecs).toEqual([])

    // Raporlar listesinde kind süzgeci ile görünür.
    const list = body<{ items: Array<{ id: string; kind: string }> }>(await w.ceo('GET', '/reports?f.kind=haftalik_ozet'))
    expect(list.items.map((x) => x.id)).toEqual([res.report.id])
    expect(body<{ items: unknown[] }>(await w.ceo('GET', '/reports?f.kind=rapor')).items).toHaveLength(0)
    // Proje süzgeci özeti elemez (çok projeli).
    expect(body<{ items: unknown[] }>(await w.ceo('GET', `/reports?project=${B.key}`)).items).toHaveLength(1)
  })

  it('token bilgisi olan eski kayıtlı özet 200 döner, sözleşmeye uyar ve token satırını korur', async () => {
    w = await recEnv()
    await w.project('ES')
    await w.agent('eski-ajan', ['read'], ['*'])
    w.env.clock.set('2026-11-18T10:00:00.000Z')
    const id = body<{ report: { id: string } }>(await w.ceo('POST', '/digests:generate', { body: {} })).report.id
    const tokens = { runs: 1, inputTokens: 100, outputTokens: 50 }
    const line = '- eski-ajan: 150 token (1 çalışma)'
    const row = w.env.db.prepare('SELECT data_json FROM report WHERE id = ?').get(id) as { data_json: string }
    const data = JSON.parse(row.data_json) as Data
    data.agents = data.agents.map((a) => ({ ...a, tokens }))
    w.env.db.prepare('UPDATE report SET data_json = ?, body = ? WHERE id = ?').run(JSON.stringify(data), line, id)

    const v = await w.ceo('GET', `/digests/${id}`)
    expect(v.statusCode, v.body).toBe(200)
    const got = body<{ data: unknown; report: { body: string } }>(v)
    expect(WeeklyDigestData.parse(got.data).agents[0]!.tokens).toEqual(tokens)
    expect(got.report.body).toContain(line)
  })

  it('imzalanan spec haftanın özetine girer', async () => {
    w = await recEnv()
    const p = await w.project('SG')
    w.env.clock.set('2026-11-17T09:00:00.000Z')
    const sp = await w.spec(p.id, 1)
    expect((await w.submit(sp.spec.id)).statusCode).toBe(200)
    const s = await w.sign(sp.spec.id)
    expect(s.statusCode, s.body).toBe(200)
    w.env.clock.set('2026-11-18T10:00:00.000Z')
    const r = body<{ report: { id: string } }>(await w.ceo('POST', '/digests:generate', { body: {} }))
    const d = body<{ data: Data }>(await w.ceo('GET', `/digests/${r.report.id}`)).data
    expect(d.signedSpecs).toHaveLength(1)
    expect(d.signedSpecs[0]!.key).toBe(sp.spec.key)
  })
})

describe('idempotans, saat dilimi sınırı ve yenileme', () => {
  it('hafta başına tek kayıt: ikinci çağrı mevcut olanı döner (200); refresh yeniden hesaplar; kayıt tek kalır', async () => {
    w = await recEnv()
    const p = await w.project('ID')
    w.env.clock.set('2026-11-17T09:00:00.000Z')
    const a = await w.issue(p.id)
    const first = await w.ceo('POST', '/digests:generate', { body: {} })
    expect(first.statusCode).toBe(201)
    const id = body<{ report: { id: string } }>(first).report.id
    const dataOf = async () => body<{ data: Data }>(await w!.ceo('GET', `/digests/${id}`)).data

    await mv(w, p, a.id, 'done', 1)
    const again = await w.ceo('POST', '/digests:generate', { body: {} })
    expect(again.statusCode).toBe(200)
    expect(body(again)).toMatchObject({ created: false, refreshed: false, report: { id } })
    expect((await dataOf()).completed.total).toBe(0) // yenilenmedi

    const fresh = await w.ceo('POST', '/digests:generate', { body: { refresh: true } })
    expect(fresh.statusCode).toBe(200)
    expect(body(fresh)).toMatchObject({ created: false, refreshed: true, report: { id } })
    expect((await dataOf()).completed.total).toBe(1)
    expect(w.count('report', "kind = 'haftalik_ozet'")).toBe(1)
    // Kayıt anahtarı üzerinden de okunur.
    expect((await w.ceo('GET', '/digests/HO-2026-W47')).statusCode).toBe(200)
    expect((await w.ceo('GET', '/digests/HO-2026-W99')).statusCode).toBe(404)
    expect((await w.ceo('POST', '/digests:generate', { body: { week: '2026-W99' } })).statusCode).toBe(422)
    expect((await w.ceo('POST', '/digests:generate', { body: { week: '2025-W53' } })).statusCode).toBe(422)
  })

  it('saat dilimi sınırı: pazar 23:59:59 (yerel) W47, pazartesi 00:00 (yerel) W48 sayılır', async () => {
    w = await recEnv({ TABTAB_SESSION_IDLE_HOURS: '168' })
    const p = await w.project('TZ')
    w.env.clock.set('2026-11-16T09:00:00.000Z')
    const late = await w.issue(p.id, { title: 'Pazar gecesi' })
    const early = await w.issue(p.id, { title: 'Pazartesi gece yarısı' })
    w.env.clock.set('2026-11-22T20:59:59.000Z')
    await mv(w, p, late.id, 'done', 1)
    w.env.clock.set('2026-11-22T21:00:00.000Z')
    await mv(w, p, early.id, 'done', 1)
    w.env.clock.set('2026-11-24T10:00:00.000Z')
    const k47 = body<{ report: { id: string } }>(await w.ceo('POST', '/digests:generate', { body: { week: '2026-W47' } }))
    const k48 = body<{ report: { id: string } }>(await w.ceo('POST', '/digests:generate', { body: { week: '2026-W48' } }))
    const d47 = body<{ data: Data }>(await w.ceo('GET', `/digests/${k47.report.id}`)).data
    const d48 = body<{ data: Data }>(await w.ceo('GET', `/digests/${k48.report.id}`)).data
    expect(d47.completed.groups.flatMap((g) => g.items.map((i) => i.key))).toEqual([late.key])
    expect(d48.completed.groups.flatMap((g) => g.items.map((i) => i.key))).toEqual([early.key])
    expect([d47.partial, d48.partial]).toEqual([false, true])
  })

  it('proje yoksa üretim 409; yalnız CEO: ajan 403', async () => {
    w = await recEnv()
    expect((await w.ceo('POST', '/digests:generate', { body: {} })).statusCode).toBe(409)
    await w.project('XX')
    const ag = await w.agent('ozet-ajan', ['read', 'write:docs'], ['*'])
    expect((await ag.req('POST', '/digests:generate', { body: {} })).statusCode).toBe(403)
    expect((await ag.req('GET', '/digests/this-week')).statusCode).toBe(403)
  })
})

describe('bildirim, görünürlük ve zamanlanmış iş', () => {
  it('yeni özet CEO bildirimi (kanal rapor, /raporlar/haftalik/<id>); ajan raporu listesinde ve okumasında özet yok', async () => {
    w = await recEnv()
    await w.project('NT')
    const ag = await w.agent('okur-ajan', ['read', 'write:docs'], ['*'])
    const r = body<{ report: { id: string } }>(await w.ceo('POST', '/digests:generate', { body: {} }))
    const n = w.env.db.prepare("SELECT * FROM notification WHERE channel = 'rapor'").all() as Array<Record<string, unknown>>
    expect(n).toHaveLength(1)
    expect(n[0]).toMatchObject({ record_type: 'report', record_id: r.report.id, visibility: 'internal', to_path: `/raporlar/haftalik/${r.report.id}`, urgent: 0 })
    expect(String(n[0]!.title)).toContain('2026-W47')
    // Ajan (proje '*') bile özeti göremez; düz rapor görür.
    expect((await ag.req('POST', '/reports', { body: { projectId: (body<{ items: Array<{ id: string }> }>(await w.ceo('GET', '/projects')).items[0]!).id, title: 'Düz rapor', body: 'x' }, headers: { 'idempotency-key': idemKey() } })).statusCode).toBe(201)
    const list = body<{ items: Array<{ kind: string }> }>(await ag.req('GET', '/reports'))
    expect(list.items.map((x) => x.kind)).toEqual(['rapor'])
    expect((await ag.req('GET', `/reports/${r.report.id}`)).statusCode).toBe(404)
    expect((await ag.req('GET', '/reports/HO-2026-W47')).statusCode).toBe(404)
  })

  it('Pano kartı: canlı sayılar ve son özet bağlantısı', async () => {
    w = await recEnv()
    const p = await w.project('PN')
    w.env.clock.set('2026-11-17T09:00:00.000Z')
    const i = await w.issue(p.id)
    await mv(w, p, i.id, 'done', 1)
    const before = body<{ week: string; counts: Record<string, number>; latest: unknown }>(await w.ceo('GET', '/digests/this-week'))
    expect(before).toMatchObject({ week: '2026-W47', counts: { completed: 1, decisions: 0, waiting: 0 }, latest: null })
    await w.ceo('POST', '/digests:generate', { body: {} })
    const after = body<{ latest: { key: string; week: string } }>(await w.ceo('GET', '/digests/this-week'))
    expect(after.latest).toMatchObject({ key: 'HO-2026-W47', week: '2026-W47' })
  })

  it('zamanlanmış iş: önceki tam haftayı üretir, tekrar çalışınca no-op; hafta bitmeden üretilmiş özeti tamamlar', async () => {
    w = await recEnv()
    const p = await w.project('JB')
    w.env.clock.set('2026-11-17T09:00:00.000Z')
    const i = await w.issue(p.id)
    await mv(w, p, i.id, 'done', 1)
    // Hafta içinde elle (kısmi) üretildi ve okundu.
    const manual = body<{ report: { id: string; rowVersion: number } }>(await w.ceo('POST', '/digests:generate', { body: {} }))
    await w.ceoMatch('POST', `/reports/${manual.report.id}:mark-read`, `W/"${manual.report.id}:${manual.report.rowVersion}"`)
    // Pazartesi 08:00 Istanbul.
    w.env.clock.set('2026-11-23T05:00:00.000Z')
    const s = w.env.services.digest
    expect(await asSystem(() => s.runScheduled())).toEqual({ week: '2026-W47', created: false, refreshed: true })
    const row = w.env.db.prepare("SELECT status, data_json FROM report WHERE period_key = '2026-W47'").get() as { status: string; data_json: string }
    expect(row.status).toBe('unread')
    expect((JSON.parse(row.data_json) as Data).partial).toBe(false)
    expect(await asSystem(() => s.runScheduled())).toEqual({ week: '2026-W47', created: false, refreshed: false })
    expect(w.env.db.prepare("SELECT COUNT(*) c FROM notification WHERE channel = 'rapor'").get()).toEqual({ c: 2 })

    // Sonraki hafta (verisi olmasa da) yeni özet.
    w.env.clock.set('2026-11-30T05:00:00.000Z')
    expect(await asSystem(() => s.runScheduled())).toEqual({ week: '2026-W48', created: true, refreshed: false })
    expect(w.count('report', "kind = 'haftalik_ozet'")).toBe(2)
  })

  it('standart iş seti: haftalık özet işi yapılandırılan gün/saat/dilimle kayıtlıdır', async () => {
    w = await recEnv()
    const jobs = standardJobs({
      dbPath: ':memory:',
      clock: w.env.clock,
      exec: (() => Promise.reject(new Error('unused'))) as never,
      audit: w.env.audit,
      backup: null,
      digest: { service: w.env.services.digest, day: 1, hour: 8, minute: 0, timezone: TZ },
    })
    const j = jobs.find((x) => x.name === JOB_WEEKLY_DIGEST)!
    expect(j.schedule).toEqual({ kind: 'weekly', day: 1, hour: 8, minute: 0, tz: TZ })
  })
})
