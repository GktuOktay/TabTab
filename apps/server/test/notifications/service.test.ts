import { afterEach, describe, expect, it } from 'vitest'
import type { Principal } from '@tabtab/domain'
import { domainClock } from '../../src/clock.js'
import { ulidIdGen } from '../../src/ids.js'
import { NOTIFICATION_EVENTS, NotificationService, type NotifyInput } from '../../src/notifications/service.js'
import { tempDb } from '../db/testdb.js'
import { fakeClock } from '../helpers.js'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

function make() {
  const t = tempDb()
  cleanups.push(t.cleanup)
  const clock = fakeClock()
  // T-14: `notification.project_id` artık `project` FK'si; testte kullanılan projeler yaratılır.
  for (const id of ['p1', 'p2']) {
    t.db.prepare("INSERT INTO project (id, code, title, start_date, target_date, created_at, updated_at) VALUES (?, ?, 't', '2026-01-01', '2026-12-31', '2026-11-18T00:00:00Z', '2026-11-18T00:00:00Z')").run(id, id === 'p1' ? 'PA' : 'PB')
  }
  const svc = new NotificationService(t.db, domainClock(clock), ulidIdGen(() => clock.now().getTime()))
  return { ...t, clock, svc }
}

const CEO: Principal = { kind: 'ceo' }
const CUSTOMER_VIEW: Principal = { kind: 'ceo', customerView: true }
const agent = (projects: string[] | '*'): Principal => ({ kind: 'agent', agentId: 'spec-critic', tokenId: 't', scopes: [], projects })
const base = (over: Partial<NotifyInput> = {}): NotifyInput => ({ event: 'question_asked', title: 'Soru', projectId: 'p1', toPath: '/sorular', record: { type: 'question', id: 'q1', visibility: 'internal' }, ...over })

describe('T-8c bildirim servisi', () => {
  it('urgent sabit kuraldır (§20.10): imza, zarf, alarm, sınır, token duraklatma, kurtarma, iş hatası = 1; ajan sorusu = 0', () => {
    const { svc } = make()
    const urgent = ['sign_opened', 'approval_opened', 'audit_alarm', 'boundary_violation', 'token_paused', 'recovery_used', 'job_failed'] as const
    for (const event of urgent) expect(svc.notify(base({ event })).urgent, event).toBe(true)
    expect(svc.notify(base({ event: 'question_asked' })).urgent).toBe(false)
    expect(svc.notify(base({ event: 'info' })).urgent).toBe(false)
    expect(Object.entries(NOTIFICATION_EVENTS).filter(([, v]) => v.urgent).map(([k]) => k).sort()).toEqual([...urgent].sort())
  })

  it('kind ve ton olaydan gelir; kayıt alanları saklanır', () => {
    const { svc } = make()
    const n = svc.notify(base({ event: 'sign_opened', title: 'İmza bekliyor', meta: 'spec-critic · Atlas Stok' }))
    expect(n).toMatchObject({ kind: 'onay', tone: 'warning', title: 'İmza bekliyor', meta: 'spec-critic · Atlas Stok', projectId: 'p1', recordType: 'question', recordId: 'q1', toPath: '/sorular', readAt: null })
  })

  it('görünürlük ebeveyn kayıttan türer; iç başlık ve yalnız-iç olaylar müşteriye sızmaz (§20.7, §20.10)', () => {
    const { svc } = make()
    const cust = { type: 'issue', id: 'i1', visibility: 'customer' as const }
    expect(svc.notify(base({ record: cust })).visibility).toBe('customer')
    expect(svc.notify(base({ record: cust, internalTitle: true })).visibility).toBe('internal')
    expect(svc.notify(base({ event: 'audit_alarm', record: cust })).visibility).toBe('internal')
    expect(svc.notify(base({ record: null })).visibility).toBe('internal')
    expect(svc.notify(base({ record: { type: 'issue', id: 'i2', visibility: 'internal' } })).visibility).toBe('internal')
  })

  it('DB seviyesinde visibility zorunlu (varsayılan yok) ve boş başlık reddedilir', () => {
    const { db, svc } = make()
    expect(() => db.prepare("INSERT INTO notification (id, kind, title, to_path, created_at) VALUES ('x','soru','t','/','t')").run()).toThrow(/NOT NULL/)
    expect(() => svc.notify(base({ title: '  ' }))).toThrow(/title/)
  })

  it('müşteri görünümünde yalnız customer satırlar; sayaç da aynı süzmeden geçer (F-3)', () => {
    const { svc } = make()
    svc.notify(base({ title: 'iç' }))
    svc.notify(base({ title: 'müşteri', record: { type: 'issue', id: 'i', visibility: 'customer' } }))
    expect(svc.list(CUSTOMER_VIEW).map((n) => n.title)).toEqual(['müşteri'])
    expect(svc.list(CEO)).toHaveLength(2)
    expect(svc.counters(CUSTOMER_VIEW).notifications).toBe(1)
    expect(svc.counters(CEO).notifications).toBe(2)
    expect(svc.markRead(CUSTOMER_VIEW)).toBe(1)
    expect(svc.counters(CEO).notifications).toBe(1) // iç bildirim customerView'in okumasından etkilenmedi
  })

  it('ajan yalnız token’ın açıkça listelenen projelerini görür; "*" ve projesiz alarmlar görünmez (Q-S4)', () => {
    const { svc } = make()
    svc.notify(base({ projectId: 'p1', title: 'p1' }))
    svc.notify(base({ projectId: 'p2', title: 'p2' }))
    svc.notify(base({ event: 'audit_alarm', projectId: null, title: 'alarm' }))
    expect(svc.list(agent(['p1'])).map((n) => n.title)).toEqual(['p1'])
    expect(svc.list(agent('*'))).toEqual([])
    expect(svc.list(agent(['*']))).toEqual([])
    expect(svc.list(agent([]))).toEqual([])
    expect(svc.counters(agent(['p2'])).notifications).toBe(1)
    expect(svc.markRead(agent(['p1']), [svc.list(CEO).find((n) => n.title === 'p2')!.id])).toBe(0)
  })

  it('markRead: id listesi, hepsi, tekrar okuma etkisiz; list unreadOnly + imleç sayfalama', () => {
    const { svc, clock } = make()
    const ids: string[] = []
    for (let i = 0; i < 5; i++) {
      clock.set(`2026-11-18T10:0${i}:00.000Z`)
      ids.push(svc.notify(base({ title: `n${i}` })).id)
    }
    expect(svc.list(CEO).map((n) => n.title)).toEqual(['n4', 'n3', 'n2', 'n1', 'n0'])
    expect(svc.markRead(CEO, [ids[0]!, ids[1]!])).toBe(2)
    expect(svc.markRead(CEO, [ids[0]!])).toBe(0)
    expect(svc.list(CEO, { unreadOnly: true }).map((n) => n.title)).toEqual(['n4', 'n3', 'n2'])
    const page1 = svc.list(CEO, { limit: 2 })
    const page2 = svc.list(CEO, { limit: 2, before: { createdAt: page1.at(-1)!.createdAt, id: page1.at(-1)!.id } })
    expect(page2.map((n) => n.title)).toEqual(['n2', 'n1'])
    expect(svc.markRead(CEO)).toBe(3)
    expect(svc.counters(CEO).notifications).toBe(0)
  })

  it('counters: diğer sayaçlar sağlayıcıdan; sağlayıcı yoksa 0', () => {
    const { svc } = make()
    expect(svc.counters(CEO)).toEqual({ questions: 0, approvals: 0, expectations: 0, notifications: 0 })
    svc.registerCounter('questions', () => 3)
    expect(svc.counters(CEO).questions).toBe(3)
  })

  it('syncVisibility: ebeveyn internal olunca bildirim hemen internal; customer’a otomatik yükseltilmez', () => {
    const { svc } = make()
    const cust = { type: 'issue', id: 'i1', visibility: 'customer' as const }
    const n = svc.notify(base({ record: cust }))
    expect(svc.syncVisibility('issue', 'i1', 'customer')).toBe(0)
    expect(svc.syncVisibility('issue', 'i1', 'internal')).toBe(1)
    expect(svc.get(n.id)!.visibility).toBe('internal')
    expect(svc.list(CUSTOMER_VIEW)).toEqual([])
  })

  it('eylemle aynı işlemde: rollback bildirimi de geri alır', () => {
    const { db, svc } = make()
    expect(() =>
      db.transaction(() => {
        svc.notify(base())
        throw new Error('x')
      })(),
    ).toThrow()
    expect(svc.list(CEO)).toEqual([])
  })
})

describe('spec-0029: kaldırılan runner bildirimi', () => {
  it('artık üretilen bir olay değil; eski satır listede kalır', () => {
    const { svc, db } = make()
    expect(Object.keys(NOTIFICATION_EVENTS)).not.toContain('runner_cap')
    db.prepare("INSERT INTO notification (id, kind, title, meta, to_path, tone, urgent, visibility, created_at) VALUES ('nt-old', 'bildirim', 'Günlük sınır', '', '/ajanlar', 'warning', 0, 'internal', '2026-11-01T00:00:00.000Z')").run()
    expect(svc.list(CEO).map((n) => n.id)).toEqual(['nt-old'])
  })
})
