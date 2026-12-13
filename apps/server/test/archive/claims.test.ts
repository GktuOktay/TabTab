import { afterEach, describe, expect, it } from 'vitest'
import { body, etagOf, workEnv, type WorkEnv } from '../work/env.js'
import { countRows, seedClaim } from './seed.js'

// spec-0018 REQ-8, AC-6 (T-1 payı): arşivlemede etkin kiralar aynı işlemde serbest kalır; iş durumları değişmez.

let w: WorkEnv
afterEach(async () => w?.close())

const archive = async (code: string) => w.ceoMatch('PATCH', `/projects/${code}`, etagOf(await w.ceo('GET', `/projects/${code}`)), { status: 'archived' })
const claim = (id: string) => w.env.db.prepare('SELECT released_at, release_reason, release_note FROM issue_claim WHERE id = ?').get(id) as { released_at: string | null; release_reason: string | null; release_note: string | null }
const issueRow = (id: string) => w.env.db.prepare('SELECT status, version, updated_at, assignee FROM issue WHERE id = ?').get(id)

describe('arşivlemede kira serbest bırakma', () => {
  it('etkin kira released_at ile kapanır (forced/project_archived); iş satırı aynen kalır; önceden kapanmış ve başka proje kirası dokunulmaz', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    const other = await w.project('TW')
    const dev = await w.agent('dev', ['read', 'write:issues'])
    const i1 = await w.issue(p.id)
    const i2 = await w.issue(p.id)
    const i3 = await w.issue(p.id)
    const io = await w.issue(other.id)
    const open1 = seedClaim(w, i1.id, dev.id)
    const open2 = seedClaim(w, i2.id, dev.id)
    const closed = seedClaim(w, i3.id, dev.id, { at: '2026-11-01T00:00:00.000Z', reason: 'released' })
    const foreign = seedClaim(w, io.id, dev.id)
    const issuesBefore = [i1, i2, i3].map((i) => issueRow(i.id))

    const r = await archive('SR')
    expect(r.statusCode, r.body).toBe(200)
    expect(body(r).archiveCounts.activeClaims).toBe(2)
    for (const id of [open1, open2]) expect(claim(id)).toMatchObject({ release_reason: 'forced', release_note: 'project_archived' })
    expect(claim(open1).released_at).toEqual(expect.any(String))
    expect(claim(closed)).toEqual({ released_at: '2026-11-01T00:00:00.000Z', release_reason: 'released', release_note: null })
    expect(claim(foreign).released_at).toBeNull()
    expect([i1, i2, i3].map((i) => issueRow(i.id))).toEqual(issuesBefore)
    expect(countRows(w, 'issue_claim', 'released_at IS NULL AND issue_id IN (?, ?)', i1.id, i2.id)).toBe(0)
  })

  it('kiralar, sayılar ve denetim aynı işlemde: denetim yazılamazsa arşivleme ve kira serbest bırakma geri alınır', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    const dev = await w.agent('dev', ['read', 'write:issues'])
    const i1 = await w.issue(p.id)
    const open = seedClaim(w, i1.id, dev.id)
    w.env.db.exec("CREATE TEMP TRIGGER boom BEFORE INSERT ON audit_event WHEN NEW.action = 'archiveProject' BEGIN SELECT RAISE(ABORT, 'boom'); END")
    const r = await archive('SR')
    expect(r.statusCode).toBeGreaterThanOrEqual(500)
    expect(w.env.db.prepare('SELECT status, archived_at FROM project WHERE id = ?').get(p.id)).toEqual({ status: 'active', archived_at: null })
    expect(claim(open).released_at).toBeNull()
  })

  it('arşivden çıkarma kirayı geri getirmez; iş yeniden alınabilir (etkin kira yok, yeni kira eklenebilir)', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    const dev = await w.agent('dev', ['read', 'write:issues'])
    const i1 = await w.issue(p.id)
    const open = seedClaim(w, i1.id, dev.id)
    await archive('SR')
    const un = await w.ceoMatch('PATCH', '/projects/SR', etagOf(await w.ceo('GET', '/projects/SR')), { status: 'active' })
    expect(un.statusCode, un.body).toBe(200)
    expect(claim(open).released_at).toEqual(expect.any(String))
    expect(countRows(w, 'issue_claim', 'released_at IS NULL')).toBe(0)
    expect(() => seedClaim(w, i1.id, dev.id)).not.toThrow()
  })

  it('kira yokken activeClaims 0 ve ikinci arşivleme (no-op) kirayı/denetimi değiştirmez', async () => {
    w = await workEnv()
    await w.project('SR')
    const a = await archive('SR')
    expect(body(a).archiveCounts).toEqual({ openQuestions: 0, pendingApprovals: 0, pendingSignatures: 0, activeClaims: 0 })
    const audits = countRows(w, 'audit_event', "result = 'ok'")
    expect((await archive('SR')).statusCode).toBe(200)
    expect(countRows(w, 'audit_event', "result = 'ok'")).toBe(audits)
  })
})
