import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../../src/db/connection.js'
import { planeDump } from './fixtures/plane-dump.js'

// ./cli import-plane, import-verify, --dry-run (spec-0006): kuru çalıştırma hiçbir şey yazmaz; verify uyuşmazlıkta 1 ile çıkar.
const CLI = fileURLToPath(new URL('../../dist/cli.js', import.meta.url))
const dirs: string[] = []
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

const run = (args: string[], env: Record<string, string>) => spawnSync(process.execPath, [CLI, ...args], { env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf8' })
const count = (file: string, table: string): number => {
  const db = openDatabase(file, { readonly: true })
  try {
    return (db.prepare(`SELECT COUNT(*) c FROM ${table}`).get() as { c: number }).c
  } finally {
    db.close()
  }
}

describe('cli import-plane / import-verify', () => {
  it('kuru çalıştırma yazmaz ama fark basar; gerçek çalıştırma yazar; ikinci çalıştırma yazmaz; verify 0, kayıt silinince 1', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-cli-'))
    dirs.push(dir)
    const db = join(dir, 'x.db')
    const env = { NODE_ENV: 'test', TABTAB_DB_FILE: db, TABTAB_FILES_DIR: join(dir, 'files') }
    const dump = join(dir, 'plane.json')
    writeFileSync(dump, JSON.stringify(planeDump()))
    expect(run(['migrate'], env).status).toBe(0)

    const dry = run(['import-plane', dump, '--dry-run'], env)
    expect(dry.status, dry.stderr).toBe(0)
    expect(dry.stderr).toContain('KURU ÇALIŞTIRMA')
    expect(dry.stderr).toContain('"created":8')
    expect(dry.stderr).toContain('yeni iş: SRI-51 Panoya filtre ekle')
    expect(count(db, 'project')).toBe(0)
    expect(count(db, 'issue')).toBe(0)
    expect(count(db, 'import_map')).toBe(0)

    const a = run(['import-plane', dump, '--member', 'Göktuğ Oktay=ceo'], env)
    expect(a.status, a.stderr).toBe(0)
    expect(count(db, 'issue')).toBe(8)
    const issues = count(db, 'issue')
    const maps = count(db, 'import_map')
    const audit = count(db, 'audit_event')
    const b = run(['import-plane', dump, '--member', 'Göktuğ Oktay=ceo'], env)
    expect(b.status, b.stderr).toBe(0)
    expect(b.stderr).toContain('"created":0')
    expect([count(db, 'issue'), count(db, 'import_map'), count(db, 'audit_event')]).toEqual([issues, maps, audit])
    // kuru çalıştırma var olan veride de dokunmaz
    expect(run(['import-plane', dump, '--dry-run'], env).status).toBe(0)
    expect(count(db, 'audit_event')).toBe(audit)

    const ok = run(['import-verify', '--source', 'plane', dump], env)
    expect(ok.status, ok.stderr).toBe(0)
    expect(ok.stderr).toContain('DOĞRULAMA BAŞARILI')
    const raw = openDatabase(db)
    raw.prepare("DELETE FROM import_map WHERE source = 'plane:issue' AND source_id = 'i55'").run()
    raw.close()
    const bad = run(['import-verify', '--source', 'plane', dump], env)
    expect(bad.status).toBe(1)
    expect(bad.stderr).toContain('uyuşmazlık: iş yok: SRI-55')
  })

  it('eksik argüman 2; --fetch eksik bayrak 2; hatalı --member 2; verify kaynak türü zorunlu', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-cli-'))
    dirs.push(dir)
    const env = { NODE_ENV: 'test', TABTAB_DB_FILE: join(dir, 'x.db') }
    expect(run(['import-plane'], env).status).toBe(2)
    expect(run(['import-plane', '--fetch', '--url', 'https://plane.invalid'], env).status).toBe(2)
    const dump = join(dir, 'p.json')
    writeFileSync(dump, JSON.stringify(planeDump()))
    expect(run(['import-plane', dump, '--member', 'bozuk'], env).status).toBe(2)
    expect(run(['import-verify', dump], env).status).toBe(2)
    expect(run(['import-verify', '--source', 'x', dump], env).status).toBe(2)
  })

  it('import-bookstack --dry-run yazmaz', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-cli-'))
    dirs.push(dir)
    const db = join(dir, 'x.db')
    const env = { NODE_ENV: 'test', TABTAB_DB_FILE: db, TABTAB_FILES_DIR: join(dir, 'files') }
    const dump = join(dir, 'bs.json')
    writeFileSync(dump, JSON.stringify({ shelves: [{ id: 1, name: 'Deneme', books: [{ id: 2, name: "Spec'ler", pages: [{ id: 3, name: 'Bir spec', markdown: 'gövde', comments: [] }] }] }] }))
    expect(run(['migrate'], env).status).toBe(0)
    const dry = run(['import-bookstack', dump, '--dry-run'], env)
    expect(dry.status, dry.stderr).toBe(0)
    expect(dry.stderr).toContain('KURU ÇALIŞTIRMA')
    expect(dry.stderr).toContain('yeni spec:')
    expect(count(db, 'project')).toBe(0)
    expect(count(db, 'spec')).toBe(0)
    const real = run(['import-bookstack', dump], env)
    expect(real.status, real.stderr).toBe(0)
    expect(count(db, 'spec')).toBe(1)
    expect(run(['import-verify', '--source', 'bookstack', dump], env).status).toBe(0)
  })
})
