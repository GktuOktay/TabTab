import { afterEach, describe, expect, it } from 'vitest'
import type { Principal } from '@tabtab/domain'
import { computeDigest } from '../../src/digest/aggregate.js'
import { asyncOf } from '../../src/db/async.js'
import { weekOf, weekWindow } from '../../src/digest/tz.js'
import { asSystem } from '../helpers.js'
import { body, etagOf, workEnv, type WorkEnv } from '../work/env.js'
import { countRows } from './seed.js'

// spec-0018 AC-3 (REQ-3, 7, 16): Scope kullanmayan arka plan yolları (özet, ajan masası, bildirim) arşivli projeyi dışarıda bırakır.

let w: WorkEnv
afterEach(async () => w?.close())

const DEV: Principal = { kind: 'agent', agentId: 'dev', tokenId: 't', scopes: ['read'], projects: '*' }
const T0 = '2026-11-18T09:00:00.000Z'
let n = 0

interface Seeded {
  issue: string
  todo: string
  question: string
  approval: string
  spec: string
}

function seed(projectId: string, stateId: string, tag: string): Seeded {
  const db = w.env.db
  const id = (p: string): string => `${p}${String(++n).padStart(26 - p.length, '0')}`
  const issue = id('01BI')
  db.prepare("INSERT INTO issue (id, key, project_id, title, status, created_at, updated_at, created_by, sequence, state_id, due, assignee) VALUES (?, ?, ?, ?, 'blocked', ?, ?, 'ceo', ?, ?, '2026-11-01', NULL)").run(issue, `${tag}-B${n}`, projectId, `${tag} blocked`, T0, T0, 900 + n, stateId)
  const todo = id('01TD')
  db.prepare("INSERT INTO issue (id, key, project_id, title, status, created_at, updated_at, created_by, sequence, state_id) VALUES (?, ?, ?, ?, 'todo', ?, ?, 'ceo', ?, ?)").run(todo, `${tag}-T${n}`, projectId, `${tag} todo`, T0, T0, 950 + n, stateId)
  const question = id('01QQ')
  db.prepare("INSERT INTO question (id, key, project_id, title, status, created_at, updated_at, created_by, asked_by) VALUES (?, ?, ?, ?, 'answered', ?, ?, 'ceo', 'dev')").run(question, `${tag}-Q${n}`, projectId, `${tag} soru`, T0, T0)
  const approval = id('01AP')
  db.prepare("INSERT INTO approval (id, key, project_id, title, status, type, created_at, updated_at, created_by, requested_by, decided_at) VALUES (?, ?, ?, ?, 'pending', 'deploy', ?, ?, 'ceo', 'dev', NULL)").run(approval, `${tag}-A${n}`, projectId, `${tag} onay`, T0, T0)
  const spec = id('01SP')
  db.prepare("INSERT INTO spec (id, key, project_id, title, status, created_at, updated_at, created_by, lane, author) VALUES (?, ?, ?, ?, 'awaiting_signature', ?, ?, 'dev', 1, 'dev')").run(spec, `${tag}-S${n}`, projectId, `${tag} spec`, T0, T0)
  return { issue, todo, question, approval, spec }
}

async function setup() {
  w = await workEnv()
  const live = await w.project('LV')
  const arch = await w.project('AR')
  await w.agent('dev', ['read', 'write:issues'])
  const sl = seed(live.id, live.states[0]!.id, 'LV')
  const sa = seed(arch.id, arch.states[0]!.id, 'AR')
  const archive = async () => {
    const r = await w.ceoMatch('PATCH', '/projects/AR', etagOf(await w.ceo('GET', '/projects/AR')), { status: 'archived' })
    expect(r.statusCode, r.body).toBe(200)
  }
  const unarchive = async () => {
    const r = await w.ceoMatch('PATCH', '/projects/AR', etagOf(await w.ceo('GET', '/projects/AR')), { status: 'active' })
    expect(r.statusCode, r.body).toBe(200)
  }
  return { live, arch, sl, sa, archive, unarchive }
}

describe('REQ-3,7 ajan masası ve list_available_work', () => {
  it('uygun iş listesi ve masadaki bekleyenler arşivli projeyi içermez; arşivli işe kilit 409 project_archived', async () => {
    const s = await setup()
    const svc = w.env.services.agentWork
    expect((await asSystem(() => svc.listAvailable(DEV))).map((a) => a.id)).toContain(s.sa.todo)
    expect((await asSystem(() => svc.desk()))[0]!.waiting.map((x) => x.id)).toEqual(expect.arrayContaining([s.sa.approval, s.sa.spec]))
    await s.archive()
    expect((await asSystem(() => svc.listAvailable(DEV))).map((a) => a.id)).toEqual([s.sl.todo])
    const waiting = (await asSystem(() => svc.desk())).find((d) => d.agentId === 'dev')!.waiting.map((x) => x.id)
    expect(waiting).toEqual(expect.arrayContaining([s.sl.approval, s.sl.spec]))
    expect(waiting).not.toContain(s.sa.approval)
    expect(waiting).not.toContain(s.sa.spec)
    expect(waiting).not.toContain(s.sa.question)
    // Gerçek kilit yolu (`/issues/:id/claim` rotası yoktur: kilit MCP claim_issue -> AgentWorkService.claim). Önce etkin proje (pozitif kontrol), sonra arşivli.
    const dev2 = await w.agent('dev2', ['read', 'write:issues'])
    const ctx = { principal: { kind: 'agent', agentId: 'dev2', tokenId: dev2.tokenId, scopes: ['read', 'write:issues'], projects: '*' } as Principal, requestId: null }
    const ok = await asSystem(() => svc.claim(ctx, s.sl.todo))
    expect(ok.value.renewed).toBe(false)
    expect(ok.value.claim.issueId).toBe(s.sl.todo)
    await asSystem(() => svc.release(ctx, ok.value.claim.id))
    const claimsBefore = countRows(w, 'issue_claim')
    let err: unknown
    try {
      await asSystem(() => svc.claim(ctx, s.sa.todo))
    } catch (e) {
      err = e
    }
    expect(err).toMatchObject({ status: 409, code: 'rule_violation', extra: { subcode: 'project_archived' } })
    expect(countRows(w, 'issue_claim')).toBe(claimsBefore)
  })

  it('kalp atışı: arşivlemenin bıraktığı kilit project_archived verir; arşivden çıkınca geri gelmez (lease_expired)', async () => {
    const s = await setup()
    const svc = w.env.services.agentWork
    const dev2 = await w.agent('dev2', ['read', 'write:issues'])
    const ctx = { principal: { kind: 'agent', agentId: 'dev2', tokenId: dev2.tokenId, scopes: ['read', 'write:issues'], projects: '*' } as Principal, requestId: null }
    const held = (await asSystem(() => svc.claim(ctx, s.sa.todo))).value.claim.id
    expect((await asSystem(() => svc.renew(ctx, held))).value.claim.id).toBe(held) // pozitif kontrol: etkin projede kalp atışı geçer
    await s.archive()
    const sub = async (f: () => unknown): Promise<unknown> => {
      try {
        await asSystem(f)
      } catch (e) {
        return (e as { status?: number; extra?: { subcode?: string }; detail?: string })
      }
      return null
    }
    expect(await sub(() => svc.renew(ctx, held))).toMatchObject({ status: 409, extra: { subcode: 'project_archived' }, detail: 'Project is archived; writes are closed until the CEO unarchives it.' })
    expect((await asSystem(() => svc.release(ctx, held))).value).toEqual({ released: true, alreadyReleased: true }) // idempotent
    await s.unarchive()
    expect(await sub(() => svc.renew(ctx, held))).toMatchObject({ status: 409, extra: { subcode: 'lease_expired' } })
    expect(w.env.db.prepare('SELECT released_at IS NOT NULL AS r FROM issue_claim WHERE id = ?').get(held)).toEqual({ r: 1 })
  })
})

describe('REQ-3 haftalık özet toplulaştırması', () => {
  it('bekleyen/takılan/geciken sayıları ve proje listesi arşivli projeyi içermez', async () => {
    const s = await setup()
    const now = w.env.clock.now().toISOString()
    const win = weekWindow(weekOf(new Date(now), 'UTC'), 'UTC')
    const run = () => asSystem(() => computeDigest(asyncOf(w.env.db), { win, tz: 'UTC', now }))
    const live0 = await run()
    expect(live0.waiting.approvals.count).toBe(2)
    await s.archive()
    const d = await run()
    expect(d.waiting.approvals.count).toBe(1)
    expect(d.waiting.approvals.oldest?.projectId).toBe(s.live.id)
    expect(d.stuck.every((x) => x.projectId === s.live.id)).toBe(true)
    expect(d.nextWeek.overdue).toBe(1)
    expect(d.projects.map((p) => p.id)).toEqual([s.live.id])
    await s.unarchive()
    expect((await run()).waiting.approvals.count).toBe(2)
  })
})

describe('REQ-16 bildirim', () => {
  it('arşivli proje için yeni bildirim üretilmez; sayaç/liste arşivlide gizli, projesiz kalır; arşivden çıkınca okunmamışlar geri gelir', async () => {
    const s = await setup()
    const nt = w.env.services.notifications
    const mk = (title: string, projectId: string | null) => asSystem(() => nt.notifyAsync({ event: 'info', title, toPath: '/x', ...(projectId ? { projectId } : {}) }))
    await mk('canli', s.live.id)
    await mk('arsiv-once', s.arch.id)
    await mk('projesiz', null)
    const ceo: Principal = { kind: 'ceo' }
    expect((await asSystem(() => nt.countersAsync(ceo))).notifications).toBe(3)
    await s.archive()
    await mk('arsiv-sonra', s.arch.id)
    expect(countRows(w, 'notification', 'title = ?', 'arsiv-sonra')).toBe(0)
    expect((await asSystem(() => nt.countersAsync(ceo))).notifications).toBe(2)
    expect((await asSystem(() => nt.list(ceo))).map((x) => x.title).sort()).toEqual(['canli', 'projesiz'])
    expect(await asSystem(() => nt.count(ceo))).toBe(2)
    expect((await asSystem(() => nt.countersAsync({ kind: 'agent', agentId: 'dev', tokenId: 't', scopes: ['read'], projects: [s.arch.id, s.live.id] }))).notifications).toBe(1)
    await s.unarchive()
    expect((await asSystem(() => nt.countersAsync(ceo))).notifications).toBe(3)
    expect(body(await w.ceo('GET', '/notifications?limit=50')).items.map((x: { title: string }) => x.title)).toContain('arsiv-once')
  })

  it('tek proje adlandırılıp arşivliyse CEO sayacı gösterir; çok projeli süzgeç gizli kalır', async () => {
    const s = await setup()
    const nt = w.env.services.notifications
    await asSystem(() => nt.notifyAsync({ event: 'info', title: 'a1', toPath: '/x', projectId: s.arch.id }))
    await s.archive()
    const ceo: Principal = { kind: 'ceo' }
    expect((await asSystem(() => nt.countersAsync(ceo, [s.arch.id]))).notifications).toBe(1)
    expect((await asSystem(() => nt.countersAsync(ceo, [s.arch.id, s.live.id]))).notifications).toBe(0)
    expect((await asSystem(() => nt.countersAsync({ kind: 'ceo', customerView: true }, [s.arch.id]))).notifications).toBe(0)
    const c = await w.ceo('GET', '/dashboard/summary?project=AR')
    expect(c.statusCode, c.body).toBe(200)
    expect(body(c).counts.unreadNotifications).toBe(1)
    const m = await w.ceo('GET', '/dashboard/summary?project=AR,LV')
    expect(body(m).counts.unreadNotifications).toBe(0)
  })
})
