import { afterEach, describe, expect, it } from 'vitest'
import type { Db } from '../../src/db/connection.js'
import { tempDb } from './testdb.js'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

const NOW = '2026-11-18T10:00:00.000Z'

interface Seed {
  db: Db
  states: Record<string, string>
}

/** Proje, yedi durum, tek spec (sürüm 1), tek passkey; yardımcılar: iş, imza. */
function seed(): Seed & { issue(over?: Record<string, unknown>): string; sign(specId: string, over?: Record<string, unknown>): void; specV(specId: string, n: number, hash: string): void } {
  const t = tempDb()
  cleanups.push(t.cleanup)
  const { db } = t
  db.prepare("INSERT INTO project (id, code, title, start_date, target_date, created_at, updated_at) VALUES ('P1', 'SR', 'Sosyal', '2026-01-01', '2026-12-31', ?, ?)").run(NOW, NOW)
  const states: Record<string, string> = {}
  ;['backlog', 'todo', 'doing', 'review', 'done', 'blocked', 'canceled'].forEach((slug, i) => {
    states[slug] = `S-${slug}`
    db.prepare('INSERT INTO issue_state (id, project_id, slug, name, color, position) VALUES (?, ?, ?, ?, ?, ?)').run(states[slug], 'P1', slug, slug, '#000000', i)
  })
  db.prepare("INSERT INTO webauthn_credential (id, public_key, created_at) VALUES ('cred1', x'00', ?)").run(NOW)
  db.prepare("INSERT INTO spec (id, key, project_id, title, lane, created_by, author, created_at, updated_at) VALUES ('SPEC1', 'spec-0001', 'P1', 'Spec', 2, 'ceo', 'ceo', ?, ?)").run(NOW, NOW)
  db.prepare("INSERT INTO spec_version (spec_id, n, label, body, body_hash, author, created_at) VALUES ('SPEC1', 1, '0.1', 'gövde', 'h1', 'ceo', ?)").run(NOW)
  let n = 0
  return {
    db,
    states,
    issue(over = {}) {
      n++
      const row = { id: `I${n}`, key: `SR-${n}`, status: 'backlog', spec_ref: null, ...over }
      db.prepare(
        `INSERT INTO issue (id, key, project_id, title, status, created_at, updated_at, created_by, sequence, state_id, spec_ref)
         VALUES (@id, @key, 'P1', 't', @status, @c, @c, 'ceo', @seq, @state, @spec_ref)`,
      ).run({ ...row, c: NOW, seq: n, state: states[row.status as string] })
      return row.id as string
    },
    sign(specId, over = {}) {
      const r = { n: 1, hash: 'h1', ...over }
      db.prepare(
        "INSERT INTO signature (id, spec_id, version_n, body_hash, credential_id, authenticator_data, client_data_json, sig, nonce, rp_id, origin, at) VALUES (?, ?, ?, ?, 'cred1', x'00', x'00', x'00', ?, 'tabtab.home.arpa', 'https://tabtab.home.arpa', ?)",
      ).run(`SG${Math.random()}`, specId, r.n, r.hash, `n${Math.random()}`, NOW)
    },
    specV(specId, nn, hash) {
      db.prepare("INSERT INTO spec_version (spec_id, n, label, body, body_hash, author, created_at) VALUES (?, ?, ?, 'g', ?, 'ceo', ?)").run(specId, nn, `0.${nn}`, hash, NOW)
      db.prepare('UPDATE spec SET current_version = ? WHERE id = ?').run(nn, specId)
    },
  }
}

describe('T-14 §6.2 şeması', () => {
  it('proje kodu desen CHECK, benzersiz; hedef tarih >= başlangıç', () => {
    const s = seed()
    const ins = (code: string, target = '2026-12-31') =>
      s.db.prepare("INSERT INTO project (id, code, title, start_date, target_date, created_at, updated_at) VALUES (?, ?, 't', '2026-01-01', ?, ?, ?)").run(`X${code}`, code, target, NOW, NOW)
    expect(() => ins('S')).toThrow(/CHECK/)
    expect(() => ins('sr')).toThrow(/CHECK/)
    expect(() => ins('ABCDEF')).toThrow(/CHECK/)
    expect(() => ins('A1')).toThrow(/CHECK/)
    expect(() => ins('SR')).toThrow(/UNIQUE/)
    expect(() => ins('OK', '2025-01-01')).toThrow(/CHECK/)
    ins('IA')
  })

  it('proje bağlantısı yalnız https; etiket adı büyük/küçük harf duyarsız benzersiz', () => {
    const s = seed()
    const link = (url: string) => s.db.prepare("INSERT INTO project_link (id, project_id, label, url) VALUES (?, 'P1', 'x', ?)").run(`L${Math.random()}`, url)
    expect(() => link('http://a.example')).toThrow(/CHECK/)
    link('https://a.example')
    const lab = (name: string) => s.db.prepare("INSERT INTO label (id, project_id, name, color) VALUES (?, 'P1', ?, '#fff')").run(`B${Math.random()}`, name)
    lab('Bug')
    expect(() => lab('bug')).toThrow(/UNIQUE/)
  })

  it('cycle ve modül: end >= start; iş: durum/öncelik/assignee CHECK', () => {
    const s = seed()
    const cyc = (start: string, end: string) =>
      s.db.prepare("INSERT INTO cycle (id, key, project_id, title, created_at, updated_at, created_by, start, end) VALUES (?, ?, 'P1', 'c', ?, ?, 'ceo', ?, ?)").run(`C${Math.random()}`, `K${Math.random()}`, NOW, NOW, start, end)
    expect(() => cyc('2026-02-02', '2026-02-01')).toThrow(/CHECK/)
    cyc('2026-02-01', '2026-02-02')
    const id = s.issue()
    for (const bad of ['Ceo', 'a', 'ajan_x', "x'y"]) {
      expect(() => s.db.prepare('UPDATE issue SET assignee = ? WHERE id = ?').run(bad, id), bad).toThrow(/CHECK/)
    }
    for (const okv of ['ceo', 'spec-critic']) s.db.prepare('UPDATE issue SET assignee = ? WHERE id = ?').run(okv, id)
    expect(() => s.db.prepare("UPDATE issue SET priority = 'x' WHERE id = ?").run(id)).toThrow(/CHECK/)
  })

  it('cycle silinince iş.cycle_id NULL olur (ON DELETE SET NULL); etiket/modül bağı CASCADE', () => {
    const s = seed()
    s.db.prepare("INSERT INTO cycle (id, key, project_id, title, created_at, updated_at, created_by, start, end) VALUES ('C1', 'C1', 'P1', 'c', ?, ?, 'ceo', '2026-01-01', '2026-01-02')").run(NOW, NOW)
    const id = s.issue()
    s.db.prepare("UPDATE issue SET cycle_id = 'C1' WHERE id = ?").run(id)
    s.db.prepare("INSERT INTO label (id, project_id, name, color) VALUES ('B1', 'P1', 'x', '#fff')").run()
    s.db.prepare("INSERT INTO issue_label (issue_id, label_id) VALUES (?, 'B1')").run(id)
    s.db.prepare("DELETE FROM cycle WHERE id = 'C1'").run()
    expect(s.db.prepare('SELECT cycle_id FROM issue WHERE id = ?').get(id)).toEqual({ cycle_id: null })
    s.db.prepare("DELETE FROM label WHERE id = 'B1'").run()
    expect(s.db.prepare('SELECT count(*) c FROM issue_label').get()).toEqual({ c: 0 })
  })

  it('ilişki: kendine ve tekrar yasak; onay: imza türü spec ister, aynı spec için tek bekleyen imza onayı', () => {
    const s = seed()
    const a = s.issue()
    const b = s.issue()
    const rel = (f: string, t: string, type = 'blocks') => s.db.prepare('INSERT INTO issue_relation (id, from_id, to_id, type) VALUES (?, ?, ?, ?)').run(`R${Math.random()}`, f, t, type)
    expect(() => rel(a, a)).toThrow(/CHECK/)
    rel(a, b)
    expect(() => s.db.prepare("INSERT INTO issue_relation (id, from_id, to_id, type) VALUES ('Rx', ?, ?, 'blocks')").run(a, b)).toThrow(/UNIQUE/)
    const apr = (id: string, type: string, spec: string | null) =>
      s.db.prepare("INSERT INTO approval (id, key, project_id, title, type, requested_by, spec_id, created_at, updated_at, created_by) VALUES (?, ?, 'P1', 't', ?, 'ceo', ?, ?, ?, 'ceo')").run(id, id, type, spec, NOW, NOW)
    expect(() => apr('A0', 'imza', null)).toThrow(/CHECK/)
    apr('A1', 'imza', 'SPEC1')
    expect(() => apr('A2', 'imza', 'SPEC1')).toThrow(/UNIQUE/)
    apr('A3', 'push', null)
    apr('A4', 'push', null)
  })

  it('imza: aynı sürüm için tek etkin imza (kısmi UNIQUE); iptalden sonra yenisi olur', () => {
    const s = seed()
    s.sign('SPEC1')
    expect(() => s.sign('SPEC1')).toThrow(/UNIQUE/)
    s.db.prepare("UPDATE signature SET revoked_at = ?, revoked_reason = 'r'").run(NOW)
    s.sign('SPEC1')
  })

  it('0004: signature.method varsayılan passkey; yalnız passkey|demo kabul edilir', () => {
    const s = seed()
    s.sign('SPEC1')
    expect(s.db.prepare('SELECT method FROM signature').all()).toEqual([{ method: 'passkey' }])
    s.db.prepare("UPDATE signature SET revoked_at = ?, revoked_reason = 'r'").run(NOW)
    s.sign('SPEC1', {})
    s.db.prepare("UPDATE signature SET method = 'demo' WHERE revoked_at IS NULL").run()
    expect(s.db.prepare('SELECT method FROM signature WHERE revoked_at IS NULL').get()).toEqual({ method: 'demo' })
    expect(() => s.db.prepare("UPDATE signature SET method = 'sms' WHERE revoked_at IS NULL").run()).toThrow(/CHECK/)
  })

  it('notification.project_id artık FK: olmayan proje reddedilir, NULL serbest', () => {
    const s = seed()
    const ins = (p: string | null) =>
      s.db.prepare("INSERT INTO notification (id, kind, title, to_path, visibility, created_at, project_id) VALUES (?, 'bildirim', 't', '/', 'internal', ?, ?)").run(`N${Math.random()}`, NOW, p)
    expect(() => ins('YOK')).toThrow(/FOREIGN KEY/)
    ins('P1')
    ins(null)
  })
})

describe('TR-4/TR-5 salt eklemeli tablolar', () => {
  it('TR-4: spec_version UPDATE/DELETE reddedilir', () => {
    const s = seed()
    expect(() => s.db.prepare("UPDATE spec_version SET body = 'x'").run()).toThrow(/spec_version_immutable/)
    expect(() => s.db.prepare('DELETE FROM spec_version').run()).toThrow(/spec_version_immutable/)
  })

  it('TR-5: gate_result, issue_activity, question_answer', () => {
    const s = seed()
    s.db.prepare("INSERT INTO gate_result (id, spec_id, version_n, gate, status, `by`, at) VALUES ('G1', 'SPEC1', 1, 'appsec', 'passed', 'appsec', ?)").run(NOW)
    expect(() => s.db.prepare("UPDATE gate_result SET note = 'x'").run()).toThrow(/gate_result_append_only/)
    expect(() => s.db.prepare('DELETE FROM gate_result').run()).toThrow(/gate_result_append_only/)

    const id = s.issue()
    s.db.prepare("INSERT INTO issue_activity (id, issue_id, at, actor, kind, visibility) VALUES ('AC1', ?, ?, 'ceo', 'created', 'internal')").run(id, NOW)
    expect(() => s.db.prepare("UPDATE issue_activity SET actor = 'x'").run()).toThrow(/issue_activity_append_only/)
    expect(() => s.db.prepare('DELETE FROM issue_activity').run()).toThrow(/issue_activity_append_only/)

    s.db.prepare("INSERT INTO question (id, key, project_id, title, created_at, updated_at, created_by, asked_by) VALUES ('Q1', 'SR-S1', 'P1', 'q', ?, ?, 'ceo', 'ceo')").run(NOW, NOW)
    s.db.prepare("INSERT INTO question_answer (question_id, seq, custom, `by`, at) VALUES ('Q1', 1, 'c', 'ceo', ?)").run(NOW)
    expect(() => s.db.prepare("UPDATE question_answer SET custom = 'x'").run()).toThrow(/question_answer_once/)
    expect(() => s.db.prepare('DELETE FROM question_answer').run()).toThrow(/question_answer_once/)
    expect(() => s.db.prepare("INSERT INTO question_answer (question_id, seq, `by`, at) VALUES ('Q1', 2, 'agent', ?)").run(NOW)).toThrow()
  })
})

describe('TR-6 F-1 yedek: imzasız spec bağlı iş başlayamaz', () => {
  it('INSERT: spec_ref imzasızken todo/doing/review/done reddedilir; backlog/blocked/canceled serbest', () => {
    const s = seed()
    for (const st of ['todo', 'doing', 'review', 'done']) expect(() => s.issue({ status: st, spec_ref: 'SPEC1' }), st).toThrow(/spec_unsigned/)
    for (const st of ['backlog', 'blocked', 'canceled']) s.issue({ status: st, spec_ref: 'SPEC1' })
    s.issue({ status: 'doing' }) // spec'siz serbest
  })

  it('UPDATE OF status: imzasızken başlangıç durumuna geçiş reddedilir, imzalıyken serbest', () => {
    const s = seed()
    const id = s.issue({ status: 'backlog', spec_ref: 'SPEC1' })
    expect(() => s.db.prepare("UPDATE issue SET status = 'doing', state_id = ? WHERE id = ?").run(s.states.doing, id)).toThrow(/spec_unsigned/)
    s.sign('SPEC1')
    s.db.prepare("UPDATE issue SET status = 'doing', state_id = ? WHERE id = ?").run(s.states.doing, id)
    expect(s.db.prepare('SELECT status FROM issue WHERE id = ?').get(id)).toEqual({ status: 'doing' })
  })

  it('imza düşünce ya da spec sürümü ilerleyince (gövde özeti değişince) tekrar imzasız sayılır', () => {
    const s = seed()
    s.sign('SPEC1')
    const id = s.issue({ spec_ref: 'SPEC1' }) // backlog
    s.specV('SPEC1', 2, 'h2') // revize: imza v1'e ait
    expect(() => s.db.prepare("UPDATE issue SET status = 'todo', state_id = ? WHERE id = ?").run(s.states.todo, id)).toThrow(/spec_unsigned/)
    s.sign('SPEC1', { n: 2, hash: 'h2' })
    s.db.prepare("UPDATE issue SET status = 'todo', state_id = ? WHERE id = ?").run(s.states.todo, id)
  })

  it('implements bağıyla bağlı spec de aynı korumadan geçer', () => {
    const s = seed()
    const id = s.issue()
    s.db.prepare("INSERT INTO record_link (id, from_type, from_id, to_type, to_id, kind, created_by, created_at) VALUES ('RL1', 'spec', 'SPEC1', 'issue', ?, 'implements', 'ceo', ?)").run(id, NOW)
    expect(() => s.db.prepare("UPDATE issue SET status = 'review', state_id = ? WHERE id = ?").run(s.states.review, id)).toThrow(/spec_unsigned/)
    s.sign('SPEC1')
    s.db.prepare("UPDATE issue SET status = 'review', state_id = ? WHERE id = ?").run(s.states.review, id)
  })
})

describe('TR-7 / TR-8', () => {
  it('TR-7: imza yalnız güncel sürüm ve güncel özet için', () => {
    const s = seed()
    expect(() => s.sign('SPEC1', { hash: 'yanlis' })).toThrow(/version_conflict/)
    expect(() => s.sign('SPEC1', { n: 2, hash: 'h2' })).toThrow() // sürüm 2 yok (FK ya da tetikleyici)
    s.specV('SPEC1', 2, 'h2')
    expect(() => s.sign('SPEC1', { n: 1, hash: 'h1' })).toThrow(/version_conflict/)
    s.sign('SPEC1', { n: 2, hash: 'h2' })
  })

  it('TR-8: state_id değişirse status slug ile uyuşmalı', () => {
    const s = seed()
    const id = s.issue()
    expect(() => s.db.prepare('UPDATE issue SET state_id = ? WHERE id = ?').run(s.states.doing, id)).toThrow(/state_mismatch/)
    s.db.prepare("UPDATE issue SET state_id = ?, status = 'doing' WHERE id = ?").run(s.states.doing, id)
  })
})

describe('project_counter ve record_link', () => {
  it('sayaç PK(project_id, kind); küresel spec sayacı project_id=* ile', () => {
    const s = seed()
    s.db.prepare("INSERT INTO project_counter (project_id, kind, next) VALUES ('P1', 'issue', 1), ('*', 'spec', 1)").run()
    expect(() => s.db.prepare("INSERT INTO project_counter (project_id, kind, next) VALUES ('P1', 'issue', 1)").run()).toThrow(/UNIQUE|PRIMARY/)
  })

  it('record_link tekil üçlü; aynı bağ ikinci kez yazılamaz', () => {
    const s = seed()
    const ins = () => s.db.prepare("INSERT INTO record_link (id, from_type, from_id, to_type, to_id, kind, created_by, created_at) VALUES (?, 'spec', 'SPEC1', 'issue', 'I1', 'implements', 'ceo', ?)").run(`L${Math.random()}`, NOW)
    ins()
    expect(ins).toThrow(/UNIQUE/)
  })
})

it('spec-0043 AC-12: issue.task_json boş olabilen, varsayılansız metin sütunudur', () => {
  const { db } = seed()
  expect((db.pragma('table_info(issue)') as Array<{ name: string }>).find((c) => c.name === 'task_json')).toMatchObject({ type: 'TEXT', notnull: 0, dflt_value: null })
})
