import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../../src/db/connection.js'

// ./cli repair-import (ADR-0009): kullanım, kuru çalıştırma (yazmaz), gerçek çalıştırma.
const CLI = fileURLToPath(new URL('../../dist/cli.js', import.meta.url))
const dirs: string[] = []
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})
const run = (args: string[], env: Record<string, string>) => spawnSync(process.execPath, [CLI, ...args], { env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf8' })

describe('cli repair-import', () => {
  it('kaynak yoksa 2; kuru çalıştırma kopyada çalışır ve hiçbir şey yazmaz; gerçek çalıştırma onarır', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-cli-'))
    dirs.push(dir)
    const db = join(dir, 'x.db')
    const env = { NODE_ENV: 'test', TABTAB_DB_FILE: db, TABTAB_FILES_DIR: join(dir, 'files') }
    const dump = join(dir, 'bs.json')
    writeFileSync(dump, JSON.stringify({ shelves: [{ id: 1, name: 'Atlas Stok', books: [{ id: 2, name: "Spec'ler", pages: [{ id: 3, name: 'spec-0001 · Kapı (imzalandı)', markdown: 'gövde' }, { id: 4, name: 'spec-0001 eleştirisi R1', markdown: 'bulgu' }] }, { id: 5, name: 'Kararlar', pages: [{ id: 6, name: 'Karar Kaydı', markdown: '# SQLite seçildi\n\nx' }] }] }] }))
    expect(run(['migrate'], env).status).toBe(0)
    expect(run(['repair-import', dump], env).status).toBe(2)
    expect(run(['import-bookstack', dump, '--map', 'Atlas Stok=SR'], env).status).toBe(0)

    const d = openDatabase(db)
    // eski (hatalı) durumu taklit et: işaret yok, karar önerildi
    d.exec("UPDATE spec SET external_status = NULL, external_source = NULL, external_at = NULL; UPDATE decision SET status = 'proposed', decided_source = NULL, decided_at = NULL, title = COALESCE(original_title, title), original_title = NULL")
    d.close()

    const dry = run(['repair-import', '--source', 'bookstack', dump, '--dry-run'], env)
    expect(dry.status, dry.stderr).toBe(0)
    expect(dry.stderr).toContain('KURU ÇALIŞTIRMA')
    expect(dry.stderr).toContain('değişecek 1')
    const after = openDatabase(db, { readonly: true })
    expect((after.prepare('SELECT COUNT(*) c FROM spec WHERE external_status IS NOT NULL').get() as { c: number }).c).toBe(0)
    expect((after.prepare("SELECT COUNT(*) c FROM audit_event WHERE actor_id = 'system:import-repair'").get() as { c: number }).c).toBe(0)
    after.close()

    const real = run(['repair-import', '--source', 'bookstack', dump], env)
    expect(real.status, real.stderr).toBe(0)
    const fin = openDatabase(db, { readonly: true })
    expect((fin.prepare("SELECT COUNT(*) c FROM spec WHERE external_status = 'signed'").get() as { c: number }).c).toBe(1)
    expect(fin.prepare('SELECT status, title FROM decision').get()).toEqual({ status: 'accepted', title: 'SQLite seçildi' })
    expect((fin.prepare("SELECT COUNT(*) c FROM audit_event WHERE actor_id = 'system:import-repair'").get() as { c: number }).c).toBeGreaterThan(0)
    fin.close()
    const again = run(['repair-import', '--source', 'bookstack', dump], env)
    expect(again.stderr).toContain('değişti 0')
  })
})
