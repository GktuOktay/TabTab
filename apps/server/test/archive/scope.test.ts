import { afterEach, describe, expect, it } from 'vitest'
import { asyncOf } from '../../src/db/async.js'
import type { Principal } from '@tabtab/domain'
import { AppError } from '../../src/http/problem.js'
import { ARCHIVED_PROJECT_IDS_SQL, Scope, assertProjectRowWritable, assertProjectWritableAsync, isProjectArchivedAsync, notArchivedSql } from '../../src/core/scope.js'
import { workEnv, type WorkEnv } from '../work/env.js'

// spec-0018 K-1: arşiv süzgeci Scope içinde, varsayılan gizle.

const CEO: Principal = { kind: 'ceo' }
const CUSTOMER: Principal = { kind: 'ceo', customerView: true }
const SYSTEM: Principal = { kind: 'system', job: 'test' }
const AGENT: Principal = { kind: 'agent', agentId: 'dev', tokenId: 't', scopes: ['read'], projects: '*' }
const PROJ = { project: 'r.project_id' }
const CLAUSE = '(r.project_id IS NULL OR r.project_id NOT IN (SELECT id FROM project WHERE archived_at IS NOT NULL))'

describe('K-1 Scope.archived alanı', () => {
  it('varsayılan gizle: ceo, ajan; müşteri her zaman gizle; system gösterir', () => {
    expect(Scope.of(CEO).archived).toBe('hide')
    expect(Scope.of(AGENT).archived).toBe('hide')
    expect(Scope.of(CUSTOMER).archived).toBe('hide')
    expect(Scope.of(SYSTEM).archived).toBe('show')
  })

  it('narrow() alanı kopyalar (hide ve show)', () => {
    expect(Scope.of(CEO).narrow(['a']).archived).toBe('hide')
    expect(Scope.of(CEO).withArchived().narrow(['a']).archived).toBe('show')
    expect(Scope.of(SYSTEM).narrow(['a']).archived).toBe('show')
  })

  it('asCustomer() alanı kopyalar ama müşteri her zaman gizler', () => {
    expect(Scope.of(CEO).asCustomer().archived).toBe('hide')
    expect(Scope.of(CEO).withArchived().asCustomer().archived).toBe('hide')
    expect(Scope.of(CEO).withArchived().asCustomer().customer).toBe(true)
    // müşteriden geri dönüşte show gelmez
    expect(Scope.of(CUSTOMER).withArchived().archived).toBe('hide')
    expect(Scope.of(SYSTEM).asCustomer().archived).toBe('hide')
  })

  it('withArchived() yalnız CEO (müşteri görünümü değil) için etkili; ajanda etkisiz; ana kapsam değişmez', () => {
    const c = Scope.of(CEO)
    expect(c.withArchived().archived).toBe('show')
    expect(c.archived).toBe('hide')
    expect(Scope.of(AGENT).withArchived().archived).toBe('hide')
    expect(Scope.of(CUSTOMER).withArchived().archived).toBe('hide')
    expect(Scope.of(SYSTEM).withArchived().archived).toBe('show')
    expect(c.withArchived().principal).toBe(c.principal)
  })
})

describe('K-1 Scope.where arşiv koşulu', () => {
  it('kayıt tablosu: boş proje sütunu geçer, arşivli projeye bağlı olan düşer', () => {
    expect(Scope.of(CEO).where(PROJ)).toEqual({ sql: CLAUSE, params: [] })
    expect(notArchivedSql('r.project_id')).toBe(CLAUSE)
    expect(ARCHIVED_PROJECT_IDS_SQL).toBe('(SELECT id FROM project WHERE archived_at IS NOT NULL)')
  })

  it('show: koşul eklenmez (CEO withArchived, system)', () => {
    expect(Scope.of(CEO).withArchived().where(PROJ)).toEqual({ sql: '1 = 1', params: [] })
    expect(Scope.of(SYSTEM).where(PROJ)).toEqual({ sql: '1 = 1', params: [] })
  })

  it('ajan ve müşteri: proje kısıtı + arşiv koşulu, kısıtlar AND ile birleşir', () => {
    const a = Scope.of({ ...AGENT, projects: ['P1'] } as Principal).where(PROJ)
    expect(a.sql).toContain('IN (SELECT id FROM project WHERE id IN (?) OR code IN (?))')
    expect(a.sql).toContain(CLAUSE)
    expect(a.params).toEqual(['P1', 'P1'])
    const c = Scope.of(CUSTOMER).where({ ...PROJ, visibility: 'r.visibility' })
    expect(c.sql).toContain(CLAUSE)
    expect(c.sql).toContain("r.visibility = 'customer'")
  })

  it('narrow(): daraltma + arşiv koşulu; withArchived().narrow() yalnız daraltma', () => {
    expect(Scope.of(CEO).narrow(['X']).where(PROJ)).toEqual({ sql: `r.project_id IN (?) AND ${CLAUSE}`, params: ['X'] })
    expect(Scope.of(CEO).withArchived().narrow(['X']).where(PROJ)).toEqual({ sql: 'r.project_id IN (?)', params: ['X'] })
  })

  it('proje tablosunun kendisi (isProject): kendi archived_at sütunu süzülür', () => {
    expect(Scope.of(CEO).where({ project: 'p.id', code: 'p.code', visibility: 'p.visibility' }, { isProject: true }).sql).toBe('p.archived_at IS NULL')
    expect(Scope.of(CEO).where({ project: 'id' }, { isProject: true }).sql).toBe('archived_at IS NULL')
    expect(Scope.of(CEO).withArchived().where({ project: 'p.id' }, { isProject: true }).sql).toBe('1 = 1')
  })

  it('boş ajan listesi ve boş daraltma hâlâ hiçbir şey döndürmez', () => {
    expect(Scope.of({ ...AGENT, projects: [] } as Principal).where(PROJ).sql).toBe('0 = 1')
    expect(Scope.of(CEO).narrow([]).where(PROJ).sql).toBe('0 = 1')
  })
})

describe('K-1 canSeeProject ve yazma koruması', () => {
  const active = { id: 'a', code: 'AA', visibility: 'internal', archived_at: null }
  const archived = { id: 'b', code: 'BB', visibility: 'internal', archived_at: '2026-01-01T00:00:00.000Z' }

  it('canSeeProject: arşivli gizli (ceo hide, ajan, müşteri); show kapsamında görünür; arşivsiz değişmez (archived_at açıkça null)', () => {
    expect(Scope.of(CEO).canSeeProject(active)).toBe(true)
    expect(Scope.of(CEO).canSeeProject({ id: 'a', code: 'AA', visibility: 'internal', archived_at: null })).toBe(true)
    expect(Scope.of(CEO).canSeeProject(archived)).toBe(false)
    expect(Scope.of(AGENT).canSeeProject(archived)).toBe(false)
    expect(Scope.of(CUSTOMER).canSeeProject({ ...archived, visibility: 'customer' })).toBe(false)
    expect(Scope.of(CEO).withArchived().canSeeProject(archived)).toBe(true)
    expect(Scope.of(AGENT).withArchived().canSeeProject(archived)).toBe(false)
    expect(Scope.of(SYSTEM).canSeeProject(archived)).toBe(true)
  })

  it('assertProjectRowWritable: arşivli satır 409 rule_violation/project_archived; diğeri geçer', () => {
    expect(() => assertProjectRowWritable(active)).not.toThrow()
    try {
      assertProjectRowWritable(archived)
      expect.unreachable()
    } catch (e) {
      expect(e).toBeInstanceOf(AppError)
      expect(e).toMatchObject({ status: 409, code: 'rule_violation', extra: { subcode: 'project_archived' } })
    }
  })
})

describe('K-1 SQL davranışı ve proje_id ile yazma koruması (gerçek SQLite)', () => {
  let w: WorkEnv
  afterEach(async () => w?.close())

  it('boş proje sütunu etkilenmez; arşivli proje kayıtları düşer; ham parça aynı sonucu verir; isProject kendini süzer', async () => {
    w = await workEnv()
    const live = await w.project('SR')
    const gone = await w.project('TW')
    w.env.db.prepare("UPDATE project SET archived_at = '2026-01-01T00:00:00.000Z', status = 'archived' WHERE id = ?").run(gone.id)
    w.env.db.exec('CREATE TEMP TABLE r (id TEXT, project_id TEXT)')
    const ins = w.env.db.prepare('INSERT INTO r VALUES (?, ?)')
    ins.run('none', null)
    ins.run('live', live.id)
    ins.run('gone', gone.id)
    const ids = (sql: string, ...p: string[]) => (w.env.db.prepare(`SELECT id FROM r WHERE ${sql} ORDER BY id`).all(...p) as Array<{ id: string }>).map((x) => x.id)
    const hide = Scope.of(CEO).where({ project: 'project_id' })
    expect(ids(hide.sql, ...hide.params)).toEqual(['live', 'none'])
    expect(ids(notArchivedSql('project_id'))).toEqual(['live', 'none'])
    const show = Scope.of(CEO).withArchived().where({ project: 'project_id' })
    expect(ids(show.sql, ...show.params)).toEqual(['gone', 'live', 'none'])
    const pw = Scope.of(CEO).where({ project: 'p.id', code: 'p.code' }, { isProject: true })
    expect((w.env.db.prepare(`SELECT p.code FROM project p WHERE ${pw.sql}`).all(...pw.params) as Array<{ code: string }>).map((x) => x.code)).toEqual(['SR'])

    expect(await isProjectArchivedAsync(asyncOf(w.env.db), gone.id)).toBe(true)
    expect(await isProjectArchivedAsync(asyncOf(w.env.db), live.id)).toBe(false)
    expect(await isProjectArchivedAsync(asyncOf(w.env.db), null)).toBe(false)
    expect(await isProjectArchivedAsync(asyncOf(w.env.db), 'yok')).toBe(false)
    await expect(assertProjectWritableAsync(asyncOf(w.env.db), live.id)).resolves.toBeUndefined()
    await expect(assertProjectWritableAsync(asyncOf(w.env.db), null)).resolves.toBeUndefined()
    await expect(assertProjectWritableAsync(asyncOf(w.env.db), gone.id)).rejects.toThrow(AppError)
  })
})
