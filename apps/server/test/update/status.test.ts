import { spawnSync } from 'node:child_process'
import { asSystem } from '../helpers.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../../src/db/connection.js'
import { isDue } from '../../src/jobs/runner.js'
import { standardJobs } from '../../src/jobs/standard.js'
import { identityEnv } from '../auth/env.js'
import { body, problem } from '../work/env.js'
import { workEnv } from '../work/env.js'

/** Beklenen son migration: journal'daki en büyük idx'in tag'i (numara bantları değişse de test değişmez). */
const LATEST_MIGRATION = (JSON.parse(readFileSync(fileURLToPath(new URL('../../migrations/meta/_journal.json', import.meta.url)), 'utf8')) as { entries: Array<{ idx: number; tag: string }> }).entries.sort((a, b) => b.idx - a.idx)[0]!.tag

const CLI = fileURLToPath(new URL('../../dist/cli.js', import.meta.url))
const dirs: string[] = []
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

const record = (over: Record<string, unknown> = {}) => ({
  startedAt: '2026-11-18T10:00:00.000Z',
  finishedAt: '2026-11-18T10:02:00.000Z',
  fromVersion: '1.0.0',
  toVersion: '2.0.0',
  imageDigest: `sha256:${'2'.repeat(64)}`,
  status: 'succeeded',
  reason: null,
  steps: [{ name: 'verify', ok: true }, { name: 'migrate', ok: true }],
  backupFile: '/backups/daily-20261118.db.age',
  ...over,
})

describe('B4 güncelleme durumu (Ayarlar > Güncelleme için GET /system/update)', () => {
  it('CEO görür (sürüm, migration, politika, son çalışmalar); ajan 403; müşteri görünümünde 404; güncelleme kaydı denetime ve bildirime düşer', async () => {
    const w = await workEnv()
    try {
      const s0 = body(await w.ceo('GET', '/system/update'))
      expect(s0).toMatchObject({ current: { version: '1.2.3', commit: 'abc1234', migration: LATEST_MIGRATION }, maintenance: false, lastRun: null, runs: [] })
      expect(s0.policy).toMatchObject({ issuer: 'https://token.actions.githubusercontent.com', workflow: '.github/workflows/release.yml' })

      const { UpdateRecordInput } = await import('@tabtab/api-contract')
      const ok = await asSystem(() => w.env.services.updates.record(UpdateRecordInput.parse(record())))
      await asSystem(() => w.env.services.updates.record(UpdateRecordInput.parse(record({ status: 'rolled_back', reason: 'migration başarısız', finishedAt: '2026-11-18T11:00:00.000Z', toVersion: '3.0.0' }))))
      const s1 = body<{ lastRun: { status: string; toVersion: string }; runs: unknown[] }>(await w.ceo('GET', '/system/update'))
      expect(s1.lastRun).toMatchObject({ status: 'rolled_back', toVersion: '3.0.0' })
      expect(s1.runs).toHaveLength(2)
      expect(ok).toMatch(/^[0-9A-Z]{26}$/)
      expect(w.env.auditRows("action = 'recordUpdate'")).toHaveLength(2)
      const notes = w.env.db.prepare("SELECT title, urgent FROM notification WHERE title LIKE '%güncelle%' OR title LIKE 'Güncelleme%' ORDER BY rowid").all()
      expect(notes).toEqual([{ title: 'TabTab 2.0.0 sürümüne güncellendi', urgent: 0 }, { title: 'Güncelleme geri alındı: 3.0.0', urgent: 1 }])

      const ag = await w.agent('dev', ['read'])
      const r = await ag.req('GET', '/system/update')
      expect([r.statusCode, problem(r).code]).toEqual([403, 'agent_not_allowed'])
      expect((await w.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBeLessThan(300)
      expect((await w.ceo('GET', '/system/update')).statusCode).toBe(404)
    } finally {
      await w.close()
    }
  })

  it('bakım kipi: yazma 503 + Retry-After; okuma, giriş uçları ve /healthz çalışır; denetime iki olay yazılır', async () => {
    const e = identityEnv()
    try {
      const { session } = await e.enroll()
      await asSystem(() => e.services.updates.setMaintenance(true))
      const w = await e.req('POST', '/projects', { session, body: { code: 'SR', title: 'x', startDate: '2026-01-01', targetDate: '2026-12-31' } })
      expect([w.statusCode, problem(w).code, w.headers['retry-after']]).toEqual([503, 'maintenance', '30'])
      expect((await e.req('GET', '/projects', { session })).statusCode).toBe(200)
      expect((await e.app.inject({ method: 'GET', url: '/healthz' })).statusCode).toBe(200)
      expect((await e.req('GET', '/system/update', { session })).json()).toMatchObject({ maintenance: true })
      await asSystem(() => e.services.updates.setMaintenance(false))
      expect((await e.req('POST', '/projects', { session, body: { code: 'SR', title: 'x', startDate: '2026-01-01', targetDate: '2026-12-31' } })).statusCode).toBe(201)
      expect(e.auditRows("action = 'setMaintenance'")).toHaveLength(2)
    } finally {
      await e.close()
    }
  })

  it('cli.js: maintenance on/off, snapshot (0600, integrity), update-record (stdin) — geçersiz girdi 2', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-upd-cli-'))
    dirs.push(dir)
    const env = { NODE_ENV: 'test', TABTAB_DB_FILE: join(dir, 'x.db'), TABTAB_BACKUP_DIR: join(dir, 'bk') }
    const run = (args: string[], input?: string) => spawnSync(process.execPath, [CLI, ...args], { env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf8', ...(input !== undefined ? { input } : {}) })
    expect(run(['migrate']).status).toBe(0)
    expect(run(['maintenance', 'on']).status).toBe(0)
    const db = openDatabase(join(dir, 'x.db'))
    try {
      expect(db.prepare("SELECT COUNT(*) c FROM system_flag WHERE key='maintenance'").get()).toEqual({ c: 1 })
      expect(run(['maintenance', 'off']).status).toBe(0)
      expect(db.prepare("SELECT COUNT(*) c FROM system_flag WHERE key='maintenance'").get()).toEqual({ c: 0 })
      expect(run(['maintenance', 'sideways']).status).toBe(2)

      mkdirSync(join(dir, 'bk'))
      const snap = run(['snapshot'])
      expect(snap.status, snap.stderr).toBe(0)
      const path = snap.stdout.trim()
      expect(path).toMatch(/pre-update-\d{8}T\d{6}\.db$/)
      expect(statSync(path).mode & 0o777).toBe(0o600)

      expect(run(['update-record'], JSON.stringify(record())).status).toBe(0)
      expect(db.prepare('SELECT status, to_version FROM update_run').get()).toEqual({ status: 'succeeded', to_version: '2.0.0' })
      expect(run(['update-record'], JSON.stringify(record({ status: 'hacked' }))).status).toBe(2)
      expect(run(['update-record'], JSON.stringify({ ...record(), extra: 1 })).status).toBe(2)
      expect(db.prepare('SELECT COUNT(*) c FROM update_run').get()).toEqual({ c: 1 })
    } finally {
      db.close()
    }
  })

  it('git-sync işi 5 dakikada bir; saatlik/ günlük programlar değişmedi', () => {
    const s = { kind: 'every', minutes: 5 } as const
    expect(isDue(s, null, new Date('2026-11-18T10:00:00Z'))).toBe(true)
    expect(isDue(s, '2026-11-18T10:00:00Z', new Date('2026-11-18T10:04:59Z'))).toBe(false)
    expect(isDue(s, '2026-11-18T10:00:00Z', new Date('2026-11-18T10:05:00Z'))).toBe(true)
    const names = (git: boolean) => standardJobs({ dbPath: 'x', clock: { now: () => new Date() }, exec: (() => Promise.reject(new Error('x'))) as never, audit: {} as never, backup: null, ...(git ? { git: { pollAll: () => Promise.resolve({ ok: 0, failed: 0 }) } as never } : {}) }).map((j) => j.name)
    expect(names(false)).not.toContain('git-sync')
    expect(names(true)).toContain('git-sync')
  })
})
