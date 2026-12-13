import { afterEach, describe, expect, it } from 'vitest'
import type { Principal } from '@tabtab/domain'
import { computeDigest } from '../../src/digest/aggregate.js'
import { weekOf, weekWindow } from '../../src/digest/tz.js'
import { RUNNER_DEFAULTS } from '../../src/runner/service.js'
import { activeSessionKey } from '../../src/runner/session-key.js'
import { body, etagOf, workEnv, type WorkEnv } from '../work/env.js'
import { countRows } from './seed.js'

// spec-0018 AC-3 (REQ-3, 7, 16): Scope kullanmayan arka plan yolları (özet, runner, ajan masası, bildirim) arşivli projeyi dışarıda bırakır.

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

const collect = (projects: string[]) => w.env.services.runner.collect(DEV as Extract<Principal, { kind: 'agent' }>, '1970-01-01T00:00:00.000Z', { ...RUNNER_DEFAULTS, enabled: true, projects })

describe('REQ-7 runner olay akışı', () => {
  it('arşivli projenin işi/sorusu/spec ve onayı için olay çıkmaz; arşivsiz proje aynı kalır; arşivden çıkınca olay geri gelir', async () => {
    const s = await setup()
    const ids = [s.live.id, s.arch.id]
    const before = collect(ids)
    expect(before.some((e) => e.projectId === s.arch.id)).toBe(true) // kontrol: arşivden önce olay var
    const liveBefore = before.filter((e) => e.projectId === s.live.id).map((e) => e.sourceId)
    expect(liveBefore.length).toBeGreaterThan(0)
    await s.archive()
    const after = collect(ids)
    expect(after.filter((e) => e.projectId === s.arch.id)).toEqual([])
    expect(after.filter((e) => e.projectId === s.live.id).map((e) => e.sourceId)).toEqual(liveBefore)
    await s.unarchive()
    expect(collect(ids).some((e) => e.projectId === s.arch.id)).toBe(true)
  })

  it('oturum anahtarı: arşivli projenin etkin işi anahtar vermez', async () => {
    const s = await setup()
    w.env.db.prepare("INSERT INTO runner_active (agent_id, item_kind, item_id, started_at) VALUES ('dev', 'issue', ?, ?)").run(s.sa.issue, new Date().toISOString())
    expect(activeSessionKey(w.env.db, 'dev', Date.now())).toEqual({ kind: 'issue', id: s.sa.issue })
    await s.archive()
    expect(activeSessionKey(w.env.db, 'dev', Date.now())).toBeNull()
  })
})

describe('REQ-3,7 ajan masası ve list_available_work', () => {
  it('uygun iş listesi ve masadaki bekleyenler arşivli projeyi içermez; arşivli işe kilit 409 project_archived', async () => {
    const s = await setup()
    const svc = w.env.services.agentWork
    expect(svc.listAvailable(DEV).map((a) => a.id)).toContain(s.sa.todo)
    expect(svc.desk()[0]!.waiting.map((x) => x.id)).toEqual(expect.arrayContaining([s.sa.approval, s.sa.spec]))
    await s.archive()
    expect(svc.listAvailable(DEV).map((a) => a.id)).toEqual([s.sl.todo])
    const waiting = svc.desk().find((d) => d.agentId === 'dev')!.waiting.map((x) => x.id)
    expect(waiting).toEqual(expect.arrayContaining([s.sl.approval, s.sl.spec]))
    expect(waiting).not.toContain(s.sa.approval)
    expect(waiting).not.toContain(s.sa.spec)
    expect(waiting).not.toContain(s.sa.question)
    // Gerçek kilit yolu (`/issues/:id/claim` rotası yoktur: kilit MCP claim_issue -> AgentWorkService.claim). Önce etkin proje (pozitif kontrol), sonra arşivli.
    const dev2 = await w.agent('dev2', ['read', 'write:issues'])
    const ctx = { principal: { kind: 'agent', agentId: 'dev2', tokenId: dev2.tokenId, scopes: ['read', 'write:issues'], projects: '*' } as Principal, requestId: null }
    const ok = svc.claim(ctx, s.sl.todo)
    expect(ok.value.renewed).toBe(false)
    expect(ok.value.claim.issueId).toBe(s.sl.todo)
    svc.release(ctx, ok.value.claim.id)
    const claimsBefore = countRows(w, 'issue_claim')
    let err: unknown
    try {
      svc.claim(ctx, s.sa.todo)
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
    const held = svc.claim(ctx, s.sa.todo).value.claim.id
    expect(svc.renew(ctx, held).value.claim.id).toBe(held) // pozitif kontrol: etkin projede kalp atışı geçer
    await s.archive()
    const sub = (f: () => unknown): unknown => {
      try {
        f()
      } catch (e) {
        return (e as { status?: number; extra?: { subcode?: string }; detail?: string })
      }
      return null
    }
    expect(sub(() => svc.renew(ctx, held))).toMatchObject({ status: 409, extra: { subcode: 'project_archived' }, detail: 'Project is archived; writes are closed until the CEO unarchives it.' })
    expect(svc.release(ctx, held).value).toEqual({ released: true, alreadyReleased: true }) // idempotent
    await s.unarchive()
    expect(sub(() => svc.renew(ctx, held))).toMatchObject({ status: 409, extra: { subcode: 'lease_expired' } })
    expect(w.env.db.prepare('SELECT released_at IS NOT NULL AS r FROM issue_claim WHERE id = ?').get(held)).toEqual({ r: 1 })
  })
})

describe('REQ-3 haftalık özet toplulaştırması', () => {
  it('bekleyen/takılan/geciken sayıları ve proje listesi arşivli projeyi içermez', async () => {
    const s = await setup()
    const now = w.env.clock.now().toISOString()
    const win = weekWindow(weekOf(new Date(now), 'UTC'), 'UTC')
    const run = () => computeDigest(w.env.db, { win, tz: 'UTC', now })
    const live0 = run()
    expect(live0.waiting.approvals.count).toBe(2)
    await s.archive()
    const d = run()
    expect(d.waiting.approvals.count).toBe(1)
    expect(d.waiting.approvals.oldest?.projectId).toBe(s.live.id)
    expect(d.stuck.every((x) => x.projectId === s.live.id)).toBe(true)
    expect(d.nextWeek.overdue).toBe(1)
    expect(d.projects.map((p) => p.id)).toEqual([s.live.id])
    await s.unarchive()
    expect(run().waiting.approvals.count).toBe(2)
  })
})

describe('REQ-16 bildirim', () => {
  it('arşivli proje için yeni bildirim üretilmez; sayaç/liste arşivlide gizli, projesiz kalır; arşivden çıkınca okunmamışlar geri gelir', async () => {
    const s = await setup()
    const nt = w.env.services.notifications
    const mk = (title: string, projectId: string | null) => nt.notify({ event: 'info', title, toPath: '/x', ...(projectId ? { projectId } : {}) })
    mk('canli', s.live.id)
    mk('arsiv-once', s.arch.id)
    mk('projesiz', null)
    const ceo: Principal = { kind: 'ceo' }
    expect(nt.counters(ceo).notifications).toBe(3)
    await s.archive()
    mk('arsiv-sonra', s.arch.id)
    expect(countRows(w, 'notification', 'title = ?', 'arsiv-sonra')).toBe(0)
    expect(nt.counters(ceo).notifications).toBe(2)
    expect(nt.list(ceo).map((x) => x.title).sort()).toEqual(['canli', 'projesiz'])
    expect(nt.count(ceo)).toBe(2)
    expect(nt.counters({ kind: 'agent', agentId: 'dev', tokenId: 't', scopes: ['read'], projects: [s.arch.id, s.live.id] }).notifications).toBe(1)
    await s.unarchive()
    expect(nt.counters(ceo).notifications).toBe(3)
    expect(body(await w.ceo('GET', '/notifications?limit=50')).items.map((x: { title: string }) => x.title)).toContain('arsiv-once')
  })

  it('tek proje adlandırılıp arşivliyse CEO sayacı gösterir; çok projeli süzgeç gizli kalır', async () => {
    const s = await setup()
    const nt = w.env.services.notifications
    nt.notify({ event: 'info', title: 'a1', toPath: '/x', projectId: s.arch.id })
    await s.archive()
    const ceo: Principal = { kind: 'ceo' }
    expect(nt.counters(ceo, [s.arch.id]).notifications).toBe(1)
    expect(nt.counters(ceo, [s.arch.id, s.live.id]).notifications).toBe(0)
    expect(nt.counters({ kind: 'ceo', customerView: true }, [s.arch.id]).notifications).toBe(0)
    const c = await w.ceo('GET', '/dashboard/summary?project=AR')
    expect(c.statusCode, c.body).toBe(200)
    expect(body(c).counts.unreadNotifications).toBe(1)
    const m = await w.ceo('GET', '/dashboard/summary?project=AR,LV')
    expect(body(m).counts.unreadNotifications).toBe(0)
  })
})

describe('REQ-7 runner: proje süzgeci LIMIT\'ten önce', () => {
  const flood = (projectId: string, stateId: string, n0: number): void => {
    for (let i = 0; i < 120; i++)
      w.env.db.prepare("INSERT INTO issue (id, key, project_id, title, status, created_at, updated_at, created_by, sequence, state_id) VALUES (?, ?, ?, 'old', 'todo', ?, ?, 'ceo', ?, ?)").run(`01FL${String(n0 + i).padStart(22, '0')}`, `FL-${n0 + i}`, projectId, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', n0 + i, stateId)
  }

  it('120 eski arşivli todo, daha yeni 1 canlı todo: canlı olay döner', async () => {
    const s = await setup()
    flood(s.arch.id, s.arch.states[0]!.id, 5000)
    await s.archive()
    const ev = collect([s.live.id, s.arch.id])
    expect(ev.some((e) => e.projectId === s.live.id && e.kind === 'issue_available')).toBe(true)
    expect(ev.some((e) => e.projectId === s.arch.id)).toBe(false)
  })

  it('120 eski, etkin olmayan proje todo\'su canlı olayı gölgelemez; hiç görünür proje yoksa boş', async () => {
    const s = await setup()
    flood(s.arch.id, s.arch.states[0]!.id, 6000)
    const ev = collect([s.live.id])
    expect(ev.some((e) => e.projectId === s.live.id && e.kind === 'issue_available')).toBe(true)
    expect(collect([])).toEqual([])
  })
})
