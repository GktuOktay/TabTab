import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../../src/db/connection.js'

// ./cli docs-sync ve import-bookstack (spec-0003 V-7): host konsolu komutları, çıkış kodları, idempotens.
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

describe('cli docs-sync', () => {
  it('dizindeki .md dosyaları senkronlanır; ikinci çalıştırma değişiklik üretmez; eksik argüman 2', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-cli-'))
    dirs.push(dir)
    const db = join(dir, 'x.db')
    const env = { NODE_ENV: 'test', TABTAB_DB_FILE: db }
    const docs = join(dir, 'docs')
    mkdirSync(join(docs, 'alt'), { recursive: true })
    mkdirSync(join(docs, '.gizli'), { recursive: true })
    writeFileSync(join(docs, 'a.md'), '# Birinci\n\nmetin\n')
    writeFileSync(join(docs, 'alt', 'b.md'), 'başlıksız dosya\n')
    writeFileSync(join(docs, '.gizli', 'c.md'), '# gizli\n')
    writeFileSync(join(docs, 'not.txt'), 'md değil')

    expect(run(['docs-sync', docs], env).status).toBe(2)
    // proje yok: hata
    const noProject = run(['docs-sync', docs, '--project', 'SR'], env)
    expect(noProject.status).toBe(1)

    // proje kur (migrate + doğrudan satır)
    expect(run(['migrate'], env).status).toBe(0)
    const raw = openDatabase(db)
    raw.prepare("INSERT INTO project (id, code, title, start_date, target_date, created_at, updated_at) VALUES ('01HZZZZZZZZZZZZZZZZZZZZZZZ', 'SR', 'P', '2026-01-01', '2026-12-31', '2026-11-18T00:00:00.000Z', '2026-11-18T00:00:00.000Z')").run()
    raw.close()

    const a = run(['docs-sync', docs, '--project', 'SR'], env)
    expect(a.status, a.stderr).toBe(0)
    expect(a.stderr).toContain('2 yeni, 0 güncellendi, 0 değişmedi, 0 çakışma')
    expect(count(db, 'document')).toBe(2)
    const b = run(['docs-sync', docs, '--project', 'SR'], env)
    expect(b.stderr).toContain('0 yeni, 0 güncellendi, 2 değişmedi, 0 çakışma')
    expect(count(db, 'document')).toBe(2)
    expect(count(db, 'document_version')).toBe(2)
    const raw2 = openDatabase(db, { readonly: true })
    expect(raw2.prepare('SELECT source_path, title FROM document ORDER BY source_path').all()).toEqual([
      { source_path: 'a.md', title: 'Birinci' },
      { source_path: 'alt/b.md', title: 'b' },
    ])
    expect(raw2.prepare("SELECT actor_kind, via FROM audit_event WHERE action = 'syncDocs'").all()).toEqual([{ actor_kind: 'system', via: 'cli' }])
    raw2.close()
  })
})

describe('cli import-bookstack', () => {
  it('dump dosyasından aktarır (harita ile); ikinci çalıştırma yazmaz; hatalı --map ve eksik argüman 2; --fetch eksik ortam 2', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-cli-'))
    dirs.push(dir)
    const db = join(dir, 'x.db')
    const env = { NODE_ENV: 'test', TABTAB_DB_FILE: db }
    const dump = join(dir, 'dump.json')
    writeFileSync(
      dump,
      JSON.stringify({
        shelves: [
          {
            id: 1,
            name: 'Atlas Stok',
            books: [
              { id: 1, name: 'Sorular', pages: [{ id: 1, name: 'Sorular', markdown: 'dizin' }, { id: 2, name: 'S-4 · Hangi?', markdown: 'g', comments: [{ id: 5, author: 'Ajan', text: 'önerim' }] }] },
              { id: 2, name: 'Cevaplananlar', pages: [{ id: 3, name: 'S-5 · Bitti', markdown: 'g', comments: [{ id: 6, author: 'Göktuğ', text: 'tamam' }] }] },
              { id: 3, name: 'Belgeler', pages: [{ id: 4, name: 'Kurulum', markdown: '# Kurulum' }] },
            ],
          },
        ],
      }),
    )
    expect(run(['import-bookstack'], env).status).toBe(2)
    expect(run(['import-bookstack', dump, '--map', 'bozuk'], env).status).toBe(2)
    expect(run(['import-bookstack', '--fetch'], env).status).toBe(2)
    const a = run(['import-bookstack', dump, '--ceo', 'Göktuğ'], env)
    expect(a.status, a.stderr).toBe(0)
    expect(a.stderr).toContain('raf "Atlas Stok" -> ATLAS (yeni proje)')
    expect(a.stderr).toContain('"created":2,"answered":1')
    expect(count(db, 'question')).toBe(2)
    expect(count(db, 'document')).toBe(1)
    const before = { q: count(db, 'question'), d: count(db, 'document'), c: count(db, 'comment'), a: count(db, 'audit_event'), p: count(db, 'project') }
    const b = run(['import-bookstack', dump, '--ceo', 'Göktuğ'], env)
    expect(b.status, b.stderr).toBe(0)
    expect(b.stderr).not.toContain('yeni proje')
    expect({ q: count(db, 'question'), d: count(db, 'document'), c: count(db, 'comment'), a: count(db, 'audit_event'), p: count(db, 'project') }).toEqual(before)
  })
})
